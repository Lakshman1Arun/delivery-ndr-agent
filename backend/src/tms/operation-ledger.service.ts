import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { TmsClientService } from './tms-client.service';
import {
  AddressPayload,
  ITmsClient,
  checkExistingAttempt,
  LedgerResult,
  OperationType,
  ReattemptPayload,
  TmsApiError,
  TmsShipment,
} from './tms.types';

/**
 * Durable operation ledger for TMS write-backs (M2/M4 - the critical bit).
 *
 * Why it exists: the TMS "sometimes loses the response to a write that
 * succeeded" and a naive retry double-books re-attempts (couriers get
 * penalised - kickoff call). We therefore:
 *
 *  1. Derive a deterministic operationId from (type, awb, canonical payload):
 *     the same logical action always maps to the same id.
 *  2. Persist the write intent (PENDING) BEFORE calling the TMS.
 *  3. Send the same id as the TMS `Idempotency-Key` header on every attempt.
 *  4. Verify every write by reading the shipment back from the TMS.
 *  5. When a write is ambiguous (timeout / 5xx after retries), reconcile by
 *     GETting the shipment: if the state already matches the payload the
 *     operation actually succeeded - mark COMPLETED, never re-write.
 *  6. Skip the TMS call entirely when this logical operation is already
 *     COMPLETED (dedupe), and prevent concurrent duplicates with a unique
 *     DB constraint.
 */

export interface LedgerInput {
  shipmentId: string; // internal Shipment.id
  awb: string;
  type: OperationType;
  payload: Record<string, unknown>;
  apiKey?: string; // per-conversation sandbox key (eval mode)
  conversationId?: string;
}

function canonicalJson(payload: Record<string, unknown>): string {
  const keys = Object.keys(payload).sort();
  const obj: Record<string, unknown> = {};
  for (const k of keys) obj[k] = payload[k];
  return JSON.stringify(obj);
}

export function deterministicOperationId(type: string, awb: string, payload: Record<string, unknown>): string {
  // Notes describe who booked the slot and are not part of the booking.
  if (type === 'SCHEDULE_REATTEMPT') payload = { date: payload.date, slot: payload.slot };
  const hash = createHash('sha256').update(canonicalJson(payload)).digest('hex').slice(0, 24);
  return `${type}:${awb}:${hash}`;
}

/** Does the TMS shipment state already reflect this operation? */
export function isOperationReflected(shipment: TmsShipment, type: OperationType, payload: Record<string, unknown>): boolean {
  switch (type) {
    case 'SCHEDULE_REATTEMPT': {
      const na = shipment.next_attempt;
      return !!na && na.date === payload.date && na.slot === payload.slot;
    }
    case 'UPDATE_ADDRESS': {
      const a = shipment.address ?? ({} as TmsShipment['address']);
      const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
      return (
        norm(a.pincode) === norm(payload.pincode as string) &&
        norm(a.line1) === norm(payload.line1 as string) &&
        (payload.city === undefined || norm(a.city) === norm(payload.city as string)) &&
        (payload.landmark === undefined || norm(a.landmark) === norm(payload.landmark as string))
      );
    }
    case 'SET_PREPAID':
      return shipment.payment_mode !== 'COD' && !!shipment.payment_link;
    case 'CONFIRM_RTO':
      return shipment.status === 'RTO_CONFIRMED';
    case 'OPT_OUT':
      return shipment.opted_out === true;
    default:
      return false;
  }
}

@Injectable()
export class OperationLedgerService {
  private readonly logger = new Logger(OperationLedgerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tms: TmsClientService,
  ) {}

