import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../src/prisma/prisma.service';
import { DeliveryCheckService } from '../../src/delivery-check/delivery-check.service';

describe('courier follow-up', () => {
  const db = new PrismaService();
  const courier = { getShipment: jest.fn() };
  const worker = new DeliveryCheckService(db, courier as never);
  const ids: string[] = [];

  async function seed(source = 'CHAT', optedOut = false) {
    const awb = 'CHECK-' + randomUUID();
    const s = await db.shipment.create({ data: {
      awb, optedOut, tmsStatus: 'REATTEMPT_SCHEDULED',
      conversations: { create: { source, status: 'RESOLVED', ndrReason: 'ADDRESS_ISSUE', tmsApiKey: 'test-only' } },
      operations: { create: {
        operationId: awb, type: 'UPDATE_ADDRESS', status: 'COMPLETED', payloadHash: awb,
        payload: {}, idempotencyKey: awb, completedAt: new Date(Date.now() - 86400000),
      } },
    } });
    ids.push(s.id);
    return s;
  }

  afterEach(async () => {
    const shipmentId = { in: ids };
    await db.timelineEvent.deleteMany({ where: { shipmentId } });
    await db.operation.deleteMany({ where: { shipmentId } });
    await db.conversation.deleteMany({ where: { shipmentId } });
    await db.shipment.deleteMany({ where: { id: shipmentId } });
    ids.length = 0;
    courier.getShipment.mockReset();
  });
  afterAll(() => db.$disconnect());

  it('revisits pending cases and stops on a verified delivery', async () => {
    const s = await seed();
    await seed('EVAL_SIM');
    await seed('CHAT', true);
    courier.getShipment.mockResolvedValueOnce({ awb: s.awb, status: 'OUT_FOR_DELIVERY' })
      .mockResolvedValueOnce({ awb: s.awb, status: 'DELIVERED' });
    await Promise.all([worker.tick(), worker.tick()]);
    await worker.tick();
    expect(courier.getShipment).toHaveBeenCalledTimes(1);
    expect(courier.getShipment).toHaveBeenCalledWith(s.awb, 'test-only');
    await db.timelineEvent.updateMany({ where: { shipmentId: s.id }, data: { createdAt: new Date(Date.now() - 7 * 3600000) } });
    await worker.tick();
    await worker.tick();
    expect(courier.getShipment).toHaveBeenCalledTimes(2);
    expect((await db.shipment.findUniqueOrThrow({ where: { id: s.id } })).tmsStatus).toBe('DELIVERED');
  });

  it('isolates missing and mismatched shipments and continues with the next case', async () => {
    const rows = await Promise.all([seed(), seed(), seed(), seed()]);
    courier.getShipment.mockImplementation(async (awb: string) => {
      if (awb === rows[0].awb) throw new Error('Unknown AWB');
      return { awb: awb === rows[1].awb ? 'WRONG' : awb, status: 'DELIVERED' };
    });
    await worker.tick();
    await worker.tick();
    expect(courier.getShipment).toHaveBeenCalledTimes(4);
    const events = await db.timelineEvent.findMany({ where: { shipmentId: { in: ids } } });
    expect(events.filter(e => e.type === 'DELIVERY_CHECK_FAILED')).toHaveLength(2);
    expect(events.filter(e => e.type === 'DELIVERY_CHECK')).toHaveLength(2);
  });

  it('rechecks failed reads after ten minutes without waiting six hours', async () => {
    const s = await seed();
    courier.getShipment.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ awb: s.awb, status: 'DELIVERED' });
    await worker.tick();
    await db.timelineEvent.updateMany({ where: { shipmentId: s.id }, data: { createdAt: new Date(Date.now() - 11 * 60000) } });
    await worker.tick();
    expect((await db.shipment.findUniqueOrThrow({ where: { id: s.id } })).tmsStatus).toBe('DELIVERED');
  });
});
