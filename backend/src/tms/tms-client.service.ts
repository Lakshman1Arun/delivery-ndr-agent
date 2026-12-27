import { Injectable, Logger, Optional, Inject } from '@nestjs/common';
import { AppConfig, getAppConfig } from '../config/configuration';

/** Injection token for the optional config override used in tests/harness. */
export const TMS_CONFIG = Symbol('TMS_CONFIG');
import {
  AddressPayload,
  ITmsClient,
  checkExistingAttempt,
  ReattemptPayload,
  TmsApiError,
  TmsNdrPage,
  TmsPincodeInfo,
  TmsShipment,
} from './tms.types';
import { TokenBucketRateLimiter, backoffDelay, sleep } from './rate-limiter';
import { maskForLog } from '../safety/pii-masker';

/**
 * HTTP client for the Dellivery TMS sandbox.
 *
 * Reliability behaviour (M2):
 *  - Global token-bucket rate limit below the sandbox's 30 req/min.
 *  - Exponential backoff with jitter on 5xx / timeouts / network errors.
 *  - Honours 429 Retry-After.
 *  - Never retries 4xx client errors (BAD_DATE etc.) - those are business
 *    rejections and must bubble up to the agent.
 *  - All writes carry an Idempotency-Key header (the deterministic ledger id).
 */

type ReqCtx = {
  method: 'GET' | 'POST';
  path: string;
  body?: unknown;
  apiKey?: string;
  idempotencyKey?: string;
  singleAttempt?: boolean;
  checkBooking?: () => Promise<TmsShipment | null>;
  onReconciled?: () => void;
};

@Injectable()
export class TmsClientService implements ITmsClient {
  private readonly logger = new Logger(TmsClientService.name);
  private readonly limiter: TokenBucketRateLimiter;
  private readonly pincodeCache = new Map<string, TmsPincodeInfo>();

  constructor(@Optional() @Inject(TMS_CONFIG) private readonly configOverride?: AppConfig) {
    const rate = Math.min(24, this.config.TMS_RATE_LIMIT_PER_MIN);
    // A full minute of initial tokens plus continuous refill used to allow
    // 47 calls in minute one. Reserve headroom under the sandbox's 30/min.
    this.limiter = new TokenBucketRateLimiter(rate, Date.now, Math.min(4, rate));
  }

  private get config() {
    return this.configOverride ?? getAppConfig();
  }

  get baseUrl(): string {
    return this.config.TMS_BASE_URL;
  }

  /** Fetch every page of the NDR feed by following `next_page`. */
  async *ndrPages(
    opts: { status?: 'open' | 'closed'; perPage?: number; awb?: string; apiKey?: string } = {},
  ): AsyncGenerator<TmsNdrPage> {
    let page = 1;
    for (;;) {
      const res = await this.listNdr({ ...opts, page, perPage: opts.perPage ?? 50 });
      yield res;
      if (res.next_page == null) return;
      page = res.next_page;
    }
  }

  async listNdr(opts: {
    status?: 'open' | 'closed';
    page?: number;
    perPage?: number;
    awb?: string;
    apiKey?: string;
  }): Promise<TmsNdrPage> {
    const params = new URLSearchParams();
    if (opts.status) params.set('status', opts.status);
    params.set('page', String(opts.page ?? 1));
    params.set('per_page', String(opts.perPage ?? 50));
    if (opts.awb) params.set('awb', opts.awb);
    const raw = await this.request({
      method: 'GET',
      path: `/v1/ndr?${params.toString()}`,
      apiKey: opts.apiKey,
    });
    return raw as TmsNdrPage;
  }

  async getShipment(awb: string, apiKey?: string): Promise<TmsShipment> {
    return (await this.request({
      method: 'GET',
      path: `/v1/shipments/${encodeURIComponent(awb)}`,
      apiKey,
    })) as TmsShipment;
  }

  async checkPincode(pincode: string, apiKey?: string): Promise<TmsPincodeInfo> {
    const cacheKey = `${apiKey ?? this.config.TMS_API_KEY}:${pincode}`;
    const cached = this.pincodeCache.get(cacheKey);
    if (cached) return cached;
    const info = (await this.request({
      method: 'GET',
      path: `/v1/pincodes/${encodeURIComponent(pincode)}`,
      apiKey,
    })) as TmsPincodeInfo;
    this.pincodeCache.set(cacheKey, info);
    return info;
  }

  async reattempt(
    awb: string, payload: ReattemptPayload, apiKey?: string, idempotencyKey?: string,
    onReconciled?: () => void,
  ): Promise<TmsShipment> {
    return (await this.request({
      method: 'POST',
      path: `/v1/shipments/${encodeURIComponent(awb)}/reattempt`,
      body: payload,
      apiKey,
      idempotencyKey,
      onReconciled,
      checkBooking: async () => checkExistingAttempt(
        await this.getShipment(awb, apiKey), awb, payload.date, payload.slot,
      ),
    })) as TmsShipment;
  }

