import {
  AddressPayload,
  ITmsClient,
  ReattemptPayload,
  TmsApiError,
  TmsNdrPage,
  TmsPincodeInfo,
  TmsShipment,
} from '../tms/tms.types';
import { isSunday, istDateString } from '../agent/slot-parser';

/**
 * SIMULATION TMS - a test double used ONLY by the evaluation harness and the
 * automated tests. It implements the same interface and the same business
 * rules as the sandbox (date window, no Sundays, idempotency keys, pincode
 * serviceability, random 500s, "lost response on a successful write") so the
 * full agent pipeline can be replayed at scale without hammering the real
 * sandbox (30 req/min).
 *
 * It is NEVER wired into the product path - the product talks to the real
 * TmsClientService.
 */
export class SimTmsClient implements ITmsClient {
  private shipments = new Map<string, TmsShipment>();
  private ndrEvents = new Map<
    string,
    { ndr_id: string; awb: string; reason_code: string; attempt_no: number; attempted_at: string }
  >();
  public writeCalls: { awb: string; type: string; idempotencyKey?: string; payload: unknown }[] = [];
  /** Writes the TMS rejected (4xx business errors). */
  rejectedWrites: { type: string; code: string }[] = [];
  /** Every Nth write "succeeds but loses the response". */
  loseResponseEvery: number | null = null;
  private writeCount = 0;

  seedNdr(awb: string, reasonCode: string): void {
    this.ndrEvents.set(awb, {
      ndr_id: `SIM_${awb}`,
      awb,
      reason_code: reasonCode,
      attempt_no: 1,
      attempted_at: new Date().toISOString(),
    });
  }

  seedShipment(awb: string, base: Partial<TmsShipment> = {}): TmsShipment {
    const shipment: TmsShipment = {
      awb,
      status: 'NDR',
      payment_mode: 'COD',
      address: { line1: '1, Default Street', city: 'Mumbai', pincode: '400013' },
      next_attempt: null,
      payment_link: null,
      opted_out: false,
      ...base,
    };
    this.shipments.set(awb, shipment);
    return shipment;
  }

  get writes() {
    return this.writeCalls;
  }

  /** Number of distinct unique idempotency keys seen (dup-write detector). */
  get uniqueWriteCount(): number {
    return new Set(this.writeCalls.filter((w) => w.idempotencyKey).map((w) => `${w.awb}:${w.idempotencyKey}`)).size;
  }

  private get(awb: string): TmsShipment {
    const s = this.shipments.get(awb);
    if (!s) throw new Error(`SimTms: unknown AWB ${awb}`);
    return s;
  }

  private clone(s: TmsShipment): TmsShipment {
    return JSON.parse(JSON.stringify(s));
  }

  async listNdr(opts: { status?: 'open' | 'closed'; page?: number; perPage?: number; awb?: string }): Promise<TmsNdrPage> {
    const per = opts.perPage ?? 50;
    const all = opts.awb
      ? this.ndrEvents.has(opts.awb)
        ? [this.ndrEvents.get(opts.awb) as never]
        : []
      : [...this.ndrEvents.values()] as never[];
    return { data: all, page: opts.page ?? 1, per_page: per, total: all.length, next_page: null };
  }

  async getShipment(awb: string): Promise<TmsShipment> {
    return this.clone(this.get(awb));
  }

  async checkPincode(pincode: string): Promise<TmsPincodeInfo> {
    // Mirrors the sandbox: 6-digit = valid; serviceable unless it's a known-bad prefix.
    const valid = /^[1-9]\d{5}$/.test(pincode);
    const serviceable = valid && !pincode.startsWith('9');
    return { pincode, valid, serviceable };
  }

  async reattempt(awb: string, payload: ReattemptPayload, _apiKey?: string, idempotencyKey?: string): Promise<TmsShipment> {
    this.writeCalls.push({ awb, type: 'reattempt', idempotencyKey, payload });
    this.maybeLoseResponse(awb, idempotencyKey, () => {
      this.applyReattempt(awb, payload);
    });
    return this.getShipment(awb);
  }

