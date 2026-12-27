import { canTransition, reminderEligible, InvalidTransitionError } from '../../src/agent/state-machine';
import { deterministicOperationId, isOperationReflected } from '../../src/tms/operation-ledger.service';
import { TokenBucketRateLimiter } from '../../src/tms/rate-limiter';
import type { TmsShipment } from '../../src/tms/tms.types';

describe('conversation state machine', () => {
  test('happy paths validate', () => {
    expect(canTransition('NEW', 'CONTACT_PENDING')).toBe(true);
    expect(canTransition('AWAITING_CUSTOMER', 'COLLECTING_INFORMATION')).toBe(true);
    expect(canTransition('COLLECTING_INFORMATION', 'AWAITING_CONFIRMATION')).toBe(true);
    expect(canTransition('AWAITING_CONFIRMATION', 'RESOLUTION_PENDING')).toBe(true);
    expect(canTransition('RESOLUTION_PENDING', 'RESOLVED')).toBe(true);
    expect(canTransition('AWAITING_CUSTOMER', 'HUMAN_TAKEOVER')).toBe(true);
    expect(canTransition('HUMAN_TAKEOVER', 'AWAITING_CUSTOMER')).toBe(true);
  });

  test('illegal transitions are rejected', () => {
    expect(canTransition('RESOLVED', 'AWAITING_CUSTOMER')).toBe(false);
    expect(canTransition('OPTED_OUT', 'AWAITING_CUSTOMER')).toBe(false);
    expect(canTransition('CLOSED', 'AWAITING_CUSTOMER')).toBe(false);
    expect(canTransition('ABUSIVE', 'COLLECTING_INFORMATION')).toBe(false);
    // Legal opt-out has no time window - even a resolved conversation can opt out.
    expect(canTransition('RESOLVED', 'OPTED_OUT')).toBe(true);
    expect(() => { throw new InvalidTransitionError('a', 'b'); }).toThrow(/Invalid conversation transition/);
  });

  test('reminder eligibility: only once, only while awaiting the customer, only when due', () => {
    const base = { status: 'AWAITING_CUSTOMER', reminderSentAt: null, reminderQueuedAt: new Date(Date.now() - 60000) };
    expect(reminderEligible(base)).toBe(true);
    expect(reminderEligible({ ...base, reminderSentAt: new Date() })).toBe(false); // already sent
    expect(reminderEligible({ ...base, status: 'RESOLVED' })).toBe(false);
    expect(reminderEligible({ ...base, status: 'AWAITING_CONFIRMATION' })).toBe(true);
    expect(reminderEligible({ ...base, reminderQueuedAt: new Date(Date.now() + 60000) })).toBe(false); // not due yet
  });
});

describe('idempotent operation ids', () => {
  test('same logical action -> same deterministic id (order-independent payload)', () => {
    const a = deterministicOperationId('SCHEDULE_REATTEMPT', 'AWB1', { date: '2026-12-22', slot: 'evening', note: 'x' });
    const b = deterministicOperationId('SCHEDULE_REATTEMPT', 'AWB1', { slot: 'evening', note: 'x', date: '2026-12-22' });
    const c = deterministicOperationId('SCHEDULE_REATTEMPT', 'AWB1', { date: '2026-12-23', slot: 'evening', note: 'x' });
    const d = deterministicOperationId('SCHEDULE_REATTEMPT', 'AWB2', { date: '2026-12-22', slot: 'evening', note: 'x' });
    expect(a).toBe(b); // canonical JSON ignores key order
    expect(a).not.toBe(c); // different payload -> different op (a correction, legitimately new)
    expect(a).not.toBe(d); // different shipment
  });

  test('reconciliation checks recognise applied writes', () => {
    const shipment = {
      awb: 'A',
      status: 'REATTEMPT_SCHEDULED',
      payment_mode: 'COD',
      address: { line1: 'Flat 302', city: 'Bengaluru', pincode: '560038' },
      next_attempt: { date: '2026-12-22', slot: 'evening' },
      payment_link: null,
      opted_out: false,
    } as unknown as TmsShipment;

    expect(isOperationReflected(shipment, 'SCHEDULE_REATTEMPT', { date: '2026-12-22', slot: 'evening' })).toBe(true);
    expect(isOperationReflected(shipment, 'SCHEDULE_REATTEMPT', { date: '2026-12-23', slot: 'evening' })).toBe(false);

    const addrShipment = { ...shipment, address: { line1: 'flat 302', city: 'Bengaluru', pincode: '560038' } } as unknown as TmsShipment;
    expect(isOperationReflected(addrShipment, 'UPDATE_ADDRESS', { line1: 'Flat 302', pincode: '560038' })).toBe(true);

    const prepaid = { ...shipment, payment_mode: 'PREPAID_PENDING', payment_link: 'https://x' } as unknown as TmsShipment;
    expect(isOperationReflected(prepaid, 'SET_PREPAID', {})).toBe(true);
    const rto = { ...shipment, status: 'RTO_CONFIRMED' } as unknown as TmsShipment;
    expect(isOperationReflected(rto, 'CONFIRM_RTO', {})).toBe(true);
    expect(isOperationReflected(shipment, 'OPT_OUT', {})).toBe(false);
  });
});

describe('token bucket rate limiter', () => {
  test('caps bursts at the configured rate and queues the overflow', async () => {
    const bucket = new TokenBucketRateLimiter(600); // 10 per second
    let served = 0;
    await Promise.all(
      Array.from({ length: 600 }, () =>
        bucket.acquire().then(() => {
          served++;
        }),
      ),
    );
    expect(served).toBe(600); // full burst served instantly
    const start = Date.now();
    await bucket.acquire(); // 601st must wait for ~100ms of refill
    expect(Date.now() - start).toBeGreaterThanOrEqual(40);
    served++;
    expect(served).toBe(601);
  });
});