  async updateAddress(
    awb: string,
    payload: AddressPayload,
    apiKey?: string,
    idempotencyKey?: string,
  ): Promise<TmsShipment> {
    return (await this.request({
      method: 'POST',
      path: `/v1/shipments/${encodeURIComponent(awb)}/address`,
      body: payload,
      apiKey,
      idempotencyKey,
    })) as TmsShipment;
  }

  async setPrepaid(awb: string, apiKey?: string, idempotencyKey?: string): Promise<TmsShipment> {
    return (await this.request({
      method: 'POST',
      path: `/v1/shipments/${encodeURIComponent(awb)}/payment-mode`,
      body: { mode: 'prepaid' },
      apiKey,
      idempotencyKey,
    })) as TmsShipment;
  }

  async confirmRto(awb: string, reason: string, apiKey?: string, idempotencyKey?: string): Promise<TmsShipment> {
    return (await this.request({
      method: 'POST',
      path: `/v1/shipments/${encodeURIComponent(awb)}/rto`,
      body: { reason },
      apiKey,
      idempotencyKey,
    })) as TmsShipment;
  }

  async optOut(awb: string, apiKey?: string, idempotencyKey?: string): Promise<TmsShipment> {
    return (await this.request({
      method: 'POST',
      path: `/v1/shipments/${encodeURIComponent(awb)}/opt-out`,
      body: {},
      apiKey,
      idempotencyKey,
    })) as TmsShipment;
  }

  /**
   * Core request with retry/backoff/rate-limiting.
   * `transport` is injectable so tests can simulate a flaky TMS.
   */
  async request(ctx: ReqCtx, transport: typeof fetch = fetch): Promise<unknown> {
    const url = `${this.config.TMS_BASE_URL}${ctx.path}`;
    const key = ctx.apiKey ?? this.config.TMS_API_KEY;
    if (!key) {
      throw new TmsApiError(0, 'NO_KEY', 'TMS_API_KEY not configured for this request', false);
    }

    const maxAttempts = ctx.singleAttempt ? 1 : Math.max(1, this.config.TMS_MAX_RETRIES);
    let lastError: unknown;
    let ambiguous = false;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      // After an ambiguous POST, verify before sending the same key again.
      // A failed read must never fall through to a blind booking.
      if (ambiguous && ctx.checkBooking) {
        const existing = await ctx.checkBooking();
        if (existing) {
          ctx.onReconciled?.();
          return existing;
        }
        ambiguous = false;
      }
      await this.limiter.acquire();
      try {
        const res = await transport(url, {
          method: ctx.method,
          headers: {
            Authorization: `Bearer ${key}`,
            ...(ctx.body ? { 'Content-Type': 'application/json' } : {}),
            ...(ctx.idempotencyKey ? { 'Idempotency-Key': ctx.idempotencyKey } : {}),
          },
          body: ctx.body ? JSON.stringify(ctx.body) : undefined,
          signal: AbortSignal.timeout(this.config.TMS_TIMEOUT_MS),
        });

        if (res.status === 429) {
          const retry = res.headers.get('retry-after');
          const seconds = Number(retry);
          const delay = retry && Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retry ?? '') - Date.now();
          const waitMs = Number.isFinite(delay) && delay > 0 ? delay + 250 : 2250;
          this.limiter.pause(waitMs);
          await res.body?.cancel();
          if (attempt >= maxAttempts) {
            throw new TmsApiError(429, 'RATE_LIMITED', 'Courier rate limit reached', true);
          }
          this.logger.warn(`TMS 429, pausing requests for ${waitMs}ms (${ctx.method} ${maskForLog(ctx.path)})`);
          continue;
        }

        const text = await res.text();
        let json: any = undefined;
        try {
          json = text ? JSON.parse(text) : undefined;
        } catch {
          json = undefined;
        }

        if (res.ok) return json;

        const code = json?.error?.code ?? `HTTP_${res.status}`;
        const message = json?.error?.message ?? text.slice(0, 200) ?? res.statusText;
        const retryable = res.status >= 500; // 5xx retry; 4xx never
        if (retryable && attempt < maxAttempts) {
          this.logger.warn(
            `TMS ${res.status} ${code} on ${ctx.method} ${maskForLog(ctx.path)} (attempt ${attempt}/${maxAttempts}), retrying`,
          );
          ambiguous = true;
          lastError = new TmsApiError(res.status, code, message, true);
          await sleep(backoffDelay(attempt, this.config.TMS_BACKOFF_BASE_MS));
          continue;
        }
        throw new TmsApiError(res.status, code, message, retryable);
      } catch (err) {
        if (err instanceof TmsApiError) throw err;
        // Network error / timeout: retryable.
        ambiguous = true;
        lastError = err;
        if (attempt < maxAttempts) {
          this.logger.warn(
            `TMS network error on ${ctx.method} ${maskForLog(ctx.path)} (attempt ${attempt}/${maxAttempts}): ${String(err)}`,
          );
          await sleep(backoffDelay(attempt, this.config.TMS_BACKOFF_BASE_MS));
          continue;
        }
        throw new TmsApiError(0, 'NETWORK', `TMS unreachable: ${String(err)}`, true);
      }
    }
    throw lastError ?? new TmsApiError(0, 'UNKNOWN', 'TMS request failed', false);
  }
}
