import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { DeliveryCheckService } from '../delivery-check/delivery-check.service';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { TmsClientService } from '../tms/tms-client.service';
import { SimTmsClient } from '../eval/sim-tms.client';
import { reattemptWindow } from '../agent/slot-parser';
import { buildDesk, recoveryTypes } from './desk';
import { Req, UseGuards } from '@nestjs/common';
import { OperatorGuard, Reviewer, type OpsRequest } from '../ops/operator.guard';
import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Put, Query } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { maskName, maskPhone } from '../safety/pii-masker';
import { OperationLedgerService } from '../tms/operation-ledger.service';
import { TimelineService } from '../timeline/timeline.service';
import { languageLabel } from '../safety/language-detector';
import { z } from 'zod';

/**
 * Ops console API (M5). All customer identifiers are masked; conversation
 * transcripts are shown to operators for takeover - that is the desk's tool.
 */
@UseGuards(OperatorGuard)
@Controller('ops')
export class OpsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly delivery: DeliveryCheckService,
    private readonly ledger: OperationLedgerService,
    private readonly timeline: TimelineService,
    private readonly tms: TmsClientService,
  ) {}

  // ------------------------------------------------------------- metrics

  @Reviewer('read')
  @Get('session')
  session(@Req() req: OpsRequest) {
    return { role: req.reviewer ? 'reviewer' : 'operator' };
  }

  @Reviewer('read')
  @Get('desk')
  async desk() {
    const rows = await this.prisma.shipment.findMany({
      where: { ndrEvents: { some: {} }, conversations: { some: { source: { not: 'EVAL_SIM' } } } },
      select: {
        awb: true, brandName: true, optedOut: true, tmsStatus: true,
        ndrEvents: { orderBy: { attemptedAt: 'desc' }, take: 1, select: { attemptedAt: true, reasonCode: true } },
        conversations: {
          where: { source: { not: 'EVAL_SIM' } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1,
          select: {
            status: true, outcome: true, createdAt: true,
            messages: { where: { role: { in: ['AGENT', 'OPERATOR'] } }, orderBy: { createdAt: 'asc' },
              take: 1, select: { createdAt: true } },
          },
        },
        operations: { orderBy: { updatedAt: 'desc' }, select: { status: true, updatedAt: true, completedAt: true, reconciled: true, type: true } },
        timelineEvents: { where: { type: 'DELIVERY_CHECK' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1, select: { createdAt: true } },
      },
    });
    return buildDesk(rows);
  }

  /** Offer a fresh case from the active courier account, even after a key rotation. */
  @Get('open-case')
  async openCase() {
    let pages = 0;
    for await (const page of this.tms.ndrPages({ status: 'open', perPage: 50 })) {
      const candidates = page.data.map(event => event.awb).filter(Boolean);
      if (candidates.length > 0) {
        const used = await this.prisma.shipment.findMany({
          where: {
            awb: { in: candidates },
            OR: [
              { optedOut: true }, { tmsStatus: { not: 'NDR' } }, { operations: { some: {} } },
              { conversations: { some: { OR: [
                { status: { not: 'AWAITING_CUSTOMER' } }, { messages: { some: { role: 'CUSTOMER' } } },
              ] } } },
            ],
          },
          select: { awb: true },
        });
        const excluded = new Set(used.map(row => row.awb));
        const awb = candidates.find(value => !excluded.has(value));
        if (awb) return { awb };
      }
      if (++pages >= 5) break;
    }
    throw new NotFoundException('No untouched case found on the first 5 pages of the active feed.');
  }

  @Reviewer('shipment')
  @Post('shipments/:awb/verify')
  async verifyDelivery(@Param('awb') awb: string) {
    return this.delivery.refresh(awb, 'ops-console');
  }

  @Reviewer('exercise')
  @Post('replay')
  async replay() {
    // Use the real ledger inside an isolated transaction. Roll back even on success.
    const sim = new SimTmsClient();
    const awb = 'DEMO-' + randomUUID();
    sim.seedShipment(awb);
    sim.loseResponseEvery = 1;
    const rollback = new Error('End of rehearsal');
    let report;
    try {
      await this.prisma.$transaction(async tx => {
        const shipment = await tx.shipment.create({ data: { awb } });
        const input = {
          shipmentId: shipment.id, awb, type: 'SCHEDULE_REATTEMPT' as const,
          payload: { date: reattemptWindow().allowed[1], slot: 'evening' },
        };
        const first = await this.ledger.execute(input, sim, tx.operation);
        const repeat = await this.ledger.execute(input, sim, tx.operation);
        const state = await sim.getShipment(awb);
        report = { writes: sim.writeCalls.length, reconciled: !!first.reconciled,
          deduped: !!repeat.deduped, booking: state.next_attempt };
        throw rollback;
      });
    } catch (e) {
      if (e !== rollback) throw e;
    }
    return report;
  }

  @Reviewer('read')
  @Get('metrics')
  async metrics() {
    // Exclude evaluation-simulation data: the console shows operational truth.
    const convWhere = { source: { not: 'EVAL_SIM' } };

    const [totalNdr, contacted, active, resolved, rescued, rto, optedOut, handoffs, failedOps] =
      await Promise.all([
        this.prisma.shipment.count({ where: { ndrEvents: { some: {} } } }),
        this.prisma.shipment.count({ where: { conversations: { some: {
          ...convWhere, messages: { some: { role: { in: ['AGENT', 'OPERATOR'] } } },
        } } } }),
        this.prisma.conversation.count({
          where: {
            ...convWhere,
            status: { in: ['AWAITING_CUSTOMER', 'COLLECTING_INFORMATION', 'AWAITING_CONFIRMATION', 'RESOLUTION_PENDING', 'HUMAN_TAKEOVER'] },
          },
        }),
        this.prisma.conversation.count({ where: { ...convWhere, status: 'RESOLVED' } }),
        this.prisma.shipment.count({
          where: { operations: { some: { status: 'COMPLETED', type: { in: recoveryTypes } } },
            conversations: { some: { ...convWhere, messages: { some: { role: { in: ['AGENT', 'OPERATOR'] } } } } },
            OR: [{ lastOutcome: null }, { lastOutcome: { not: 'RTO_CONFIRMED' } }] },
        }),
        this.prisma.shipment.count({ where: { lastOutcome: 'RTO_CONFIRMED' } }),
        this.prisma.shipment.count({ where: { optedOut: true } }),
        this.prisma.shipment.count({ where: { lastOutcome: 'NO_REPLY_HANDOFF', optedOut: false } }),
        this.prisma.operation.count({ where: { status: 'FAILED' } }),
      ]);

    const resolvedConvs = await this.prisma.conversation.findMany({
      where: { ...convWhere, resolvedAt: { not: null } },
      select: { createdAt: true, resolvedAt: true },
    });
    const durations = resolvedConvs
      .map((c) => (c.resolvedAt!.getTime() - c.createdAt.getTime()) / 60000)
      .sort((a, b) => a - b);
    const avg = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : null;
    const median = durations.length
      ? durations.length % 2
        ? durations[(durations.length - 1) / 2]
        : (durations[durations.length / 2 - 1] + durations[durations.length / 2]) / 2
      : null;

    const byOutcomeRows = await this.prisma.shipment.groupBy({
      by: ['lastOutcome'],
      _count: true,
      where: { lastOutcome: { not: null } },
    });
    const byLanguageRows = await this.prisma.conversation.groupBy({
      by: ['language'],
      _count: true,
      where: convWhere,
    });
    const byReasonRows = await this.prisma.conversation.groupBy({
      by: ['ndrReason'],
      _count: true,
      where: convWhere,
    });

    const concluded = rescued + rto;
    return {
      totalNdr,
      contacted,
      activeConversations: active,
      resolved,
      rescued,
      rescuedPct: contacted > 0 ? Math.round((rescued / contacted) * 1000) / 10 : null,
      rescuedPctOfConcluded: concluded > 0 ? Math.round((rescued / concluded) * 1000) / 10 : null,
      rto,
      optedOut,
      handoffs,
      failedOps,
      avgMinutesToResolve: avg != null ? Math.round(avg * 10) / 10 : null,
      medianMinutesToResolve: median != null ? Math.round(median * 10) / 10 : null,
      byOutcome: Object.fromEntries(byOutcomeRows.map((r) => [r.lastOutcome, r._count])),
      byLanguage: Object.fromEntries(byLanguageRows.map((r) => [r.language ?? 'unknown', r._count])),
      byReason: Object.fromEntries(byReasonRows.map((r) => [r.ndrReason, r._count])),
    };
  }

  // ------------------------------------------------------- shipments list

  @Reviewer('read')
  @Get('shipments')
  async listShipments(
    @Query('q') q?: string,
    @Query('status') status?: string,
    @Query('reason') reason?: string,
    @Query('brand') brand?: string,
    @Query('language') language?: string,
    @Query('outcome') outcome?: string,
    @Query('page') page = '1',
    @Query('pageSize') pageSize = '25',
  ) {
    const where: Record<string, unknown> = {};
    if (q) where.awb = { contains: q, mode: 'insensitive' };
    if (brand) where.brandName = brand;
    if (outcome) where.lastOutcome = outcome;
    if (status || reason || language) {
      // Filter the same latest operational conversation shown on each row.
      const matches = await this.prisma.$queryRaw<Array<{ shipmentId: string }>>(Prisma.sql`
        SELECT "shipmentId" FROM (
          SELECT DISTINCT ON ("shipmentId") "shipmentId", status, "ndrReason", language
          FROM "Conversation" WHERE source <> 'EVAL_SIM'
          ORDER BY "shipmentId", "createdAt" DESC, id DESC
        ) latest
        WHERE TRUE
          ${status ? Prisma.sql`AND status = ${status}` : Prisma.empty}
          ${reason ? Prisma.sql`AND "ndrReason" = ${reason}` : Prisma.empty}
          ${language === 'unknown'
            ? Prisma.sql`AND language IS NULL`
            : language
              ? Prisma.sql`AND language = ${language}`
              : Prisma.empty}
      `);
      where.id = { in: matches.map(row => row.shipmentId) };
    }
    const pageNum = Math.max(1, Number(page) || 1);
    const size = Math.min(100, Math.max(5, Number(pageSize) || 25));

    const [rows, total] = await Promise.all([
      this.prisma.shipment.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (pageNum - 1) * size,
        take: size,
        include: {
          conversations: {
            where: { source: { not: 'EVAL_SIM' } },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 1,
          },
        },
      }),
      this.prisma.shipment.count({ where }),
    ]);

    return {
      total,
      page: pageNum,
      pageSize: size,
      rows: rows.map((s) => {
        const conv = s.conversations[0];
        return {
          awb: s.awb,
          brand: s.brandName,
          customer: maskName(s.customerName),
          phone: maskPhone(s.customerPhone),
          ndrReason: conv?.ndrReason ?? null,
          conversationStatus: conv?.status ?? 'NO_CONVERSATION',
          conversationId: conv?.id ?? null,
          language: conv?.language ? languageLabel(conv.language) : null,
          outcome: s.lastOutcome,
          tmsStatus: s.tmsStatus,
          createdAt: s.createdAt.toISOString(),
          lastActivity: s.updatedAt.toISOString(),
        };
      }),
    };
  }

  // ------------------------------------------------------ shipment detail

  @Reviewer('read')
  @Get('shipments/:awb')
  async detail(@Param('awb') awb: string, @Req() req: OpsRequest) {
    const shipment = await this.prisma.shipment.findUnique({
      where: { awb },
      include: { brand: true },
    });
    if (!shipment) throw new NotFoundException(`Shipment ${awb} not found`);

    const [conversations, ops, timeline] = await Promise.all([
      this.prisma.conversation.findMany({
        where: { shipmentId: shipment.id },
        include: { messages: { orderBy: { createdAt: 'asc' } } },
        orderBy: { createdAt: 'desc' },
      }),
      this.ledger.listForShipment(shipment.id),
      this.timeline.forShipment(shipment.id),
    ]);

    const intents = new Map(timeline.filter(t => t.type === 'INTENT_CLASSIFIED').map(t => [t.conversationId, t.metadata]));
    const readOnly = req.reviewer && (!conversations.length || conversations.some(c => c.source !== 'REVIEW' || c.tmsApiKey !== null));
    const operational = conversations.filter((c) => c.source !== 'EVAL_SIM');

    return {
      readOnly,
      voiceEnabled: process.env.VOICE_ENABLED !== 'false' && shipment.brand?.maxReminders !== 0,
      availableDates: reattemptWindow().allowed,
      shipment: {
        awb: shipment.awb,
        brand: shipment.brandName,
        customer: maskName(shipment.customerName),
        phone: maskPhone(shipment.customerPhone),
        city: shipment.addressCity,
        pincode: shipment.addressPincode ? `${shipment.addressPincode.slice(0, 1)}${'*'.repeat(3)}${shipment.addressPincode.slice(-2)}` : null,
        codAmount: shipment.codAmount,
        paymentMode: shipment.paymentMode,
        tmsStatus: shipment.tmsStatus,
        itemSummary: shipment.itemSummary,
        optedOut: shipment.optedOut,
        lastOutcome: shipment.lastOutcome,
        brandConfig: shipment.brand
          ? {
              tone: shipment.brand.tone,
              languages: shipment.brand.languages,
              allowedActions: shipment.brand.allowedActions,
              reminderDelayMinutes: shipment.brand.reminderDelayMinutes,
            }
          : null,
      },
      conversations: operational.map((c) => ({
        source: c.source,
        id: c.id,
        status: c.status,
        lastIntent: (intents.get(c.id) as { intent?: string } | undefined)?.intent ?? null,
        language: c.language,
        languageLabel: languageLabel(c.language),
        ndrReason: c.ndrReason,
        outcome: c.outcome,
        structuredOutcome: readOnly ? null : c.structuredOutcome,
        takenOverBy: readOnly ? null : c.takenOverBy,
        reminderSentAt: c.reminderSentAt,
        createdAt: c.createdAt.toISOString(),
        messages: c.messages.map((m) => ({
          id: m.id,
          role: m.role,
          text: readOnly
            ? String((m.meta as { templateId?: string } | null)?.templateId ?? 'Private message').replaceAll('_', ' ')
            : m.text,
          createdAt: m.createdAt.toISOString(),
        })),
      })),
      operations: ops.map((o) => ({
        operationId: o.operationId,
        type: o.type,
        status: o.status,
        attemptCount: o.attemptCount,
        reconciled: o.reconciled,
        lastError: readOnly ? null : o.lastError,
        payload: !readOnly ? o.payload : o.type === 'SCHEDULE_REATTEMPT'
          ? { date: (o.payload as any)?.date, slot: (o.payload as any)?.slot } : null,
        createdAt: o.createdAt.toISOString(),
        completedAt: o.completedAt?.toISOString() ?? null,
      })),
      timeline: timeline.map((t) => ({
        id: t.id,
        type: t.type,
        description: readOnly ? t.type.replaceAll('_', ' ') : t.description,
        actor: readOnly ? 'System' : t.actor,
        source: t.source,
        createdAt: t.createdAt.toISOString(),
      })),
    };
  }

  // ------------------------------------------------------ human takeover

  @Reviewer('conversation')
  @Post('conversations/:id/takeover')
  async takeover(@Param('id') id: string, @Body() body: { operator?: string }) {
    const conv = await this.prisma.conversation.findUnique({ where: { id }, include: { shipment: true } });
    if (!conv) throw new NotFoundException('Conversation not found');
    if (conv.shipment.optedOut || conv.status === 'OPTED_OUT') throw new BadRequestException('Customer opted out');
    const operator = body.operator?.trim() || 'operator';
    if (['DELIVERED', 'RTO_CONFIRMED', 'RTO_DELIVERED', 'RETURNED'].includes(conv.shipment.tmsStatus))
      throw new BadRequestException('Shipment already final');
    const updated = await this.prisma.conversation.update({
      where: { id, status: { not: 'OPTED_OUT' }, shipment: { optedOut: false } },
      data: { status: 'HUMAN_TAKEOVER', takenOverBy: operator, takenOverAt: new Date() },
    });
    await this.timeline.record(conv.shipmentId, {
      type: 'TAKEOVER_STARTED',
      description: `Operator ${operator} took over the conversation (AI paused)`,
      actor: 'OPERATOR',
      source: 'ops-console',
      conversationId: id,
    });
    return { ok: true, status: updated.status, operator };
  }

  @Reviewer('conversation')
  @Post('conversations/:id/release')
  async release(@Param('id') id: string, @Body() body: { operator?: string }) {
    const conv = await this.prisma.conversation.findUnique({ where: { id }, include: { shipment: true } });
    if (!conv) throw new NotFoundException('Conversation not found');
    if (conv.shipment.optedOut || conv.status === 'OPTED_OUT') throw new BadRequestException('Customer opted out');
    if (conv.status !== 'HUMAN_TAKEOVER') throw new BadRequestException('Conversation was not taken over');
    await this.prisma.conversation.update({
      where: { id, status: 'HUMAN_TAKEOVER', shipment: { optedOut: false } },
      data: { status: 'AWAITING_CUSTOMER', outcome: null, closedAt: null, handoffAt: null, takenOverBy: null, takenOverAt: null, stateData: {} },
    });
    await this.timeline.record(conv.shipmentId, {
      type: 'TAKEOVER_RELEASED',
      description: `Operator ${body.operator ?? 'operator'} returned the conversation to automation`,
      actor: 'OPERATOR',
      source: 'ops-console',
      conversationId: id,
    });
    return { ok: true };
  }

  @Reviewer('conversation')
  @Post('conversations/:id/messages')
  async operatorMessage(@Param('id') id: string, @Body() body: { text?: string; operator?: string }) {
    const conv = await this.prisma.conversation.findUnique({ where: { id } });
    if (!conv) throw new NotFoundException('Conversation not found');
    const text = body.text?.trim();
    if (!text) throw new BadRequestException('text required');
    if (conv.status !== 'HUMAN_TAKEOVER') {
      throw new BadRequestException('Take over the conversation before sending manual messages');
    }
    await this.prisma.$transaction(async tx => {
      const active = await tx.$queryRaw<{ id: string }[]>
        `SELECT id FROM "Conversation" WHERE id = ${id} AND status = 'HUMAN_TAKEOVER' FOR UPDATE`;
      if (!active.length) throw new BadRequestException('Takeover ended');
      await tx.message.create({
        data: { conversationId: id, role: 'OPERATOR', text, meta: { operator: body.operator ?? 'operator' } },
      });
    });
    await this.timeline.record(conv.shipmentId, {
      type: 'OPERATOR_MESSAGE',
      description: `Operator ${body.operator ?? 'operator'} sent a message`,
      actor: 'OPERATOR',
      source: 'ops-console',
      conversationId: id,
    });
    return { ok: true };
  }

  @Reviewer('conversation')
  @Post('conversations/:id/resolve')
  async resolve(@Param('id') id: string, @Body() body: { operator?: string; outcome?: string }) {
    const conv = await this.prisma.conversation.findUnique({ where: { id }, include: { shipment: true } });
    if (!conv) throw new NotFoundException('Conversation not found');
    if (conv.shipment.optedOut || conv.status === 'OPTED_OUT') throw new BadRequestException('Customer opted out');
    await this.prisma.conversation.update({
      where: { id, status: { not: 'OPTED_OUT' }, shipment: { optedOut: false } },
      data: { status: 'RESOLVED', resolvedAt: new Date(), outcome: body.outcome ?? 'HUMAN_RESOLVED', closedAt: new Date() },
    });
    await this.prisma.shipment.update({
      where: { id: conv.shipmentId },
      data: { lastOutcome: body.outcome ?? 'HUMAN_RESOLVED' },
    });
    await this.timeline.record(conv.shipmentId, {
      type: 'CONVERSATION_CLOSED',
      description: `Operator ${body.operator ?? 'operator'} marked the conversation resolved (${body.outcome ?? 'HUMAN_RESOLVED'})`,
      actor: 'OPERATOR',
      source: 'ops-console',
      conversationId: id,
    });
    return { ok: true };
  }

  /** Operator-triggered TMS actions (corrections) - same idempotent ledger. */
  @Reviewer('shipment')
  @Post('shipments/:awb/actions')
  async operatorAction(
    @Param('awb') awb: string,
    @Body() body: { type?: string; payload?: Record<string, unknown>; operator?: string },
  ) {
    const shipment = await this.prisma.shipment.findUnique({ where: { awb } });
    if (!shipment) throw new NotFoundException('Shipment not found');
    if (shipment.optedOut) throw new BadRequestException('Shipment opted out');
    if (['DELIVERED', 'RTO_CONFIRMED', 'RTO_DELIVERED', 'RETURNED'].includes(shipment.tmsStatus)) {
      throw new BadRequestException('Shipment has reached a terminal courier status');
    }
    const pending = await this.prisma.operation.findFirst({
      where: { shipmentId: shipment.id, status: { in: ['IN_PROGRESS', 'VERIFY_PENDING'] } },
    });
    if (pending) throw new ConflictException('Wait for courier verification before changing the shipment.');
    const type = body.type;
    const payload = body.payload ?? {};
    const policies: Record<string, string> = {
      SCHEDULE_REATTEMPT: 'RESCHEDULE_DELIVERY', UPDATE_ADDRESS: 'UPDATE_ADDRESS',
      SET_PREPAID: 'SWITCH_TO_PREPAID', CONFIRM_RTO: 'CONFIRM_RTO',
    };
    if (shipment.brandId && type) {
      const brand = await this.prisma.brand.findUnique({ where: { id: shipment.brandId } });
      if (brand && !brand.allowedActions.includes(policies[type])) throw new BadRequestException('Action blocked by brand policy');
    }
    if (type === 'SCHEDULE_REATTEMPT' && (!reattemptWindow().allowed.includes(String(payload.date)) ||
        !['morning', 'afternoon', 'evening'].includes(String(payload.slot)))) {
      throw new BadRequestException('Choose an available delivery date and slot');
    }
    if (!['SCHEDULE_REATTEMPT', 'UPDATE_ADDRESS', 'SET_PREPAID', 'CONFIRM_RTO'].includes(type ?? '')) {
      throw new BadRequestException('type must be SCHEDULE_REATTEMPT | UPDATE_ADDRESS | SET_PREPAID | CONFIRM_RTO');
    }
    const latest = await this.prisma.conversation.findFirst({
      where: { shipmentId: shipment.id, source: { not: 'EVAL_SIM' } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, tmsApiKey: true },
    });
    const result = await this.ledger.execute({
      conversationId: latest?.id,
      apiKey: latest?.tmsApiKey ?? undefined,
      shipmentId: shipment.id,
      awb,
      type: type as never,
      payload,
    });
    await this.timeline.record(shipment.id, {
      type: result.ok ? 'TMS_OPERATION_COMPLETED' : 'TMS_OPERATION_FAILED',
      description: `Operator ${body.operator ?? 'operator'} triggered ${type} (${result.ok ? 'ok' : 'FAILED: ' + (result.errorMessage ?? '')})`,
      actor: 'OPERATOR',
      source: 'ops-console',
      operationId: result.operationId,
    });
    if (result.ok && !result.deduped) {
      await this.prisma.shipment.update({
        where: { id: shipment.id },
        data: {
          lastOutcome: type === 'SCHEDULE_REATTEMPT' ? 'REATTEMPT_SCHEDULED' :
            type === 'CONFIRM_RTO' ? 'RTO_CONFIRMED' : type === 'UPDATE_ADDRESS' ? 'ADDRESS_UPDATED' : 'PREPAID_INITIATED',
          tmsStatus: result.shipment?.status,
          paymentMode: result.shipment?.payment_mode,
        },
      });
    }
    if (!result.ok && result.retryable) throw new ServiceUnavailableException('Courier could not confirm the action. Check the ledger before retrying.');
    if (!result.ok && result.errorCode === 'IN_PROGRESS') throw new ConflictException('Courier verification pending');
    if (!result.ok) throw new BadRequestException(result.errorCode ?? 'TMS write failed');
    return { ok: true, operationId: result.operationId };
  }

  @Reviewer('read')
  @Get('conversations')
  async recentConversations() {
    const convs = await this.prisma.conversation.findMany({
      where: { source: { not: 'EVAL_SIM' }, status: { in: ['AWAITING_CUSTOMER', 'COLLECTING_INFORMATION', 'AWAITING_CONFIRMATION', 'HUMAN_TAKEOVER'] } },
      include: { shipment: true },
      orderBy: { updatedAt: 'desc' },
      take: 10,
    });
    return convs.map((c) => ({
      id: c.id,
      awb: c.shipment.awb,
      brand: c.shipment.brandName,
      status: c.status,
      language: languageLabel(c.language),
      lastActivity: c.updatedAt.toISOString(),
    }));
  }

  @Put('eval-flag')
  evalFlag() {
    return { error: 'disabled' };
  }
}
