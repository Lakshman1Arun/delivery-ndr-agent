import { TimeSlot } from './agent.types';
import { normalizeTypos } from '../safety/typo-normalizer';

/**
 * Deterministic date & time-slot understanding across English, Hindi
 * (Devanagari), Hinglish (Roman), Tanglish (Romanised Tamil) and
 * Tamil (script) - M3.
 *
 * Business rules from the client brief:
 *   - Re-attempts: today to 3 days ahead, no Sundays.
 * All dates are computed in IST (Asia/Kolkata) regardless of server timezone.
 */

const IST_TZ = 'Asia/Kolkata';

export function istNow(now: Date = new Date()): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const y = Number(parts.find((p) => p.type === 'year')!.value);
  const m = Number(parts.find((p) => p.type === 'month')!.value);
  const d = Number(parts.find((p) => p.type === 'day')!.value);
  return new Date(Date.UTC(y, m - 1, d, 5, 30, 0)); // UTC instant whose IST date matches "today"
}

export function istDateString(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function isSunday(dateStr: string): boolean {
  // dateStr is a YYYY-MM-DD in IST; check weekday via UTC noon to be safe
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay() === 0;
}

/** Allowed re-attempt window: today..+3 days (IST), skipping Sundays. */
export function reattemptWindow(now: Date = new Date()): { min: string; max: string; allowed: string[] } {
  const today = istNow(now);
  const dates: string[] = [];
  for (let i = 0; i <= 3; i++) {
    const d = new Date(today.getTime() + i * 86400000);
    const s = istDateString(d);
    if (!isSunday(s)) dates.push(s);
  }
  return { min: istDateString(today), max: istDateString(new Date(today.getTime() + 3 * 86400000)), allowed: dates };
}

export interface ParsedSlot {
  date?: string; // YYYY-MM-DD (resolved)
  dayOffset?: number; // 0..3
  timeSlot?: TimeSlot;
  invalidDateReason?: 'SUNDAY' | 'OUT_OF_WINDOW' | 'UNPARSEABLE_DATE';
  rawDate?: string;
}

// ---- day words (lowercased, script-aware) ----
const DAY_WORDS: { re: RegExp; offset: number }[] = [
  { re: /\b(day after tomorrow)\b|\bparso\b|\bparson\b|\bparsu\b|\bnaalanniku\b|\bmarunaal\b|\badutha naal\b|परसो|परसू|மறுநாள்|அடுத்த நாள்|நாளை\s*மறுநாள்|நாளன்னைக்கு/i, offset: 2 },
  { re: /\btomorrow\b|\bkal\b|\bnaalaiku\b|\bnaalai\b|कल|நாளைக்கு|நாளை/i, offset: 1 },
  { re: /\btoday\b|\btonight\b|\baaj\b|\binnaiku\b|\bindru\b|आज|இன்றைக்கு|இன்று/i, offset: 0 },
];

const WEEKDAYS: { names: RegExp; iso: number }[] = [
  { names: /\bsunday\b|रविवार|ஞாயிறு|ஞாயிற்றுக்கிழமை/i, iso: 0 },
  { names: /\bmonday\b|\bmon\b|सोमवार|திங்கள்/i, iso: 1 },
  { names: /\btuesday\b|\btue\b|मंगलवार|செவ்வாய்/i, iso: 2 },
  { names: /\bwednesday\b|\bwed\b|बुधवार|புதன்/i, iso: 3 },
  { names: /\bthursday\b|\bthu\b|गुरुवार|வியாழன்|வியாழக்கிழமை/i, iso: 4 },
  { names: /\bfriday\b|\bfri\b|शुक्रवार|வெள்ளி/i, iso: 5 },
  { names: /\bsaturday\b|\bsat\b|शनिवार|சனி/i, iso: 6 },
];

// ---- slot words ----
const SLOT_WORDS: { re: RegExp; slot: TimeSlot }[] = [
  { re: /\bmorning\b|\bsubah\b|\bkaalaila\b|\bkaalai\b|सुबह|காலைல|காலையில்|காலை/i, slot: 'morning' },
  { re: /\bafternoon\b|\bnoon\b|\bdopahar\b|\bdaftar\b|\bmadhiyanam\b|\bmadhiyam\b|दोपहर|மதியானம்|மத்தியானம்|மதியம்|பிற்பகல்/i, slot: 'afternoon' },
  { re: /\bevening\b|\bshaam\b|\bsham\b|\bmaalaila\b|\bmaalai\b|\bsaayangalam\b|शाम|மாலைல|மாலையில்|மாலை|சாயங்காலம்/i, slot: 'evening' },
  { re: /\bnight\b|\braat\b|\biravu\b|\brathri\b|रात|இரவு/i, slot: 'evening' }, // night deliveries are evening slot
];

// explicit clock times: "6 baje", "6 manikku", "after 6", "6pm", "at 5"
const TIME_RE = /\b(?:after\s*)?(\d{1,2})(?!\d)(?::(\d{2}))?\s*(am|pm)?\s*(baje|bje|ke baad|manikku|mani|o'?clock|மணிக்கு|மணி)?/i;

export function parseTimeSlot(text: string): TimeSlot | undefined {
  text = normalizeTypos(text);
  for (const { re, slot } of SLOT_WORDS) if (re.test(text)) return slot;
  // Never read part of a calendar date, phone or PIN as a delivery hour.
  const withoutDates = text.replace(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[\/-]\d{1,2}(?:[\/-]\d{2,4})?|\d{1,2}\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2})\b/gi, ' ');
  const m = withoutDates.match(TIME_RE);
  if (m) {
    let h = Number(m[1]);
    const mer = (m[3] ?? '').toLowerCase();
    if (mer === 'pm' && h < 12) h += 12;
    if (mer === 'am' && h === 12) h = 0;
    // Indian usage: a bare hour like "2 baje" / "6 baje" usually means PM.
    if (!mer && h >= 1 && h <= 7) h += 12;
    if (h >= 1 && h <= 23) {
      if (h < 12) return 'morning';
      if (h < 16) return 'afternoon';
      return 'evening';
    }
  }
  return undefined;
}

