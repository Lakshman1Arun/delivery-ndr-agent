import { ConflictException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { TmsApiError } from '../tms/tms.types';
import {
  BadRequestException,
  Body,
  Controller,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpCode,
  Injectable,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TmsClientService } from '../tms/tms-client.service';
import { ShipmentsService } from '../shipments/shipments.service';
import { AgentOrchestrator } from '../agent/agent.orchestrator';
import { TimelineService, TimelineTypes } from '../timeline/timeline.service';
import { z } from 'zod';
import { getAppConfig } from '../config/configuration';

const StartSchema = z.object({
  awb: z.string().min(3).max(64),
  tms_api_key: z.string().min(8).max(200),
});
const MessageSchema = z.object({ text: z.string().min(1).max(2000) });

/** Eval endpoints are dark unless ENABLE_EVAL_ENDPOINTS=true. */
@Injectable()
class EvalEndpointsGuard implements CanActivate {
  canActivate(_ctx: ExecutionContext): boolean {
    let enabled = false;
    try {
      enabled = getAppConfig().ENABLE_EVAL_ENDPOINTS;
    } catch {
      enabled = (process.env.ENABLE_EVAL_ENDPOINTS ?? 'false') === 'true';
    }
    if (!enabled) throw new NotFoundException(); // behaves like the route does not exist
    return true;
  }
}

/**
 * EXACT evaluation contract (non-negotiable). Mounted ONLY when
 * ENABLE_EVAL_ENDPOINTS=true; otherwise these routes 404.
 *
 *   POST /api/eval/conversations              {"awb","tms_api_key"}
 *   POST /api/eval/conversations/{id}/messages {"text"}
 *
 * The message endpoint does not return until every action triggered by the
 * customer message - including TMS write-back and verification - has finished.
 */
@Controller('eval')
@UseGuards(EvalEndpointsGuard)
export class EvalController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tms: TmsClientService,
    private readonly shipments: ShipmentsService,
    private readonly agent: AgentOrchestrator,
    private readonly timeline: TimelineService,
  ) {}

  @Post('conversations')
  @HttpCode(200)
  async start(@Body() body: unknown) {
    const parsed = StartSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException('Body must be {"awb": string, "tms_api_key": string}');
    }
    const { awb, tms_api_key: apiKey } = parsed.data;

    // 1) Read the shipment's NDR from the actual TMS sandbox with the given key.
    let event = null as Awaited<ReturnType<typeof this.tms.listNdr>>['data'][number] | null;
    try {
      const page = await this.tms.listNdr({ awb, perPage: 1, apiKey });
      if (!Array.isArray(page?.data)) throw new ServiceUnavailableException();
      event = page.data.find(item => item.awb === awb) ?? null;
    } catch (error) {
      if (error instanceof TmsApiError) {
        if (error.status === 404) throw new NotFoundException('No NDR for this shipment');
        if ([401, 403].includes(error.status)) throw new UnauthorizedException('Courier credentials rejected');
      }
      throw new ServiceUnavailableException('Courier lookup unavailable. Please retry shortly.');
    }
    if (!event) {
      throw new NotFoundException(`No NDR event found for AWB ${awb} in the TMS`);
    }

    // Sandbox AWBs are tenant-prefixed. Reject conflicting ownership before
    // looking up a shipment or a prior ledger receipt by AWB.
    const conflict = await this.prisma.conversation.findFirst({
      where: { shipment: { awb }, source: 'EVAL', tmsApiKey: { not: apiKey } },
      select: { id: true },
    });
    if (conflict) throw new ConflictException('Shipment belongs to another evaluation account');
    // 2) Persist the shipment + event (idempotent upsert, dedup by ndr_id).
    const { shipmentId } = await this.shipments.ingestNdrEvent(event);
    await this.timeline.record(shipmentId, {
      type: TimelineTypes.NDR_RECEIVED,
      description: `NDR ${event.ndr_id} received via eval start (${event.reason_code})`,
      actor: 'SYSTEM',
      source: 'eval',
    });
    const shipment = await this.prisma.shipment.findUnique({ where: { id: shipmentId } });
    if (!shipment) throw new NotFoundException('Shipment persistence failed');

    // 3) Start the right conversation for this failure reason (per-request key).
    const { conversation, messages } = await this.agent.startConversation(shipment, {
      source: 'EVAL',
      ndrId: event.ndr_id,
      reasonCode: event.reason_code,
      tmsApiKey: apiKey,
    });

    return {
      conversation_id: conversation.id,
      messages: messages.map((m) => ({ text: m.text })),
    };
  }

  @Post('conversations/:id/messages')
  @HttpCode(200)
  async message(@Param('id') id: string, @Body() body: unknown) {
    const parsed = MessageSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Body must be {"text": string}');

    const conv = await this.prisma.conversation.findUnique({ where: { id, source: 'EVAL' } });
    if (!conv) throw new NotFoundException(`Conversation ${id} not found`);

    // Process fully (language, intent, entities, clarifications, TMS write-back
    // + verification) BEFORE returning - never an optimistic reply.
    const messages = await this.agent.processCustomerMessage(id, parsed.data.text, 'eval');
    return { messages: messages.map((m) => ({ text: m.text })) };
  }
}