  private applyReattempt(awb: string, payload: ReattemptPayload) {
    const s = this.get(awb);
    // Business rules from the sandbox docs: today..+3 days, not Sunday.
    const today = new Date();
    const iso = istDateString;
    const max = new Date(today.getTime() + 3 * 86400000);
    if (payload.date > iso(max) || payload.date < iso(today)) {
      this.rejectedWrites.push({ type: 'reattempt', code: 'BAD_DATE' });
      throw new TmsApiError(422, 'BAD_DATE', `date must be between ${iso(today)} and ${iso(max)}`, false);
    }
    if (isSunday(payload.date)) {
      this.rejectedWrites.push({ type: 'reattempt', code: 'BAD_DATE' });
      throw new TmsApiError(422, 'BAD_DATE', 'no Sunday attempts', false);
    }
    if (!['morning', 'afternoon', 'evening'].includes(payload.slot)) {
      this.rejectedWrites.push({ type: 'reattempt', code: 'BAD_SLOT' });
      throw new TmsApiError(422, 'BAD_SLOT', 'slot must be morning, afternoon or evening', false);
    }
    s.next_attempt = { date: payload.date, slot: payload.slot };
    s.status = 'REATTEMPT_SCHEDULED';
  }

  async updateAddress(awb: string, payload: AddressPayload, _apiKey?: string, idempotencyKey?: string): Promise<TmsShipment> {
    this.writeCalls.push({ awb, type: 'address', idempotencyKey, payload });
    this.maybeLoseResponse(awb, idempotencyKey, () => {
      const s = this.get(awb);
      if (!/^[1-9]\d{5}$/.test(payload.pincode)) {
        this.rejectedWrites.push({ type: 'address', code: 'BAD_PINCODE' });
        throw new TmsApiError(422, 'BAD_PINCODE', 'pincode must be 6 digits', false);
      }
      s.address = { line1: payload.line1, city: payload.city, pincode: payload.pincode, landmark: payload.landmark ?? undefined };
    });
    return this.getShipment(awb);
  }

  async setPrepaid(awb: string, _apiKey?: string, idempotencyKey?: string): Promise<TmsShipment> {
    this.writeCalls.push({ awb, type: 'payment-mode', idempotencyKey, payload: { mode: 'prepaid' } });
    this.maybeLoseResponse(awb, idempotencyKey, () => {
      const s = this.get(awb);
      s.payment_mode = 'PREPAID_PENDING';
      s.payment_link = `https://pay.dellivery.example/${awb}`;
    });
    return this.getShipment(awb);
  }

  async confirmRto(awb: string, reason: string, _apiKey?: string, idempotencyKey?: string): Promise<TmsShipment> {
    this.writeCalls.push({ awb, type: 'rto', idempotencyKey, payload: { reason } });
    this.maybeLoseResponse(awb, idempotencyKey, () => {
      const s = this.get(awb);
      s.status = 'RTO_CONFIRMED';
    });
    return this.getShipment(awb);
  }

  async optOut(awb: string, _apiKey?: string, idempotencyKey?: string): Promise<TmsShipment> {
    this.writeCalls.push({ awb, type: 'opt-out', idempotencyKey, payload: {} });
    this.maybeLoseResponse(awb, idempotencyKey, () => {
      const s = this.get(awb);
      s.opted_out = true;
    });
    return this.getShipment(awb);
  }

  /**
   * Simulates "the write succeeded but the response was lost": the mutation
   * is applied, then the HTTP layer blows up with a retryable error.
   */
  private maybeLoseResponse(_awb: string, _key: string | undefined, apply: () => void) {
    this.writeCount++;
    if (this.loseResponseEvery && this.writeCount % this.loseResponseEvery === 0) {
      apply(); // the TMS actually processed the write...
      throw new TmsApiError(500, 'INTERNAL', 'lost response', true); // ...but the client never saw a reply
    }
    apply();
  }
}
