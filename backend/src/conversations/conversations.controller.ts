import { createHmac, timingSafeEqual } from 'node:crypto';
import { Req, CanActivate, ExecutionContext, Injectable, UnauthorizedException, UseGuards } from '@nestjs/common';
import { OperatorGuard } from '../ops/operator.guard';
import { finalize, takeUntil, timer } from 'rxjs';
import { ServiceUnavailableException, BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Sse } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { TmsClientService } from '../tms/tms-client.service';
import { ShipmentsService } from '../shipments/shipments.service';
import { AgentOrchestrator } from '../agent/agent.orchestrator';
import { TimelineService } from '../timeline/timeline.service';
import { MessageEvent } from '@nestjs/common';
import { Observable, Subject } from 'rxjs';
import { TmsApiError } from '../tms/tms.types';

function signChat(id: string, expires: number) {
  const secret = process.env.OPS_API_KEY;
  if (!secret || secret.length < 32) throw new UnauthorizedException();
  return createHmac('sha256', secret).update(`customer-chat:${id}:${expires}`).digest('hex');
}

function issueChat(id: string) {
  const expires = Date.now() + 24 * 60 * 60 * 1000;
  return `${expires}.${signChat(id, expires)}`;
}

@Injectable()
class ChatGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    const match = /^Bearer (\d{13})\.([a-f0-9]{64})$/.exec(req.headers.authorization ?? '');
    if (!match || Number(match[1]) <= Date.now() ||
        !timingSafeEqual(Buffer.from(match[2]), Buffer.from(signChat(req.params.id, Number(match[1]))))) {
      throw new UnauthorizedException('Open a fresh delivery link.');
    }
    req.chatExpires = Number(match[1]);
    return true;
  }
}

const StartSchema = z.object({
  awb: z.string().min(3).max(64),

});
const TextSchema = z.object({ text: z.string().min(1).max(2000) });

/**
 * Customer chat channel (M3): the WhatsApp-style web chat the frontend uses.
 * This is a simulated customer messaging channel - the product speaks the
 * same contract a WhatsApp Business adapter would.
 */
@Controller('chat')
export class ConversationsController {
  private readonly sse = new Map<string, Set<Subject<MessageEvent>>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly tms: TmsClientService,
    private readonly shipments: ShipmentsService,
    private readonly agent: AgentOrchestrator,
    private readonly timeline: TimelineService,
  ) {}

  /** Start (or resume) the conversation for an AWB. Used by the demo chat UI. */
  @UseGuards(OperatorGuard)
  @Post('start')
  async start(@Body() body: unknown) {
    const parsed = StartSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Invalid body: { awb } expected');
    const { awb } = parsed.data;

    // A previous sandbox key may have loaded a different set of AWBs into
    // the same local database. Verify ownership before opening the chat.
    const page = await this.tms.listNdr({ awb, status: 'open', perPage: 1 }).catch(error => {
      if (error instanceof TmsApiError && error.status === 404) return null;
      throw new ServiceUnavailableException('Could not check the courier feed. Please try again shortly.');
    });
    const event = page?.data?.find(item => item.awb === awb);
    if (!event) {
      throw new NotFoundException('This AWB is unavailable in the active sandbox. Open a fresh case from Operations.');
    }
    const ingested = await this.shipments.ingestNdrEvent(event);
    if (ingested.isNewEvent) {
      await this.timeline.record(ingested.shipmentId, {
        type: 'NDR_RECEIVED',
        description: `NDR ${event.ndr_id} received (${event.reason_code})`,
        actor: 'SYSTEM',
        source: 'chat',
      });
    }
    const shipment = await this.shipments.byAwb(awb);
    if (!shipment) throw new NotFoundException(`Shipment ${awb} could not be loaded`);

    const { conversation, messages } = await this.agent.startConversation(shipment, {
      source: 'CHAT',
      reasonCode: event.reason_code,
      ndrId: event.ndr_id,
    });
    this.emit(conversation.id, messages.map((m) => ({ text: m.text })));
    return {
      chatToken: issueChat(conversation.id),
      conversationId: conversation.id,
      status: conversation.status,
      language: conversation.language,
      messages: messages.map((m) => this.toDto(m)),
    };
  }

  @UseGuards(OperatorGuard)
  @Post('conversations/:id/invite')
  async invite(@Param('id') id: string) {
    const conv = await this.prisma.conversation.findFirst({
      where: { id, source: { notIn: ['EVAL', 'EVAL_SIM'] }, shipment: { optedOut: false } },
      select: { id: true },
    });
    if (!conv) throw new NotFoundException('No customer chat available');
    return { chatToken: issueChat(id) };
  }

  @UseGuards(ChatGuard)
  @Get('conversations/:id')
  async get(@Param('id') id: string) {
    const conv = await this.prisma.conversation.findUnique({
      where: { id },
      include: { messages: { orderBy: { createdAt: 'asc' } }, shipment: true },
    });
    if (!conv) throw new NotFoundException('Conversation not found');
    return {
      conversationId: conv.id,
      status: conv.status,
      language: conv.language,
      ndrReason: conv.ndrReason,
      brand: conv.shipment.brandName,
      outcome: conv.outcome,
      messages: conv.messages.map((m) => this.toDto(m)),
    };
  }

  /** Customer message -> agent replies (fully processed incl. TMS write-back). */
  @UseGuards(ChatGuard)
  @Post('conversations/:id/messages')
  async send(@Param('id') id: string, @Body() body: unknown) {
    const parsed = TextSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Invalid body: { text } expected');
    const conv = await this.prisma.conversation.findUnique({ where: { id } });
    if (!conv) throw new NotFoundException('Conversation not found');
    const messages = await this.agent.processCustomerMessage(id, parsed.data.text, 'chat');
    this.emit(id, messages.map((m) => ({ text: m.text })));
    return { messages: messages.map((m) => this.toDto(m)) };
  }

  /** Live updates for the chat UI. */
  @UseGuards(ChatGuard)
  @Sse('conversations/:id/events')
  events(@Param('id') id: string, @Req() req: { chatExpires: number }): Observable<MessageEvent> {
    const subject = new Subject<MessageEvent>();
    const set = this.sse.get(id) ?? new Set();
    set.add(subject);
    this.sse.set(id, set);
    return subject.pipe(takeUntil(timer(Math.max(0, req.chatExpires - Date.now()))), finalize(() => {
      set.delete(subject);
      if (!set.size) this.sse.delete(id);
    }));
  }

  private emit(conversationId: string, payload: unknown) {
    for (const subject of this.sse.get(conversationId) ?? []) {
      subject.next({ data: payload } as MessageEvent);
    }
  }

  private toDto(m: { id: string; role: string; text: string; createdAt: Date }) {
    return { id: m.id, role: m.role, text: m.text, createdAt: m.createdAt.toISOString() };
  }
}