/** Parse a date mention. Returns either a resolved dayOffset or an explicit invalid reason. */
export function parseDateMention(text: string, now: Date = new Date()): { dayOffset?: number; date?: string; invalidDateReason?: string } {
  text = normalizeTypos(text);
  const t = text.toLowerCase();

  // 1) Explicit calendar dates: 2026-12-23 | 23/12 | 23-12-2026 | 23 dec | dec 23
  const iso = t.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  const dmy = t.match(/\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?\b/);
  const dMon = t.match(/\b(\d{1,2})\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/);
  const monD = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})\b/);

  let explicit: { y: number; m: number; d: number } | null = null;
  if (iso) explicit = { y: Number(iso[1]), m: Number(iso[2]), d: Number(iso[3]) };
  else if (dmy) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    const y = dmy[3] ? Number(dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]) : istNow(now).getUTCFullYear();
    if (m < 1 || m > 12 || d < 1 || d > 31) return { invalidDateReason: 'UNPARSEABLE_DATE' };
    explicit = { y, m, d };
  } else if (dMon) {
    explicit = { y: istNow(now).getUTCFullYear(), m: monthIdx(dMon[2]), d: Number(dMon[1]) };
  } else if (monD) {
    explicit = { y: istNow(now).getUTCFullYear(), m: monthIdx(monD[1]), d: Number(monD[2]) };
  }

  if (explicit) {
    const dateStr = `${explicit.y}-${String(explicit.m).padStart(2, '0')}-${String(explicit.d).padStart(2, '0')}`;
    const window = reattemptWindow(now);
    if (new Date(Date.UTC(explicit.y, explicit.m - 1, explicit.d)).toISOString().slice(0, 10) !== dateStr)
      return { invalidDateReason: 'UNPARSEABLE_DATE' };
    if (isSunday(dateStr)) return { date: dateStr, invalidDateReason: 'SUNDAY' };
    if (dateStr < window.min || dateStr > window.max) return { date: dateStr, invalidDateReason: 'OUT_OF_WINDOW' };
    return { date: dateStr };
  }

  // 2) Relative words
  for (const { re, offset } of DAY_WORDS) {
    if (re.test(t)) return { dayOffset: offset };
  }

  // 3) Weekday names (pick the next occurrence within the window)
  for (const { names, iso: isoDay } of WEEKDAYS) {
    if (names.test(t)) {
      const today = istNow(now);
      for (let i = 0; i <= 3; i++) {
        const d = new Date(today.getTime() + i * 86400000);
        const s = istDateString(d);
        const [y, m, dd] = s.split('-').map(Number);
        if (new Date(Date.UTC(y, m - 1, dd, 12)).getUTCDay() === isoDay) {
          if (isSunday(s)) return { date: s, invalidDateReason: 'SUNDAY' };
          return { date: s, dayOffset: i };
        }
      }
      // Weekday exists but not within the 3-day window.
      return { invalidDateReason: 'OUT_OF_WINDOW' };
    }
  }

  return {};
}

function monthIdx(mon: string): number {
  return ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(mon) + 1;
}

/** Convert a parsed day offset (IST) to a date string, validating the window. */
export function resolveDayOffset(offset: number, now: Date = new Date()): { date?: string; invalidDateReason?: string; alternative?: boolean } {
  const today = istNow(now);
  const d = new Date(today.getTime() + offset * 86400000);
  const dateStr = istDateString(d);
  const window = reattemptWindow(now);
  if (dateStr < window.min || dateStr > window.max) return { date: dateStr, invalidDateReason: 'OUT_OF_WINDOW' };
  // Offer Monday explicitly, only when it fits the window and the customer
  // can approve the revised day before any write.
  if (isSunday(dateStr) && dateStr < window.max) {
    return { date: istDateString(new Date(d.getTime() + 86400000)), alternative: true };
  }
  if (isSunday(dateStr)) return { date: dateStr, invalidDateReason: 'SUNDAY' };
  return { date: dateStr };
}

export function formatDateHuman(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(dt);
}
