import { detectAbuse, detectDiscountDemand, detectStop } from '../safety/content-guard';
import { detectLanguage, Language } from '../safety/language-detector';
import { normalizeTypos } from '../safety/typo-normalizer';
import { looksLikeAddressChange, parseAddressText } from './address-parser';
import { parseDateMention, parseTimeSlot } from './slot-parser';
import { Extraction, Intent } from './agent.types';
import { LlmService } from './llm/llm.service';

// Only allow known delivery vocabulary out of process. Free text can contain
// names, street addresses, spaced phone numbers or payment URLs.
const SAFE_HINT = /^(?:please|could|you|can|i|would|like|to|my|the|parcel|delivery|package|again|later|retry|attempt|change|time|day|when|available|another|slot|schedule|pick|up|order|help|me|with|it|arrange|for|send|bring|soon|today|tomorrow|morning|afternoon|evening)$/i;

/**
 * Intent + entity extraction (M3).
 *
 * Strategy: deterministic-first. The deterministic rules below cover the
 * majority of customer phrasings across all four languages and are free,
 * instant, PII-safe and testable. If they are inconclusive (UNKNOWN) AND an
 * LLM is configured, we ask the LLM with PII-masked input and zod-validated
 * structured output. The deterministic result always wins on entities, since
 * addresses/pincodes are parsed locally (legal: addresses never go to the LLM).
 */

