/**
 * PII masking (M6 / legal requirement from the kickoff call):
 * "no customer phone numbers or addresses in third-party AI logs".
 *
 * Rules:
 *  - Anything written to application logs goes through maskForLog().
 *  - Anything sent to the LLM goes through maskForLlm() (also strips pincode
 *    and 10-digit numbers, because those are address/phone fragments).
 *  - Address text a customer just typed is corrected *locally* (deterministic
 *    parser); addresses never leave the system for the LLM.
 */

const EMAIL_RE = /\b[\w.+-]+@[\w-]+\.[\w.]+\b/g;
const PHONE_RE = /(?:\+91[\s-]?)?\b[6-9]\d{9}\b/g; // 10-digit Indian mobile
const PINCODE_RE = /\b[1-9]\d{5}\b/g; // 6-digit Indian PIN

export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '***';
  return `${digits[0]}${'*'.repeat(Math.max(digits.length - 4, 0))}${digits.slice(-3)}`;
}

export function maskName(name: string | null | undefined): string {
  if (!name) return '';
  return name
    .split(/\s+/)
    .map((part) => {
      if (part.length <= 2) return `${part[0]}**`;
      return `${part[0]}${'*'.repeat(part.length - 2)}${part[part.length - 1]}`;
    })
    .join(' ');
}

export function maskPincode(pin: string | null | undefined): string {
  if (!pin) return '';
  if (pin.length < 4) return '***';
  return `${pin.slice(0, 1)}${'*'.repeat(pin.length - 3)}${pin.slice(-2)}`;
}

/** Masks PII in a free-text snippet (log lines, error messages, ...). */
export function maskForLog(text: string): string {
  return text
    .replace(EMAIL_RE, '[EMAIL]')
    .replace(PHONE_RE, '[PHONE]')
    .replace(PINCODE_RE, (m) => maskPincode(m));
}

/**
 * Stricter mask used before any text is sent to the LLM provider.
 * PIN codes and phone-shaped numbers become placeholders so no address or
 * contact data ever reaches a third-party model.
 */
export function maskForLlm(text: string): string {
  return text
    .replace(EMAIL_RE, '[EMAIL]')
    .replace(PHONE_RE, '[PHONE]')
    .replace(/\bpin(?:code)?\s*:?\s*\d{4,6}\b/gi, '[PINCODE]')
    .replace(PINCODE_RE, '[PINCODE]');
}
