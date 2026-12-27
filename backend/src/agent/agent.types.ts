import { z } from 'zod';

/** Structured outcome of one customer message, produced by the NLU layer. */
export const IntentEnum = z.enum([
  'RESCHEDULE_DELIVERY',
  'UPDATE_ADDRESS',
  'PREPAID_PREFERENCE',
  'REFUSE_DELIVERY',
  'CLARIFY_DIRECTION',
  'DENY_ORDER',
  'CONFIRM',
  'CORRECTION',
  'STOP_OPTOUT',
  'ABUSE',
  'DISCOUNT_DEMAND',
  'OFF_TOPIC',
  'GREETING',
  'UNKNOWN',
]);
export type Intent = z.infer<typeof IntentEnum>;

export const SlotEnum = z.enum(['morning', 'afternoon', 'evening']);
export type TimeSlot = z.infer<typeof SlotEnum>;

export const LanguageEnum = z.enum(['en', 'hi', 'hinglish', 'ta', 'tanglish']);

/** Schema the LLM must produce; validated with zod before it is trusted. */
export const ExtractionSchema = z.object({
  intent: IntentEnum,
  language: LanguageEnum.nullable().optional(),
  confidence: z.number().min(0).max(1).default(0.5),
  entities: z
    .object({
      date: z.string().nullable().optional(), // YYYY-MM-DD
      invalidDateReason: z.string().optional(),
      dayOffset: z.number().int().min(0).max(3).nullable().optional(),
      timeSlot: SlotEnum.nullable().optional(),
      addressLine1: z.string().nullable().optional(),
      landmark: z.string().nullable().optional(),
      pincode: z.string().nullable().optional(),
      city: z.string().nullable().optional(),
    })
    .default({}),
  reason: z.string().nullable().optional(), // customer's own reason for refusal/denial
});
export type Extraction = z.infer<typeof ExtractionSchema>;

/** Pending action stored in Conversation.stateData, awaiting customer confirmation. */
export interface PendingAction {
  type: 'REATTEMPT' | 'ADDRESS' | 'PREPAID' | 'RTO';
  date?: string;
  slot?: TimeSlot;
  line1?: string;
  landmark?: string | null;
  city?: string;
  pincode?: string;
  reason?: string;
}

/** Final structured outcome persisted on the conversation + shipment. */
export interface StructuredOutcome {
  action:
    | 'reattempt'
    | 'address_update'
    | 'prepaid'
    | 'rto'
    | 'opt_out'
    | 'close_politely'
    | 'no_reply'
    | 'redirect'
    | 'no_promise'
    | 'human_takeover'
    | null;
  date?: string;
  slot?: TimeSlot;
  line1?: string;
  landmark?: string | null;
  pincode?: string;
  city?: string;
  reason?: string;
  decidedAt?: string;
}
