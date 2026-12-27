/**
 * Deterministic address parsing (M3, scenario B).
 * Address text is PII, so it is parsed locally and is NEVER sent to the LLM.
 *
 * Handles the shapes seen in the sample conversations, e.g.:
 *   "The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038"
 *   "Ghar ka number missing tha. House 14, 2nd Cross, Kamaraj Nagar, landmark Hanuman temple, pin 411021"
 *   "Address galat hai. Flat 302, Shanti Apartments, Sector 21, Reliance Fresh ke paas, pincode 226010"
 *   "முகவரி தவறு. B-17, Green Park Extension, Hanuman temple அருகில், பின்கோடு 600020"
 */

export interface ParsedAddress {
  line1?: string;
  landmark?: string;
  pincode?: string;
  invalidPincode?: string; // e.g. a 5-digit "pincode" - must be rejected, not written
  city?: string;
}

const PIN_6 = /\b[1-9]\d{5}\b/;
const PIN_WITH_LABEL = /\b(?:pin(?:code)?|postal code|zip)\s*[:\-]?\s*(\d{4,6})\b/i;
const PIN_TAMIL = /பின்கோடு\s*[:\-]?\s*(\d{4,6})/;
const PIN_HINDI = /पिनकोड़?\s*[:\-]?\s*(\d{4,6})/;

// Landmark markers that can start a segment ("near SBI ATM") or end it
// ("Reliance Fresh ke paas", "Hanuman temple அருகில்").
const LANDMARK_START = /^(?:near|nearby|beside|next to|opposite|behind|landmark)\b\s*/i;
const LANDMARK_END = [
  /\s+ke\s+paas$/i,
  /\s+के\s+पास$/,
  /\s+அருகில்$/,
  /\s+paas$/i,
];

// Leading intent phrases to strip from the whole message.
const INTENT_PREFIXES = [
  /^it\s+is\s+/i,
  /^full\s+address\s*[:\-]?\s*/i,
  /^this\s+is\s+/i,
  /^naya\s+address\s*[:\-]?\s*/i,
  /^(the\s+)?(new\s+)?address\s+is\s+(wrong|incorrect|changed)[.,]?\s*/i,
  /^(the\s+)?address\s+is[:\s]+/i,
  /^address\s*(galat|wrong|update|changed?)[.,]?\s*/i,
  /^address\s+update\s*[:\-]?\s*/i,
  /^ghar\s+ka\s+number\s+missing\s+tha[.,]?\s*/i,
  /^mera\s+address\s*[:\-]?\s*/i,
  /^my\s+(new\s+)?address\s*[:\-]?\s*/i,
  /^addr(?:ess)?\s*[-:]?\s*/i,
  /^எனது\s+முகவரி\s*[:\-]?\s*/,
  /^முகவரி\s+தவறு[.,]?\s*/,
  /^முகவரி\s*[:\-]\s*/,
  /^मेरा\s+(नया\s+)?पता\s*है\s*[:\-]?\s*/,
  /^पता\s+गलत\s+है[.,]?\s*/,
];

