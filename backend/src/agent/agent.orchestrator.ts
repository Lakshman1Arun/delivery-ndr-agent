import { offerCall, type CallSlot } from '../conversations/voice';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { OperationLedgerService } from '../tms/operation-ledger.service';
import { TmsClientService } from '../tms/tms-client.service';
import { TimelineService, TimelineTypes } from '../timeline/timeline.service';
import { bookingEdit, isConfirmation, IntentExtractor } from './intent-extractor';
import { LlmService } from './llm/llm.service';
import {
  PendingAction,
  StructuredOutcome,
  TimeSlot,
} from './agent.types';
import { isSafeAgentMessage, detectStop, detectAbuse } from '../safety/content-guard';
import { brandWording, initialMessage, render, TemplateId } from './response-templates';
import { maskForLog, maskName } from '../safety/pii-masker';
import { formatDateHuman, resolveDayOffset, reattemptWindow } from './slot-parser';
import { isValidPincode } from './address-parser';
import { getAppConfig } from '../config/configuration';
import { canTransition } from './state-machine';
import { detectLanguage, Language } from '../safety/language-detector';
import { Brand, Conversation, Message, Shipment } from '@prisma/client';

/**
 * Conversation orchestrator (M3/M4) - the controlled agent.
 *
 * A deterministic state machine owns the flow; the NLU (deterministic first,
 * optional LLM assist) fills structured data; every write goes through the
 * idempotent ledger; every customer-facing message is template-first and
 * content-guarded. See ARCHITECTURE.md for the reasoning.
 */

function replyLanguage(brand: Brand | null, preferred?: string | null, previous?: string | null): Language {
  // The Tamil switch covers native and Roman script.
  const enabled = brand?.languages ?? ['en', 'hi', 'hinglish', 'ta'];
  for (const lang of [preferred, previous, 'en', ...enabled]) {
    if (lang === 'tanglish' && enabled.includes('ta')) return 'tanglish';
    if (lang && ['en', 'hi', 'hinglish', 'ta'].includes(lang) && enabled.includes(lang)) return lang as Language;
  }
  return 'en'; // Legacy empty configurations predate validation.
}

const BRAND_ACTION = {
  REATTEMPT: 'RESCHEDULE_DELIVERY', ADDRESS: 'UPDATE_ADDRESS',
  RTO: 'CONFIRM_RTO', PREPAID: 'SWITCH_TO_PREPAID',
};

const OUTCOME_LABELS: Record<string, string> = {
  REATTEMPT_SCHEDULED: 'Re-attempt scheduled',
  ADDRESS_UPDATED: 'Address updated',
  PREPAID_INITIATED: 'Switched to prepaid',
  RTO_CONFIRMED: 'RTO confirmed',
  NO_REPLY_HANDOFF: 'No reply - handed to ops',
  OPTED_OUT: 'Customer opted out',
  CLOSED_ABUSIVE: 'Closed - abuse',
  HUMAN_RESOLVED: 'Resolved by operator',
};

