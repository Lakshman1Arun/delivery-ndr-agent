import { reattemptWindow } from '../../src/agent/slot-parser';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { TmsClientService } from '../../src/tms/tms-client.service';
import { SimTmsClient } from '../../src/eval/sim-tms.client';
import { loadConfig, setAppConfig } from '../../src/config/configuration';
import { AgentOrchestrator } from '../../src/agent/agent.orchestrator';
import { RemindersService } from '../../src/reminders/reminders.service';

/**
 * Brand-policy enforcement tests (G2/G3).
 *
 * Covers the two remaining integration gaps:
 *   1. POST /api/ops/shipments/:awb/actions is blocked (400) when a brand's
 *      allowedActions does not contain the requested action - no ledger write,
 *      no shipment lastOutcome change.
 *   2. PUT /api/ops/brands/:id rejects an invalid allowedActions enum (400).
 *
 * Plus agent-level enforcement without touching the TMS:
 *   3. Orchestrator commit is blocked (POLICY_HANDOFF / HUMAN_TAKEOVER) with
 *      no write when a brand lacks the required allowedAction.
 *   4. maxReminders: 0 hands straight to ops (no reminder sent).
 *
 * Runs locally against SimTmsClient - no real sandbox, no credentials, no
 * live writes. Requires PostgreSQL (docker compose up db).
 */