// Token-based confirmation: EVERY token must be confirmation-ish and at
// least one must be a strong confirm word ("Haan sahi hai", "yes correct",
// "हाँ जी ठीक है", "ஆம் சரி all qualify; "yes tomorrow evening" does not).
const CONFIRM_STRONG = new Set([
  'yes', 'yeah', 'yep', 'y', 'sure', 'ok', 'okay', 'correct', 'confirm', 'confirmed',
  'right', 'haan', 'han', 'sahi', 'thik', 'theek', 'bilkul', 'done',
  'हाँ', 'हां', 'ठीक', 'सही',
  'बिल्कुल',
  'ஆம்', 'ஆமாம்', 'ஆமாங்க', 'சரி', 'சரிங்க', 'சரியான', 'ஓகே',
  'ஒப்புக்கிறேன்',
  'aama', 'aamam', 'ama', 'aam', 'sari', 'sariya', 'sariyen', 'saringa',
]);
const CONFIRM_FILLERS = new Set([
  'ji', 'please', 'plz', 'bhaiya', 'bhai', 'hai', 'he', 'kar', 'karo', 'do', 'dena', 'hai',
  'जी', 'करो', 'दो', 'कीजिए', 'है', 'हैं', 'हूँ', 'करूँ', 'करूँगा', 'हो', 'गया',
  'ப்ளீஸ்', 'ஆமா', 'பண்ணுங்க', 'செய்யுங்கள்',
  'unga', 'enna', 'solla', 'pannunga', 'panlam', 'pannalam', 'anuppunga',
]);
export function isConfirmation(text: string): boolean {
  const tokens = text
    .toLowerCase()
    .split(/[\s,.!?;]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return false;
  const strong = tokens.some((t) => CONFIRM_STRONG.has(t));
  if (!strong) return false;
  return tokens.every((t) => CONFIRM_STRONG.has(t) || CONFIRM_FILLERS.has(t));
}

const DENY_ORDER_RE =
  /(never ordered|did ?n[o']t order|didn'?t order|didn'?t know about (?:any|this) order|not my order|someone else (?:must have )?ordered|wrong order|fraud)|((?:i|main|mujhe|mera).{0,30}(?:order|order kiya|आर्डर).{0,20}(?:nahi|nahin|नहीं|नही))|(?:मैं.{0,30}(?:आर्डर|ऑर्डर).{0,20}नहीं|नहीं किया)|(?:நான்.{0,40}(?:ஆர்டர்|ஆர்டர் செய்ய|ஆர்டர் பண்ணல|ஆர்டர் போடல)|(?:இது )?என் ஆர்டர் இல்ல|ஆர்டர்.{0,15}இல்ல|(?:naan|idhu).{0,30}order.{0,20}(?:venda|vendam|illa|illai|pannala|podala))/i;

// Match short choices from the clarification prompt, without treating
// questions about return status or policy as instructions to cancel.
const RETURN_REQUEST = /^(?:please\s+)?(?:return(?:\s+(?:(?:the|my|this)\s+)?(?:order|parcel|package|shipment))?|(?:order|parcel|package|shipment)\s+return(?:\s+(?:karo|karna|karoge?|karoga|kar\s+do|pannunga))?|wapas|वापस)(?:\s+please)?[.!?\s]*$/i;
const ADDRESS_REQUEST = /^(?:please\s+)?(?:(?:update|change|maathu|maathunga)\s+(?:(?:my|the)\s+)?(?:address|mugavari)|(?:(?:my|the)\s+)?(?:address|mugavari)\s+(?:updated?|changed?|wrong|galat|maathu|maathunga))(?:\s+please)?[.!?\s]*$/i;
const AMBIGUOUS_SEND = /\bth?iru(?:mb|pp)a\s+anu?p+u(?:nga)?\b/i;

const REFUSE_RE =
  /(do not want|don'?t want|don'?t need|refuse|reject|return it|send it back|cancel(?: it| the order| this)?|take it back|nahi chahiye|nahin chahiye|nahi lena|wapas|वापस ले जाइए|वापस कर दीजिए|अब नहीं चाहिए|नहीं चाहिए|திருப்பி அனுப்பு(?:ங்கள்)?|ரத்து பண்ணு(?:ங்க)?|ரத்து செய்(?:யுங்கள்)?|வேண்டாம்|வேணாம்|vendam|venda|cancel pannu(?:nga)?|return pannu(?:nga)?|thirumba eduthukonga)/i;

const PREPAID_RE =
  /(pay (?:it )?online|online pay|online payment|pay(?:ment)? link|upi|gpay|phonepe|paytm|prepaid|net banking|card payment|pay kar|payment kar|pay karta|भुगतान|ऑनलाइन (?:भुगतान|पेमेंट)|पे (?:कर|करूँगा|कर दूँगा|कर देंगे)|ऑनलाइन भेज|aaonline भेज|ஆன்லைனில்|ஆன்லைன்ல|பேமெண்ட்|யுபிஐ|பணம் கட்டு|லிங்க் அனுப்பு|online[- ]?la pay|gpay pannu|upi pannu|pay pannu|payment pannu|link anuppu|online pay)/i;

const RESCHEDULE_RE =
  /(try again|redeliver|re-?deliver|reschedule|deliver (?:again|tomorrow|today|later)|come again|bhej do|bhej dena|bhejo|aa jao|aana|aao|dobara|फिर से|दोबारा|आ जाइए|भेज दीजिए|भेज दो|மீண்டும்|வாருங்கள்|வாங்க|அனுப்புங்கள்|அனுப்புங்க|கொண்டு வாங்க|மறுபடியும்|muraiya|varu|varuvom|varunga|vaanga|anuppu|anuppom|anuppunga|kondu vaanga|kudunga|kodunga|marubadiyum)/i;

const OFF_TOPIC_HINTS =
  /(cricket|match|weather|movie|stock|election|joke|recipe|score|recommend|suggest|which phone|good phone|best phone|accha phone|acha phone|achha phone|phone batao|phone suggest|बारिश|मौसम|मैच|கிரிக்கெட்|மெட்ச்|மேட்ச்|வானிலை|vaanilai)/i;

// Identify which part of the proposal the customer wants to replace.
export function bookingEdit(text: string): 'date' | 'slot' | 'both' | null {
  if (!/\b(?:change|edit|switch|move|different|another|instead|replace|update|revise|badal|badlo|maathu|maathunga|vera)\b|बदल|மாற்ற|மாத்து|வேற/i.test(text)) return null;
  const date = /\b(?:day|date|din|tareekh|tarikh|naal|thethi)\b|दिन|तारीख|தேதி|நாள்/i.test(text);
  const slot = /\b(?:time|slot|timing|samay|neram)\b|समय|स्लॉट|நேரம்/i.test(text);
  if (date && slot) return 'both';
  return date ? 'date' : slot ? 'slot' : null;
}

export interface ExtractOptions {
  language: Language | null;
  collectingDate?: boolean;
  pendingReattempt?: boolean;
  awaitingConfirmation: boolean; // a pending action exists
  now?: Date;
}

export class IntentExtractor {
  constructor(private readonly llm?: LlmService) {}

  async extract(text: string, opts: ExtractOptions): Promise<Extraction & { language: Language | null }> {
    const original = text;
    text = normalizeTypos(text).replace(/’/g, "'");
    const lang = detectLanguage(text, opts.language ?? 'en');

    if (detectStop(original)) return base('STOP_OPTOUT', lang, 1);
    const abuse = detectAbuse(text);
    if (abuse.abusive) return base('ABUSE', lang, 0.95);
    if (detectDiscountDemand(text) && !looksLikeAddressChange(text)) {
      // discount demands must not be treated as reschedule/refuse
      return base('DISCOUNT_DEMAND', lang, 0.9);
    }

    // Entities first: their presence changes intent disambiguation.
    const dateInfo = parseDateMention(text, opts.now);
    const slot = parseTimeSlot(text);
    const addressLike = looksLikeAddressChange(text);
    const parsedAddress = addressLike ? parseAddressText(original) : {};
    const hasAddressData = !!(parsedAddress.line1 || parsedAddress.pincode || parsedAddress.landmark || parsedAddress.invalidPincode);

    // A policy question or a refusal to cancel must invalidate any earlier
    // proposal before the broad "send it back" / "return it" rules run.
    const returnQuestion = /\b(?:can|could|may|will|would|should|how|when|where|what|is it possible)\b[^.!?]*\b(?:return|cancel|send (?:it|this|the order) back|take it back)\b/i;
    const declinesReturn = /\b(?:not|don'?t|never|won'?t|cannot|can'?t|no need to)\b[^.!?]*\b(?:send|take|ship|give)\b[^.!?]*\bback\b|\b(?:wapas|return) (?:mat|nahi|nahin)\b|वापस मत|திருப்பி அனுப்ப வேண்டாம்/i;
    if (declinesReturn.test(text) || returnQuestion.test(text) ||
        (text.includes('?') && /\b(?:return|cancel|send it back|take it back)\b/i.test(text))) {
      return base('CORRECTION', lang, 1);
    }

    // A flat denial of the order itself ("I never ordered this", "not my order",
    // "this is not my order") beats correction: the customer denies placing the
    // order at all, so check it before CORRECTION.
    if (DENY_ORDER_RE.test(text)) return base('DENY_ORDER', lang, 0.95);

    // A bare edit never approves an earlier proposal. A date or time supplied
    // in the same turn is processed by the normal entity rules instead.
    if (opts.pendingReattempt && bookingEdit(text) && !hasAddressData &&
        !dateInfo.invalidDateReason && dateInfo.dayOffset === undefined && !dateInfo.date && !slot) {
      return base('CORRECTION', lang, 1);
    }

    // Pure confirmation of a pending action. New information (entities)
    // always wins over a bare confirmation.
    const noNewInfo = !dateInfo.invalidDateReason && !hasAddressData && dateInfo.dayOffset === undefined && !dateInfo.date && !slot;
    if (noNewInfo && isConfirmation(text)) {
      return {
        intent: 'CONFIRM',
        language: lang,
        confidence: opts.awaitingConfirmation ? 0.98 : 0.7,
        entities: {},
      };
    }

    // A lack of cash can be a positive request to pay online. A refusal of
    // online payment or a negated cancellation must never create a proposal.
    const declinesAction = /\b(?:no|not|do not|don'?t|can ?not|can'?t|won'?t|never|mat|nahi|nahin)\s+(?:(?:want|need|use|send|me|to|a|the|please|any)\s+){0,5}(?:pay(?:ment)?|cancel|return|reject|refuse|deliver|reschedule|online|prepaid|upi|send back)\b|\b(?:online|pay|cancel|return|upi)(?: karna)? (?:nahi|nahin|mat)\b|(?:भुगतान|पेमेंट|रद्द)\s*(?:नहीं|मत)|(?:பணம்|ரத்து)\s*வேண்டாம்/i;
    if (opts.awaitingConfirmation && /^(?:no|nope|change|edit|नहीं|இல்லை)[.! ]*$/i.test(text.trim())) {
      return base('CORRECTION', lang, 1);
    }
    const rejectsPayment = /\b(?:don'?t|do not|never|cannot|can'?t|won'?t)\s+(?:want|need|use|send|accept)\b[^.?!]*\b(?:link|online|upi|prepaid|payment)\b/i;
    if (declinesAction.test(text) || rejectsPayment.test(text)) return base('CORRECTION', lang, 1);
    if (AMBIGUOUS_SEND.test(text)) return base('CLARIFY_DIRECTION', 'tanglish', 0.9);
    if (RETURN_REQUEST.test(text.trim()) || REFUSE_RE.test(text)) return base('REFUSE_DELIVERY', lang, 0.95);

    if (PREPAID_RE.test(text)) return base('PREPAID_PREFERENCE', lang, 0.95);

    const negative = /\b(?:no|nope|not|never|cannot|can'?t|don'?t|won'?t|wouldn'?t|nahi|nahin|mat)\b|नहीं|मत करो|மாட்டேன்/i;
    const action = /cancel|return|reject|refuse|send back|prepaid|pay|online|upi|rto|deliver|reschedule|address|रद्द|भुगतान|ரத்து|பேமெண்ட்/i;
    const actionText = text.replace(/\b(?:house|flat|plot|door|unit|building)\s+no\.?\b/gi, ' ');
    if (negative.test(actionText) && (opts.awaitingConfirmation || action.test(text))) {
      return base('CORRECTION', lang, 1);
    }
    if (ADDRESS_REQUEST.test(text.trim())) return base('UPDATE_ADDRESS', lang, 0.95);
    if (hasAddressData) {
      // A PIN correction often arrives as “Sorry, it is 123456”. Preserve
      // the saved street and landmark when the reply only supplies a PIN.
      const pinOnly = /^(?:(?:sorry|it is|pin(?:code)?|माफ़? कीजिए|है|hai|மன்னிக்கவும்)[\s,:.-]*)*\d{6}(?:\s+(?:hai|है))?[.!।\s]*$/i;
      if (parsedAddress.pincode && pinOnly.test(text.trim())) {
        return withEntities('UPDATE_ADDRESS', lang, { pincode: parsedAddress.pincode });
      }
      return withEntities('UPDATE_ADDRESS', lang, parsedAddress);
    }
    // Off-topic questions often contain day words ("Aaj match kaun jeeta?"):
    // a bare date with no slot and no delivery verb is NOT a reschedule.
    const DELIVERY_VERB =
      /(deliver|send|come|try|bhej|aana|aao|jao|drop|आइए|भेज|मिल|வாருங்கள்|வாங்க|அனுப்பு|கொடுங்க|கொண்டு|anuppu|varu|vaanga|kudunga|kodunga|kondu|pesi)/i;
    if (OFF_TOPIC_HINTS.test(text) && !addressLike && !DELIVERY_VERB.test(text)) {
      return base('OFF_TOPIC', lang, 0.8);
    }
    if (dateInfo.invalidDateReason || dateInfo.dayOffset !== undefined || dateInfo.date) {
      if (opts.collectingDate || dateInfo.dayOffset !== undefined || dateInfo.date || slot || DELIVERY_VERB.test(text) ||
          /^(today|tomorrow|day after tomorrow|kal|naalai|naalaiku|innaiku|naalanniku|aaj|आज|कल|நாளைக்கு|நாளை|இன்றைக்கு|இன்று)[.! ]*$/i.test(text.trim())) {
        return withEntities('RESCHEDULE_DELIVERY', lang, {}, dateInfo, slot);
      }
    } else if (slot) {
      return withEntities('RESCHEDULE_DELIVERY', lang, {}, dateInfo, slot);
    }
    if (RESCHEDULE_RE.test(text) || /^(?:delivery\s+)?re-?attempt(?:ed)?(?: delivery)?[.!?\s]*$/i.test(text.trim())) {
      return withEntities('RESCHEDULE_DELIVERY', lang, {}, dateInfo, slot);
    }

    // Deterministic engine is inconclusive -> ask the LLM if configured.
    if (this.llm?.enabled && original.trim().split(/\s+/).every(word => SAFE_HINT.test(word))) {
      const llmExtraction = await this.llm.extractIntent(text.toLowerCase().trim().split(/\s+/).join(' '), lang);
      if (llmExtraction) {
        // Merge: entities stay local (PII + determinism), intent/language can come from the LLM.
        return withEntities(llmExtraction.intent, lang, parsedAddress, dateInfo, slot, llmExtraction.confidence);
      }
    }

    return base('UNKNOWN', lang, 0.3);

    function base(intent: Intent, language: Language | null, confidence: number): Extraction & { language: Language | null } {
      return { intent, language, confidence, entities: {} };
    }

    function withEntities(
      intent: Intent,
      language: Language | null,
      addr: ReturnType<typeof parseAddressText>,
      dateInfo?: { dayOffset?: number; date?: string; invalidDateReason?: string },
      slot?: string,
      confidence = 0.9,
    ): Extraction & { language: Language | null } {
      const e: Extraction['entities'] = {};
      if (addr.line1) e.addressLine1 = addr.line1;
      if (addr.landmark) e.landmark = addr.landmark;
      if (addr.pincode) e.pincode = addr.pincode;
      if (addr.city) e.city = addr.city;
      if (dateInfo) {
        if (dateInfo.invalidDateReason) e.invalidDateReason = dateInfo.invalidDateReason;
        if (dateInfo.date) e.date = dateInfo.date;
        if (dateInfo.dayOffset !== undefined) e.dayOffset = dateInfo.dayOffset;
      }
      if (slot) e.timeSlot = slot as any;
      return { intent, language, confidence, entities: e };
    }
  }
}
