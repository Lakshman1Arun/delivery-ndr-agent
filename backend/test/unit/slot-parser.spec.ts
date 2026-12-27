import {
  parseDateMention,
  parseTimeSlot,
  reattemptWindow,
  resolveDayOffset,
  isSunday,
} from '../../src/agent/slot-parser';

// Fixed "now": Monday 2026-12-21 04:00 UTC (= 09:30 IST Monday)
const NOW = new Date('2026-12-21T04:00:00.000Z');

describe('slot parser (en / hi / hinglish / ta)', () => {
  test('english relative dates', () => {
    expect(parseDateMention('Deliver tomorrow in the evening please', NOW)).toMatchObject({ dayOffset: 1 });
    expect(parseDateMention('day after tomorrow evening', NOW)).toMatchObject({ dayOffset: 2 });
    expect(parseDateMention('Yes I want it. today evening works', NOW)).toMatchObject({ dayOffset: 0 });
  });

  test('hinglish relative dates', () => {
    expect(parseDateMention('Main ghar pe nahi tha, parso subah theek hai', NOW)).toMatchObject({ dayOffset: 2 });
    expect(parseDateMention('Sorry phone band tha. kal dopahar ko bhej do', NOW)).toMatchObject({ dayOffset: 1 });
  });

  test('hindi script dates', () => {
    expect(parseDateMention('हाँ चाहिए, परसों शाम में आ जाइए।', NOW)).toMatchObject({ dayOffset: 2 });
    expect(parseDateMention('माफ़ कीजिए, फ़ोन बंद था। कल शाम को भेज दीजिए।', NOW)).toMatchObject({ dayOffset: 1 });
  });

  test('tamil script dates', () => {
    expect(parseDateMention('ஆம் வேண்டும். நாளை மாலை வாருங்கள்.', NOW)).toMatchObject({ dayOffset: 1 });
    expect(parseDateMention('மன்னிக்கவும், போன் எடுக்கவில்லை. நாளை மறுநாள் மாலை அனுப்புங்கள்.', NOW)).toMatchObject({ dayOffset: 2 });
  });

  test('explicit calendar dates', () => {
    expect(parseDateMention('send it on 2026-12-23', NOW)).toMatchObject({ date: '2026-12-23' });
    expect(parseDateMention('23 Dec works for me', NOW)).toMatchObject({ date: '2026-12-23' });
    expect(parseDateMention('23/12 please', NOW)).toMatchObject({ date: '2026-12-23' });
  });

  test('out-of-window dates are rejected with a reason', () => {
    expect(parseDateMention('25 Dec please', NOW)).toMatchObject({ invalidDateReason: 'OUT_OF_WINDOW' }); // Friday, but beyond +3 days
    expect(parseDateMention('27 Dec please', NOW)).toMatchObject({ invalidDateReason: 'SUNDAY' }); // Sunday attempts are never allowed
    const nextSunday = parseDateMention('send next Sunday', NOW);
    expect(nextSunday.invalidDateReason).toBeTruthy();
  });

  test('slot words across languages', () => {
    expect(parseTimeSlot('tomorrow morning')).toBe('morning');
    expect(parseTimeSlot('kal subah aa jao')).toBe('morning');
    expect(parseTimeSlot('कल शाम को भेज दीजिए')).toBe('evening');
    expect(parseTimeSlot('நாளை காலை வாருங்கள்')).toBe('morning');
    expect(parseTimeSlot('kal dopahar ko bhej do')).toBe('afternoon');
    expect(parseTimeSlot('நாளை மாலை')).toBe('evening');
    expect(parseTimeSlot('raat ko aana')).toBe('evening'); // night -> evening slot
  });

  test('clock times map to slots', () => {
    expect(parseTimeSlot('after 6 pm send it')).toBe('evening');
    expect(parseTimeSlot('10am is fine')).toBe('morning');
    expect(parseTimeSlot('kal 2 baje ke baad')).toBe('afternoon');
    expect(parseTimeSlot('6 baje ke baad bhej dena')).toBe('evening');
  });

  test('window: today..+3 days, no Sundays (IST)', () => {
    const w = reattemptWindow(NOW);
    expect(w.min).toBe('2026-12-21');
    expect(w.max).toBe('2026-12-24');
    expect(w.allowed.every((d) => !isSunday(d))).toBe(true);
    expect(w.allowed).toEqual(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);
  });

  test('dayOffset resolution respects the window', () => {
    expect(resolveDayOffset(1, NOW)).toMatchObject({ date: '2026-12-22' });
    expect(resolveDayOffset(2, NOW)).toMatchObject({ date: '2026-12-23' });
    // offset 6 from Monday = Sunday -> rolls to Monday, which is out of the 3-day window
    expect(resolveDayOffset(6, NOW)).toMatchObject({ invalidDateReason: 'OUT_OF_WINDOW' });
  });
});

