import { reattemptWindow } from '../../src/agent/slot-parser';
import { PrismaService } from '../../src/prisma/prisma.service';
import { OperationLedgerService } from '../../src/tms/operation-ledger.service';
import { SimTmsClient } from '../../src/eval/sim-tms.client';
import { loadConfig, setAppConfig } from '../../src/config/configuration';

/**
 * THE critical M2 tests: idempotent write-back under the sandbox's failure
 * modes. "A retry must not cause duplicate rescheduling."
 */
describe('Operation ledger idempotency [requires PostgreSQL]', () => {
  let prisma: PrismaService;
  let sim: SimTmsClient;
  let ledger: OperationLedgerService;
  let shipmentId: string;
  const AWB = 'E2E-LEDGER-0001';

  // The simulator accepts today through +3 days, excluding Sundays.
  const [firstDate, secondDate] = reattemptWindow().allowed;

  const cleanDb = async () => {
    // NOTE: keep the shipment row itself - tests reuse its id across cases.
    await prisma.conversation.deleteMany({ where: { shipment: { awb: AWB } } });
    await prisma.timelineEvent.deleteMany({ where: { shipment: { awb: AWB } } });
    await prisma.operation.deleteMany({ where: { shipment: { awb: AWB } } });
  };

  beforeAll(async () => {
    setAppConfig(loadConfig(process.env));
    prisma = new PrismaService();
    try {
      await prisma.$connect();
    } catch {
      // eslint-disable-next-line no-console
      console.warn('PostgreSQL not reachable - skipping ledger e2e suite.');
      return;
    }
    const brand = await prisma.brand.upsert({
      where: { name: 'Ledger Test' },
      update: {},
      create: { id: 'ledger-test', name: 'Ledger Test' },
    });
    const shipment = await prisma.shipment.upsert({
      where: { awb: AWB },
      update: {},
      create: { awb: AWB, brandId: brand.id, brandName: brand.name, addressCity: 'Mumbai', addressPincode: '400013' },
    });
    shipmentId = shipment.id;
  });

  afterAll(async () => {
    if (prisma) {
      await cleanDb().catch(() => undefined);
      await prisma.$disconnect();
    }
  });

  beforeEach(async () => {
    if (!shipmentId) return;
    await cleanDb();
    sim = new SimTmsClient();
    sim.seedShipment(AWB);
    ledger = new OperationLedgerService(prisma as never, sim as never);
  });

  it('elects one writer for concurrent confirmations', async () => {
    const input = {
      shipmentId, awb: AWB, type: 'SCHEDULE_REATTEMPT' as const,
      payload: { date: firstDate, slot: 'evening', note: 'test' },
    };
    const results = await Promise.all(Array.from({ length: 8 }, () => ledger.execute(input)));
    expect(results.some(r => r.ok)).toBe(true);
    expect(sim.writes).toHaveLength(1);
    expect((await prisma.operation.findFirstOrThrow({ where: { shipmentId } })).attemptCount).toBe(1);
  });

  it('writes once and verifies via a read-back', async () => {
    if (!shipmentId) return;
    const res = await ledger.execute({
      shipmentId,
      awb: AWB,
      type: 'SCHEDULE_REATTEMPT',
      payload: { date: firstDate, slot: 'evening', note: 'test' },
    });
    expect(res.ok).toBe(true);
    expect(res.deduped).toBeFalsy();
    expect((await sim.getShipment(AWB)).next_attempt).toEqual({ date: firstDate, slot: 'evening' });
    const op = await prisma.operation.findFirst({ where: { shipmentId } });
    expect(op?.status).toBe('COMPLETED');
    // The idempotency key was sent to the TMS.
    expect(sim.writes[0].idempotencyKey).toBe(op?.operationId);
  });

  it('dedupes a repeated logical write: no second TMS call', async () => {
    if (!shipmentId) return;
    const input = {
      shipmentId,
      awb: AWB,
      type: 'SCHEDULE_REATTEMPT' as const,
      payload: { date: firstDate, slot: 'evening', note: 'test' },
    };
    await ledger.execute(input);
    const callsAfterFirst = sim.writes.length;
    const res = await ledger.execute(input);
    expect(res.ok).toBe(true);
    expect(res.deduped).toBe(true);
    expect(sim.writes.length).toBe(callsAfterFirst); // no new TMS call
  });

  it('recovers a LOST RESPONSE via reconciliation without re-writing', async () => {
    if (!shipmentId) return;
    // Every write: the TMS applies it, then the response is lost (500).
    sim.loseResponseEvery = 1;
    const res = await ledger.execute({
      shipmentId,
      awb: AWB,
      type: 'SCHEDULE_REATTEMPT',
      payload: { date: firstDate, slot: 'morning', note: 'lost response test' },
    });
    // The write actually landed in the TMS...
    expect((await sim.getShipment(AWB)).next_attempt).toEqual({ date: firstDate, slot: 'morning' });
    // ...and the ledger established success via reconciliation, not by re-writing.
    expect(res.ok).toBe(true);
    expect(res.reconciled).toBe(true);
    expect(sim.writes.filter((w) => w.type === 'reattempt').length).toBe(1);
    const op = await prisma.operation.findFirst({ where: { shipmentId } });
    expect(op?.status).toBe('COMPLETED');
    expect(op?.reconciled).toBe(true);
  });

  it('does not retry 4xx business rejections and reports the code', async () => {
    if (!shipmentId) return;
    const res = await ledger.execute({
      shipmentId,
      awb: AWB,
      type: 'SCHEDULE_REATTEMPT',
      payload: { date: '2030-01-01', slot: 'evening', note: 'out of window' },
    });
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('BAD_DATE');
    expect((await sim.getShipment(AWB)).next_attempt).toBeNull(); // nothing applied
    expect(sim.rejectedWrites.length).toBe(1); // exactly one attempt, no blind retry
  });

  it('marks FAILED when a write truly did not land', async () => {
    if (!shipmentId) return;
    // Sim that always 500s BEFORE applying (a genuinely failed write).
    const { TmsApiError } = await import('../../src/tms/tms.types');
    class FlakyNoApply extends SimTmsClient {
      async reattempt(...args: Parameters<SimTmsClient['reattempt']>): ReturnType<SimTmsClient['reattempt']> {
        this.writeCalls.push({ awb: args[0], type: 'reattempt', idempotencyKey: args[3], payload: args[1] });
        throw new TmsApiError(500, 'DOWN', 'tms down', true);
      }
    }
    const flaky = new FlakyNoApply();
    flaky.seedShipment(AWB);
    const flakyLedger = new OperationLedgerService(prisma as never, flaky as never);
    const res = await flakyLedger.execute({
      shipmentId,
      awb: AWB,
      type: 'SCHEDULE_REATTEMPT',
      payload: { date: firstDate, slot: 'evening', note: 'down' },
    });
    expect(res.ok).toBe(false);
    const op = await prisma.operation.findFirst({ where: { shipmentId } });
    expect(op?.status).toBe('FAILED');
  });

  it('corrections (different payload) create a NEW operation and overwrite the slot', async () => {
    if (!shipmentId) return;
    await ledger.execute({
      shipmentId,
      awb: AWB,
      type: 'SCHEDULE_REATTEMPT',
      payload: { date: firstDate, slot: 'evening', note: 'first' },
    });
    const res = await ledger.execute({
      shipmentId,
      awb: AWB,
      type: 'SCHEDULE_REATTEMPT',
      payload: { date: secondDate, slot: 'morning', note: 'corrected' },
    });
    expect(res.ok).toBe(true);
    expect(res.deduped).toBeFalsy();
    expect((await sim.getShipment(AWB)).next_attempt).toEqual({ date: secondDate, slot: 'morning' });
    const ops = await prisma.operation.findMany({ where: { shipmentId } });
    expect(ops.length).toBe(2);
  });

  it('recovers an applied write after restart without resending or touching a fresh lease', async () => {
    const conv = await prisma.conversation.create({ data: {
      shipmentId, status: 'RESOLUTION_PENDING', ndrReason: 'CUSTOMER_NOT_REACHABLE', tmsApiKey: 'test-account',
    } });
    const input = { shipmentId, conversationId: conv.id, awb: AWB, type: 'SCHEDULE_REATTEMPT' as const,
      payload: { date: firstDate, slot: 'evening' } };
    const result = await ledger.execute(input);
    const where = { operationId: result.operationId };
    await prisma.operation.update({ where, data: { status: 'IN_PROGRESS', completedAt: null } });
    const read = jest.spyOn(sim, 'getShipment');
    await ledger.recoverExpired();
    expect(read).not.toHaveBeenCalled();
    await prisma.operation.update({ where, data: { updatedAt: new Date(Date.now() - 360000) } });
    await ledger.recoverExpired();
    expect(read).toHaveBeenCalledWith(AWB, 'test-account');
    expect(await prisma.operation.findUnique({ where })).toMatchObject({ status: 'COMPLETED', reconciled: true });
    expect(await prisma.conversation.findUnique({ where: { id: conv.id } })).toMatchObject({ status: 'RESOLVED' });
    expect((await ledger.execute(input)).deduped).toBe(true);
    expect(sim.writeCalls).toHaveLength(1);
  });

  it('deduplicates the same slot across agent and operator notes', async () => {
    const book = (note: string) => ledger.execute({ shipmentId, awb: AWB, type: 'SCHEDULE_REATTEMPT',
      payload: { date: firstDate, slot: 'evening', note } });
    const results = await Promise.all([book('agent'), book('desk')]);
    expect(new Set(results.map(r => r.operationId)).size).toBe(1);
    expect((await book('different operator')).deduped).toBe(true);
    expect(sim.writeCalls).toHaveLength(1);
  });

  it('retries only reads during a recovery outage and then verifies the original booking', async () => {
    const conv = await prisma.conversation.create({ data: { shipmentId, status: 'RESOLUTION_PENDING', ndrReason: 'ADDRESS_ISSUE' } });
    const result = await ledger.execute({ shipmentId, conversationId: conv.id, awb: AWB, type: 'SCHEDULE_REATTEMPT',
      payload: { date: firstDate, slot: 'evening' } });
    const where = { operationId: result.operationId };
    const updatedAt = new Date(Date.now() - 360000);
    await prisma.operation.update({ where, data: { status: 'IN_PROGRESS', completedAt: null, updatedAt } });
    jest.spyOn(sim, 'getShipment').mockRejectedValueOnce(new Error('offline'));
    await ledger.recoverExpired();
    expect(await prisma.operation.findUnique({ where })).toMatchObject({ status: 'VERIFY_PENDING' });
    await prisma.operation.update({ where, data: { updatedAt } });
    await ledger.recoverExpired();
    expect(await prisma.operation.findUnique({ where })).toMatchObject({ status: 'COMPLETED', reconciled: true });
    expect(sim.writeCalls).toHaveLength(1);
  });

  it('hands off an interrupted confirmation with no ledger entry exactly once', async () => {
    const conv = await prisma.conversation.create({ data: { shipmentId, status: 'RESOLUTION_PENDING',
      ndrReason: 'ADDRESS_ISSUE', updatedAt: new Date(Date.now() - 360000) } });
    await ledger.recoverExpired();
    await ledger.recoverExpired();
    expect(await prisma.conversation.findUnique({ where: { id: conv.id } })).toMatchObject({ status: 'HUMAN_TAKEOVER' });
    expect(await prisma.timelineEvent.count({ where: { conversationId: conv.id, type: 'HANDOFF_TO_OPS' } })).toBe(1);
    expect(sim.writes).toHaveLength(0);
  });
});
