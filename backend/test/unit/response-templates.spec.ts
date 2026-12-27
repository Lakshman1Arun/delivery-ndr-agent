import { initialMessage, render, TemplateId } from '../../src/agent/response-templates';
import { isSafeAgentMessage } from '../../src/safety/content-guard';

const LANGS = ['en', 'hi', 'hinglish', 'ta'] as const;
const REASONS = [
  'CUSTOMER_NOT_REACHABLE',
  'ADDRESS_ISSUE',
  'COD_NOT_READY',
  'CUSTOMER_REFUSED',
  'FUTURE_DELIVERY_REQUESTED',
];

describe('response templates', () => {
  test('initial message is reason-specific', () => {
    const a = initialMessage('ADDRESS_ISSUE', 'en', { first: 'Rahul', brand: 'boAt', item: 'Trimmer x1' });
    const b = initialMessage('CUSTOMER_NOT_REACHABLE', 'en', { first: 'Rahul', brand: 'boAt', item: 'Trimmer x1' });
    expect(a).toContain('address');
    expect(b).toContain("couldn't reach you");
    expect(a).not.toEqual(b);
  });

  test('every template renders non-empty in all four languages', () => {
    const ids: TemplateId[] = [
      'ASK_DATE', 'ASK_SLOT', 'INVALID_DATE', 'ASK_ADDRESS_LINE', 'ASK_PINCODE', 'PINCODE_INVALID',
      'PINCODE_NOT_SERVICEABLE', 'SUMMARY_REATTEMPT', 'SUMMARY_ADDRESS', 'SUMMARY_RTO', 'SUMMARY_PREPAID',
      'CONFIRMED_REATTEMPT', 'CONFIRMED_ADDRESS', 'CONFIRMED_PREPAID', 'CONFIRMED_RTO', 'DISCOUNT_REFUSAL',
      'ABUSE_REDIRECT', 'ABUSE_CLOSE', 'OFF_TOPIC_REDIRECT', 'OPT_OUT_ACK', 'REMINDER', 'UNKNOWN_CLARIFY',
      'GREETING', 'WRITE_FAILED',
    ];
    for (const id of ids) {
      for (const lang of LANGS) {
        const text = render(id, lang, { dateHuman: 'Tue, 22 Dec', slot: 'evening', line1: 'Flat 302', landmark: 'SBI ATM', pincode: '560038', link: 'https://pay.example/x' });
        expect(text.length).toBeGreaterThan(10);
      }
    }
  });

  test('NO template ever promises refunds/discounts/free delivery (M6)', () => {
    for (const reason of REASONS) {
      for (const lang of LANGS) {
        const msg = initialMessage(reason, lang, { first: 'Rahul', brand: 'boAt', item: 'Trimmer x1', awbTail: '12345' });
        expect(isSafeAgentMessage(msg)).toBe(true);
      }
    }
    for (const lang of LANGS) {
      const confirmed = render('CONFIRMED_PREPAID', lang, { link: 'https://pay.example/x' });
      // The prepaid template must never claim the payment itself completed.
      expect(/payment (is )?(done|received|completed)/i.test(confirmed)).toBe(false);
      const rto = render('CONFIRMED_RTO', lang, { brand: 'boAt' });
      expect(isSafeAgentMessage(rto)).toBe(true);
    }
  });

  test('STOP acknowledgement exists in every language', () => {
    for (const lang of LANGS) {
      const ack = render('OPT_OUT_ACK', lang, {});
      expect(ack.length).toBeGreaterThan(10);
    }
  });
});