  async execute(input: LedgerInput, clientOverride?: ITmsClient, operations = this.prisma.operation): Promise<LedgerResult> {
    const client = clientOverride ?? this.tms;
    const payloadHash = createHash('sha256').update(canonicalJson(input.payload)).digest('hex').slice(0, 24);
    let operationId = deterministicOperationId(input.type, input.awb, input.payload);
    if (input.type === 'SCHEDULE_REATTEMPT') {
      // Preserve the original courier key for bookings made before notes were excluded.
      const prior = await operations.findFirst({
        where: { shipmentId: input.shipmentId, type: input.type, AND: [
          { payload: { path: ['date'], equals: String(input.payload.date) } },
          { payload: { path: ['slot'], equals: String(input.payload.slot) } },
        ] }, orderBy: { createdAt: 'desc' },
      });
      if (prior) {
        operationId = prior.operationId;
        const superseded = await operations.findFirst({
          where: { shipmentId: input.shipmentId, type: input.type, status: 'COMPLETED',
            createdAt: { gt: prior.createdAt }, operationId: { not: prior.operationId } },
        });
        if (superseded) return { ok: false, operationId, errorCode: 'STATE_CHANGED',
          errorMessage: 'A newer booking exists. Check the courier before changing it.' };
      }
    }

    // A unique insert elects one writer across processes. A retry must
    // claim the exact failed attempt it observed, never an active write.
    const inserted = await operations.createMany({
      skipDuplicates: true,
      data: [{
        operationId,
        conversationId: input.conversationId,
        shipmentId: input.shipmentId,
        type: input.type,
        payload: input.payload as object,
        payloadHash,
        idempotencyKey: operationId,
        status: 'IN_PROGRESS',
        attemptCount: 1,
      }],
    });
    let attemptCount = 1;
    if (!inserted.count) {
      const existing = await operations.findUniqueOrThrow({ where: { operationId } });
      if (existing?.status === 'COMPLETED') {
        // Same logical action already done: do not touch the TMS again.
        return {
          ok: true,
          operationId,
          deduped: true,
          shipment: (existing.result as unknown as TmsShipment | null) ?? undefined,
        };
      }

      attemptCount = existing.attemptCount + 1;
      const claim = await operations.updateMany({
        where: { operationId, status: { in: ['FAILED', 'PENDING'] }, attemptCount: existing.attemptCount },
        data: { status: 'IN_PROGRESS', conversationId: input.conversationId, attemptCount: { increment: 1 } },
      });
      if (!claim.count) {
        return { ok: false, operationId, errorCode: 'IN_PROGRESS', errorMessage: 'Operation pending verification' };
      }
    }

    const owner = { operationId, attemptCount, status: 'IN_PROGRESS' };
    try {
      // A previous run can have failed to read a successful booking.
      // Reconcile a claimed retry first, including retries from the desk.
      if (!inserted.count) {
        const current = await client.getShipment(input.awb, input.apiKey);
        if (current?.awb !== input.awb || !current.status) throw new TmsApiError(502, 'INVALID_STATE', 'Invalid courier state', false);
        if (input.type === 'SCHEDULE_REATTEMPT'
          ? checkExistingAttempt(current, input.awb, String(input.payload.date), String(input.payload.slot))
          : isOperationReflected(current, input.type, input.payload)) {
          await operations.update({
            where: owner,
            data: { status: 'COMPLETED', result: current as object, completedAt: new Date(), reconciled: true, lastError: null },
          });
          return { ok: true, operationId, shipment: current, reconciled: true };
        }
        if (input.type !== 'OPT_OUT' && (current.opted_out || ['DELIVERED', 'RTO_CONFIRMED', 'RETURNED', 'CANCELLED'].includes(current.status))) {
          throw new TmsApiError(409, 'STATE_CHANGED', 'Courier status changed', false);
        }
      }
      let reconciled = false;
      const receipt = await this.callTms(client, input, operationId, () => { reconciled = true; });

      // Verify: never trust the 200 alone; read the state back.
      const verified = reconciled ? receipt : await this.verify(client, input);
      if (!verified) {
        throw new TmsApiError(200, 'VERIFY_FAILED', 'TMS accepted the write but the state does not reflect it', true);
      }

      await operations.update({
        where: owner,
        data: { status: 'COMPLETED', result: verified as object, completedAt: new Date(), reconciled, lastError: null },
      });
      return { ok: true, operationId, shipment: verified, reconciled };
    } catch (err) {
      if ((err as { code?: string })?.code === 'P2025') {
        return { ok: false, operationId, errorCode: 'IN_PROGRESS', errorMessage: 'Operation under review' };
      }
      const failure = err instanceof TmsApiError
        ? `${err.status || 'NETWORK'} ${/^[A-Z_0-9]{1,48}$/.test(err.code) ? err.code : 'COURIER_ERROR'}`
        : 'TMS response unavailable';
      if (err instanceof TmsApiError && !err.retryable) {
        await operations.update({
          where: owner,
          data: { status: 'FAILED', lastError: failure },
        });
        return { ok: false, operationId, errorCode: err.code, errorMessage: failure };
      }

      let unavailable = false;
      // Ambiguous outcome (timeout / 5xx / verification mismatch):
      // reconcile by reading the TMS state before considering a retry.
      try {
        const current = await client.getShipment(input.awb, input.apiKey);
        if (current?.awb === input.awb && isOperationReflected(current, input.type, input.payload)) {
          await operations.update({
            where: owner,
            data: {
              status: 'COMPLETED',
              result: current as object,
              completedAt: new Date(),
              reconciled: true,
              lastError: 'Reconciled after missing or invalid receipt',
            },
          });
          this.logger.log('Operation reconciled via courier read');
          return { ok: true, operationId, shipment: current, reconciled: true };
        }
      } catch {
        unavailable = true;
        this.logger.warn('Courier reconciliation unavailable');
      }

      await operations.update({
        where: owner,
        data: { status: unavailable && input.conversationId ? 'VERIFY_PENDING' : 'FAILED', lastError: failure },
      });
      const apiErr = err instanceof TmsApiError ? err : undefined;
      return {
        ok: false,
        operationId,
        retryable: true,
        errorCode: apiErr?.code ?? 'AMBIGUOUS',
        errorMessage: failure,
      };
    }
  }

