/**
 * Language detection (M3 / multilingual).
 *
 * Order of signals:
 *   1. Script: Devanagari => 'hi', Tamil => 'ta' (script always wins).
 *   2. Romanised Hindi (Hinglish) marker words => 'hinglish'.
 *   3. Romanised Tamil (Tanglish) marker words => 'tanglish'.
 *   4. Default: 'en'.
 *
 * Returns null when the text carries no signal (e.g. "OK") so the caller can
 * keep the previously detected conversation language.
 */

export type Language = 'en' | 'hi' | 'hinglish' | 'ta' | 'tanglish';

const DEVANAGARI = /[\u0900-\u097F]/;
const TAMIL = /[\u0B80-\u0BFF]/;

// High-signal romanised-Hindi words that frequently appear in customer replies.
const HINGLISH_MARKERS = [
  'nahi', 'nahin', 'haan', 'hoon', 'ho', 'karo', 'karna', 'kar', 'dena', 'dijiye',
  'chahiye', 'bhej', 'bhejo', 'aaj', 'kal', 'parso', 'shaam', 'subah', 'dopahar',
  'thik', 'theek', 'sahi', 'haanji', 'bhaiya', 'bhai', 'kya', 'kyun', 'kyu',
  'milega', 'aana', 'jao', 'paisa', 'paise', 'raat', 'ghar', 'mat', 'mera', 'meri',
  'mujhe', 'main', 'galat', 'paas', 'link bhej', 'paida', 'toh', 'lunga', 'lungi',
  'dunga', 'dungi', 'denge', 'phir', 'pehle', 'karke', 'jaldi', 'chalo', 'batao', 'accha',
  'acha', 'achha', 'koi', 'nahi',
];

// High-signal romanised-Tamil words that frequently appear in customer replies
// (Tanglish / Tamil written in Roman script). Distinct from Hinglish markers.
const TANGLISH_MARKERS = [
  'naalai', 'naal', 'kaalai', 'maalai', 'madhiyam', 'iravu', 'rathri',
  'varu', 'varuvom', 'varuva', 'varugirom',
  'anuppu', 'anuppom', 'anuppunga', 'anuppuvom',
  'sari', 'sariya', 'sariyen',
  'enna', 'eppadi', 'enge', 'eppozhudu', 'yaaru',
  'nalla', 'kettathu', 'venum', 'vendam',
  'theriyum', 'theriyala', 'theriyudhu',
  'sollu', 'sollunga', 'solluren',
  'paaru', 'paathu', 'paathinga',
  'pannu', 'pannunga', 'pannuvom',
  'kudukunga', 'kollunga', 'kettikonga',
  'mudi', 'mudiyudhu', 'mudiya',
  'unmaiya', 'pesinga', 'pesuvom',
  'idhu', 'athu', 'inge', 'ange',
  'unga', 'en', 'naan', 'nee', 'ninga',
  'oru', 'rendu', 'moonu', 'naalu',
];

// Common English words in delivery replies; if present the message is genuinely
// English rather than a no-signal token like "OK".
const ENGLISH_MARKERS = [
  'the', 'please', 'tomorrow', 'today', 'deliver', 'delivery', 'evening', 'morning',
  'afternoon', 'want', 'yes', 'wrong', 'address', 'pay', 'online', 'order', 'cancel',
  'return', 'after', 'time', 'come', 'send', 'thanks', 'sorry', 'never', 'another',
];

// Confirmation tokens: a message made up entirely of these (with at least one
// strong confirm word) must NOT override the conversation's detected language,
// otherwise a tanglish customer saying "haan sahi hai" flips to hinglish.
const CONFIRM_STRONG_TOKENS = new Set([
  'yes', 'yeah', 'yep', 'y', 'sure', 'ok', 'okay', 'correct', 'confirm', 'confirmed',
  'right', 'haan', 'han', 'sahi', 'thik', 'theek', 'bilkul', 'ho', 'done', 'hai',
  'sari', 'sariya', 'sariyen', 'ஆம்',
]);
const CONFIRM_FILLER_TOKENS = new Set([
  'ji', 'please', 'plz', 'bhaiya', 'bhai', 'kar', 'karo', 'do', 'dena', 'ho',
  'unga', 'enna', 'solla', 'hmm',
]);

import { normalizeTypos } from './typo-normalizer';

export function detectLanguage(text: string, fallback: Language | null = null): Language | null {
  text = normalizeTypos(text);
  const t = text.toLowerCase();
  if (DEVANAGARI.test(text)) return 'hi';
  if (TAMIL.test(text)) return 'ta';

  const words = t.split(/[^a-z]+/).filter(Boolean);
  if (words.length === 0) return fallback;

  // A PIN correction like "Sorry, 411021 hai" is still Hinglish.
  if (/\b\d{6}\s+hai\b/i.test(text)) return 'hinglish';
  // A pure confirmation ("haan sahi hai", "sari", "ok correct") carries no new
  // language signal of its own; keep the previously detected conversation
  // language instead of re-deriving it from overlapping marker words.
  const isPureConfirmation =
    words.length > 0 &&
    words.every((w) => CONFIRM_STRONG_TOKENS.has(w) || CONFIRM_FILLER_TOKENS.has(w)) &&
    words.some((w) => CONFIRM_STRONG_TOKENS.has(w));
  if (isPureConfirmation && fallback) return fallback;

  if (/\b(?:ghar ka|ke paas|galat hai|naya address)\b/i.test(text)) return 'hinglish';
  if (/^(?:sorry,? )?(?:it is )?\d{6}[.! ]*$/i.test(text.trim())) return fallback;
  const markers = words.filter((w) => HINGLISH_MARKERS.includes(w)).length;
  if (markers >= 2) return 'hinglish';
  if (markers === 1 && words.length <= 6) return 'hinglish';

  const tmarkers = words.filter((w) => TANGLISH_MARKERS.includes(w)).length;
  if (tmarkers >= 2) return 'tanglish';
  if (tmarkers === 1 && words.length <= 6) return 'tanglish';
  if (words.some((w) => ENGLISH_MARKERS.includes(w))) return 'en';
  // No language signal at all ("OK", "hmm"): keep the previous language.
  return fallback ?? 'en';
}

/** Pretty label used in the ops console. */
export function languageLabel(lang: string | null | undefined): string {
  switch (lang) {
    case 'en':
      return 'English';
    case 'hi':
      return 'Hindi';
    case 'hinglish':
      return 'Hinglish';
    case 'ta':
      return 'Tamil';
    case 'tanglish':
      return 'Tanglish';
    default:
      return 'Unknown';
  }
}
