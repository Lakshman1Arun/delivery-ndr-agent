/** Types matching the Dellivery TMS sandbox API (docs at {TMS_BASE_URL}/). */

export type TmsSlot = 'morning' | 'afternoon' | 'evening';

export interface TmsNdrEvent {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: string;
  courier_remark?: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: string;
  cod_amount?: number;
  customer: { name: string | null; phone: string | null; preferred_language: string | null };
  address: { line1: string; city: string; pincode: string };
  items?: { sku: string; name: string; qty: number }[];
}

export interface TmsNdrPage {
  data: TmsNdrEvent[];
  page: number;
  per_page: number;
  total: number;
  next_page: number | null;
}

export interface TmsShipment {
  awb: string;
  brand?: string;
  status: string; // NDR | REATTEMPT_SCHEDULED | RTO_CONFIRMED | ...
  payment_mode: string; // COD | PREPAID_PENDING | PREPAID
  cod_amount?: number;
  address: { line1: string; city?: string; pincode?: string; landmark?: string };
  next_attempt: { date: string; slot: TmsSlot } | null;
  payment_link: string | null;
  opted_out: boolean;
  timeline?: { at: string; event: string; detail: string }[];
}

export interface TmsPincodeInfo {
  pincode: string;
  valid: boolean;
  serviceable: boolean;
}

export class TmsApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'TmsApiError';
  }
}

/**
 * A failed POST can still have changed courier state. Only a verified empty
 * NDR permits a repeat booking. Keep any conflicting attempt for desk review.
 */
export function checkExistingAttempt(current: TmsShipment, awb: string, date: string, slot: string) {
  if (current?.awb !== awb || !current.status || current.next_attempt === undefined) {
    throw new TmsApiError(200, 'INVALID_STATE', 'Courier state could not be verified', false);
  }
  if (current.next_attempt?.date === date && current.next_attempt.slot === slot) return current;
  if (current.opted_out || current.next_attempt !== null || current.status !== 'NDR') {
    throw new TmsApiError(409, 'STATE_CHANGED', 'Courier status changed. Review before rescheduling.', false);
  }
  return null;
}

export interface ReattemptPayload {
  date: string; // YYYY-MM-DD
  slot: TmsSlot;
  note: string;
}

export interface AddressPayload {
  line1: string;
  landmark: string | null;
  city: string;
  pincode: string;
}

/** The interface consumed by the rest of the app. Also implemented by the
 *  harness/test simulators (clearly marked; never used in the product path). */
export interface ITmsClient {
  listNdr(opts: { status?: 'open' | 'closed'; page?: number; perPage?: number; awb?: string; apiKey?: string }): Promise<TmsNdrPage>;
  getShipment(awb: string, apiKey?: string): Promise<TmsShipment>;
  checkPincode(pincode: string, apiKey?: string): Promise<TmsPincodeInfo>;
  reattempt(awb: string, payload: ReattemptPayload, apiKey?: string, idempotencyKey?: string,
    onReconciled?: () => void): Promise<TmsShipment>;
  updateAddress(awb: string, payload: AddressPayload, apiKey?: string, idempotencyKey?: string): Promise<TmsShipment>;
  setPrepaid(awb: string, apiKey?: string, idempotencyKey?: string): Promise<TmsShipment>;
  confirmRto(awb: string, reason: string, apiKey?: string, idempotencyKey?: string): Promise<TmsShipment>;
  optOut(awb: string, apiKey?: string, idempotencyKey?: string): Promise<TmsShipment>;
}

export type OperationType =
  | 'SCHEDULE_REATTEMPT'
  | 'UPDATE_ADDRESS'
  | 'SET_PREPAID'
  | 'CONFIRM_RTO'
  | 'OPT_OUT';

export type WritePayload = ReattemptPayload | AddressPayload | { reason: string } | Record<string, never>;

export interface LedgerResult {
  ok: boolean;
  operationId: string;
  deduped?: boolean; // completed earlier, no new TMS call
  reconciled?: boolean; // success established via reconciliation after a lost response
  shipment?: TmsShipment;
  retryable?: boolean;
  errorCode?: string;
  errorMessage?: string;
}