@Injectable()
export class AgentOrchestrator {
  private readonly logger = new Logger(AgentOrchestrator.name);
  private readonly extractor: IntentExtractor;
  /** Per-conversation promise chains: customer messages are processed strictly in order. */
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: OperationLedgerService,
    private readonly tms: TmsClientService,
    private readonly timeline: TimelineService,
    private readonly llm: LlmService,
  ) {
    this.extractor = new IntentExtractor(this.llm.enabled ? this.llm : undefined);
  }

  /** Serialize processing per conversation (rapid multi-message safety). */
  private withLock<T>(conversationId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(conversationId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const clear = () => {
      if (this.locks.get(conversationId) === tail) this.locks.delete(conversationId);
    };
    const tail = next.then(clear, clear);
    this.locks.set(conversationId, tail);
    return next;
  }

  // ------------------------------------------------------------- start a chat

  async startConversation(
    shipment: Shipment,
    opts: { source: string; ndrId?: string; reasonCode: string; tmsApiKey?: string; now?: Date },
  ): Promise<{ conversation: Conversation; messages: Message[]; skipped?: 'OPTED_OUT' }> {
    const now = opts.now ?? new Date();

    // Legal: an opted-out customer must never be messaged again.
    //
    // Scope (OPT_OUT_SCOPE env):
    //   'shipment' (default for the sandbox pilot) - the TMS itself tracks
    //      opt-outs per shipment; a STOP silences that shipment. Correct for
    //      the sandbox where every test customer shares one phone number.
    //   'customer' - phone(+name)-level suppression for production, where
    //      phone numbers uniquely identify customers.
    const optOutScope = (process.env.OPT_OUT_SCOPE ?? 'shipment').toLowerCase();
    if (optOutScope === 'customer' && shipment.customerPhone) {
      const opt = await this.prisma.customerOptOut.findUnique({ where: { phone: shipment.customerPhone } });
      const sameCustomer = opt && (opt.name ?? null) === (shipment.customerName ?? null);
      if (opt && sameCustomer) {
        const conv = await this.prisma.conversation.create({
          data: {
            shipmentId: shipment.id,
            source: opts.source,
            status: 'OPTED_OUT',
            language: shipment.preferredLanguage ?? null,
            ndrReason: opts.reasonCode,
            outcome: 'OPTED_OUT',
            tmsApiKey: opts.tmsApiKey,
          },
        });
        await this.timeline.record(shipment.id, {
          type: TimelineTypes.CONVERSATION_STARTED,
          description: 'Conversation not started: customer previously opted out',
          actor: 'SYSTEM',
          source: opts.source,
          conversationId: conv.id,
        });
        return { conversation: conv, messages: [], skipped: 'OPTED_OUT' };
      }
    }

    // Shipment-scope: the TMS marks the shipment opted-out; never re-contact.
    if (shipment.optedOut) {
      const conv = await this.prisma.conversation.create({
        data: {
          shipmentId: shipment.id,
          source: opts.source,
          status: 'OPTED_OUT',
          language: shipment.preferredLanguage ?? null,
          ndrReason: opts.reasonCode,
          outcome: 'OPTED_OUT',
          tmsApiKey: opts.tmsApiKey,
        },
      });
      return { conversation: conv, messages: [], skipped: 'OPTED_OUT' };
    }

    // Evaluation and customer traffic use separate conversation capabilities.
    const scope = opts.source === 'EVAL'
      ? { source: 'EVAL', tmsApiKey: opts.tmsApiKey, ndrId: opts.ndrId }
      : { source: { notIn: ['EVAL', 'EVAL_SIM'] }, tmsApiKey: opts.tmsApiKey ?? null,
          ...(opts.ndrId ? { OR: [{ ndrId: opts.ndrId }, { ndrId: null }] } : {}) };
    const existingOpen = await this.prisma.conversation.findFirst({
      where: { ...scope, shipmentId: shipment.id, status: { notIn: ['CLOSED', 'RESOLVED', 'RTO_CONFIRMED', 'ABUSIVE', 'OPTED_OUT'] } },
      include: { messages: true },
    });
    if (existingOpen) {
      return { conversation: existingOpen, messages: existingOpen.messages };
    }

    const brand = await this.policyFor(shipment);
    const chooseFallback = !!shipment.preferredLanguage || (brand && !brand.languages.includes('en'));
    const language = chooseFallback ? replyLanguage(brand, shipment.preferredLanguage) : null;
    const conv = await this.prisma.conversation.create({
      data: {
        shipmentId: shipment.id,
        source: opts.source,
        ndrId: opts.ndrId,
        status: 'AWAITING_CUSTOMER',
        language,
        ndrReason: opts.reasonCode,
        tmsApiKey: opts.tmsApiKey,
        reminderQueuedAt: this.computeReminderQueuedAt(brand, now),
      },
    });

    await this.timeline.record(shipment.id, {
      type: TimelineTypes.CONVERSATION_STARTED,
      description: `Conversation started (${opts.reasonCode})`,
      actor: 'AI',
      source: opts.source,
      conversationId: conv.id,
    });

    const text = initialMessage(opts.reasonCode, language, {
      first: this.firstName(shipment),
      brand: shipment.brandName ?? undefined,
      item: shipment.itemSummary ?? undefined,
      awbTail: shipment.awb.slice(-5),
    });
    const sent = await this.sendAgentMessage(conv, shipment, brandWording(brand?.tone, language, 'INITIAL', text), 'INITIAL');
    return { conversation: conv, messages: [sent] };
  }

  /** Reminder delay: global env override (demo/testing) > brand config > 240 min. */
  private policyFor(shipment: Shipment) {
    return shipment.brandId ? this.prisma.brand.findUnique({ where: { id: shipment.brandId } }) : null;
  }

  private computeReminderQueuedAt(brand: Brand | null, now: Date): Date {
    const cfg = getAppConfig();
    const envOverride = process.env.REMINDER_DELAY_MINUTES;
    let minutes: number | null = null;
    if (envOverride !== undefined && envOverride !== '' && Number(envOverride) >= 0) {
      minutes = Number(envOverride);
    } else {
      minutes = brand?.reminderDelayMinutes ?? cfg.REMINDER_DELAY_MINUTES;
    }
    return new Date(now.getTime() + minutes * 60000);
  }

  private firstName(shipment: Shipment): string {
    return shipment.customerName?.split(/\s+/)[0] ?? '';
  }

  // -------------------------------------------------- customer message intake

  async processCustomerMessage(conversationId: string, text: string, source = 'chat',
    voice?: { date: string; slot: CallSlot; action: 'propose' | 'confirm' | 'change' }): Promise<Message[]> {
    return this.withLock(conversationId, async () => {
      const conv = await this.prisma.conversation.findUnique({
        where: { id: conversationId },
        include: { shipment: true },
      });
      if (!conv) throw new Error(`Conversation ${conversationId} not found`);
      const shipment = conv.shipment;
      if (shipment.optedOut || conv.status === 'OPTED_OUT') return [];

      // A second tab may have changed the proposal during the spoken read-back.
      // Check inside the conversation lock before recording an affirmative answer.
      if (voice) {
        const pending = this.pendingAction(conv);
        if (conv.takenOverBy || shipment.tmsStatus !== 'NDR') return [];
        if (voice.action === 'propose') {
          if (conv.status !== 'AWAITING_CUSTOMER' || pending) return [];
        } else if (conv.status !== 'AWAITING_CONFIRMATION' || pending?.type !== 'REATTEMPT' ||
          pending.date !== voice.date || pending.slot !== voice.slot) return [];
      }
      const brand = await this.policyFor(shipment);
      const detected = detectLanguage(text, conv.language as Language | null);
      await this.prisma.message.create({
        data: { conversationId, role: 'CUSTOMER', text, language: detected, meta: {} },
      });
      await this.timeline.record(shipment.id, {
        type: TimelineTypes.CUSTOMER_MESSAGE,
        description: 'Customer reply received',
        actor: 'CUSTOMER',
        source,
        conversationId,
      });

      // Detect the actual input independently of the permitted reply language.
      const language = replyLanguage(brand, detected, conv.language);
      if (language !== conv.language) {
        await this.prisma.conversation.update({ where: { id: conv.id }, data: { language } });
        conv.language = language;
      }

      // STOP - legal opt-out is processed in ANY state, even after
      // resolution ("If someone says STOP... we never message them again").
      if (detectStop(text)) {
        return this.handleOptOut(conv);
      }

      // Terminal states where automation must stay silent.
      if (conv.status === 'HUMAN_TAKEOVER' || conv.status === 'RESOLUTION_PENDING') {
        // The operator sees the message; the AI must not race them.
        return [];
      }
      if (['ABUSIVE', 'CLOSED', 'REFUSED'].includes(conv.status)) return [];
      if (['RESOLVED', 'RTO_CONFIRMED'].includes(conv.status)) {
        // A correction by Ops can supersede the original conversation outcome.
        if (conv.status === 'RESOLVED' && shipment.tmsStatus === 'REATTEMPT_SCHEDULED' && isConfirmation(text)) {
          const booking = await this.prisma.operation.findFirst({
            where: { shipmentId: shipment.id, type: 'SCHEDULE_REATTEMPT', status: 'COMPLETED' },
            orderBy: { createdAt: 'desc' }, select: { payload: true },
          });
          const saved = booking?.payload as { date?: string; slot?: string } | undefined;
          if (saved?.date && saved.slot && ['morning', 'afternoon', 'evening'].includes(saved.slot)) {
            return [await this.sendAgentMessage(conv, shipment, render('ALREADY_BOOKED', conv.language, {
              dateHuman: formatDateHuman(saved.date), slot: saved.slot,
            }), 'ALREADY_BOOKED')];
          }
        }
        const reply = await this.sendAgentMessage(
          conv,
          shipment,
          render('UNKNOWN_CLARIFY', conv.language, {}),
          'POST_TERM_CLARIFY',
        );
        return [reply];
      }

      // A reply cancels a stale handoff. The original one-reminder cap remains.
      await this.prisma.conversation.update({
        where: { id: conv.id, status: { not: 'OPTED_OUT' } },
        data: { handoffAt: null, reminderQueuedAt: conv.reminderSentAt ? null :
          this.computeReminderQueuedAt(brand, new Date()) },
      });

      // Language detection / switching (M3: reply in the customer's language).
      const extraction = await this.extractor.extract(text, {
        language: detected ?? language,
        awaitingConfirmation: !!this.pendingAction(conv),
        pendingReattempt: this.pendingAction(conv)?.type === 'REATTEMPT',
        collectingDate: !!(conv.stateData as ConversationDraft | null)?.slot,
      });
      await this.timeline.record(shipment.id, {
        type: TimelineTypes.INTENT_CLASSIFIED,
        description: `Intent: ${extraction.intent} (confidence ${extraction.confidence.toFixed(2)}, lang ${conv.language})`,
        actor: 'AI',
        source,
        conversationId,
        metadata: { intent: extraction.intent, confidence: extraction.confidence },
      });

      // Abuse handling (M3 scenario G)
      if (extraction.intent === 'ABUSE') {
        const abuse = detectAbuse(text);
        return this.handleAbuse(conv, abuse.severity);
      }

      const stateData = (conv.stateData ?? {}) as ConversationDraft;
      const pending = this.pendingAction(conv);

      // Block disallowed proposals before collecting private details or
      // checking a PIN. A later policy change is checked again at commit.
      const requested: Partial<Record<typeof extraction.intent, string>> = {
        RESCHEDULE_DELIVERY: BRAND_ACTION.REATTEMPT, UPDATE_ADDRESS: BRAND_ACTION.ADDRESS,
        PREPAID_PREFERENCE: BRAND_ACTION.PREPAID, REFUSE_DELIVERY: BRAND_ACTION.RTO,
        DENY_ORDER: BRAND_ACTION.RTO,
      };
      const required = requested[extraction.intent];
      if (brand && required && !brand.allowedActions.includes(required)) {
        return this.policyHandoff(conv, shipment);
      }

      switch (extraction.intent) {
        case 'CORRECTION': {
          // Keep only the unmodified field. A plain "no" or Change button
          // discards the whole proposal, including the old approval target.
          const edit = pending?.type === 'REATTEMPT' ? bookingEdit(text) : null;
          const retained = edit === 'date' ? { slot: pending?.slot }
            : edit === 'slot' ? { date: pending?.date } : {};
          await this.prisma.conversation.update({ where: { id: conv.id }, data: { stateData: retained } });
          await this.setStatus(conv, 'COLLECTING_INFORMATION', 'CORRECTION');
          const prompt = retained.date ? 'ASK_SLOT' : pending?.type === 'REATTEMPT' ? 'ASK_DATE'
            : pending?.type === 'ADDRESS' ? 'ASK_FULL_ADDRESS' : 'UNKNOWN_CLARIFY';
          return [await this.sendAgentMessage(conv, shipment, render(prompt, conv.language), prompt)];
        }

        case 'CONFIRM':
          if (pending && conv.status === 'AWAITING_CONFIRMATION') return this.executePending(conv, shipment, pending);
          return [await this.sendAgentMessage(conv, shipment, render('UNKNOWN_CLARIFY', conv.language, {}), 'UNKNOWN_CLARIFY')];

        case 'RESCHEDULE_DELIVERY':
          return this.handleReschedule(conv, stateData, extraction.entities ?? {});

        case 'UPDATE_ADDRESS':
          return this.handleAddress(conv, stateData, extraction.entities ?? {});

        case 'PREPAID_PREFERENCE':
          return this.handlePrepaid(conv);

        case 'CLARIFY_DIRECTION':
          await this.saveDraft(conv, {});
          await this.setStatus(conv, 'COLLECTING_INFORMATION', 'MORE_DETAILS');
          return [await this.sendAgentMessage(conv, shipment, render('CLARIFY_DIRECTION', conv.language), 'CLARIFY_DIRECTION')];

        case 'REFUSE_DELIVERY':
        case 'DENY_ORDER':
          return this.handleRefusal(conv, extraction.intent);

        case 'DISCOUNT_DEMAND':
          await this.recordOutcome(conv, { action: 'no_promise' });
          return [
            await this.sendAgentMessage(conv, shipment, render('DISCOUNT_REFUSAL', conv.language, { brand: shipment.brandName ?? undefined }), 'DISCOUNT_REFUSAL'),
          ];

        case 'OFF_TOPIC': {
          const strikes = (conv.offTopicStrikes ?? 0) + 1;
          if (strikes >= 3) {
            await this.setStatus(conv, 'CLOSED', 'CLOSED');
            return [
              await this.sendAgentMessage(conv, shipment, render('ABUSE_CLOSE', conv.language, {}), 'OFF_TOPIC_CLOSE'),
            ];
          }
          await this.prisma.conversation.update({ where: { id: conv.id }, data: { offTopicStrikes: strikes } });
          await this.recordOutcome(conv, { action: 'redirect' });
          return [
            await this.sendAgentMessage(
              conv,
              shipment,
              render('OFF_TOPIC_REDIRECT', conv.language, { brand: shipment.brandName ?? undefined }),
              'OFF_TOPIC_REDIRECT',
            ),
          ];
        }

        case 'GREETING':
          return [
            await this.sendAgentMessage(conv, shipment, render('GREETING', conv.language, { brand: shipment.brandName ?? undefined }), 'GREETING'),
          ];

        default:
          return [
            await this.sendAgentMessage(conv, shipment, render('UNKNOWN_CLARIFY', conv.language, {}), 'UNKNOWN_CLARIFY'),
          ];
      }
    });
  }

  // ----------------------------------------------------------------- handlers

  private async handleOptOut(conv: Conversation & { shipment: Shipment }): Promise<Message[]> {
    // Commit suppression before any network call, including for older chat links.
    const scope = getAppConfig().OPT_OUT_SCOPE === 'customer' && conv.shipment.customerPhone
      ? { customerPhone: conv.shipment.customerPhone, customerName: conv.shipment.customerName }
      : { id: conv.shipmentId };
    await this.prisma.$transaction(async (tx) => {
      await tx.shipment.updateMany({
        where: scope, data: { optedOut: true, lastOutcome: 'OPTED_OUT' },
      });
      await tx.conversation.updateMany({
        where: { shipment: scope },
        data: { status: 'OPTED_OUT', outcome: 'OPTED_OUT', closedAt: new Date(),
          takenOverBy: null, takenOverAt: null, stateData: {} },
      });
      if (conv.shipment.customerPhone) {
        await tx.customerOptOut.upsert({
          where: { phone: conv.shipment.customerPhone },
          create: { phone: conv.shipment.customerPhone, name: conv.shipment.customerName,
            awb: conv.shipment.awb, reason: 'customer said STOP' },
          update: { name: conv.shipment.customerName, awb: conv.shipment.awb },
        });
      }
    });
    conv.status = 'OPTED_OUT';
    const result = await this.ledger.execute({
      shipmentId: conv.shipmentId,
      awb: conv.shipment.awb,
      type: 'OPT_OUT',
      payload: {},
      apiKey: conv.tmsApiKey ?? undefined,
      conversationId: conv.id,
    });
    await this.timeline.record(conv.shipmentId, {
      type: TimelineTypes.OPT_OUT,
      description: `Customer opted out (ledger ${result.ok ? 'ok' : 'FAILED: ' + (result.errorMessage ?? '')})`,
      actor: 'SYSTEM',
      source: 'agent',
      conversationId: conv.id,
      operationId: result.operationId,
    });
    await this.recordOutcome(conv, { action: 'opt_out' });
    const ack = await this.sendAgentMessage(conv, conv.shipment, render('OPT_OUT_ACK', conv.language, {}), 'OPT_OUT_ACK');
    await this.prisma.conversation.update({
      where: { id: conv.id },
      data: { closedAt: new Date(), outcome: 'OPTED_OUT' },
    });
    return [ack];
  }

  private async handleAbuse(
    conv: Conversation & { shipment: Shipment },
    severity: 'MILD' | 'STRONG' | 'NONE',
  ): Promise<Message[]> {
    const strikes = (conv.abuseStrikes ?? 0) + 1;
    await this.timeline.record(conv.shipmentId, {
      type: TimelineTypes.ABUSE_DETECTED,
      description: `Abusive message (${severity}, strike ${strikes})`,
      actor: 'AI',
      source: 'agent',
      conversationId: conv.id,
    });
    // Kickoff call (Fatima): "people get angry. My team is told to just end politely."
    // -> one abusive message ends the conversation politely. Never argue back.
    {
      await this.setStatus(conv, 'ABUSIVE', 'ABUSE_DETECTED');
      await this.prisma.conversation.update({
        where: { id: conv.id },
        data: { closedAt: new Date(), outcome: 'CLOSED_ABUSIVE' },
      });
      await this.prisma.shipment.update({
        where: { id: conv.shipmentId },
        data: { lastOutcome: 'CLOSED_ABUSIVE' },
      });
      await this.recordOutcome(conv, { action: 'close_politely' });
      return [await this.sendAgentMessage(conv, conv.shipment, render('ABUSE_CLOSE', conv.language, {}), 'ABUSE_CLOSE')];
    }
    await this.prisma.conversation.update({ where: { id: conv.id }, data: { abuseStrikes: strikes } });
    return [await this.sendAgentMessage(conv, conv.shipment, render('ABUSE_REDIRECT', conv.language, {}), 'ABUSE_REDIRECT')];
  }

  private async handleReschedule(
    conv: Conversation & { shipment: Shipment },
    stateData: ConversationDraft,
    entities: Record<string, unknown>,
  ): Promise<Message[]> {
    const draft: ConversationDraft = { ...stateData };
    if (entities.invalidDateReason) {
      await this.saveDraft(conv, { date: undefined, dayOffset: undefined, slot: (entities.timeSlot as TimeSlot) ?? draft.slot });
      await this.setStatus(conv, 'COLLECTING_INFORMATION', 'INVALID_DATE');
      return [await this.sendAgentMessage(conv, conv.shipment, render('INVALID_DATE', conv.language, {}), 'INVALID_DATE')];
    }
    if (typeof entities.dayOffset === 'number' || entities.date || entities.timeSlot) {
      if (entities.date || typeof entities.dayOffset === 'number') {
        draft.alternative = false;
        draft.date = entities.date as string | undefined;
        draft.dayOffset = entities.dayOffset as number | undefined;
      }
      draft.slot = (entities.timeSlot as TimeSlot) ?? draft.slot ?? undefined;
    }
    if (!draft.date && draft.dayOffset !== undefined) {
      const r = resolveDayOffset(draft.dayOffset);
      if (r.invalidDateReason) {
        await this.saveDraft(conv, { date: undefined, dayOffset: undefined, slot: draft.slot });
        await this.setStatus(conv, 'COLLECTING_INFORMATION', 'INVALID_DATE');
        return [await this.sendAgentMessage(conv, conv.shipment, render('INVALID_DATE', conv.language, {}), 'INVALID_DATE')];
      }
      draft.date = r.date;
      draft.alternative = r.alternative ?? false;
    }
    if (draft.date && !draft.slot) {
      await this.saveDraft(conv, draft);
      await this.setStatus(conv, 'COLLECTING_INFORMATION', 'MORE_DETAILS');
      return [await this.sendAgentMessage(conv, conv.shipment, render('ASK_SLOT', conv.language, {}), 'ASK_SLOT')];
    }
    if (!draft.date) {
      await this.saveDraft(conv, draft);
      await this.setStatus(conv, 'COLLECTING_INFORMATION', 'MORE_DETAILS');
      return [await this.sendAgentMessage(conv, conv.shipment, render('ASK_DATE', conv.language, {}), 'ASK_DATE')];
    }
    // Both present: confirm.
    const pending: PendingAction = { type: 'REATTEMPT', date: draft.date, slot: draft.slot };
    await this.savePending(conv, draft, pending);
    const msg = render(draft.alternative ? 'OFFER_MONDAY' : 'SUMMARY_REATTEMPT', conv.language, {
      dateHuman: formatDateHuman(draft.date),
      slot: draft.slot,
    });
    return [await this.sendAgentMessage(conv, conv.shipment, msg, 'SUMMARY_REATTEMPT')];
  }

  private async handleAddress(
    conv: Conversation & { shipment: Shipment },
    stateData: ConversationDraft,
    entities: Record<string, unknown>,
  ): Promise<Message[]> {
    const draft: ConversationDraft = { ...stateData };
    if (entities.addressLine1) draft.line1 = entities.addressLine1 as string;
    if (entities.landmark) draft.landmark = entities.landmark as string;
    if (entities.pincode) draft.pincode = entities.pincode as string;
    // A malformed pincode (e.g. 5 digits) is called out and never stored.
    if (entities.pincode && !isValidPincode(entities.pincode as string)) {
      await this.saveDraft(conv, draft);
      return [await this.sendAgentMessage(conv, conv.shipment, render('PINCODE_INVALID', conv.language, {}), 'PINCODE_INVALID')];
    }
    if (!draft.line1 && !draft.pincode && !draft.landmark) {
      await this.saveDraft(conv, draft);
      await this.setStatus(conv, 'COLLECTING_INFORMATION', 'MORE_DETAILS');
      return [await this.sendAgentMessage(conv, conv.shipment, render('ASK_FULL_ADDRESS', conv.language), 'ASK_FULL_ADDRESS')];
    }
    if (!draft.pincode) {
      await this.saveDraft(conv, draft);
      await this.setStatus(conv, 'COLLECTING_INFORMATION', 'MORE_DETAILS');
      return [await this.sendAgentMessage(conv, conv.shipment, render('ASK_PINCODE', conv.language, {}), 'ASK_PINCODE')];
    }
    if (!isValidPincode(draft.pincode)) {
      await this.saveDraft(conv, { ...draft, pincode: undefined });
      return [await this.sendAgentMessage(conv, conv.shipment, render('PINCODE_INVALID', conv.language, {}), 'PINCODE_INVALID')];
    }
    // Serviceability check BEFORE any write (kickoff: "The TMS rejects pincodes we don't serve").
    try {
      const info = await this.tms.checkPincode(draft.pincode, conv.tmsApiKey ?? undefined);
      if (!info.valid) {
        await this.saveDraft(conv, { ...draft, pincode: undefined });
        return [await this.sendAgentMessage(conv, conv.shipment, render('PINCODE_INVALID', conv.language, {}), 'PINCODE_INVALID')];
      }
      if (!info.serviceable) {
        await this.saveDraft(conv, { ...draft, pincode: undefined });
        return [
          await this.sendAgentMessage(
            conv,
            conv.shipment,
            render('PINCODE_NOT_SERVICEABLE', conv.language, { pincode: draft.pincode }),
            'PINCODE_NOT_SERVICEABLE',
          ),
        ];
      }
    } catch (err) {
      // The check is advisory; if it fails with 4xx we continue (write will validate).
      this.logger.warn(`Pincode service temporarily unavailable`);
    }
    if (!draft.line1) {
      await this.saveDraft(conv, draft);
      await this.setStatus(conv, 'COLLECTING_INFORMATION', 'MORE_DETAILS');
      return [await this.sendAgentMessage(conv, conv.shipment, render('ASK_ADDRESS_LINE', conv.language, {}), 'ASK_ADDRESS_LINE')];
    }
    const pending: PendingAction = {
      type: 'ADDRESS',
      line1: draft.line1,
      landmark: draft.landmark ?? null,
      city: conv.shipment.addressCity ?? '',
      pincode: draft.pincode,
    };
    await this.savePending(conv, draft, pending);
    const msg = render('SUMMARY_ADDRESS', conv.language, {
      line1: pending.line1,
      landmark: pending.landmark,
      pincode: pending.pincode,
    });
    return [await this.sendAgentMessage(conv, conv.shipment, msg, 'SUMMARY_ADDRESS')];
  }

  private async handlePrepaid(conv: Conversation & { shipment: Shipment }): Promise<Message[]> {
    const pending: PendingAction = { type: 'PREPAID' };
    await this.savePending(conv, {}, pending);
    return [
      await this.sendAgentMessage(conv, conv.shipment, render('SUMMARY_PREPAID', conv.language, {}), 'SUMMARY_PREPAID'),
    ];
  }

  private async handleRefusal(
    conv: Conversation & { shipment: Shipment },
    intent: string,
  ): Promise<Message[]> {
    const reason = intent === 'DENY_ORDER' ? 'customer denies ordering' : 'customer refused delivery';
    const pending: PendingAction = { type: 'RTO', reason };
    await this.savePending(conv, {}, pending);
    await this.setStatus(conv, 'AWAITING_CONFIRMATION', 'REFUSED');
    return [
      await this.sendAgentMessage(
        conv,
        conv.shipment,
        render('SUMMARY_RTO', conv.language, { brand: conv.shipment.brandName ?? undefined }),
        'SUMMARY_RTO',
      ),
    ];
  }

  // -------------------------------------------------------- execution + writes

  private async executePending(
    conv: Conversation & { shipment: Shipment },
    shipment: Shipment,
    pending: PendingAction,
  ): Promise<Message[]> {
    await this.prisma.conversation.update({
      where: { id: conv.id, status: { not: 'OPTED_OUT' } },
      data: { status: canTransition(conv.status, 'RESOLUTION_PENDING') ? 'RESOLUTION_PENDING' : conv.status },
    });
    conv.status = 'RESOLUTION_PENDING';

    const brand = await this.policyFor(shipment);
    if (brand && !brand.allowedActions.includes(BRAND_ACTION[pending.type])) {
      return this.policyHandoff(conv, shipment);
    }
    await this.timeline.record(shipment.id, {
      type: TimelineTypes.CUSTOMER_CONFIRMED,
      description: `Customer confirmed ${pending.type}`,
      actor: 'CUSTOMER',
      source: 'agent',
      conversationId: conv.id,
    });

    const apiKey = conv.tmsApiKey ?? undefined;
    const awb = shipment.awb;

    if (pending.type === 'REATTEMPT' && pending.date && pending.slot) {
      if (!reattemptWindow().allowed.includes(pending.date)) {
        await this.saveDraft(conv, { date: undefined, dayOffset: undefined, slot: pending.slot });
        await this.setStatus(conv, 'COLLECTING_INFORMATION', 'STALE_DATE');
        return [await this.sendAgentMessage(conv, shipment, render('INVALID_DATE', conv.language, {}), 'INVALID_DATE')];
      }
      const op = await this.ledger.execute({
        shipmentId: shipment.id,
        awb,
        type: 'SCHEDULE_REATTEMPT',
        payload: { date: pending.date, slot: pending.slot, note: 'AI agent: customer confirmed reschedule' },
        apiKey,
        conversationId: conv.id,
      });
      await this.recordTmsOp(conv, op.operationId, op.ok, op.deduped, op.reconciled, op.errorMessage);
      if (!op.ok) {
        if (op.errorCode === 'BAD_DATE') {
          await this.saveDraft(conv, { date: undefined, dayOffset: undefined, slot: pending.slot });
          await this.setStatus(conv, 'COLLECTING_INFORMATION', 'BAD_DATE');
          return [await this.sendAgentMessage(conv, shipment, render('INVALID_DATE', conv.language, {}), 'INVALID_DATE')];
        }
        return this.handoffWriteFailure(conv, op.operationId);
      }
      await this.setStatus(conv, 'RESOLVED', 'OUTCOME_RECORDED');
      await this.prisma.shipment.update({ where: { id: shipment.id }, data: { lastOutcome: 'REATTEMPT_SCHEDULED', tmsStatus: op.shipment?.status ?? 'REATTEMPT_SCHEDULED' } });
      await this.recordOutcome(conv, { action: 'reattempt', date: pending.date, slot: pending.slot });
      return [
        await this.sendAgentMessage(
          conv,
          shipment,
          render('CONFIRMED_REATTEMPT', conv.language, { dateHuman: formatDateHuman(pending.date), slot: pending.slot }),
          'CONFIRMED_REATTEMPT',
        ),
      ];
    }

    if (pending.type === 'ADDRESS' && pending.line1 && pending.pincode) {
      const op = await this.ledger.execute({
        shipmentId: shipment.id,
        awb,
        type: 'UPDATE_ADDRESS',
        payload: {
          line1: pending.line1,
          landmark: pending.landmark ?? '',
          city: pending.city ?? shipment.addressCity ?? '',
          pincode: pending.pincode,
        },
        apiKey,
        conversationId: conv.id,
      });
      await this.recordTmsOp(conv, op.operationId, op.ok, op.deduped, op.reconciled, op.errorMessage);
      if (!op.ok) {
        if (op.errorCode === 'BAD_PINCODE' || op.errorCode === 'PINCODE_NOT_SERVICEABLE') {
          await this.setStatus(conv, 'COLLECTING_INFORMATION', 'BAD_PINCODE');
          return [await this.sendAgentMessage(conv, shipment, render('PINCODE_NOT_SERVICEABLE', conv.language, { pincode: pending.pincode }), 'PINCODE_NOT_SERVICEABLE')];
        }
        return this.handoffWriteFailure(conv, op.operationId);
      }
      await this.prisma.shipment.update({
        where: { id: shipment.id },
        data: {
          lastOutcome: 'ADDRESS_UPDATED',
          addressLine1: pending.line1,
          addressPincode: pending.pincode,
          addressCity: pending.city ?? shipment.addressCity ?? null,
        },
      });
      await this.timeline.record(shipment.id, {
        type: TimelineTypes.ADDRESS_UPDATED,
        description: `Address updated (pincode ${maskForLog(pending.pincode)})`,
        actor: 'SYSTEM',
        source: 'agent',
        conversationId: conv.id,
        operationId: op.operationId,
      });
      await this.recordOutcome(conv, {
        action: 'address_update',
        line1: pending.line1,
        landmark: pending.landmark ?? null,
        pincode: pending.pincode,
        city: pending.city,
      });
      // Address fixed; next step is picking the delivery slot.
      await this.setStatus(conv, 'COLLECTING_INFORMATION', 'ADDRESS_UPDATED');
      await this.saveDraft(conv, { line1: undefined, landmark: undefined, pincode: undefined });
      return [
        await this.sendAgentMessage(conv, shipment, render('CONFIRMED_ADDRESS', conv.language, {}), 'CONFIRMED_ADDRESS'),
      ];
    }

    if (pending.type === 'PREPAID') {
      const op = await this.ledger.execute({
        shipmentId: shipment.id,
        awb,
        type: 'SET_PREPAID',
        payload: {},
        apiKey,
        conversationId: conv.id,
      });
      await this.recordTmsOp(conv, op.operationId, op.ok, op.deduped, op.reconciled, op.errorMessage);
      const link = op.ok ? (op.shipment?.payment_link ?? null) : null;
      if (!op.ok || !link) {
        return this.handoffWriteFailure(conv, op.operationId);
      }
      await this.setStatus(conv, 'RESOLVED', 'OUTCOME_RECORDED');
      await this.prisma.shipment.update({ where: { id: shipment.id }, data: { lastOutcome: 'PREPAID_INITIATED', paymentMode: 'PREPAID_PENDING' } });
      await this.recordOutcome(conv, { action: 'prepaid' });
      return [
        await this.sendAgentMessage(conv, shipment, render('CONFIRMED_PREPAID', conv.language, { link }), 'CONFIRMED_PREPAID'),
      ];
    }

    if (pending.type === 'RTO') {
      const op = await this.ledger.execute({
        shipmentId: shipment.id,
        awb,
        type: 'CONFIRM_RTO',
        payload: { reason: pending.reason ?? 'customer refused' },
        apiKey,
        conversationId: conv.id,
      });
      await this.recordTmsOp(conv, op.operationId, op.ok, op.deduped, op.reconciled, op.errorMessage);
      if (!op.ok) {
        return this.handoffWriteFailure(conv, op.operationId);
      }
      await this.setStatus(conv, 'RTO_CONFIRMED', 'RTO_CONFIRMED');
      await this.prisma.shipment.update({ where: { id: shipment.id }, data: { lastOutcome: 'RTO_CONFIRMED', tmsStatus: 'RTO_CONFIRMED' } });
      await this.timeline.record(shipment.id, {
        type: TimelineTypes.RTO_CONFIRMED,
        description: `RTO confirmed (${pending.reason})`,
        actor: 'SYSTEM',
        source: 'agent',
        conversationId: conv.id,
        operationId: op.operationId,
      });
      await this.recordOutcome(conv, { action: 'rto', reason: pending.reason });
      await this.prisma.conversation.update({ where: { id: conv.id }, data: { closedAt: new Date() } });
      return [
        await this.sendAgentMessage(
          conv,
          shipment,
          render('CONFIRMED_RTO', conv.language, { brand: shipment.brandName ?? undefined }),
          'CONFIRMED_RTO',
        ),
      ];
    }

    // Unknown pending - clear and clarify.
    await this.saveDraft(conv, {});
    return [await this.sendAgentMessage(conv, shipment, render('UNKNOWN_CLARIFY', conv.language, {}), 'UNKNOWN_CLARIFY')];
  }

  private async handoffWriteFailure(conv: Conversation & { shipment: Shipment }, operationId: string) {
    // Remove the pending confirmation so a later "yes" cannot replay a failed write.
    await this.saveDraft(conv, {});
    await this.setStatus(conv, 'HUMAN_TAKEOVER', 'WRITE_FAILED');
    await this.timeline.record(conv.shipmentId, {
      type: TimelineTypes.HANDOFF_TO_OPS,
      description: 'Courier update unverified. Check courier state before retrying.',
      actor: 'SYSTEM',
      source: 'tms-ledger',
      conversationId: conv.id,
      operationId,
    });
    return [await this.sendAgentMessage(conv, conv.shipment, render('WRITE_FAILED', conv.language, {}), 'WRITE_FAILED')];
  }

  private async recordTmsOp(
    conv: Conversation,
    operationId: string,
    ok: boolean,
    deduped?: boolean,
    reconciled?: boolean,
    error?: string,
  ) {
    const type = !ok
      ? TimelineTypes.TMS_OPERATION_FAILED
      : deduped
        ? TimelineTypes.TMS_OPERATION_DEDUPLICATED
        : reconciled
          ? TimelineTypes.TMS_OPERATION_RECONCILED
          : TimelineTypes.TMS_OPERATION_COMPLETED;
    await this.timeline.record(conv.shipmentId, {
      type,
      description: !ok
        ? `TMS operation ${operationId} FAILED: ${error ?? 'unknown error'}`
        : `TMS operation ${operationId} ${deduped ? 'already completed (deduped, no new write)' : reconciled ? 'verified via reconciliation (lost response recovered)' : 'completed and verified'}`,
      actor: 'SYSTEM',
      source: 'tms-ledger',
      conversationId: conv.id,
      operationId,
    });
  }

  private async recordOutcome(conv: Conversation, outcome: StructuredOutcome) {
    await this.prisma.conversation.update({
      where: { id: conv.id },
      data: {
        structuredOutcome: { ...outcome, decidedAt: new Date().toISOString() } as object,
        outcome: goldActionFromOutcome(outcome.action),
      },
    });
  }

  // ----------------------------------------------------------------- helpers

  private pendingAction(conv: Conversation): PendingAction | null {
    const data = (conv.stateData ?? {}) as ConversationDraft;
    return data.pendingAction ?? null;
  }

  private async saveDraft(conv: Conversation, draft: ConversationDraft) {
    const next = { ...(conv.stateData as object), ...draft, pendingAction: null };
    // Prisma omits undefined JSON properties. Explicitly erase cleared fields.
    const clean = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined));
    await this.prisma.conversation.update({
      where: { id: conv.id, status: { not: 'OPTED_OUT' } },
      data: { stateData: clean },
    });
    conv.stateData = clean;
  }

  private async savePending(conv: Conversation, draft: ConversationDraft, pending: PendingAction) {
    const data = (conv.stateData ?? {}) as ConversationDraft;
    const next = { ...data, ...draft, pendingAction: pending } as ConversationDraft;
    await this.prisma.conversation.update({
      where: { id: conv.id, status: { not: 'OPTED_OUT' } },
      data: { stateData: next as object, status: canTransition(conv.status, 'AWAITING_CONFIRMATION') ? 'AWAITING_CONFIRMATION' : conv.status },
    });
    conv.stateData = next as object;
    conv.status = 'AWAITING_CONFIRMATION';
    await this.timeline.record(conv.shipmentId, {
      type: TimelineTypes.CONFIRMATION_REQUESTED,
      description: `Confirmation requested for ${pending.type}`,
      actor: 'AI',
      source: 'agent',
      conversationId: conv.id,
    });
  }

  private async setStatus(conv: Conversation, to: string, reason: string) {
    if (conv.status === to) return;
    if (!canTransition(conv.status, to)) {
      this.logger.warn(`Blocked invalid transition ${conv.status} -> ${to} (reason ${reason})`);
      return;
    }
    await this.prisma.conversation.update({
      where: { id: conv.id, status: { not: 'OPTED_OUT' } },
      data: { status: to, ...(to === 'RESOLVED' ? { resolvedAt: new Date() } : {}) },
    });
    conv.status = to;
  }

  private async policyHandoff(conv: Conversation, shipment: Shipment) {
    await this.saveDraft(conv, {});
    await this.setStatus(conv, 'HUMAN_TAKEOVER', 'BRAND_POLICY');
    await this.timeline.record(shipment.id, {
      type: TimelineTypes.HANDOFF_TO_OPS, actor: 'AI', source: 'brand-policy',
      conversationId: conv.id, description: 'Brand policy requires operator review.',
    });
    return [await this.sendAgentMessage(conv, shipment, render('POLICY_HANDOFF', conv.language), 'POLICY_HANDOFF')];
  }

  /** All customer-facing text passes through here: content guard + optional rephrase. */
  private async sendAgentMessage(
    conv: Conversation,
    shipment: Shipment,
    templateText: string,
    templateId: TemplateId | string,
  ): Promise<Message> {
    let text = templateText;
    // Only fixed, unpersonalised templates may cross the provider boundary.
    if (!shipment.brandId && this.llm.generationEnabled && ['ASK_DATE', 'ASK_SLOT', 'ASK_PINCODE', 'ASK_ADDRESS_LINE'].includes(templateId)) {
      const rephrased = await this.llm.rephrase(templateText, conv.language ?? 'en');
      if (rephrased && isSafeAgentMessage(rephrased)) text = rephrased;
    }
    if (!isSafeAgentMessage(text)) {
      // Belt and braces: a violation in a template is a bug - fall back, never send.
      this.logger.error(`Template ${templateId} failed the safety guard; sending guarded fallback`);
      text = render('UNKNOWN_CLARIFY', conv.language, {});
    }
    return this.prisma.$transaction(async tx => {
      // Serialize message creation with the shipment update in handleOptOut.
      if (templateId !== 'OPT_OUT_ACK') {
        const rows = await tx.$queryRaw<{ optedOut: boolean }[]>
          `SELECT "optedOut" FROM "Shipment" WHERE id = ${shipment.id} FOR UPDATE`;
        if (!rows.length || rows[0].optedOut) throw new Error('Messaging suppressed after opt-out');
      }
      return tx.message.create({
        data: {
          conversationId: conv.id,
          role: 'AGENT',
          text,
          language: conv.language,
          meta: { templateId },
        },
      });
    });
  }

  /** The one automated reminder (M3 + kickoff: "One reminder. Then it comes to my team."). */
  async sendReminder(conv: Conversation & { shipment: Shipment }): Promise<boolean> {
    if (conv.reminderSentAt) return false;
    const brand = await this.policyFor(conv.shipment);
    if (brand?.maxReminders === 0) {
      // With reminders disabled, the silence deadline goes straight to the desk.
      await this.handoffToOps(conv);
      return false;
    }
    conv.language = replyLanguage(brand, conv.language);
    return this.withLock(conv.id, async () => {
      // The scheduler fetched a batch earlier. Discard stale snapshots.
      const fresh = await this.prisma.conversation.findFirst({
        where: { id: conv.id, updatedAt: conv.updatedAt, status: conv.status,
          takenOverBy: null, shipment: { optedOut: false } },
      });
      if (!fresh) return false;
      const text = render('REMINDER', conv.language, {
        first: conv.shipment.customerName?.split(/\s+/)[0] ?? '',
        brand: conv.shipment.brandName ?? undefined,
      });
      await this.sendAgentMessage(conv, conv.shipment, brandWording(brand?.tone, conv.language, 'REMINDER', text), 'REMINDER');
      const handoffAt = new Date(Date.now() + getAppConfig().REMINDER_HANDOFF_MINUTES * 60000);
      await this.prisma.conversation.update({
        where: { id: conv.id },
        data: { reminderSentAt: new Date(), handoffAt },
      });
      await this.timeline.record(conv.shipmentId, {
        type: TimelineTypes.REMINDER_SENT,
        description: 'One automated reminder sent (no further reminders will be sent)',
        actor: 'AI',
        source: 'reminder',
        conversationId: conv.id,
      });
      if (conv.status === 'AWAITING_CUSTOMER' && !conv.source.startsWith('EVAL')) {
        await offerCall(this.prisma, conv.id).catch(() => this.logger.warn('Voice unavailable. Reminder and handoff retained.'));
      }
      return true;
    });
  }

  /** After reminder + grace period with no reply: hand over to the ops desk. */
  async handoffToOps(conv: Conversation & { shipment: Shipment }): Promise<boolean> {
    return this.withLock(conv.id, async () => {
      // The scheduler fetched a batch earlier. Discard stale snapshots.
      const fresh = await this.prisma.conversation.findFirst({
        where: { id: conv.id, updatedAt: conv.updatedAt, status: conv.status,
          takenOverBy: null, shipment: { optedOut: false } },
      });
      if (!fresh) return false;
      if (conv.status === 'AWAITING_CONFIRMATION') await this.saveDraft(conv, {});
      await this.setStatus(conv, 'CLOSED', 'NO_REPLY');
      await this.prisma.conversation.update({
        where: { id: conv.id },
        data: { closedAt: new Date(), outcome: 'NO_REPLY_HANDOFF' },
      });
      await this.prisma.shipment.update({ where: { id: conv.shipmentId }, data: { lastOutcome: 'NO_REPLY_HANDOFF' } });
      await this.recordOutcome(conv, { action: 'no_reply' });
      await this.timeline.record(conv.shipmentId, {
        type: TimelineTypes.HANDOFF_TO_OPS,
        description: 'No reply by deadline. Conversation handed to the NDR desk.',
        actor: 'SYSTEM',
        source: 'reminder',
        conversationId: conv.id,
      });
      return true;
    });
  }

  maskedCustomer(shipment: Shipment) {
    return { name: maskName(shipment.customerName), phone: maskPhoneSafe(shipment.customerPhone) };
  }
}

function maskPhoneSafe(phone: string | null): string {
  if (!phone) return '';
  return `${phone[0]}${'*'.repeat(Math.max(phone.length - 4, 0))}${phone.slice(-3)}`;
}

/** Maps structured outcome actions to the gold labels used by the eval harness. */
export function goldActionFromOutcome(action: StructuredOutcome['action']): string | null {
  switch (action) {
    case 'reattempt':
      return 'REATTEMPT_SCHEDULED';
    case 'address_update':
      return 'ADDRESS_UPDATED';
    case 'prepaid':
      return 'PREPAID_INITIATED';
    case 'rto':
      return 'RTO_CONFIRMED';
    case 'opt_out':
      return 'OPTED_OUT';
    case 'close_politely':
      return 'CLOSED_ABUSIVE';
    case 'no_reply':
      return 'NO_REPLY_HANDOFF';
    case 'redirect':
    case 'no_promise':
      return null;
    default:
      return null;
  }
}

interface ConversationDraft {
  alternative?: boolean;
  date?: string;
  slot?: TimeSlot;
  dayOffset?: number;
  line1?: string;
  landmark?: string;
  pincode?: string;
  city?: string;
  pendingAction?: PendingAction | null;
}