describe('Brand policy enforcement [requires PostgreSQL]', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let sim: SimTmsClient;
  let agent: AgentOrchestrator;
  const key = 'test-only-brand-policy-operator-key-1234567890';
  const auth = 'Bearer ' + key;

  async function seedBrand(overrides: Record<string, unknown> = {}) {
    return prisma.brand.upsert({
      where: { name: 'Policy Brand ' + randomUUID().slice(0, 6) },
      update: {},
      create: { id: 'policy-brand-' + randomUUID().slice(0, 6), name: 'Policy Brand ' + randomUUID().slice(0, 6), ...overrides },
    });
  }

  async function seedShipment(brandId: string | null, brandName: string | null, tmsStatus = 'NDR') {
    const awb = 'POLICY-' + randomUUID();
    const shipment = await prisma.shipment.create({
      data: {
        awb, brandId, brandName,
        customerName: 'Policy Customer', customerPhone: '9000000002',
        addressLine1: '1, Test Street', addressCity: 'Mumbai', addressPincode: '400013',
        codAmount: 499, tmsStatus, itemSummary: 'Item x1',
        conversations: { create: { source: 'CHAT', status: 'AWAITING_CUSTOMER', tmsApiKey: 'test-only', ndrReason: 'CUSTOMER_NOT_REACHABLE' } },
      },
      include: { conversations: true },
    });
    sim.seedShipment(awb);
    sim.seedNdr(awb, 'CUSTOMER_NOT_REACHABLE');
    return shipment;
  }

  beforeAll(async () => {
    setAppConfig(loadConfig({ ...process.env, ENABLE_EVAL_ENDPOINTS: 'true', NDR_POLL_ENABLED: 'false' } as never));
    try {
      const p = new PrismaService();
      await p.$connect();
      await p.$disconnect();
    } catch {
      // eslint-disable-next-line no-console
      console.warn('PostgreSQL not reachable - skipping brand-policy e2e suite. Start the DB (docker compose up db).');
      return;
    }

    sim = new SimTmsClient();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TmsClientService)
      .useValue(sim)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    agent = app.get(AgentOrchestrator);


    const previous = process.env.OPS_API_KEY;
    process.env.OPS_API_KEY = key;
    (globalThis as any).__brandPolicyPreviousKey = previous;
  });

  afterAll(async () => {
    if (app) await app.close();
    const previous = (globalThis as any).__brandPolicyPreviousKey;
    if (previous === undefined) delete process.env.OPS_API_KEY;
    else process.env.OPS_API_KEY = previous;
  });

  afterEach(async () => {
    const shipment = { awb: { startsWith: "POLICY-" } };
    await prisma.timelineEvent.deleteMany({ where: { shipment } });
    await prisma.operation.deleteMany({ where: { shipment } });

    await prisma.conversation.deleteMany({ where: { shipment } });
    await prisma.shipment.deleteMany({ where: shipment });
    await prisma.brand.deleteMany({ where: { id: { startsWith: 'policy-brand-' } } });
  });

  it('blocks an operator action whose brand lacks the allowedAction (400, no write, no outcome change)', async () => {
    const brand = await seedBrand({ allowedActions: [] });
    const shipment = await seedShipment(brand.id, brand.name);

    const opsBefore = await prisma.operation.count({ where: { shipmentId: shipment.id } });
    const shipmentBefore = await prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id } });

    await request(app.getHttpServer())
      .post('/api/ops/shipments/' + shipment.awb + '/actions')
      .set('Authorization', auth)
      .send({ type: 'SCHEDULE_REATTEMPT', payload: { date: reattemptWindow().allowed[1], slot: 'evening' } })
      .expect(400);

    expect(await prisma.operation.count({ where: { shipmentId: shipment.id } })).toBe(opsBefore);
    const after = await prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
    expect(after.lastOutcome).toBe(shipmentBefore.lastOutcome);
    expect(after.tmsStatus).toBe(shipmentBefore.tmsStatus);
    // No TMS write reached the sim for this AWB.
    expect(sim.writeCalls.filter((w) => w.awb === shipment.awb)).toEqual([]);
  });

  it('allows an operator action when the brand contains the allowedAction', async () => {
    const brand = await seedBrand({ allowedActions: ['RESCHEDULE_DELIVERY', 'UPDATE_ADDRESS', 'SWITCH_TO_PREPAID', 'CONFIRM_RTO'] });
    const shipment = await seedShipment(brand.id, brand.name);

    await request(app.getHttpServer())
      .post('/api/ops/shipments/' + shipment.awb + '/actions')
      .set('Authorization', auth)
      .send({ type: 'SCHEDULE_REATTEMPT', payload: { date: reattemptWindow().allowed[1], slot: 'evening' } })
      .expect(201);

    const after = await prisma.shipment.findUniqueOrThrow({ where: { id: shipment.id } });
    expect(after.lastOutcome).toBe('REATTEMPT_SCHEDULED');
    expect(sim.writeCalls.filter((w) => w.awb === shipment.awb && w.type === 'reattempt')).toHaveLength(1);
  });

  it('rejects invalid allowedActions enum on PUT /api/ops/brands/:id (400)', async () => {
    const brand = await seedBrand({});
    await request(app.getHttpServer())
      .put('/api/ops/brands/' + brand.id)
      .set('Authorization', auth)
      .send({ allowedActions: ['NOT_A_REAL_ACTION'] })
      .expect(400);
    // Brand unchanged.
    const unchanged = await prisma.brand.findUnique({ where: { id: brand.id } });
    expect(unchanged!.allowedActions).toContain('RESCHEDULE_DELIVERY');
  });

  it('agent commit is blocked when brand lacks the action (POLICY_HANDOFF, no write)', async () => {
    const brand = await seedBrand();
    const shipment = await seedShipment(brand.id, brand.name);
    const conv = shipment.conversations[0];

    // Drive the conversation to AWAITING_CONFIRMATION with a REATTEMPT pending,
    // then confirm - commit-time brand check should hand off instead of writing.
    const date = reattemptWindow().allowed[1];
    const messages = await agent.processCustomerMessage(conv.id, 'Deliver on ' + date + ' evening', 'chat');
    expect((await prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } })).status).toBe('AWAITING_CONFIRMATION');
    await prisma.brand.update({ where: { id: brand.id }, data: { allowedActions: [] } });
    const confirm = await agent.processCustomerMessage(conv.id, 'yes', 'chat');

    const joined = [...messages, ...confirm].map((m) => m.text).join(' ');
    expect(joined).toMatch(/desk|review|handoff|operator/i);
    expect(sim.writeCalls.filter((w) => w.awb === shipment.awb)).toEqual([]);
    const saved = await prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } });
    expect(saved.status).toBe('HUMAN_TAKEOVER');
    expect(await prisma.timelineEvent.count({ where: { shipmentId: shipment.id, type: 'HANDOFF_TO_OPS' } })).toBe(1);
  });

  it('maxReminders: 0 hands straight to ops, no reminder sent', async () => {
    const brand = await seedBrand({ maxReminders: 0, reminderDelayMinutes: 0 });
    const shipment = await seedShipment(brand.id, brand.name);
    const conv = shipment.conversations[0];

    const result = await agent.sendReminder({ ...conv, shipment });
    expect(result).toBe(false);
    expect(sim.writeCalls.filter((w) => w.awb === shipment.awb)).toEqual([]);
    const saved = await prisma.conversation.findUniqueOrThrow({ where: { id: conv.id } });
    expect(saved).toMatchObject({ status: 'CLOSED', outcome: 'NO_REPLY_HANDOFF', reminderSentAt: null });
    expect(await prisma.timelineEvent.count({ where: { conversationId: conv.id, type: 'HANDOFF_TO_OPS' } })).toBe(1);
  });
});
