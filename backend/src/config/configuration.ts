import { z } from 'zod';

/**
 * Environment configuration, validated once at boot.
 * Fails fast with a readable message instead of crashing deep in a handler.
 */
const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().default(4000),
  CORS_ORIGINS: z.string().optional().default('http://localhost:3000'),

  TMS_BASE_URL: z.string().url(),
  TMS_API_KEY: z.string().optional().default(''),
  TMS_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).default(24),
  TMS_MAX_RETRIES: z.coerce.number().default(4),
  TMS_TIMEOUT_MS: z.coerce.number().default(15000),
  TMS_BACKOFF_BASE_MS: z.coerce.number().default(400),

  ENABLE_EVAL_ENDPOINTS: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  REMINDER_DELAY_MINUTES: z.coerce.number().default(240),
  REMINDER_HANDOFF_MINUTES: z.coerce.number().default(60),
  NDR_POLL_INTERVAL_MINUTES: z.coerce.number().default(5),
  OPT_OUT_SCOPE: z.enum(['shipment', 'customer']).default('shipment'),
  NDR_POLL_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),

  LLM_API_KEY: z.string().optional().default(''),
  LLM_BASE_URL: z.string().default('https://open.bigmodel.cn/api/paas/v4'),
  LLM_MODEL: z.string().default('glm-4-flash'),
  LLM_TIMEOUT_MS: z.coerce.number().default(30000),
  LLM_GENERATION: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),

  LLM_PRICE_INPUT_PER_MTOK: z.coerce.number().default(0),
  LLM_PRICE_OUTPUT_PER_MTOK: z.coerce.number().default(0),
  USD_TO_INR: z.coerce.number().default(83),
});

export type AppConfig = z.infer<typeof EnvSchema>;

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}

/**
 * The validated config is set once at boot (main.ts) and read anywhere via
 * getAppConfig(). Keeps DI simple and makes unit tests trivial.
 */
let appConfig: AppConfig | null = null;

export function setAppConfig(cfg: AppConfig) {
  appConfig = cfg;
}

export function getAppConfig(): AppConfig {
  if (!appConfig) throw new Error('AppConfig not loaded yet (call setAppConfig in main.ts or tests)');
  return appConfig;
}
