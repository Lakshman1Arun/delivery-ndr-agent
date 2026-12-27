/** Derive the work list from the latest attempt. No customer text goes to the dashboard. */
export const recoveryTypes = ['SCHEDULE_REATTEMPT', 'UPDATE_ADDRESS', 'SET_PREPAID'];

export interface DeskShipment {
  awb: string;
  brandName: string | null;
  optedOut: boolean;
  tmsStatus: string;
  ndrEvents: { attemptedAt: Date; reasonCode: string }[];
  conversations: { status: string; outcome: string | null; createdAt: Date; messages: { createdAt: Date }[] }[];
  operations: { status: string; type: string; updatedAt: Date; reconciled?: boolean; completedAt: Date | null }[];
  timelineEvents: { createdAt: Date }[];
}

export function buildDesk(shipments: DeskShipment[], now = Date.now()) {
  const queue: { awb: string; brand: string; reason: string; action: string; minutes: number; priority: number }[] = [];
  const patterns = new Map<string, { brand: string; reason: string; count: number; delivered: number }>();
  let scheduled = 0, recoveredWrites = 0, checkedAt = 0;
  let delivered = 0, returned = 0, pending = 0, withinTarget = 0, overdue = 0;
  for (const s of shipments) {
    const event = s.ndrEvents[0];
    if (!event) continue;
    const attempt = event.attemptedAt.getTime();
    const conv = s.conversations[0];
    const current = conv && conv.createdAt.getTime() >= attempt ? conv : undefined;
    const contact = current?.messages[0]?.createdAt.getTime();
    const minutes = Math.max(0, Math.floor((now - attempt) / 60000));
    if (contact !== undefined && contact >= attempt && contact - attempt <= 30 * 60000) withinTarget++;

    const operations = s.operations.filter(op => op.updatedAt.getTime() >= attempt);
    const recovery = operations.find(op => op.status === 'COMPLETED' && recoveryTypes.includes(op.type));
    const checked = s.timelineEvents[0]?.createdAt;
    if (operations.some(op => op.status === 'COMPLETED' && op.type === 'SCHEDULE_REATTEMPT')) scheduled++;
    recoveredWrites += operations.filter(op => op.status === 'COMPLETED' && op.reconciled).length;
    if (checked && checked.getTime() >= attempt) checkedAt = Math.max(checkedAt, checked.getTime());
    const verified = recovery?.completedAt && checked && checked >= recovery.completedAt;
    const deliveredNow = verified && s.tmsStatus === 'DELIVERED';
    const returnedNow = (verified || operations.some(op => op.type === "CONFIRM_RTO" && op.status === "COMPLETED")) && ['RTO_CONFIRMED', 'RTO_DELIVERED', 'RETURNED'].includes(s.tmsStatus);
    const brand = s.brandName ?? 'Unassigned';
    const groupKey = JSON.stringify([brand, event.reasonCode]);
    const group = patterns.get(groupKey) ?? { brand, reason: event.reasonCode, count: 0, delivered: 0 };
    group.count++;
    if (deliveredNow) group.delivered++;
    patterns.set(groupKey, group);

    if (deliveredNow) delivered++;
    else if (returnedNow) returned++;
    else if (recovery && !s.optedOut) pending++;

    if (s.optedOut || ['DELIVERED', 'RTO_CONFIRMED', 'RTO_DELIVERED', 'RETURNED'].includes(s.tmsStatus) ||
        ['RTO_CONFIRMED', 'OPTED_OUT', 'ABUSIVE', 'REFUSED'].includes(current?.status ?? '') ||
        (current?.status === 'CLOSED' && current.outcome !== 'NO_REPLY_HANDOFF')) continue;
    const add = (priority: number, action: string) => queue.push({
      awb: s.awb, brand: s.brandName ?? 'Unassigned', reason: event.reasonCode, minutes, priority, action,
    });
    const latest = operations[0];
    if (latest?.status === 'VERIFY_PENDING') {
      add(0, 'Awaiting courier verification');
    } else if (latest?.status === 'FAILED' ||
        (latest?.status === 'IN_PROGRESS' && now - latest.updatedAt.getTime() > 300000)) {
      add(0, 'Check the last TMS write');
    } else if (current?.outcome === 'NO_REPLY_HANDOFF' || current?.status === 'HUMAN_TAKEOVER') {
      add(1, 'Review human handoff');
    } else if (!contact && !recovery && current?.status !== 'RESOLVED') {
      if (minutes >= 30) overdue++;
      add(minutes >= 30 ? 0 : 2, 'Review first contact');
    } else if (recovery && (!verified || now - checked.getTime() >= 86400000)) {
      add(3, 'Verify delivery');
    }
  }
  queue.sort((a, b) => a.priority - b.priority || b.minutes - a.minutes || a.awb.localeCompare(b.awb));
  const recurring = [...patterns.values()].filter(group => group.count >= 2)
    .sort((a, b) => b.count - a.count || a.brand.localeCompare(b.brand)).slice(0, 3);
  return { recurring, scheduled, recoveredWrites, checkedAt: checkedAt || null, delivered, returned, pending, withinTarget, overdue, cases: queue.length, queue: queue.slice(0, 8) };
}
