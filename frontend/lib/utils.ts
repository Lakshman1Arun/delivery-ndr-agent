export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

export function timeAgo(iso: string): string {
  const s = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const OUTCOME_LABELS: Record<string, string> = {
  REATTEMPT_SCHEDULED: 'Re-attempt scheduled',
  ADDRESS_UPDATED: 'Address updated',
  PREPAID_INITIATED: 'Switched to prepaid',
  RTO_CONFIRMED: 'RTO confirmed',
  NO_REPLY_HANDOFF: 'No reply - to ops',
  OPTED_OUT: 'Opted out',
  CLOSED_ABUSIVE: 'Closed (abuse)',
  HUMAN_RESOLVED: 'Resolved by operator',
};

export const STATUS_COLORS: Record<string, string> = {
  AWAITING_CUSTOMER: 'bg-amber-100 text-amber-800',
  COLLECTING_INFORMATION: 'bg-amber-100 text-amber-800',
  AWAITING_CONFIRMATION: 'bg-blue-100 text-blue-800',
  RESOLUTION_PENDING: 'bg-indigo-100 text-indigo-800',
  RESOLVED: 'bg-emerald-100 text-emerald-800',
  RTO_CONFIRMED: 'bg-rose-100 text-rose-800',
  REFUSED: 'bg-rose-100 text-rose-800',
  OPTED_OUT: 'bg-slate-200 text-slate-700',
  ABUSIVE: 'bg-slate-200 text-slate-700',
  HUMAN_TAKEOVER: 'bg-violet-100 text-violet-800',
  CLOSED: 'bg-slate-200 text-slate-700',
  NO_CONVERSATION: 'bg-slate-100 text-slate-500',
};

export const REASON_LABELS: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: 'Customer unreachable',
  ADDRESS_ISSUE: 'Address issue',
  COD_NOT_READY: 'COD not ready',
  CUSTOMER_REFUSED: 'Customer refused',
  FUTURE_DELIVERY_REQUESTED: 'Future delivery requested',
};
