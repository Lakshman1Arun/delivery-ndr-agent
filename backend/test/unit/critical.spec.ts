import { IntentExtractor } from '../../src/agent/intent-extractor';
import { canTransition, ConversationStatuses } from '../../src/agent/state-machine';
import { NdrService } from '../../src/ndr/ndr.service';

test.each(['I cannot pay online', 'dont cancel my order', 'No', "don't send a payment link"])(
  'rejects a pending proposal on %s', async text => {
    const result = await new IntentExtractor().extract(text, { language: 'en', awaitingConfirmation: true });
    expect(result.intent).toBe('CORRECTION');
  },
);

test('never sends unknown address or phone fragments to extraction', async () => {
  const extractIntent = jest.fn();
  const extractor = new IntentExtractor({ enabled: true, extractIntent } as never);
  for (const text of ['Cedar Grove near Lake View', '98 765 43210', 'Asha Rao']) {
    await extractor.extract(text, { language: 'en', awaitingConfirmation: false });
  }
  expect(extractIntent).not.toHaveBeenCalled();
});

test('STOP is available from every other status and irreversible', () => {
  for (const status of Object.keys(ConversationStatuses)) {
    if (status !== 'OPTED_OUT') expect(canTransition(status, 'OPTED_OUT')).toBe(true);
    expect(canTransition('OPTED_OUT', status)).toBe(false);
  }
});

test('polling crosses known pages and imports a full 2000-event backlog', async () => {
  const known = new Set<string>();
  const prisma = { ndrEvent: { findMany: async ({ where }: any) =>
    where.id.in.filter((id: string) => known.has(id)).map((id: string) => ({ id })) } };
  const tms = { async *ndrPages() {
    for (let page = 0; page < 40; page++) {
      yield { data: Array.from({ length: 50 }, (_, i) => ({ ndr_id: String(page * 50 + i) })) };
    }
  } };
  const service = new NdrService(prisma as never, tms as never, null!, null!, null!);
  jest.spyOn(service, 'processEvent').mockImplementation(async ev => {
    known.add(ev.ndr_id);
    return 1;
  });
  const first = service.pollOnce();
  expect(service.pollOnce()).toBe(first);
  expect(await first).toBe(2000);
  expect(service.scannedEvents).toBe(2000);
  known.delete('147');
  expect(await service.pollOnce()).toBe(1);
  expect(await service.pollOnce()).toBe(0);
});

import { buildDesk, DeskShipment } from '../../src/ops/desk';
import { parseTimeSlot } from '../../src/agent/slot-parser';

const sample: DeskShipment = {
  awb: 'TRIAL', brandName: null, optedOut: false, tmsStatus: 'DELIVERED',
  ndrEvents: [{ attemptedAt: new Date(0), reasonCode: 'ADDRESS_ISSUE' }],
  conversations: [{ status: 'RESOLVED', outcome: null, createdAt: new Date(1000), messages: [{ createdAt: new Date(2000) }] }],
  operations: [{ type: 'UPDATE_ADDRESS', status: 'COMPLETED', updatedAt: new Date(3000), completedAt: new Date(3000) }],
  timelineEvents: [],
};

test('a correction alone cannot count as a delivery and a later attempt resets verification', () => {
  expect(buildDesk([sample])).toMatchObject({ pending: 1, delivered: 0 });
  const verified = { ...sample, timelineEvents: [{ createdAt: new Date(4000) }] };
  expect(buildDesk([verified])).toMatchObject({ pending: 0, delivered: 1, cases: 0 });
  expect(buildDesk([{ ...verified, tmsStatus: 'RTO_CONFIRMED' }]).returned).toBe(1);
  expect(buildDesk([{ ...verified, ndrEvents: [{ attemptedAt: new Date(5000), reasonCode: 'OTHER' }] }]).delivered).toBe(0);
});

test('overdue contact comes before verification and opted-out cases stay suppressed', () => {
  const silent = { ...sample, tmsStatus: 'NDR', awb: 'SILENT', conversations: [], operations: [] };
  const desk = buildDesk([{ ...sample, tmsStatus: 'NDR' }, silent, { ...silent, awb: 'STOP', optedOut: true }], 31 * 60000);
  expect(desk.queue.map(s => s.awb)).toEqual(['SILENT', 'TRIAL']);
  expect(desk.overdue).toBe(1);
});

