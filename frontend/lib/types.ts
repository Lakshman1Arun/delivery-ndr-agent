'use client';

/** Shared types mirroring the backend API (docs/api.md). */

export interface ChatMessage {
  id: string;
  role: 'CUSTOMER' | 'AGENT' | 'OPERATOR' | 'SYSTEM';
  text: string;
  createdAt: string;
}

export type VoiceOffer = { script: string; lang: 'en' | 'hi' | 'ta'; date: string };
export type VoiceSlot = 'morning' | 'afternoon' | 'evening';
export type VoiceLine = VoiceSlot | `confirm_${VoiceSlot}` | 'retry' | 'booked' | 'declined' | 'uncertain' | 'stopped' | 'waiting';
export type AnsweredCall = VoiceOffer & { lines: Record<VoiceLine, string> };
export interface ConversationDto {
  voice?: VoiceOffer | null;
  conversationId: string;
  status: string;
  language: string | null;
  ndrReason?: string;
  brand?: string | null;
  outcome?: string | null;
  messages: ChatMessage[];
}

export interface Metrics {
  totalNdr: number;
  contacted: number;
  activeConversations: number;
  resolved: number;
  rescued: number;
  rescuedPct: number | null;
  rescuedPctOfConcluded: number | null;
  rto: number;
  optedOut: number;
  handoffs: number;
  failedOps: number;
  avgMinutesToResolve: number | null;
  medianMinutesToResolve: number | null;
  byOutcome: Record<string, number>;
  byLanguage: Record<string, number>;
  byReason: Record<string, number>;
}

export interface ShipmentRow {
  awb: string;
  brand: string | null;
  customer: string;
  phone: string;
  ndrReason: string | null;
  conversationStatus: string;
  conversationId: string | null;
  language: string | null;
  outcome: string | null;
  tmsStatus: string;
  createdAt: string;
  lastActivity: string;
}

export interface ShipmentDetail {
  readOnly: boolean;
  voiceEnabled: boolean;
  availableDates: string[];
  shipment: {
    awb: string;
    brand: string | null;
    customer: string;
    phone: string;
    city: string | null;
    pincode: string | null;
    codAmount: number | null;
    paymentMode: string;
    tmsStatus: string;
    itemSummary: string | null;
    optedOut: boolean;
    lastOutcome: string | null;
    brandConfig: {
      tone: string;
      languages: string[];
      allowedActions: string[];
      reminderDelayMinutes: number;
    } | null;
  };
  conversations: Array<{
    id: string;
    source: string;
    status: string;
    language: string | null;
    languageLabel: string;
    lastIntent: string | null;
    ndrReason: string;
    outcome: string | null;
    structuredOutcome: unknown;
    takenOverBy: string | null;
    reminderSentAt: string | null;
    createdAt: string;
    messages: ChatMessage[];
  }>;
  operations: Array<{
    operationId: string;
    type: string;
    status: string;
    attemptCount: number;
    reconciled: boolean;
    lastError: string | null;
    payload: unknown;
    createdAt: string;
    completedAt: string | null;
  }>;
  timeline: Array<{
    id: string;
    type: string;
    description: string;
    actor: string;
    source: string;
    createdAt: string;
  }>;
}

export interface BrandDto {
  id: string;
  name: string;
  tone: string;
  languages: string[];
  allowedActions: string[];
  reminderDelayMinutes: number;
  maxReminders: number;
}

export interface Desk {
  scheduled: number;
  recoveredWrites: number;
  checkedAt: number | null;
  recurring: Array<{ brand: string; reason: string; count: number; delivered: number }>;
  delivered: number;
  pending: number;
  returned: number;
  withinTarget: number;
  overdue: number;
  cases: number;
  queue: Array<{
    awb: string; brand: string; reason: string; action: string; minutes: number; priority: number;
  }>;
}

export interface Replay {
  writes: number;
  reconciled: boolean;
  deduped: boolean;
  booking: { date: string; slot: string } | null;
}
