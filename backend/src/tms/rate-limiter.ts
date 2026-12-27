/** Token bucket with a separate burst capacity and shared Retry-After pause. */
export class TokenBucketRateLimiter {
  private tokens: number;
  private blockedUntil = 0;
  private lastRefill: number;

  constructor(
    private readonly perMinute: number,
    private readonly now: () => number = () => Date.now(),
    private readonly capacity = perMinute,
  ) {
    this.tokens = this.capacity;
    this.lastRefill = this.now();
  }

  /** Pause the entire client on Retry-After, including background page fetches. */
  pause(waitMs: number) {
    this.blockedUntil = Math.max(this.blockedUntil, this.now() + waitMs);
    this.lastRefill = this.blockedUntil;
    this.tokens = 1;
  }

  private refill() {
    const t = this.now();
    const elapsedMs = t - this.lastRefill;
    if (elapsedMs <= 0) return;
    this.tokens = Math.min(this.capacity, this.tokens + (elapsedMs / 60000) * this.perMinute);
    this.lastRefill = t;
  }

  /** Resolves when one token is available. */
  async acquire(): Promise<void> {
    // Simple wait loop; granularity is fine for 24/min.
    for (;;) {
      const delay = this.blockedUntil - this.now();
      if (delay > 0) {
        await sleep(delay);
        continue;
      }
      this.refill();
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      const need = 1 - this.tokens;
      const waitMs = Math.ceil((need / this.perMinute) * 60000) + 5;
      await sleep(waitMs);
    }
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Exponential backoff with full jitter, capped. */
export function backoffDelay(attempt: number, baseMs: number, maxMs = 8000): number {
  const exp = Math.min(baseMs * Math.pow(2, attempt - 1), maxMs);
  return Math.floor(Math.random() * exp);
}
