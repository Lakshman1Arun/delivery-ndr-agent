import { ServiceUnavailableException, ConflictException, NotFoundException } from '@nestjs/common';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { getAppConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { TmsClientService } from '../tms/tms-client.service';
import { recoveryTypes } from '../ops/desk';
import { Prisma } from '@prisma/client';

type DueCheck = { id: string; awb: string; updatedAt: Date; tmsApiKey: string | null };

@Injectable()
export class DeliveryCheckService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DeliveryCheckService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly prisma: PrismaService, private readonly tms: TmsClientService) {}

  async refresh(awb: string, source: 'ops-console' | 'courier-webhook') {
    const shipment = await this.prisma.shipment.findUnique({
      where: { awb },
      include: { conversations: { where: { source: { not: 'EVAL_SIM' } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 } },
    });
    if (!shipment) throw new NotFoundException('Shipment not found');
    const current = await this.tms.getShipment(awb, shipment.conversations[0]?.tmsApiKey ?? undefined)
      .catch(() => { throw new ServiceUnavailableException('Courier status unavailable'); });
    if (current?.awb !== awb || !/^[A-Z_]{2,48}$/.test(current.status ?? '')) {
      throw new ServiceUnavailableException('Unverified courier response');
    }
    await this.prisma.$transaction(async tx => {
      const claimed = await tx.shipment.updateMany({
        where: { id: shipment.id, updatedAt: shipment.updatedAt }, data: { tmsStatus: current.status },
      });
      if (!claimed.count) throw new ConflictException('Shipment changed. Refresh and retry.');
      await tx.timelineEvent.create({ data: {
        shipmentId: shipment.id, type: 'DELIVERY_CHECK', actor: source === 'ops-console' ? 'OPERATOR' : 'SYSTEM', source,
        description: 'TMS shipment status checked: ' + current.status,
      } });
    });
    return { status: current.status };
  }

  onModuleInit() {
    if (!getAppConfig().NDR_POLL_ENABLED) return;
    this.timer = setInterval(() => {
      this.tick().catch(() => this.logger.error('Delivery check batch failed'));
    }, 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  // Choose the oldest due checks before limiting the batch. A new recovery
  // supersedes earlier reads. Never count a failed lookup as delivery evidence.
  private dueChecks() {
    return this.prisma.$queryRaw<DueCheck[]>`
      SELECT s.id, s.awb, s."updatedAt", c."tmsApiKey"
      FROM "Shipment" s
      JOIN LATERAL (
        SELECT status, source, "tmsApiKey" FROM "Conversation"
        WHERE "shipmentId" = s.id ORDER BY "createdAt" DESC, id DESC LIMIT 1
      ) c ON c.status = 'RESOLVED' AND c.source IN ('CHAT', 'NDR_POLL', 'WEBHOOK')
      JOIN LATERAL (
        SELECT "completedAt", payload, type, status FROM "Operation"
        WHERE "shipmentId" = s.id ORDER BY "updatedAt" DESC LIMIT 1
      ) op ON op.status = 'COMPLETED' AND op.type IN (${Prisma.join(recoveryTypes)})
      LEFT JOIN LATERAL (
        SELECT "createdAt" AS checked, type FROM "TimelineEvent"
        WHERE "shipmentId" = s.id AND type IN ('DELIVERY_CHECK', 'DELIVERY_CHECK_FAILED')
        ORDER BY "createdAt" DESC, id DESC LIMIT 1
      ) last_read ON true
      WHERE NOT s."optedOut"
        AND s."tmsStatus" NOT IN ('DELIVERED', 'RETURNED', 'RTO_CONFIRMED', 'RTO_DELIVERED', 'CANCELLED')
        AND NOT EXISTS (SELECT 1 FROM "NdrEvent" e WHERE e."shipmentId" = s.id AND e."attemptedAt" > op."completedAt")
        AND (op.type <> 'SCHEDULE_REATTEMPT' OR op.payload->>'date' <=
             to_char(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD'))
        AND (last_read.checked IS NULL OR last_read.checked < op."completedAt"
             OR last_read.checked < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') -
               CASE WHEN last_read.type = 'DELIVERY_CHECK_FAILED' THEN INTERVAL '10 minutes' ELSE INTERVAL '6 hours' END)
      ORDER BY last_read.checked ASC NULLS FIRST, op."completedAt", s.id
      LIMIT 3
    `;
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      for (const item of await this.dueChecks()) {
        try {
          await this.check(item);
        } catch {
          // A single bad record must not stop subsequent checks.
          this.logger.warn('Could not persist a courier check');
        }
      }
    } finally {
      this.running = false;
    }
  }

  private async check(item: DueCheck) {
    let status: string | undefined;
    try {
      const current = await this.tms.getShipment(item.awb, item.tmsApiKey ?? undefined);
      if (current.awb === item.awb && typeof current.status === 'string' && /^[A-Z_]{2,48}$/.test(current.status)) {
        status = current.status;
      }
    } catch {
      // Keep exceptions, tenant keys and courier response bodies out of logs.
    }

    await this.prisma.$transaction(async tx => {
      // A newer NDR or a manual check may have arrived during the network call.
      const claim = await tx.shipment.updateMany({
        where: { id: item.id, updatedAt: item.updatedAt, optedOut: false },
        data: { tmsStatus: status, updatedAt: new Date() },
      });
      if (!claim.count) return;
      await tx.timelineEvent.create({ data: {
        shipmentId: item.id, actor: 'SYSTEM', source: 'delivery-check',
        type: status ? 'DELIVERY_CHECK' : 'DELIVERY_CHECK_FAILED',
        description: status ? 'Courier status: ' + status : 'Courier status unavailable. Will retry in ten minutes.',
      } });
    });
    // Only a new NDR event may open another customer conversation.
  }
}
