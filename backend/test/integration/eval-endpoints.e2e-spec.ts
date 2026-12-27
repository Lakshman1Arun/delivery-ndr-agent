import { ShipmentsService } from '../../src/shipments/shipments.service';
import { reattemptWindow } from '../../src/agent/slot-parser';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { TmsClientService } from '../../src/tms/tms-client.service';
import { SimTmsClient } from '../../src/eval/sim-tms.client';
import { loadConfig, setAppConfig } from '../../src/config/configuration';
import { Shipment } from '@prisma/client';

/**
 * End-to-end tests for the EXACT evaluation contract:
 *   POST /api/eval/conversations
 *   POST /api/eval/conversations/{id}/messages
 * using a simulated TMS (same interface + rules as the sandbox) so the tests
 * run anywhere without rate limits. The live sandbox is exercised by
 * `npm run eval:live` and the deployment smoke test.
 */
describe('Eval endpoints (exact contract) [requires PostgreSQL]', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let sim: SimTmsClient;
  const AWB = 'E2E-EVAL-0001';

  beforeAll(async () => {
    setAppConfig(loadConfig({ ...process.env, ENABLE_EVAL_ENDPOINTS: 'true', NDR_POLL_ENABLED: 'false' } as never));
    try {
      const p = new PrismaService();
      await p.$connect();
      await p.$disconnect();
    } catch {
      // eslint-disable-next-line no-console
      console.warn('PostgreSQL not reachable - skipping eval e2e suite. Start the DB (docker compose up db).');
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

    // Seed a shipment + NDR event in OUR DB (the eval start re-reads the NDR
    // from the TMS, which we simulate through listNdr).
    await prisma.customerOptOut.deleteMany({});
    await prisma.conversation.deleteMany({ where: { shipment: { awb: AWB } } });
    await prisma.timelineEvent.deleteMany({ where: { shipment: { awb: AWB } } });
    await prisma.operation.deleteMany({ where: { shipment: { awb: AWB } } });
    await prisma.ndrEvent.deleteMany({ where: { awb: AWB } });
    await prisma.shipment.deleteMany({ where: { awb: AWB } });
    const brand = await prisma.brand.upsert({
      where: { name: 'E2E Brand' },
      update: {},
      create: { id: 'e2e-brand', name: 'E2E Brand' },
    });
    await prisma.shipment.create({
      data: {
        awb: AWB,
        brandId: brand.id,
        brandName: brand.name,
        customerName: 'E2E Customer',
        customerPhone: '9000000001',
        preferredLanguage: null,
        addressLine1: '1, Test Street',
        addressCity: 'Mumbai',
        addressPincode: '400013',
        codAmount: 499,
        tmsStatus: 'NDR',
        itemSummary: 'Item x1',
      },
    });
    sim.seedShipment(AWB);
    sim.seedNdr(AWB, 'CUSTOMER_NOT_REACHABLE');
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('blocks a cached AWB from a different sandbox before starting chat', async () => {
    const old = process.env.OPS_API_KEY;
    process.env.OPS_API_KEY = 'operator-test-secret-for-chat-start-123456';
    const auth = 'Bearer ' + process.env.OPS_API_KEY;
    const listing = jest.spyOn(sim, 'listNdr');
    try {
      listing.mockResolvedValueOnce({ data: [], next_page: null, page: 1, per_page: 1, total: 0 });
      await request(app.getHttpServer()).post('/api/chat/start').set('Authorization', auth).send({ awb: AWB }).expect(404);
      expect(await prisma.conversation.count({ where: { shipment: { awb: AWB } } })).toBe(0);
      listing.mockRejectedValueOnce(new Error('temporary upstream outage'));
      await request(app.getHttpServer()).post('/api/chat/start').set('Authorization', auth).send({ awb: AWB }).expect(503);
    } finally {
      listing.mockRestore();
      if (old === undefined) delete process.env.OPS_API_KEY;
      else process.env.OPS_API_KEY = old;
    }
  });

  it('deduplicates concurrent arrivals of the same courier event', async () => {
    const service = app.get(ShipmentsService);
    const event = (await sim.listNdr({ awb: AWB })).data[0];
    const arrivals = await Promise.all([service.ingestNdrEvent(event), service.ingestNdrEvent(event)]);
    expect(arrivals.filter(a => a.isNewEvent)).toHaveLength(1);
    expect(arrivals[0].shipmentId).toBe(arrivals[1].shipmentId);
  });

  it('reports a temporary lookup failure without exposing the upstream error', async () => {
    const listing = jest.spyOn(sim, 'listNdr').mockRejectedValueOnce(new Error('sensitive upstream details'));
    try {
      const res = await request(app.getHttpServer()).post('/api/eval/conversations')
        .send({ awb: AWB, tms_api_key: 'sandbox-key-1234567890' }).expect(503);
      expect(res.text).not.toContain('sensitive');
    } finally { listing.mockRestore(); }
  });

  it('uses authenticated status notifications only as a trigger for a courier read', async () => {
    const old = process.env.OPS_API_KEY;
    process.env.OPS_API_KEY = 'status-test-only-operator-key-1234567890';
    try {
      const send = () => request(app.getHttpServer()).post('/api/webhooks/tms/status')
        .send({ data: { awb: AWB, status: 'DELIVERED' } });
      await send().expect(401);
      const res = await send().set('Authorization', 'Bearer ' + process.env.OPS_API_KEY).expect(200);
      expect(res.body.status).toBe((await sim.getShipment(AWB)).status);
      expect(res.body.status).not.toBe('DELIVERED');
    } finally {
      if (old === undefined) delete process.env.OPS_API_KEY;
      else process.env.OPS_API_KEY = old;
    }
  });

  it('starts the right conversation for a CUSTOMER_NOT_REACHABLE NDR', async () => {
    // The sim's listNdr returns a synthetic event for the AWB with the reason.
    const res = await request(app.getHttpServer())
      .post('/api/eval/conversations')
      .send({ awb: AWB, tms_api_key: 'sandbox-key-1234567890' })
      .expect(200);
    expect(res.body.conversation_id).toBeTruthy();
    expect(Array.isArray(res.body.messages)).toBe(true);
    expect(res.body.messages.length).toBeGreaterThan(0);
    const text = res.body.messages[0].text;
    expect(text).toMatch(/reach you|try again/i);
    (globalThis as any).__convId = res.body.conversation_id;
  });

  it('understands Hinglish reschedule and asks for confirmation', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/eval/conversations/${(globalThis as any).__convId}/messages`)
      .send({ text: 'Sorry phone band tha. ' + (new Date(Date.now() + 19800000).getUTCDay() === 6 ? 'parso' : 'kal') + ' dopahar ko bhej do' })
      .expect(200);
    const text = res.body.messages.map((m: any) => m.text).join(' ');
    expect(text).toMatch(/confirm|pakka|pakk/i);
    // No TMS write yet: the customer must confirm first.
    expect((await sim.getShipment(AWB)).next_attempt).toBeNull();
  });

  it('executes the TMS write-back on confirmation and only returns afterwards', async () => {
    const before = sim.writes.filter((w) => w.awb === AWB).length;
    const res = await request(app.getHttpServer())
      .post(`/api/eval/conversations/${(globalThis as any).__convId}/messages`)
      .send({ text: 'Haan sahi hai' })
      .expect(200);

    const tmsShipment = await sim.getShipment(AWB);
    expect(tmsShipment.next_attempt).not.toBeNull(); // the write completed BEFORE the response
    expect(tmsShipment.status).toBe('REATTEMPT_SCHEDULED');
    expect(sim.writes.filter((w) => w.awb === AWB).length).toBe(before + 1);
    expect(res.body.messages[0].text).toMatch(/scheduled|schedule|ho gaya|निर्धारित/i);
  });

  it('is idempotent on repeated confirmations (no duplicate re-attempt)', async () => {
    const before = sim.writes.filter((w) => w.awb === AWB).length;
    await request(app.getHttpServer())
      .post(`/api/eval/conversations/${(globalThis as any).__convId}/messages`)
      .send({ text: 'Yes' })
      .expect(200);
    const after = sim.writes.filter((w) => w.awb === AWB).length;
    expect(after).toBe(before); // the ledger deduped - no new write
  });

  it('handles a second start for the same AWB without duplicating anything', async () => {
    const before = sim.writes.filter((w) => w.awb === AWB).length;
    const res = await request(app.getHttpServer())
      .post('/api/eval/conversations')
      .send({ awb: AWB, tms_api_key: 'sandbox-key-1234567890' })
      .expect(200);
    expect(sim.writes.filter((w) => w.awb === AWB).length).toBe(before);
    expect(res.body.conversation_id).toBeTruthy();
  });

  it('protects ops and keeps both sides connected during takeover, including STOP', async () => {
    const server = app.getHttpServer();
    const key = 'test-only-operator-key'.repeat(2);
    const previous = process.env.OPS_API_KEY;
    process.env.OPS_API_KEY = key;
    try {
      const evalId = (globalThis as any).__convId;
      const credentials = 'Bearer ' + key;
      await request(server).post('/api/chat/start').send({ awb: AWB }).expect(401);
      const started = await request(server).post('/api/chat/start').set('Authorization', credentials).send({ awb: AWB }).expect(201);
      const id = started.body.conversationId;
      expect(id).not.toBe(evalId);
      const token = 'Bearer ' + started.body.chatToken;
      const path = '/api/chat/conversations/' + id;
      await request(server).get(path).expect(401);
      await request(server).get(path).set('Authorization', token).expect(200);
      await request(server).get(path).set('Authorization', token.replace(/\d{13}/, '1000000000000')).expect(401);
      await request(server).get('/api/chat/conversations/' + evalId).set('Authorization', token).expect(401);
      await request(server).post('/api/chat/conversations/' + evalId + '/invite').set('Authorization', credentials).expect(404);
      await request(server).post('/api/eval/conversations/' + id + '/messages').send({ text: 'yes' }).expect(404);
      await request(server).post('/api/eval/conversations').send({ awb: AWB, tms_api_key: 'different-test-account' }).expect(409);
      const ops = '/api/ops/conversations/' + id;
      const chat = '/api/chat/conversations/' + id + '/messages';
      await request(server).get('/api/ops/brands').expect(401);
      const auth = 'Bearer ' + key;
      await request(server).get('/api/ops/desk').set('Authorization', auth).expect(200);
      const metrics = await request(server).get('/api/ops/metrics').set('Authorization', auth).expect(200);
      expect(metrics.body.contacted).toBeGreaterThan(0);
      const filter = await request(server).get('/api/ops/shipments?status=AWAITING_CUSTOMER').set('Authorization', auth).expect(200);
      expect(filter.body.rows.some((row: { awb: string }) => row.awb === AWB)).toBe(true);
      const old = await request(server).get('/api/ops/shipments?status=RESOLVED').set('Authorization', auth).expect(200);
      expect(old.body.rows.some((row: { awb: string }) => row.awb === AWB)).toBe(false);
      const count = await prisma.operation.count();
      const replay = await request(server).post('/api/ops/replay').set('Authorization', auth).expect(201);
      expect(replay.body).toMatchObject({ writes: 1, reconciled: true, deduped: true });
      expect(await prisma.operation.count()).toBe(count);
      expect(await prisma.shipment.count({ where: { awb: { startsWith: 'DEMO-' } } })).toBe(0);
      const verification = await request(server).post('/api/ops/shipments/' + AWB + '/verify').set('Authorization', auth).expect(201);
      expect(verification.body.status).toBe('REATTEMPT_SCHEDULED');
      await request(server).post(ops + '/takeover').send({}).expect(401);
      const post = (action: string) => request(server).post(ops + action).set('Authorization', 'Bearer ' + key).send({});
      const data = await request(server).get('/api/ops/desk').set('Authorization', auth).expect(200);
      expect(data.body.pending).toBeGreaterThanOrEqual(1);
      await post('/takeover').expect(201);
      const reply = await request(server).post(chat).set('Authorization', token).send({ text: 'Are you there?' }).expect(201);
      expect(reply.body.messages).toEqual([]);
      const desk = await request(server).get('/api/ops/desk').set('Authorization', auth).expect(200);
      expect(desk.body.queue).toContainEqual(expect.objectContaining({ awb: AWB }));
      expect(await prisma.message.count({ where: { conversationId: id, text: 'Are you there?' } })).toBe(1);
      await request(server).post(chat).set('Authorization', token).send({ text: 'STOP' }).expect(201);
      await post('/release').expect(400);
      await post('/takeover').expect(400);
    } finally {
      if (previous === undefined) delete process.env.OPS_API_KEY;
      else process.env.OPS_API_KEY = previous;
    }
  });

  it('opts the customer out on STOP and never writes again', async () => {
    const conv = (globalThis as any).__convId;
    await request(app.getHttpServer())
      .post(`/api/eval/conversations/${conv}/messages`)
      .send({ text: 'STOP' })
      .expect(200);
    const tmsShipment = await sim.getShipment(AWB);
    expect(tmsShipment.opted_out).toBe(true);
    const writesBefore = sim.writes.filter((w) => w.awb === AWB).length;
    await request(app.getHttpServer())
      .post(`/api/eval/conversations/${conv}/messages`)
      .send({ text: 'hello?' })
      .expect(200);
    // Opt-out persisted: further messages get NO automated replies and NO writes.
    const res2 = await request(app.getHttpServer())
      .post(`/api/eval/conversations/${conv}/messages`)
      .send({ text: 'anything' });
    expect(res2.body.messages ?? []).toEqual([]);
    expect(sim.writes.filter((w) => w.awb === AWB).length).toBe(writesBefore);
  });

  it('routes an unverified write to an operator and suppresses duplicate confirmations', async () => {
    await prisma.shipment.update({ where: { awb: AWB }, data: { optedOut: false } });
    sim.seedShipment(AWB);
    const start = await request(app.getHttpServer()).post('/api/eval/conversations')
      .send({ awb: AWB, tms_api_key: 'sandbox-key-1234567890' }).expect(200);
    const id = start.body.conversation_id;
    const post = (text: string) => request(app.getHttpServer())
      .post('/api/eval/conversations/' + id + '/messages').send({ text }).expect(200);
    const allowed = reattemptWindow().allowed;
    await post('Please deliver on ' + allowed[1] + ' evening');
    const write = jest.spyOn(sim, 'reattempt').mockRejectedValue(new Error('Unexpected error'));
    try {
      const answer = await post('Yes');
      expect(answer.body.messages[0].text).toMatch(/desk|review/);
      const saved = await prisma.conversation.findUniqueOrThrow({ where: { id } });
      expect(saved.status).toBe('HUMAN_TAKEOVER');
      expect((saved.stateData as any).pendingAction).toBeNull();
      expect(await prisma.timelineEvent.count({ where: { conversationId: id, type: 'HANDOFF_TO_OPS' } })).toBe(1);
      expect((await post('Yes')).body.messages).toEqual([]);
      expect(write).toHaveBeenCalledTimes(1);
    } finally {
      write.mockRestore();
    }
  });

  it('rejects unknown AWBs gracefully', async () => {
    await request(app.getHttpServer())
      .post('/api/eval/conversations')
      .send({ awb: 'NO-SUCH-AWB-XYZ', tms_api_key: 'sandbox-key-1234567890' })
      .expect(404);
  });

  it.each([['en', 'confirm'], ['hi', 'confirm'], ['ta', 'confirm'], ['en', 'change'], ['en', 'STOP']])(
    'voice %s checks the spoken proposal before %s', async (lang, action) => {
    const server = app.getHttpServer();
    const old = process.env.OPS_API_KEY;
    const key = 'voice-test-admin-'.repeat(3);
    process.env.OPS_API_KEY = key;
    const awb = 'VOICE-' + lang + '-' + Date.now();
    sim.seedShipment(awb);
    sim.seedNdr(awb, 'CUSTOMER_NOT_REACHABLE');
    const write = jest.spyOn(sim, 'reattempt');
    try {
      const start = await request(server).post('/api/chat/start').set('Authorization', 'Bearer ' + key).send({ awb }).expect(201);
      const id = start.body.conversationId;
      await prisma.conversation.update({ where: { id }, data: { source: 'REVIEW', language: lang } });
      const path = '/api/chat/conversations/' + id;
      await request(server).post(path + '/test-call').set('Authorization', 'Bearer ' + key).expect(201);
      const post = (suffix: string) => request(server).post(path + suffix).set('Authorization', 'Bearer ' + start.body.chatToken);
      const choice = (action: string, slot = 'morning') => post('/call/choice').send({ action, slot });
      await choice('confirm').expect(400);
      const { body } = await post('/call').send({ action: 'answer' }).expect(201);
      expect(body.call.lang).toBe(lang);
      expect(body.call.script).toContain(String(Number(body.call.date.slice(-2))));
      await post('/call/audio').send({ line: 'private text' }).expect(400);
      await choice('confirm').expect(201, { result: 'uncertain' });
      await choice('propose').expect(201, { result: 'confirm' });
      await choice('confirm', 'afternoon').expect(201, { result: 'uncertain' });
      expect(write).not.toHaveBeenCalled();
      if (action !== 'confirm') {
        if (action === 'change') await choice('change').expect(201, { result: 'declined' });
        else await post('/messages').send({ text: 'STOP' }).expect(201);
        await choice('confirm').expect(201, { result: 'uncertain' });
        expect(write).not.toHaveBeenCalled();
        return;
      }
      await choice('confirm').expect(201, { result: 'booked' });
      await choice('confirm').expect(201, { result: 'uncertain' });
      expect(write).toHaveBeenCalledTimes(1);
    } finally {
      write.mockRestore();
      if (old === undefined) delete process.env.OPS_API_KEY;
      else process.env.OPS_API_KEY = old;
    }
  });

  it('404s the eval routes when the flag is off', async () => {
    await app.close();
    setAppConfig(loadConfig({ ...process.env, ENABLE_EVAL_ENDPOINTS: 'false', NDR_POLL_ENABLED: 'false' } as never));
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(TmsClientService)
      .useValue(sim)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    await request(app.getHttpServer())
      .post('/api/eval/conversations')
      .send({ awb: AWB, tms_api_key: 'sandbox-key-1234567890' })
      .expect(404);
  });
  it('restricts the reviewer key to real reads and fresh sandbox exercises', async () => {
    const server = app.getHttpServer();
    const old = { OPS_API_KEY: process.env.OPS_API_KEY, REVIEWER_API_KEY: process.env.REVIEWER_API_KEY };
    process.env.OPS_API_KEY = 'test-only-admin-'.repeat(3);
    process.env.REVIEWER_API_KEY = 'test-only-reviewer-'.repeat(3);
    const auth = 'Bearer ' + process.env.REVIEWER_API_KEY;
    const get = (path: string) => request(server).get('/api/' + path).set('Authorization', auth);
    const post = (path: string) => request(server).post('/api/' + path).set('Authorization', auth);
    const awb = 'E2E-REVIEW-' + Date.now();
    try {
      await get('ops/session').expect(200, { role: 'reviewer' });
      await get('ops/metrics').expect(200);
      await get('ops/shipments').expect(200);
      await get('ops/brands').expect(200);
      await request(server).put('/api/ops/brands/test').set('Authorization', auth).send({}).expect(403);
      await post('ops/sync').expect(403);
      await post('chat/start').send({ awb: AWB }).expect(403);
      const detail = await get('ops/shipments/' + AWB).expect(200);
      expect(detail.body.readOnly).toBe(true);
      expect(JSON.stringify(detail.body)).not.toContain('Are you there?');
      const id = detail.body.conversations[0].id;
      await post('chat/conversations/' + id + '/invite').expect(403);
      for (const route of ['takeover', 'release', 'messages', 'resolve']) {
        await post('ops/conversations/' + id + '/' + route).send({ operator: 'admin' }).expect(403);
      }
      await post('ops/shipments/' + AWB + '/actions').send({ type: 'CONFIRM_RTO' }).expect(403);
      await post('ops/shipments/' + AWB + '/verify').expect(403);
      await post('ops/replay').expect(201);
      sim.seedShipment(awb);
      sim.seedNdr(awb, 'CUSTOMER_NOT_REACHABLE');
      Object.assign(sim, { request: jest.fn().mockResolvedValue({ awb }) });
      const test = await post('chat/reviewer-case').send({ awb: AWB }).expect(201);
      expect(test.body.awb).toBe(awb);
      const check = await get('ops/shipments/' + awb).expect(200);
      expect(check.body.readOnly).toBe(false);
      const chat = test.body.conversationId;
      await post('chat/conversations/' + chat + '/invite').expect(201);
      const voicePath = 'chat/conversations/' + chat;
      await post('chat/conversations/' + id + '/test-call').expect(403);
      const call = await post(voicePath + '/test-call').expect(201);
      await post(voicePath + '/test-call').expect(400);
      const voiceToken = 'Bearer ' + call.body.chatToken;
      const offer = await request(server).get('/api/' + voicePath).set('Authorization', voiceToken).expect(200);
      expect(offer.body.voice.script).toContain('delivery');
      const audio = () => request(server).post('/api/' + voicePath + '/call/audio').set('Authorization', voiceToken);
      await audio().expect(400);
      const answer = () => request(server).post('/api/' + voicePath + '/call').set('Authorization', voiceToken).send({ action: 'decline' });
      await answer().expect(201);
      await answer().expect(400);
      await audio().expect(400);
      expect((await request(server).get('/api/' + voicePath).set('Authorization', voiceToken)).body.voice).toBeNull();
      expect(await prisma.timelineEvent.count({ where: { conversationId: chat, type: 'REMINDER_SENT' } })).toBe(1);
      await post('ops/conversations/' + chat + '/takeover').send({}).expect(201);
      await post('ops/conversations/' + chat + '/messages').send({ text: 'Hello' }).expect(201);
      await post('ops/conversations/' + chat + '/release').send({}).expect(201);
      await post('chat/reviewer-case').expect(503);
      delete process.env.REVIEWER_API_KEY;
      await get('ops/session').expect(401);
    } finally {
      for (const [name, value] of Object.entries(old)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

});

void ({} as Shipment);