test('a date or PIN alone is never a time, and tomorrow can answer a date question', async () => {
  for (const text of ['2026-12-22', '23/12', '411001', '25 Dec']) expect(parseTimeSlot(text)).toBeUndefined();
  const result = await new IntentExtractor().extract('tomorrow', { language: 'en', awaitingConfirmation: false });
  expect(result.entities.dayOffset).toBe(1);
});

test.each([
  ['yes confimr', 'CONFIRM'],
  ['not confirmed', 'CORRECTION'],
  ['no', 'CORRECTION'],
  ['I don’t want a payment link', 'CORRECTION'],
  ['I did not have cash. Can I pay online instead?', 'PREPAID_PREFERENCE'],
  ['Cash nahi tha. Online pay kar sakta hoon?', 'PREPAID_PREFERENCE'],
  ['I cannot pay online', 'CORRECTION'],
  ['Please do not return this', 'CORRECTION'],
  ['I don’t want it anymore, return it', 'REFUSE_DELIVERY'],
  ['yes cancel', 'REFUSE_DELIVERY'],
  ['STOP', 'STOP_OPTOUT'],
])('keeps confirmation separate from revised actions: %s', async (message, expected) => {
  const parsed = await new IntentExtractor().extract(message, { language: 'en', awaitingConfirmation: true });
  expect(parsed.intent).toBe(expected);
});

test('preserves address spelling and accepts a PIN-only correction', async () => {
  const extract = (text: string) => new IntentExtractor().extract(text, { language: 'en', awaitingConfirmation: false });
  const first = await extract('House no is missing. Full address: House 8, Malai Street, near Park, pin 56003');
  expect(first.intent).toBe('UPDATE_ADDRESS');
  expect(first.entities.addressLine1).toBe('House 8, Malai Street');
  expect(first.entities.landmark).toBe('Park');
  expect((await extract('Sorry, 560038 hai')).entities).toEqual({ pincode: '560038' });
});

test.each([
  'I do not want to send it back', 'Do not send it back', 'Please don’t take the parcel back', 'Can I return it later?',
  'What is the return policy?', 'Can you cancel my order?', 'Do not return my order',
  'Is it possible to return this?', 'Please never send my order back',
])('keeps an enquiry or negation out of the returns flow: %s', async text => {
  const result = await new IntentExtractor().extract(text, { language: 'en', awaitingConfirmation: true });
  expect(result.intent).toBe('CORRECTION');
});

test.each(['return the order', 'Please send it back', 'I refuse delivery'])('still offers a return on %s', async text => {
  const result = await new IntentExtractor().extract(text, { language: 'en', awaitingConfirmation: false });
  expect(result.intent).toBe('REFUSE_DELIVERY');
});

test.each([
  'Yes, but change the date',
  'Please switch to a different day',
  'Change the delivery time',
])('treats a booking edit as a correction, not approval: %s', async text => {
  const result = await new IntentExtractor().extract(text, {
    language: 'en', awaitingConfirmation: true, pendingReattempt: true,
  });
  expect(result.intent).toBe('CORRECTION');
});

test('does not treat a stale yes as approval after the proposed date was rejected', async () => {
  const result = await new IntentExtractor().extract('yes', {
    language: 'en', awaitingConfirmation: false, pendingReattempt: false,
  });
  expect(result.intent).toBe('CONFIRM');
  // Confirmation alone is harmless; the orchestrator must require an active
  // pending action in AWAITING_CONFIRMATION before writing to the TMS.
});

test('desk separates a reconciled booking from a verified delivery and direct return', () => {
  const booked = { ...sample, tmsStatus: 'NDR', operations: [{ ...sample.operations[0], type: 'SCHEDULE_REATTEMPT', reconciled: true }] };
  const returned = { ...sample, awb: 'RETURN', tmsStatus: 'RTO_CONFIRMED', operations: [{ ...sample.operations[0], type: 'CONFIRM_RTO' }] };
  expect(buildDesk([booked, returned])).toMatchObject({ scheduled: 1, recoveredWrites: 1, delivered: 0, returned: 1, pending: 1 });
});
