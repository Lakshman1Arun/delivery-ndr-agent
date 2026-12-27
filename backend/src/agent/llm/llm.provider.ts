/**
 * LLM abstraction (M3): the provider can be swapped via env without touching
 * the conversation engine. Default provider speaks the OpenAI-compatible
 * chat-completions protocol (OpenAI, GLM, Groq, Together, Ollama, ...).
 *
 * Guarantees enforced here:
 *  - Input text is PII-masked by callers before it reaches this service.
 *  - Structured output is validated with zod; invalid model output is retried
 *    once, then discarded (deterministic engine takes over).
 *  - Customer-facing text is only ever *rephrased* from a template draft and
 *    re-checked by the content guard at the orchestrator level.
 */

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface LlmCompletion {
  text: string;
  usage: LlmUsage;
}

export interface LlmProvider {
  readonly name: string;
  complete(messages: ChatMessage[], opts?: { temperature?: number; maxTokens?: number }): Promise<LlmCompletion>;
}

export class OpenAiCompatibleProvider implements LlmProvider {
  readonly name = 'openai-compatible';

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly model: string,
    private readonly timeoutMs: number,
  ) {}

  async complete(messages: ChatMessage[], opts?: { temperature?: number; maxTokens?: number }): Promise<LlmCompletion> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages,
        temperature: opts?.temperature ?? 0.2,
        max_tokens: opts?.maxTokens ?? 500,
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`LLM provider error ${res.status}`);
    }
    const json = (await res.json()) as any;
    return {
      text: json?.choices?.[0]?.message?.content ?? '',
      usage: {
        inputTokens: json?.usage?.prompt_tokens ?? 0,
        outputTokens: json?.usage?.completion_tokens ?? 0,
      },
    };
  }
}
