import { PrismaService } from '../../src/prisma/prisma.service';
import { OperationLedgerService } from '../../src/tms/operation-ledger.service';
import { SimTmsClient } from '../../src/eval/sim-tms.client';
import { TimelineService } from '../../src/timeline/timeline.service';
import { AgentOrchestrator } from '../../src/agent/agent.orchestrator';
import { LlmService } from '../../src/agent/llm/llm.service';
import { loadConfig, setAppConfig } from '../../src/config/configuration';
import { Shipment } from '@prisma/client';
import { reattemptWindow } from '../../src/agent/slot-parser';

/**
 * Tanglish (Tamil written in Roman script) end-to-end through the real
 * AgentOrchestrator with a simulated TMS: language detection, date/slot
 * parsing, confirmation flow and the idempotent TMS write-back.
 *
 * Run with: npm run test:int   (needs PostgreSQL)
 */
describe('Tanglish end-to-end [requires PostgreSQL]', () => {
  let prisma: PrismaService;
  let sim: SimTmsClient;
  let orchestrator: AgentOrchestrator;
  const brandId = 'tanglish-test';
  let n = 0;

  const cleanDb = async () => {
    await prisma.conversation.deleteMany({ where: { shipment: { awb: { startsWith: 'TANG-E2E-' } } } });
    await prisma.timelineEvent.deleteMany({ where: { shipment: { awb: { startsWith: 'TANG-E2E-' } } } });
    await prisma.operation.deleteMany({ where: { shipment: { awb: { startsWith: 'TANG-E2E-' } } } });
    await prisma.ndrEvent.deleteMany({ where: { awb: { startsWith: 'TANG-E2E-' } } });
    await prisma.shipment.deleteMany({ where: { awb: { startsWith: 'TANG-E2E-' } } });
  };

  const newShipment = async (): Promise<Shipment> => {
    n += 1;
    const awb = `TANG-E2E-${n}`;
    const shipment = await prisma.shipment.upsert({
      where: { awb },
      update: {},
      create: {
        awb,
        brandId,
        brandName: 'Tanglish Test',
        customerName: 'Tanglish Customer',
        preferredLanguage: null,
        addressLine1: '1, Test Street',
        addressCity: 'Mumbai',
        addressPincode: '400013',
        codAmount: 499,
        tmsStatus: 'NDR',
        itemSummary: 'Item x1',
      },
    });
    sim.seedShipment(awb);
    return shipment;
  };

  const newConv = async (shipment: Shipment) => {
    const { conversation } = await orchestrator.startConversation(shipment, {
      source: 'TANG_TEST',
      reasonCode: 'CUSTOMER_NOT_REACHABLE',
    });
    return conversation;
  };

  const send = async (conversationId: string, text: string) => {
    const msgs = await orchestrator.processCustomerMessage(conversationId, text, 'tanglish-test');
    return msgs.map((m) => m.text);
  };

  const languageOf = async (conversationId: string): Promise<string | null> => {
    const conv = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } });
    return conv.language;
  };

  beforeAll(async () => {
    setAppConfig(loadConfig(process.env));
    prisma = new PrismaService();
    try {
      await prisma.$connect();
    } catch {
      // eslint-disable-next-line no-console
      console.warn('PostgreSQL not reachable - skipping tanglish e2e suite.');
      return;
    }
    await cleanDb();

    await prisma.brand.upsert({
      where: { name: 'Tanglish Test' },
      update: {},
      create: { id: brandId, name: 'Tanglish Test' },
    });

    sim = new SimTmsClient();
    const timeline = new TimelineService(prisma as never);
    const llm = new LlmService();
    const ledger = new OperationLedgerService(prisma as never, sim as never);
    orchestrator = new AgentOrchestrator(prisma as never, ledger as never, sim as never, timeline, llm);
  });

  afterAll(async () => {
    if (prisma) {
      await cleanDb().catch(() => undefined);
      await prisma.$disconnect();
    }
  });

  it('detects tanglish, understands the denial and asks to return the order (no write before confirmation)', async () => {
    if (!orchestrator) return;
    const shipment = await newShipment();
    const conversation = await newConv(shipment);
    expect(conversation.language).toBeNull();

    const [summary] = await send(conversation.id, 'naan panguya order-vum illa');
    expect(await languageOf(conversation.id)).toBe('tanglish');
    expect(summary).toMatch(/Purintha/);
    expect(summary).toMatch(/thiruppi anuppalaa/);
    // No TMS write until the customer confirms.
    expect((await sim.getShipment(shipment.awb)).status).toBe('NDR');
    expect(sim.writes.filter((w) => w.awb === shipment.awb)).toHaveLength(0);
  });

  it('executes the RTO write-back exactly once on confirmation', async () => {
    if (!orchestrator) return;
    const shipment = await newShipment();
    const conversation = await newConv(shipment);
    await send(conversation.id, 'naan panguya order-vum illa');
    const [confirmed] = await send(conversation.id, 'sari');
    expect(confirmed).toMatch(/Urathippaduthadhathu/);
    expect(confirmed).toMatch(/thiruppi anupppadugiradhu/);

    const tms = await sim.getShipment(shipment.awb);
    expect(tms.status).toBe('RTO_CONFIRMED');
    expect(sim.writes.filter((w) => w.awb === shipment.awb)).toHaveLength(1);
    expect(sim.writes[0].type).toBe('rto');
  });

  it('understands maalai and books an evening re-attempt after confirmation', async () => {
    if (!orchestrator) return;
    const shipment = await newShipment();
    const conversation = await newConv(shipment);

    const [summary] = await send(conversation.id, reattemptWindow().allowed[1] + ' maalai vazhukkirom');
    expect(await languageOf(conversation.id)).toBe('tanglish');
    expect(summary).toMatch(/Purindhu/);
    expect(summary).toMatch(/maalai/);
    // Nothing written until the customer confirms.
    expect((await sim.getShipment(shipment.awb)).next_attempt).toBeNull();

    const [confirmed] = await send(conversation.id, 'sari');
    expect(confirmed).toMatch(/Muidindhu/);
    expect(confirmed).toMatch(/thittamidappathu/);

    const tms = await sim.getShipment(shipment.awb);
    expect(tms.next_attempt).not.toBeNull();
    expect(tms.next_attempt!.slot).toBe('evening');
    const reattemptWrites = sim.writes.filter((w) => w.awb === shipment.awb);
    expect(reattemptWrites).toHaveLength(1);
    expect(reattemptWrites[0].type).toBe('reattempt');
    expect(reattemptWrites[0].payload).toMatchObject({ slot: 'evening' });
  });

  it('understands the demo Tanglish evening request and confirmation', async () => {
    const shipment = await newShipment();
    const conversation = await newConv(shipment);
    await send(conversation.id, reattemptWindow().allowed[1] + ' saayangaalam anuppunga');
    await send(conversation.id, 'Aama, sari');
    expect((await sim.getShipment(shipment.awb)).next_attempt?.slot).toBe('evening');
    const [late] = await send(conversation.id, 'Aama, sari');
    expect(late).toMatch(/already book aayiduchu/);
  });

  it('parses kaalai as morning and acknowledges a repeated confirmation after resolution', async () => {
    if (!orchestrator) return;
    const shipment = await newShipment();
    const conversation = await newConv(shipment);

    await send(conversation.id, reattemptWindow().allowed[1] + ' kaalai vazhukkirom');
    const [confirmed] = await send(conversation.id, 'haan sahi hai');
    expect(confirmed).toMatch(/Muidindhu/);
    const tms = await sim.getShipment(shipment.awb);
    expect(tms.next_attempt!.slot).toBe('morning');

    const before = sim.writes.filter((w) => w.awb === shipment.awb).length;
    const [late] = await send(conversation.id, 'haan sahi hai');
    expect(late).toMatch(/already book aayiduchu/);
    expect(sim.writes.filter((w) => w.awb === shipment.awb)).toHaveLength(before);
  });

  it('retains the slot on date changes, rejects stale yes and waits for the revised approval', async () => {
    const shipment = await newShipment();
    const conv = await newConv(shipment);
    const [first, second] = reattemptWindow().allowed;
    const reply = (text: string) => send(conv.id, text);
    const writes = () => sim.writes.filter(w => w.awb === shipment.awb);
    await reply(first + ' afternoon');
    expect((await reply('Yes, but change the date'))[0]).toMatch(/day/i);
    await reply('yes');
    expect(writes()).toHaveLength(0);
    const [summary] = await reply(second);
    expect(summary).toMatch(/afternoon/i);
    expect(writes()).toHaveLength(0);
    await reply('yes confirm');
    await reply('yes');
    expect(writes()).toHaveLength(1);
    expect((await sim.getShipment(shipment.awb)).next_attempt).toEqual({ date: second, slot: 'afternoon' });
  });

  it('keeps the date on time edits and clears approval when a return is questioned', async () => {
    const shipment = await newShipment();
    const conv = await newConv(shipment);
    const date = reattemptWindow().allowed[1];
    const reply = (text: string) => send(conv.id, text);
    await reply(date + ' morning');
    await reply('change the time');
    expect((await reply('evening'))[0]).toMatch(/evening/i);
    await reply('return my order');
    await reply('Can I return it later?');
    await reply('yes');
    await reply('do not send it back');
    await reply('yes');
    expect(sim.writes.filter(w => w.awb === shipment.awb)).toHaveLength(0);
  });

  it('honours the brand on opening, language fallback, handoff, reminders and STOP', async () => {
    const original = await prisma.brand.findUniqueOrThrow({ where: { id: brandId } });
    const { tone, languages, allowedActions, maxReminders } = original;
    try {
      await prisma.brand.update({ where: { id: brandId }, data: {
        languages: ['hi'], tone: 'formal', allowedActions: [], maxReminders: 0,
      } });
      const shipment = await newShipment();
      const conv = await newConv(shipment);
      const first = await prisma.message.findFirstOrThrow({ where: { conversationId: conv.id } });
      expect(first.text).toMatch(/डिलीवरी सूचना/);
      expect(first.language).toBe('hi');
      expect((await send(conv.id, 'return my order'))[0]).toMatch(/टीम/);
      expect((await prisma.conversation.findUniqueOrThrow({ where: {id: conv.id} })).status).toBe('HUMAN_TAKEOVER');
      expect(sim.writes.filter(w => w.awb === shipment.awb)).toHaveLength(0);
      await send(conv.id, 'STOP');
      expect((await sim.getShipment(shipment.awb)).opted_out).toBe(true);

      const other = await newShipment();
      const silent = await newConv(other);
      await orchestrator.sendReminder({ ...silent, shipment: other });
      expect(await prisma.message.count({ where: { conversationId: silent.id } })).toBe(1);
      expect((await prisma.conversation.findUniqueOrThrow({ where: { id: silent.id } })).outcome).toBe('NO_REPLY_HANDOFF');
    } finally {
      await prisma.brand.update({ where: { id: brandId }, data: { tone, languages, allowedActions, maxReminders } });
    }
  });

  it('revalidates policy at confirmation after the operator changes it', async () => {
    const shipment = await newShipment();
    const conv = await newConv(shipment);
    const original = await prisma.brand.findUniqueOrThrow({ where: { id: brandId } });
    await send(conv.id, reattemptWindow().allowed[1] + ' evening');
    try {
      await prisma.brand.update({ where: { id: brandId }, data: { allowedActions: [], languages: ['ta'] } });
      const messages = await send(conv.id, 'yes');
      expect(messages[0]).toMatch(/டெலிவரி/);
      expect(sim.writes.filter(w => w.awb === shipment.awb)).toHaveLength(0);
      expect(await languageOf(conv.id)).toBe('ta');
    } finally {
      await prisma.brand.update({ where: { id: brandId }, data: { allowedActions: original.allowedActions, languages: original.languages } });
    }
  });
});
