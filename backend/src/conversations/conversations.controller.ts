import { greetingAudio, ringing, callLines, type Line, type Locale } from './voice';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Req, CanActivate, ExecutionContext, Injectable, UnauthorizedException, UseGuards } from '@nestjs/common';
import { OperatorGuard, Reviewer } from '../ops/operator.guard';
import { finalize, takeUntil, timer } from 'rxjs';
import { ServiceUnavailableException, BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Sse } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service';
import { TmsClientService } from '../tms/tms-client.service';
import { ShipmentsService } from '../shipments/shipments.service';
import type { PendingAction, StructuredOutcome } from '../agent/agent.types';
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

  private nextReviewAt = 0;

  @UseGuards(OperatorGuard)
  @Reviewer('exercise')
  @Post('reviewer-case')
  async reviewerCase() {
    if (Date.now() < this.nextReviewAt) throw new ServiceUnavailableException('Wait 20 seconds before creating another test case.');
    this.nextReviewAt = Date.now() + 20_000;
    // Only the courier can choose the AWB. Never grant reviewer rights to an existing order.
    const result = await this.tms.request({
      method: 'POST', path: '/v1/sandbox/ndr', singleAttempt: true,
      body: { reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'en', customer_name: 'Reviewer Test' },
    }).catch(() => null);
    const parsed = StartSchema.safeParse(result);
    if (!parsed.success || await this.shipments.byAwb(parsed.data.awb)) {
      throw new ServiceUnavailableException('Could not create a fresh sandbox order. Retry shortly.');
    }
    return this.open(parsed.data.awb, 'REVIEW');
  }

  /** Start (or resume) the conversation for an AWB. Used by the demo chat UI. */
  @UseGuards(OperatorGuard)
  @Post('start')
  async start(@Body() body: unknown) {
    const parsed = StartSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('Invalid body: { awb } expected');
    return this.open(parsed.data.awb, 'CHAT');
  }

  private async open(awb: string, source: 'CHAT' | 'REVIEW') {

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
      source,
      reasonCode: event.reason_code,
      ndrId: event.ndr_id,
    });
    if (source === 'REVIEW' && conversation.source !== 'REVIEW') {
      throw new ServiceUnavailableException('Order already claimed. Retry with another test case.');
    }
    this.emit(conversation.id, messages.map((m) => ({ text: m.text })));
    return {
      awb,
      chatToken: issueChat(conversation.id),
      conversationId: conversation.id,
      status: conversation.status,
      language: conversation.language,
      messages: messages.map((m) => this.toDto(m)),
    };
  }

  @UseGuards(OperatorGuard)
  @Reviewer('conversation')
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
      voice: await ringing(this.prisma, conv),
      conversationId: conv.id,
      status: conv.status,
      language: conv.language,
      ndrReason: conv.ndrReason,
      brand: conv.shipment.brandName,
      outcome: conv.outcome,
      messages: conv.messages.map((m) => this.toDto(m)),
    };
  }

  // Reviewers can advance the reminder clock only on untouched test shipments.
  @UseGuards(OperatorGuard)
  @Reviewer('conversation')
  @Post('conversations/:id/test-call')
  async testCall(@Param('id') id: string) {
    const conv = await this.prisma.conversation.findFirst({
      where: { id, source: 'REVIEW', status: 'AWAITING_CUSTOMER', reminderSentAt: null,
        takenOverBy: null, shipment: { optedOut: false, tmsStatus: 'NDR' },
        messages: { none: { role: 'CUSTOMER' } } }, include: { shipment: true },
    });
    if (process.env.VOICE_ENABLED === 'false' || !conv || !(await this.agent.sendReminder(conv))) {
      throw new BadRequestException('Use a fresh test shipment with reminders enabled.');
    }
    return { chatToken: issueChat(id) };
  }

  @UseGuards(ChatGuard)
  @Post('conversations/:id/call')
  async respondToCall(@Param('id') id: string, @Body() body: unknown) {
    const input = z.object({ action: z.enum(['answer', 'decline']) }).safeParse(body);
    const conv = await this.prisma.conversation.findUnique({ where: { id }, include: { shipment: true } });
    const call = conv && await ringing(this.prisma, conv);
    if (!conv || !call || !input.success) throw new BadRequestException('Call unavailable');
    const answered = input.data.action === 'answer';
    const result = await this.prisma.timelineEvent.createMany({ skipDuplicates: true, data: [{
      id: 'answer-' + id, conversationId: id, shipmentId: conv.shipmentId, actor: 'CUSTOMER', source: 'voice',
      metadata: { date: call.date, lang: call.lang },
      type: answered ? 'VOICE_ANSWERED' : 'VOICE_DECLINED',
      description: answered ? 'Customer answered the in-app call' : 'Customer declined the in-app call',
    }] });
    if (!result.count) throw new BadRequestException('Call already handled');
    return { answered, call: answered ? { ...call, lines: callLines(call.lang, call.date) } : null };
  }

  private async answeredCall(id: string) {
    const event = await this.prisma.timelineEvent.findFirst({
      where: { id: 'answer-' + id, type: 'VOICE_ANSWERED', createdAt: { gte: new Date(Date.now() - 5 * 60000) } },
    });
    const call = event?.metadata as { date: string; lang: Locale } | null;
    if (process.env.VOICE_ENABLED === 'false' || !call?.date || !call.lang) throw new BadRequestException('Call unavailable');
    return call;
  }

  @UseGuards(ChatGuard)
  @Post('conversations/:id/call/audio')
  async fallbackAudio(@Param('id') id: string, @Body() body: unknown) {
    const { lang, date } = await this.answeredCall(id);
    const input = z.object({ line: z.string().default('evening') }).safeParse(body ?? {});
    if (!input.success || !Object.hasOwn(callLines(lang, date), input.data.line)) throw new BadRequestException('Unknown prompt');
    const line = input.data.line as Line;
    const conv = await this.prisma.conversation.findUnique({ where: { id }, include: { shipment: true } });
    if (!conv || conv.takenOverBy || (conv.shipment.optedOut && line !== 'stopped')) throw new BadRequestException('Call ended');
    return { audio: await greetingAudio(lang, date, line) };
  }

  @UseGuards(ChatGuard)
  @Post('conversations/:id/call/choice')
  async callChoice(@Param('id') id: string, @Body() body: unknown) {
    const { date, lang } = await this.answeredCall(id);
    const input = z.object({
      action: z.enum(['propose', 'confirm', 'change']), slot: z.enum(['morning', 'afternoon', 'evening']),
    }).safeParse(body);
    if (!input.success) throw new BadRequestException('Invalid voice choice');
    const { action, slot } = input.data;
    const words = {
      en: { morning: 'morning', afternoon: 'afternoon', evening: 'evening', confirm: 'yes', change: 'no' },
      hi: { morning: 'सुबह', afternoon: 'दोपहर', evening: 'शाम', confirm: 'हाँ', change: 'नहीं' },
      ta: { morning: 'காலை', afternoon: 'மதியம்', evening: 'மாலை', confirm: 'ஆம்', change: 'இல்லை' },
    }[lang];
    const text = action === 'propose' ? date + ' ' + words[slot] : words[action];
    const messages = await this.agent.processCustomerMessage(id, text, 'voice', { date, slot, action });
    this.emit(id, messages.map(m => ({ text: m.text })));
    const conv = await this.prisma.conversation.findUniqueOrThrow({ where: { id } });
    const pending = (conv.stateData as { pendingAction?: PendingAction } | null)?.pendingAction;
    const outcome = conv.structuredOutcome as StructuredOutcome | null;
    if (messages.length) {
      if (action === 'propose' && conv.status === 'AWAITING_CONFIRMATION' &&
        pending?.type === 'REATTEMPT' && pending.date === date && pending.slot === slot) return { result: 'confirm' };
      if (action === 'confirm' && conv.status === 'RESOLVED' &&
        outcome?.action === 'reattempt' && outcome.date === date && outcome.slot === slot) return { result: 'booked' };
      if (action === 'change' && conv.status === 'COLLECTING_INFORMATION' && !pending) return { result: 'declined' };
    }
    return { result: 'uncertain' };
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

