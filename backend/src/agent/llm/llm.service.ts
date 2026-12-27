import { Injectable, Logger } from '@nestjs/common';
import { getAppConfig } from '../../config/configuration';
import { Extraction, ExtractionSchema, LanguageEnum } from '../agent.types';
import { OpenAiCompatibleProvider, ChatMessage, LlmProvider } from './llm.provider';
import { detectLanguage, Language } from '../../safety/language-detector';

const EXTRACT_SYSTEM_PROMPT = `You are the intent-extraction engine of a delivery-resolution chatbot for Indian courier shipments.
Read the customer's message and classify the intent and entities.

Rules:
- Input may be English, Hindi (Devanagari), Hinglish (romanised Hindi) or Tamil.
- Never invent entities that are not clearly present.
- "date" must be an ISO date YYYY-MM-DD; if only a relative day is said (kal/parso/tomorrow), set dayOffset (0=today, 1=tomorrow, 2=day after tomorrow) and leave date null.
- timeSlot must be one of: morning, afternoon, evening.
- If the customer asks for a discount/refund or offers to buy only with one, intent is DISCOUNT_DEMAND.
- If the customer insults the agent, intent is ABUSE. If they ask to stop messages, intent is STOP_OPTOUT.
- If the message is unrelated to the delivery (sports, weather, etc.), intent is OFF_TOPIC.
- If the customer confirms a previous suggestion ("yes correct", "haan sahi hai"), intent is CONFIRM.
- If they want to pay online instead of cash-on-delivery, intent is PREPAID_PREFERENCE.
- If they refuse or want to cancel/return, intent is REFUSE_DELIVERY. If they claim they never ordered, intent is DENY_ORDER.
- Otherwise respond with the best-fitting intent and empty entities.

Answer with ONLY a JSON object, no markdown, no commentary, matching:
{"intent":"...","language":"en|hi|hinglish|ta","confidence":0.0-1.0,"entities":{"date":null,"dayOffset":null,"timeSlot":null,"landmark":null}}`;

const FEWSHOTS: ChatMessage[] = [
  {
    role: 'user',
    content: 'Customer wrote: "Sorry phone band tha. kal dopahar ko bhej do"',
  },
  {
    role: 'assistant',
    content: '{"intent":"RESCHEDULE_DELIVERY","language":"hinglish","confidence":0.95,"entities":{"date":null,"dayOffset":1,"timeSlot":"afternoon","landmark":null}}',
  },
  {
    role: 'user',
    content: 'Customer wrote: "நாளை மாலை அனுப்புங்கள்."',
  },
  {
    role: 'assistant',
    content: '{"intent":"RESCHEDULE_DELIVERY","language":"ta","confidence":0.95,"entities":{"date":null,"dayOffset":1,"timeSlot":"evening","landmark":null}}',
  },
];

@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);
  private provider: LlmProvider | null = null;
  public readonly enabled: boolean;
  public readonly generationEnabled: boolean;
  /** Rolling usage counters for the cost model (G1). */
  public usage = { inputTokens: 0, outputTokens: 0, calls: 0 };

  constructor() {
    const cfg = getAppConfig();
    this.enabled = !!cfg.LLM_API_KEY;
    this.generationEnabled = this.enabled && cfg.LLM_GENERATION;
    if (this.enabled) {
      this.provider = new OpenAiCompatibleProvider(cfg.LLM_BASE_URL, cfg.LLM_API_KEY, cfg.LLM_MODEL, cfg.LLM_TIMEOUT_MS);
    }
  }

  /** Structured extraction with strict validation and a single retry. */
  async extractIntent(maskedText: string, hint: Language | null): Promise<Extraction | null> {
    if (!this.provider) return null;
    const messages: ChatMessage[] = [
      { role: 'system', content: EXTRACT_SYSTEM_PROMPT },
      ...FEWSHOTS,
      { role: 'user', content: `Customer wrote: "${maskedText}"` },
    ];
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const out = await this.provider.complete(messages, { temperature: 0 });
        this.usage.inputTokens += out.usage.inputTokens;
        this.usage.outputTokens += out.usage.outputTokens;
        this.usage.calls += 1;
        const text = out.text.trim().replace(/^```(?:json)?|```$/g, '');
        const json = JSON.parse(text);
        const parsed = ExtractionSchema.safeParse({
          intent: json.intent,
          language: LanguageEnum.safeParse(json.language).success ? json.language : hint,
          confidence: typeof json.confidence === 'number' ? json.confidence : 0.6,
          entities: json.entities ?? {},
        });
        if (parsed.success) return parsed.data as Extraction;
      } catch (err) {
        this.logger.warn(`LLM extraction attempt ${attempt + 1} failed`);
      }
    }
    return null;
  }

  /** Rephrase a template draft in the customer's language (LLM_GENERATION=true only). */
  async rephrase(draft: string, language: string): Promise<string | null> {
    if (!this.provider || !this.generationEnabled) return null;
    try {
      const out = await this.provider.complete(
        [
          {
            role: 'system',
            content:
              'You rephrase delivery-assistant messages to sound natural and warm. ' +
              `Reply in ${languageLabel(language)}. Keep every fact, date, time and link EXACTLY as given. ` +
              'Never add promises about refunds, discounts or free delivery. Never add new information. ' +
              'Output only the rephrased message.',
          },
          { role: 'user', content: draft },
        ],
        { temperature: 0.4, maxTokens: 300 },
      );
      this.usage.inputTokens += out.usage.inputTokens;
      this.usage.outputTokens += out.usage.outputTokens;
      this.usage.calls += 1;
      const t = out.text.trim();
      return t.length >= 5 ? t : null;
    } catch (err) {
      this.logger.warn(`LLM rephrase failed`);
      return null;
    }
  }

  costInr(cfgIn: { LLM_PRICE_INPUT_PER_MTOK: number; LLM_PRICE_OUTPUT_PER_MTOK: number; USD_TO_INR: number }): number {
    const usd =
      (this.usage.inputTokens / 1e6) * cfgIn.LLM_PRICE_INPUT_PER_MTOK +
      (this.usage.outputTokens / 1e6) * cfgIn.LLM_PRICE_OUTPUT_PER_MTOK;
    return usd * cfgIn.USD_TO_INR;
  }
}

function languageLabel(lang: string): string {
  switch (lang) {
    case 'hi':
      return 'Hindi written in Devanagari script';
    case 'ta':
      return 'Tamil';
    case 'hinglish':
      return 'Hinglish (romanised Hindi, Indian English mix)';
    default:
      return 'simple Indian English';
  }
}