  private async callTms(
    client: ITmsClient, input: LedgerInput, idem: string, onReconciled: () => void,
  ): Promise<TmsShipment> {
    const { awb, type, payload, apiKey } = input;
    switch (type) {
      case 'SCHEDULE_REATTEMPT':
        return client.reattempt(awb, payload as unknown as ReattemptPayload, apiKey, idem, onReconciled);
      case 'UPDATE_ADDRESS':
        return client.updateAddress(awb, payload as unknown as AddressPayload, apiKey, idem);
      case 'SET_PREPAID':
        return client.setPrepaid(awb, apiKey, idem);
      case 'CONFIRM_RTO':
        return client.confirmRto(awb, (payload.reason as string) ?? 'customer requested', apiKey, idem);
      case 'OPT_OUT':
        return client.optOut(awb, apiKey, idem);
      default:
        throw new Error(`Unknown operation type: ${type}`);
    }
  }

  /** Read back the shipment and confirm the write is reflected. */
  private async verify(client: ITmsClient, input: LedgerInput): Promise<TmsShipment | null> {
    const current = await client.getShipment(input.awb, input.apiKey);
    return current?.awb === input.awb && isOperationReflected(current, input.type, input.payload) ? current : null;
  }

  private timer?: NodeJS.Timeout;
  private recovering = false;

  onModuleInit() {
    this.timer = setInterval(() => {
      this.recoverExpired().catch(() => this.logger.warn('Ledger recovery unavailable'));
    }, 60_000);
    this.timer.unref();
  }

  onModuleDestroy() { clearInterval(this.timer); }

