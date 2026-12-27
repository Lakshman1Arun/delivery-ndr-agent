import { maskForLlm, maskForLog, maskName, maskPhone, maskPincode } from '../../src/safety/pii-masker';
import { detectLanguage } from '../../src/safety/language-detector';

describe('PII masking (M6)', () => {
  test('phones, emails and pincodes are masked in logs', () => {
    const masked = maskForLog('Customer 9876543210 called from a@b.com about 560038');
    expect(masked).toBe('Customer [PHONE] called from [EMAIL] about 5***38');
  });

  test('LLM input never carries phone/pincode data', () => {
    const masked = maskForLlm('My number is 9167021521, deliver near pincode 560038');
    expect(masked).not.toContain('9167021521');
    expect(masked).not.toContain('560038');
    expect(masked).toContain('[PHONE]');
    expect(masked).toContain('[PINCODE]');
  });

  test('name and phone partial masks for display', () => {
    expect(maskPhone('9167021521')).toBe('9******521');
    expect(maskName('Kavya Sharma')).toBe('K***a S****a');
    expect(maskPincode('560038')).toBe('5***38');
  });
});

describe('language detection', () => {
  test('script detection wins', () => {
    expect(detectLanguage('माफ़ कीजिए, फ़ोन बंद था। कल शाम को भेज दीजिए।', 'en')).toBe('hi');
    expect(detectLanguage('ஆம் வேண்டும். நாளை மாலை வாருங்கள்.', 'en')).toBe('ta');
    expect(detectLanguage('முகவரி தவறு. B-17, Green Park Extension', 'en')).toBe('ta'); // Tamil script wins over English words
  });

  test('hinglish markers', () => {
    expect(detectLanguage('Main ghar pe nahi tha, parso subah theek hai', 'en')).toBe('hinglish');
    expect(detectLanguage('kal dopahar ko bhej do bhaiya', 'en')).toBe('hinglish');
  });

  test('english default and no-signal fallback', () => {
    expect(detectLanguage('Deliver day after tomorrow in the evening please', 'en')).toBe('en');
    expect(detectLanguage('OK', 'ta')).toBe('ta'); // no signal -> keeps previous language
  });
});
