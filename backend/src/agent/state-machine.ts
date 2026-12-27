/**
 * Conversation state machine (M3).
 * The LLM never controls transitions - it only fills in structured data.
 * Every transition below is validated; anything else is a bug we want loud.
 */

export const ConversationStatuses = {
  NEW: 'NEW',
  CONTACT_PENDING: 'CONTACT_PENDING',
  CONTACTED: 'CONTACTED',
  AWAITING_CUSTOMER: 'AWAITING_CUSTOMER',
  COLLECTING_INFORMATION: 'COLLECTING_INFORMATION',
  AWAITING_CONFIRMATION: 'AWAITING_CONFIRMATION',
  RESOLUTION_PENDING: 'RESOLUTION_PENDING',
  RESOLVED: 'RESOLVED',
  REFUSED: 'REFUSED',
  ABUSIVE: 'ABUSIVE',
  OPTED_OUT: 'OPTED_OUT',
  HUMAN_TAKEOVER: 'HUMAN_TAKEOVER',
  RTO_CONFIRMED: 'RTO_CONFIRMED',
  CLOSED: 'CLOSED',
} as const;

export type ConversationStatus = keyof typeof ConversationStatuses;

/** Explicit transition table. Key -> set of allowed next statuses. */
export const TRANSITIONS: Record<ConversationStatus, ConversationStatus[]> = {
  NEW: ['CONTACT_PENDING', 'HUMAN_TAKEOVER'],
  CONTACT_PENDING: ['CONTACTED', 'HUMAN_TAKEOVER', 'CLOSED'],
  CONTACTED: ['AWAITING_CUSTOMER', 'HUMAN_TAKEOVER', 'OPTED_OUT', 'ABUSIVE'],
  AWAITING_CUSTOMER: [
    'COLLECTING_INFORMATION',
    'AWAITING_CONFIRMATION',
    'RESOLUTION_PENDING',
    'RESOLVED',
    'RTO_CONFIRMED',
    'REFUSED',
    'OPTED_OUT',
    'ABUSIVE',
    'HUMAN_TAKEOVER',
    'CLOSED',
  ],
  COLLECTING_INFORMATION: [
    'COLLECTING_INFORMATION',
    'AWAITING_CONFIRMATION',
    'RESOLUTION_PENDING',
    'RESOLVED',
    'RTO_CONFIRMED',
    'REFUSED',
    'OPTED_OUT',
    'ABUSIVE',
    'HUMAN_TAKEOVER',
    'CLOSED',
  ],
  AWAITING_CONFIRMATION: [
    'CLOSED',
    'RESOLUTION_PENDING',
    'COLLECTING_INFORMATION',
    'RESOLVED',
    'RTO_CONFIRMED',
    'REFUSED',
    'OPTED_OUT',
    'ABUSIVE',
    'HUMAN_TAKEOVER',
  ],
  RESOLUTION_PENDING: ['RESOLVED', 'RTO_CONFIRMED', 'COLLECTING_INFORMATION', 'HUMAN_TAKEOVER'],
  RESOLVED: ['CLOSED', 'HUMAN_TAKEOVER', 'OPTED_OUT'],
  REFUSED: ['RTO_CONFIRMED', 'CLOSED', 'HUMAN_TAKEOVER'],
  ABUSIVE: ['CLOSED'],
  OPTED_OUT: ['CLOSED'],
  HUMAN_TAKEOVER: [
    'AWAITING_CUSTOMER',
    'RESOLVED',
    'RTO_CONFIRMED',
    'CLOSED',
  ],
  RTO_CONFIRMED: ['CLOSED', 'HUMAN_TAKEOVER'],
  CLOSED: ['OPTED_OUT'],
};

export function canTransition(from: string, to: string): boolean {
  const allowed = TRANSITIONS[from as ConversationStatus];
  if (!allowed || from === 'OPTED_OUT') return false;
  if (to === 'OPTED_OUT') return true;
  return allowed.includes(to as ConversationStatus);
}

export class InvalidTransitionError extends Error {
  constructor(from: string, to: string) {
    super(`Invalid conversation transition: ${from} -> ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

/** Statuses that still expect automation (AI) responses. */
export const ACTIVE_STATUSES = new Set<string>([
  'AWAITING_CUSTOMER',
  'COLLECTING_INFORMATION',
  'AWAITING_CONFIRMATION',
  'RESOLUTION_PENDING',
]);

/** Statuses that block reminders. */
export const TERMINAL_STATUSES = new Set<string>([
  'RESOLVED',
  'RTO_CONFIRMED',
  'REFUSED',
  'ABUSIVE',
  'OPTED_OUT',
  'CLOSED',
  'HUMAN_TAKEOVER',
]);

export function reminderEligible(c: {
  status: string;
  reminderSentAt: Date | null;
  reminderQueuedAt: Date | null;
  now?: Date;
}): boolean {
  const now = (c.now ?? new Date()).getTime();
  return (
    (c.status === 'AWAITING_CUSTOMER' || c.status === 'COLLECTING_INFORMATION' || c.status === 'AWAITING_CONFIRMATION') &&
    c.reminderSentAt === null &&
    c.reminderQueuedAt !== null &&
    c.reminderQueuedAt.getTime() <= now
  );
}