  // A crashed writer may have succeeded. Only read the courier here. A new
  // write requires a deliberate retry with the same key and fresh validation.
  async recoverExpired() {
    if (this.recovering) return;
    this.recovering = true;
    try {
      // A crash can also happen before the ledger insert or just after its
      // commit. Route the orphaned confirmation to a person without writing.
      const cutoff = new Date(Date.now() - 300_000);
      const orphans = await this.prisma.conversation.findMany({
        where: { status: 'RESOLUTION_PENDING', updatedAt: { lt: cutoff },
          shipment: { optedOut: false, operations: { none: { status: { in: ['IN_PROGRESS', 'VERIFY_PENDING'] } } } } },
        select: { id: true, shipmentId: true, updatedAt: true }, take: 10,
      });
      for (const orphan of orphans) {
        await this.prisma.$transaction(async tx => {
          const claimed = await tx.conversation.updateMany({
            where: { id: orphan.id, status: 'RESOLUTION_PENDING', updatedAt: orphan.updatedAt,
              shipment: { optedOut: false, operations: { none: { status: { in: ['IN_PROGRESS', 'VERIFY_PENDING'] } } } } },
            data: { status: 'HUMAN_TAKEOVER', stateData: {} },
          });
          if (claimed.count) await tx.timelineEvent.create({ data: {
            shipmentId: orphan.shipmentId, conversationId: orphan.id, actor: 'SYSTEM',
            source: 'ledger-recovery', type: 'HANDOFF_TO_OPS',
            description: 'Confirmation interrupted. Check the courier and ledger before taking action.',
          } });
        });
      }
      const stale = await this.prisma.operation.findMany({
        where: { OR: [
          { status: 'IN_PROGRESS', updatedAt: { lt: new Date(Date.now() - 300_000) } },
          { status: 'VERIFY_PENDING', updatedAt: { lt: new Date(Date.now() - 60_000) } },
        ] },
        include: { shipment: true }, orderBy: { updatedAt: 'asc' }, take: 3,
      });
      for (const op of stale) {
        const conv = op.conversationId ? await this.prisma.conversation.findFirst({
          where: { id: op.conversationId, shipmentId: op.shipmentId },
        }) : null;
        let verified: TmsShipment | undefined;
        let retryRead = false;
        let failure = 'Missing original conversation. Review courier account.';
        if (conv && conv.source !== 'EVAL_SIM') {
          try {
            const current = await this.tms.getShipment(op.shipment.awb, conv.tmsApiKey ?? undefined);
            if (current?.awb === op.shipment.awb && current.status &&
                isOperationReflected(current, op.type as OperationType, op.payload as Record<string, unknown>)) {
              verified = current;
            }
            failure = 'Courier did not confirm the change. Review before retrying.';
          } catch (error) {
            retryRead = (!(error instanceof TmsApiError) || error.retryable) &&
              Date.now() - op.createdAt.getTime() < 30 * 60_000;
            failure = retryRead ? 'Waiting for a courier read. No write will be repeated.' : 'Courier unavailable. Verify before retrying.';
          }
        }
        const receipt = verified;
        await this.prisma.$transaction(async tx => {
          const claim = await tx.operation.updateMany({
            where: { operationId: op.operationId, status: op.status, attemptCount: op.attemptCount, updatedAt: op.updatedAt },
            data: receipt ? { status: 'COMPLETED', reconciled: true, result: receipt as object,
              completedAt: new Date(), lastError: null } : { status: retryRead ? 'VERIFY_PENDING' : 'FAILED', lastError: failure },
          });
          if (!claim.count) return;
          if (retryRead) {
            if (op.status !== 'VERIFY_PENDING') await tx.timelineEvent.create({ data: {
              shipmentId: op.shipmentId, conversationId: op.conversationId, operationId: op.operationId,
              actor: 'SYSTEM', source: 'ledger-recovery', type: 'TMS_VERIFICATION_PENDING', description: failure,
            } });
            return;
          }
          const outcome = ({ SCHEDULE_REATTEMPT: 'REATTEMPT_SCHEDULED', UPDATE_ADDRESS: 'ADDRESS_UPDATED',
            SET_PREPAID: 'PREPAID_INITIATED', CONFIRM_RTO: 'RTO_CONFIRMED', OPT_OUT: 'OPTED_OUT' } as Record<string,string>)[op.type];
          const updated = receipt && await tx.shipment.updateMany({
            where: { id: op.shipmentId, updatedAt: op.shipment.updatedAt, optedOut: false,
              ndrEvents: { none: { attemptedAt: { gt: op.createdAt } } },
              operations: { none: { createdAt: { gt: op.createdAt } } } },
            data: { tmsStatus: receipt.status, lastOutcome: outcome, paymentMode: receipt.payment_mode,
              optedOut: receipt.opted_out || undefined },
          });
          if (conv) {
            const resolved = updated?.count && op.type === 'SCHEDULE_REATTEMPT';
            await tx.conversation.updateMany({
              where: { id: conv.id, status: 'RESOLUTION_PENDING', updatedAt: conv.updatedAt },
              data: resolved ? { status: 'RESOLVED', outcome, resolvedAt: new Date(), stateData: {},
                structuredOutcome: { action: 'reattempt', date: receipt?.next_attempt?.date, slot: receipt?.next_attempt?.slot } }
                : { status: 'HUMAN_TAKEOVER', stateData: {} },
            });
          }
          await tx.timelineEvent.create({ data: {
            shipmentId: op.shipmentId, conversationId: op.conversationId, operationId: op.operationId,
            actor: 'SYSTEM', source: 'ledger-recovery', type: receipt ? 'TMS_OPERATION_COMPLETED' : 'TMS_OPERATION_FAILED',
            description: receipt ? 'Recovered interrupted write from courier state without resending.' : failure,
          } });
        });
      }
    } finally { this.recovering = false; }
  }

  /** Used by ops console + tests. */
  listForShipment(shipmentId: string) {
    return this.prisma.operation.findMany({ where: { shipmentId }, orderBy: { createdAt: 'asc' } });
  }
}