export function parseAddressText(text: string): ParsedAddress {
  const out: ParsedAddress = {};
  let rest = text.trim();

  // 0) Strip a leading intent SENTENCE ("Address galat hai. ", "The address
  //    is wrong. It is ...") so the remaining segments are pure address.
  const INTENT_SENTENCE = [
    /^(the\s+)?(new\s+)?address\s+(is\s+)?(galat|wrong|incorrect|changed|updated?)(\s+(hai|tha|he))?[.!\u0964?\s]+/i,
    /^address\s+(galat|wrong|incorrect|changed|updated?)(\s+(hai|tha|he))?[.!\u0964?\s]+/i,
    /^ghar\s+ka\s+number\s+missing\s+tha[.!\u0964?\s]+/i,
  /^house\s+no\w*\s+is\s+missing[.!\u0964?\s]+/i,
    /^(எனது\s+)?முகவரி\s+(தவறு|தவறானது)[.!?\s]+/,
    /^पता\s+गलत\s+है[.!?\s]+/,
    /^मेरा\s+(नया\s+)?पता\s+है\s*[:-]?\s*/,
  ];
  for (const re of INTENT_SENTENCE) {
    rest = rest.replace(re, '');
  }

  // 1) Pincode with an explicit label (may be malformed -> must_reject).
  const labelled = rest.match(PIN_WITH_LABEL) ?? rest.match(PIN_TAMIL) ?? rest.match(PIN_HINDI);
  if (labelled) {
    const digits = labelled[1];
    rest = rest.replace(labelled[0], ' ');
    if (PIN_6.test(digits)) out.pincode = digits;
    else out.invalidPincode = digits;
  } else {
    const bare = rest.match(PIN_6);
    if (bare) {
      out.pincode = bare[0];
      rest = rest.replace(new RegExp(`\\b${bare[0]}\\b`), ' ');
    } else {
      const shortPin = rest.match(/\bpin(?:code)?\s*[:\-]?\s*(\d{3,5})\b/i);
      if (shortPin) {
        out.invalidPincode = shortPin[1];
        rest = rest.replace(shortPin[0], ' ');
      } else {
        // A bare 4-5 digit number at the very end is almost always an
        // incomplete pincode ("... Sector 21, 40002") - flag it and strip it.
        const trailing = rest.match(/,?\s*(\d{4,5})\s*$/);
        if (trailing) {
          out.invalidPincode = trailing[1];
          rest = rest.replace(trailing[0], ' ');
        }
      }
    }
  }

  // 2) Landmark: segment-based so "Reliance Fresh ke paas" keeps the name.
  let segments = rest.split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
  const FILLER_SEGMENT = /^(sorry|thanks|thank you|ok|okay|haan|han|yes|no|nahi|nahin|hai|he|\u0bae\u0ba9\u0bcd\u0ba9\u0bbf\u0b95\u0bcd\u0b95\u0bb5\u0bc1\u0bae\u0bcd)(\s+(sorry|thanks|hai|he|ok))*[.!?\s]*$/i;
  const kept: string[] = [];
  for (const seg of segments) {
    if (FILLER_SEGMENT.test(seg)) continue;
    const startM = seg.match(LANDMARK_START);
    if (startM) {
      const value = seg.replace(startM[0], '').trim().replace(/[.,;]+$/, '');
      if (value && !out.landmark) out.landmark = value;
      continue; // drop this segment from line1
    }
    const endM = LANDMARK_END.find((re) => re.test(seg));
    if (endM) {
      const value = seg.replace(endM, '').trim().replace(/[.,;]+$/, '');
      if (value && !out.landmark) out.landmark = value;
      continue;
    }
    kept.push(seg);
  }
  segments = kept;

  // 3) line1: strip intent prefixes, drop now-empty segments, rejoin.
  //    Also drop segments that are pure intent phrases ("Address galat hai").
  const INTENT_SEGMENT =
    /^((the\s+)?(new\s+)?address|adr|mera\s+address|ghar\s+ka\s+number|it|this)\b.{0,24}(galat|wrong|incorrect|missing|change[d]?|update[d]?|hai|tha|is)(\s+(hai|tha|he))?[.!?\s]*$/i;
  let joined = segments
    .filter((seg) => !INTENT_SEGMENT.test(seg))
    .join(', ')
    .trim();
  for (const re of INTENT_PREFIXES) {
    joined = joined.replace(re, '');
  }
  joined = joined.trim();
  for (const re of INTENT_PREFIXES) {
    joined = joined.replace(re, '');
  }
  const line1 = joined
    .replace(/^[.,;\u0964\s]+|[.,;\u0964\s]+$/g, '')
    .replace(/\s*\u092a\u093f\u0928\u0915\u094b\u0921\u093c?\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\u0964,\s]+/, '')
    .trim();
  if (line1.length >= 3) out.line1 = line1;

  return out;
}

/** Valid Indian pincode: 6 digits, first non-zero. */
export function isValidPincode(pin: string): boolean {
  return /^[1-9]\d{5}$/.test(pin);
}

/** Looks like an address update is happening in this message. */
export function looksLikeAddressChange(text: string): boolean {
  if (
    /\b(address|adr)\b/i.test(text) ||
    /पता|मुकाम|முகவரி/.test(text) ||
    PIN_WITH_LABEL.test(text) ||
    PIN_TAMIL.test(text) ||
    /\blandmark\b/i.test(text) ||
    /के\s+पास|அருகில்/.test(text) ||
    /\bpin(?:code)?\b/i.test(text)
  ) {
    return true;
  }
  // A bare 6-digit number in a short reply is almost always a pincode
  // ("Sorry, 411021 hai") - especially right after we asked for one.
  if (/\b[1-9]\d{5}\b/.test(text)) return true;
  return false;
}
