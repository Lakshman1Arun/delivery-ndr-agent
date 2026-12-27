# Guided Scenario Test — Dellivery NDR Rescue Platform

Follow these steps top-to-bottom. Each step has an expected result. If a step fails, stop and note the step number.

## Prerequisites

- Docker stack running: `docker compose ps` shows db/backend/frontend all healthy
- DB port 5432 reachable on localhost (added in docker-compose.yml for integration tests)
- Backend `.env` has `ENABLE_EVAL_ENDPOINTS=true`, `TMS_API_KEY`, `OPS_API_KEY` (≥32 chars)

## Scenario A — Automated test suites (run first)

### A1. Unit tests
```bash
cd backend && npm test
```
**Expected:** 47 tests, 7 suites, all PASS.

### A2. Integration tests
```bash
cd backend && export $(grep -v '^#' .env | grep -v '^$' | xargs) && npm run test:int
```
**Expected:** 22 tests, 3 suites, all PASS. Covers:
- eval contract (start, Hinglish reschedule, write-back, idempotency, second start, takeover+STOP, opt-out, unknown AWB, flag-off 404)
- ledger idempotency (writer election, lost-response reconciliation, duplicate dedup)
- TMS client reliability (retries, rate-limit, error classification)

## Scenario B — Public demo (no DB needed)

### B1. Open demo
Navigate to http://localhost:3000/demo (or the deployed Vercel URL).

### B2. Language flow
Select **Hinglish**. The demo shows a simulated NDR conversation.

### B3. Request re-attempt
Click "Request another attempt". The scripted message "kal shaam bhej do" appears.

### B4. Confirm
Click "Confirm". The demo shows a single TMS write-back.

### B5. Lost response + duplicate confirm
Click "Confirm again (lost response)". The demo shows the ledger dedups — no second write.

### B6. Check delivery
Click "Check final delivery". The demo shows the booking becomes a verified delivery.

### B7. Reset + STOP
Click "Reset". Send "STOP". The demo shows the suppression branch — opted out, no further writes.

## Scenario C — Full stack with real TMS (live sandbox)

### C1. Create a sandbox tenant
```bash
curl -X POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants \
  -H 'Content-Type: application/json' -d '{"name":"my-tenant"}'
```
Copy `api_key` into `backend/.env` as `TMS_API_KEY`. Restart backend.

### C2. Create an NDR event
```bash
KEY=...your TMS_API_KEY...
curl -sS -X POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/ndr \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"reason_code":"CUSTOMER_NOT_REACHABLE","language":"hinglish"}'
```
Copy the `awb` from the response.

### C3. Chat flow
1. Open http://localhost:3000
2. Paste the AWB into the chat box
3. Type: "kal shaam bhej do" → agent asks for confirmation
4. Type: "Haan sahi hai" → agent confirms TMS write-back
5. Type: "STOP" → agent opts out, no further writes

### C4. Ops console
1. Open http://localhost:3000/ops
2. Enter `OPS_API_KEY` from root `.env`
3. Click "Sync NDRs" → new NDR appears in queue
4. Open the shipment detail → shows timeline + status
5. Click "Check delivery" → status updates to REATTEMPT_SCHEDULED
6. Click "Run replay" → shows lost-response reconciliation (writes: 1, reconciled: true, deduped: true)

## Scenario D — Ops console replay (no live TMS needed)

### D1. Run replay
In /ops, click "Run replay". The real ledger handles a lost response and duplicate confirmation using the simulated courier. Transaction rolls back.

**Expected:** `{ writes: 1, reconciled: true, deduped: true }`

### D2. Queue ranking
The queue ranks by: contact deadlines → write errors → human handoffs → pending verifications.

### D3. Brand/reason groups
Brand and reason groups flag repeat failures.

## Verification checklist

- [ ] Unit tests: 47/47 pass
- [ ] Integration tests: 22/22 pass
- [ ] Demo: Hinglish reschedule → confirm → single write → duplicate dedup → verify delivery → STOP opt-out
- [ ] Live: NDR creation → chat flow → TMS write-back → ops sync → verify → replay
- [ ] Ops: replay shows writes=1, reconciled=true, deduped=true

## Known issues (non-blocking)

- README originally claimed 37 unit tests; actual is 47 (fixed in this session)
- intent-extractor: DENY_ORDER now checked before CORRECTION (fixed in this session)
- DB port 5432 not exposed in docker-compose by default (fixed in this session for integration tests)
- Code-review findings: orchestrator handleOptOut sets DB status before ledger call (potential half-commit); ndr.service legacy event crash risk
