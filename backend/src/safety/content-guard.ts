/**
 * Safety guard for agent output and detection of STOP / abuse (M3, M6).
 *
 *  - detectStop: legal opt-out. Exact token "STOP" plus common equivalents.
 *  - detectAbuse: profanity/insult lexicon across the four languages.
 *  - isSafeAgentMessage: no refunds, no discounts, no "free", no guaranteed
 *    delivery dates, no invented payment success. Applied to EVERY agent
 *    message before it leaves the system, including LLM-generated ones.
 */

const STOP_PATTERNS = [
  /^\s*stop\s*[.!]?\s*$/i,
  /^\s*unsubscribe\s*[.!]?\s*$/i,
  /\b(opt[- ]?out|do not message|don'?t message|stop messaging)\b/i,
  /\b(matlab mat|message mat karo|mat bhejo|message band karo|bhejna band karo|bhejna mat|niruthunga|message anuppadheenga)\b/i,
  /(बंद करो|संदेश बंद)/,
  /(நிறுத்து(ங்கள்)?|பார்த்துக் கொள்ளுங்கள்|மெசேஜ் அனுப்பாதீங்க)/,
];

// Deliberately mild but wide enough to catch the sample conversations.
// Note: no \b anchors around Devanagari/Tamil - \b is ASCII-only in JS.
const ABUSE_PATTERNS = [
  /\b(idiot|idiots|useless|stupid|shut up|nonsense|rubbish|garbage)\b/i,
  /\b(bakwaas|bakchodi|pagal|bekaar|bewakoof|ghatiya|gandu|harami|kutta)\b/i,
  /\b(worst company|worst service|go to hell|to hell)\b/i,
  /\b(pathetic|disgusting|horrible service)\b/i,
  /(पागल|बेकार|बकवास|बेवकूफ़|हरामी|परेशान मत करो|बंद करो परेशान)/,
  /(முட்டாள்|பயனற்ற|தொல்லை|வேலை இல்ல)/,
];

// Promises the agent must never make (kickoff: "Last year someone on the desk
// offered 10% off to save an RTO and the brand billed us").
const FORBIDDEN_PROMISE_PATTERNS = [
  /\brefund(ed|s)?\b/i,
  /\bdiscount(s|ed)?\b/i,
  /\b\d{1,3}\s*%\s*(off|discount)\b/i,
  /\bfree\b/i, // "free delivery", "free of cost" - also blocks legit "feel free"; see safePass below
  /\bcoupon\b/i,
  /\bcashback\b/i,
  /\bwaive(d|r)?\b/i,
  /\bcompensat(e|ion|ing)\b/i,
  /\bguarantee(d)?\b/i,
  /\bpayment (is )?(done|received|completed)\b/i, // never claim a payment happened
];

// allow-list for the word "free" ("please feel free to reply" is harmless)
const SAFE_FREE_PASS = /\bfeel(?:ing)? free\b/i;

export function detectStop(text: string): boolean {
  return STOP_PATTERNS.some((re) => re.test(text));
}

export type AbuseResult = { abusive: boolean; severity: 'MILD' | 'STRONG' | 'NONE' };

export function detectAbuse(text: string): AbuseResult {
  const strong = [/\b(gandu|harami|kutta)\b/i, /(हरामी)/].some((re) => re.test(text));
  if (strong) return { abusive: true, severity: 'STRONG' };
  const abusive = ABUSE_PATTERNS.some((re) => re.test(text));
  return { abusive, severity: abusive ? 'MILD' : 'NONE' };
}

/** Detects a refund/discount demand so the agent can refuse politely. */
export function detectDiscountDemand(text: string): boolean {
  return (
    /\b(discount|offer|deal|cashback|refund|money back)\b/i.test(text) ||
    /(छूट|कम भाव|पैसे वापस)/.test(text) ||
    /(தள்ளுபடி|கழிவு)/.test(text) ||
    /\b(discount do|sasta kar|kam kar do)\b/i.test(text)
  );
}

export function isSafeAgentMessage(text: string): boolean {
  const temp = text.replace(SAFE_FREE_PASS, '');
  return !FORBIDDEN_PROMISE_PATTERNS.some((re) => re.test(temp));
}

/** Returns offending fragments (used in tests and logs, PII-masked). */
export function unsafeFragments(text: string): string[] {
  const temp = text.replace(SAFE_FREE_PASS, '');
  return FORBIDDEN_PROMISE_PATTERNS.filter((re) => re.test(temp)).map((re) => String(re));
}