test('Sunday alternatives stay inside the window and require a new proposal', () => {
  const sat = new Date('2026-12-26T08:00:00Z');
  expect(resolveDayOffset(1, sat)).toMatchObject({ date: '2026-12-28', alternative: true });
  expect(parseDateMention('27 Dec', sat).invalidDateReason).toBe('SUNDAY');
  expect(resolveDayOffset(3, new Date('2026-12-24T08:00:00Z')).invalidDateReason).toBe('SUNDAY');
  expect(resolveDayOffset(-1, NOW).invalidDateReason).toBe('OUT_OF_WINDOW');
});

describe('Friday re-attempt window in India', () => {
  const friday = new Date('2026-12-25T08:00:00Z');

  it('keeps Friday, Saturday and Monday, and skips Sunday', () => {
    expect(reattemptWindow(friday).allowed).toEqual(['2026-12-25', '2026-12-26', '2026-12-28']);
    // A customer can name the weekday directly, in English, Hindi or Tamil.
    expect(parseDateMention('Friday evening', friday)).toMatchObject({ date: '2026-12-25', dayOffset: 0 });
    expect(parseDateMention('Fri evening', new Date('2026-12-24T08:00:00Z'))).toMatchObject({ dayOffset: 1 });
    expect(parseDateMention('शुक्रवार शाम', new Date('2026-12-24T08:00:00Z'))).toMatchObject({ dayOffset: 1 });
    expect(parseDateMention('வெள்ளி மாலை', new Date('2026-12-24T08:00:00Z'))).toMatchObject({ dayOffset: 1 });
    expect(resolveDayOffset(1, friday)).toMatchObject({ date: '2026-12-26' });
    expect(resolveDayOffset(2, friday)).toEqual({ date: '2026-12-28', alternative: true });
    expect(resolveDayOffset(3, friday)).toEqual({ date: '2026-12-28' });
    expect(parseDateMention('27 Dec evening', friday).invalidDateReason).toBe('SUNDAY');
    expect(parseDateMention('Sunday morning', friday).invalidDateReason).toBe('SUNDAY');
  });

  it('applies the Indian midnight boundary, even when UTC is still Friday', () => {
    const before = new Date('2026-12-25T18:29:59.999Z');
    expect(resolveDayOffset(1, before).date).toBe('2026-12-26');
    expect(resolveDayOffset(1, new Date(before.getTime() + 1))).toEqual({ date: '2026-12-28', alternative: true });
  });

  it('offers Saturday and Monday, and treats Sunday requests as refused', () => {
    expect(parseDateMention('tomorrow evening', friday).dayOffset).toBe(1);
    expect(parseDateMention('naalai maalai', friday).dayOffset).toBe(1);
    expect(parseDateMention('kal shaam', friday).dayOffset).toBe(1);
    expect(resolveDayOffset(1, friday)).toMatchObject({ date: '2026-12-26' });
    // Day after tomorrow from Friday night is Sunday, which rolls to Monday.
    expect(parseDateMention('day after tomorrow', friday).dayOffset).toBe(2);
    expect(resolveDayOffset(2, friday)).toEqual({ date: '2026-12-28', alternative: true });
  });

  it('accepts explicit dates inside the Friday window and rejects the day after Monday', () => {
    expect(parseDateMention('28 Dec evening', friday)).toMatchObject({ date: '2026-12-28' });
    expect(parseDateMention('26 Dec', friday)).toMatchObject({ date: '2026-12-26' });
    expect(parseDateMention('29 Dec', friday)).toMatchObject({ invalidDateReason: 'OUT_OF_WINDOW' });
    // Sunday is still refused even though it sits inside a 4-day reach.
    expect(parseDateMention('27 Dec', friday)).toMatchObject({ invalidDateReason: 'SUNDAY' });
  });
});
