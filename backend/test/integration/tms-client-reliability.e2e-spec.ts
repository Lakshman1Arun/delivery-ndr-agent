import * as http from 'http';
import { AddressInfo } from 'net';
import { TmsClientService } from '../../src/tms/tms-client.service';
import { TmsApiError } from '../../src/tms/tms.types';
import { loadConfig, setAppConfig } from '../../src/config/configuration';

/** Retry / backoff / rate-limit behaviour against a local flaky fake TMS. */
describe('TMS client reliability (no external calls)', () => {
  let server: http.Server;
  let baseUrl: string;
  let hits: { path: string; idempotency?: string }[];
  let handler: (req: http.IncomingMessage, res: http.ServerResponse) => void;
  let client: TmsClientService;

  beforeAll(async () => {
    setAppConfig(
      loadConfig({
        DATABASE_URL: 'postgresql://x:x@localhost:5432/x',
        TMS_BASE_URL: 'http://localhost:1', // overridden per request below
        TMS_API_KEY: 'test-key',
        TMS_RATE_LIMIT_PER_MIN: '1000', // don't interfere with retry tests
        TMS_MAX_RETRIES: '4',
        TMS_BACKOFF_BASE_MS: '10',
      } as never),
    );
    hits = [];
    server = http.createServer((req, res) => {
      hits.push({ path: req.url ?? '', idempotency: req.headers['idempotency-key'] as string | undefined });
      handler(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    client = new TmsClientService(loadConfig({ ...process.env, TMS_BASE_URL: baseUrl, TMS_API_KEY: 'test-key', TMS_RATE_LIMIT_PER_MIN: '24', TMS_MAX_RETRIES: '4', TMS_BACKOFF_BASE_MS: '10' } as never));
    hits = [];
  });

  test('retries 5xx with backoff and eventually succeeds', async () => {
    let calls = 0;
    handler = (_req, res) => {
      calls++;
      if (calls < 3) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { code: 'INTERNAL', message: 'flaky' } }));
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      }
    };
    const out = (await client.request({ method: 'GET', path: '/v1/pincodes/400013' })) as any;
    expect(out).toEqual({ ok: true });
    expect(calls).toBe(3);
    expect(hits.length).toBe(3);
  });

  test('never retries 4xx business errors', async () => {
    let calls = 0;
    handler = (_req, res) => {
      calls++;
      res.writeHead(422, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'BAD_DATE', message: 'nope' } }));
    };
    await expect(client.request({ method: 'POST', path: '/v1/shipments/X/reattempt', body: {} })).rejects.toMatchObject({
      code: 'BAD_DATE',
      status: 422,
    });
    expect(calls).toBe(1);
  });

  test('honours 429 Retry-After then succeeds', async () => {
    let calls = 0;
    handler = (_req, res) => {
      calls++;
      if (calls === 1) {
        res.writeHead(429, { 'Retry-After': '1' });
        res.end('{}');
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [], page: 1, per_page: 50, total: 0, next_page: null }));
      }
    };
    const out = await client.listNdr({ page: 1, perPage: 50 });
    expect(out.total).toBe(0);
    expect(calls).toBe(2);
  });

  test('500 after a successful booking reads the slot before retrying', async () => {
    const booking = { date: '2026-12-28', slot: 'evening' as const };
    handler = (req, res) => {
      if (req.method === 'POST') {
        res.writeHead(500);
        return res.end(JSON.stringify({ error: { code: 'INTERNAL', message: 'Unexpected error' } }));
      }
      res.end(JSON.stringify({ awb: 'X', status: 'REATTEMPT_SCHEDULED', next_attempt: booking }));
    };
    const reconciled = jest.fn();
    const result = await client.reattempt('X', { ...booking, note: 'test' }, undefined, 'same-key', reconciled);
    expect(reconciled).toHaveBeenCalledTimes(1);
    expect(result.next_attempt).toEqual(booking);
    expect(hits.map(h => h.path)).toEqual(['/v1/shipments/X/reattempt', '/v1/shipments/X']);
  });

  test('a confirmed empty NDR can retry with the same key, even after a rate limit', async () => {
    const booking = { date: '2026-12-28', slot: 'evening' as const };
    handler = (_req, res) => {
      if (hits.length === 1) {
        res.writeHead(500);
        return res.end('{}');
      }
      if (hits.length === 2) return res.end(JSON.stringify({ awb: 'X', status: 'NDR', next_attempt: null }));
      if (hits.length === 3) {
        res.writeHead(429, { 'Retry-After': '0.05' });
        return res.end('{}');
      }
      res.end(JSON.stringify({ awb: 'X', next_attempt: booking }));
    };
    const result = await client.reattempt('X', { ...booking, note: 'test' }, undefined, 'same-key');
    expect(result.next_attempt).toEqual(booking);
    expect(hits.map(h => h.idempotency)).toEqual(['same-key', undefined, 'same-key', 'same-key']);
  });

  test('a conflicting courier booking prevents a second POST', async () => {
    handler = (req, res) => {
      if (req.method === 'POST') {
        res.writeHead(503);
        return res.end('{}');
      }
      res.end(JSON.stringify({ awb: 'X', status: 'REATTEMPT_SCHEDULED',
        next_attempt: { date: '2026-12-28', slot: 'morning' } }));
    };
    await expect(client.reattempt('X', { date: '2026-12-28', slot: 'evening', note: 'test' }, undefined, 'same-key'))
      .rejects.toMatchObject({ code: 'STATE_CHANGED' });
    expect(hits.filter(h => h.idempotency)).toHaveLength(1);
  });

  test('pagination follows next_page through all pages', async () => {
    handler = (req, res) => {
      const url = new URL(req.url ?? '', 'http://x');
      const page = Number(url.searchParams.get('page'));
      const data = page === 1 ? [{ ndr_id: 'A' }] : page === 2 ? [{ ndr_id: 'B' }] : [];
      const next = page < 3 ? page + 1 : null;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data, page, per_page: 1, total: 2, next_page: next }));
    };
    const collected: string[] = [];
    for await (const page of client.ndrPages({ perPage: 1 })) {
      collected.push(...page.data.map((d) => d.ndr_id));
    }
    expect(collected).toEqual(['A', 'B']); // no skips, no duplicates
  });

  test('sends the Idempotency-Key header on writes', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ awb: 'X', status: 'NDR', payment_mode: 'COD', address: {}, next_attempt: null, payment_link: null, opted_out: false }));
    };
    await client.reattempt('X', { date: '2026-12-22', slot: 'morning', note: 'test' }, undefined, 'idem-123');
    expect(hits[0].idempotency).toBe('idem-123');
  });

  test('gives up after the configured attempts and reports a network error', async () => {
    handler = (_req, res) => {
      res.writeHead(503);
      res.end('{}');
    };
    await expect(client.request({ method: 'GET', path: '/v1/ndr' })).rejects.toBeInstanceOf(TmsApiError);
    expect(hits.length).toBe(4); // TMS_MAX_RETRIES
  });
});
