# 10-Scenario End-to-End Walkthrough — Dellivery NDR Rescue Platform

Manual test guide. Each scenario is self-contained: setup, steps, expected result, and what it proves. Run them in order or pick any.

---

## Scenario 1: Hinglish Reschedule → Confirm → Single Write

**Proves:** Core happy path, multilingual NLU, idempotent write-back.

**Setup:** Create sandbox NDR (see README §Local setup) with `language: "hinglish"`. Copy the AWB.

**Steps:**
1. Open http://localhost:3000, paste AWB into chat.
2. Type: `kal shaam bhej do`
3. Observe: agent asks for confirmation (shows date + slot).
4. Type: `Haan sahi hai`
5. Observe: agent says "scheduled" / "ho gaya".

**Expected:**
- Step 2 → agent replies asking to confirm tomorrow evening.
- Step 4 → TMS shipment status becomes `REATTEMPT_SCHEDULED`, `next_attempt` populated.
- Only ONE write in TMS ledger.

**Ops check:** Open /ops → shipment shows status REATTEMPT_SCHEDULED, timeline has one SCHEDULE_REATTEMPT entry.

---

## Scenario 2: Duplicate Confirmation Dedup

**Proves:** Idempotency — two confirms produce one booking.

**Setup:** Continue from Scenario 1 (same conversation, already confirmed).

**Steps:**
1. Type: `Yes` (second confirmation).
2. Observe: agent acknowledges but no new TMS write.

**Expected:**
- No new write in TMS (`sim.writes` count unchanged).
- Agent replies with "already scheduled" or similar.
- Ledger operation status remains COMPLETED (not duplicated).

**Ops check:** /ops shipment detail → timeline shows only ONE SCHEDULE_REATTEMPT, not two.

---

## Scenario 3: Lost Response Reconciliation

**Proves:** Ambiguous TMS outcome is reconciled by reading state back, not re-written blind.

**Setup:** Use the integration test's sim TMS (or /ops replay button).

**Steps (via /ops):**
1. Open http://localhost:3000/ops, enter OPS_API_KEY.
2. Click "Run replay".
3. Observe the response.

**Expected:**
```json
{ "writes": 1, "reconciled": true, "deduped": true }
```
- `writes: 1` — only one TMS write despite two confirmations.
- `reconciled: true` — the lost-response case was detected and resolved by reading TMS state.
- `deduped: true` — the duplicate was caught by the ledger.

**Ops check:** Shipment count with `DEMO-` prefix AWBs is 0 (replay rolls back).

---

## Scenario 4: STOP Opt-Out (Any State)

**Proves:** STOP works even after resolution; suppression is permanent.

**Setup:** Create a fresh NDR conversation (or continue any conversation).

**Steps:**
1. Type any message to get the conversation started (e.g., `kal shaam bhej do`).
2. Type: `STOP`
3. Observe: agent acknowledges opt-out.
4. Type: `hello?` or `anything`
5. Observe: no automated reply, no TMS write.

**Expected:**
- Step 2 → agent says opt-out confirmed, no further messages.
- Step 4 → empty response (`messages: []`), no TMS write.
- TMS shipment `opted_out = true`.
- CustomerOptOut record created in DB.

**Ops check:** /ops → shipment status OPTED_OUT. No new writes after STOP.

---

## Scenario 5: Tamil Language Flow

**Proves:** Multilingual NLU works for Tamil (ta).

**Setup:** Create sandbox NDR with `language: "tamil"`.

**Steps:**
1. Open chat, paste AWB.
2. Type: `நாளை மாலை அனுப்புங்கள்` (tomorrow evening send)
3. Observe: agent asks for confirmation in Tamil.
4. Type: `ஆம் சரி` (yes correct)
5. Observe: agent confirms scheduling in Tamil.

**Expected:**
- Step 2 → agent parses date (tomorrow) + slot (evening) correctly.
- Step 3 → confirmation prompt in Tamil.
- Step 4 → single TMS write, status REATTEMPT_SCHEDULED.

**Ops check:** Shipment `preferredLanguage` = "ta" (or detected).

---

## Scenario 6: Address Change

**Proves:** Address update intent + entity extraction + TMS write-back.

**Setup:** Create NDR with `reason_code: "ADDRESS_ISSUE"` or any NDR.

**Steps:**
1. Open chat, paste AWB.
2. Type: `new address: 42 MG Road, Bangalore 560001`
3. Observe: agent parses address and asks for confirmation.
4. Type: `yes correct`
5. Observe: agent confirms address updated.

**Expected:**
- Step 2 → agent extracts addressLine1, city, pincode.
- Step 4 → TMS shipment address updated (UPDATE_ADDRESS write).
- Only one write (idempotent).

**Ops check:** /ops shipment detail → address fields updated, timeline has UPDATE_ADDRESS entry.

---

## Scenario 7: Refuse Delivery (RTO)

**Proves:** Refuse delivery intent → RTO_CONFIRMED state + TMS write.

**Setup:** Create NDR with any reason.

**Steps:**
1. Open chat, paste AWB.
2. Type: `I don't want this, send it back`
3. Observe: agent acknowledges refusal.
4. Type: `yes` (if confirmation needed)

**Expected:**
- Agent transitions to RTO_CONFIRMED state.
- TMS write-back with RTO action.
- No further delivery attempts scheduled.

**Ops check:** /ops → shipment status RTO_CONFIRMED.

---

## Scenario 8: Human Takeover + STOP

**Proves:** Ops can take over a conversation; customer messages are buffered; STOP still works.

**Setup:** Create NDR, start conversation, get to AWAITING_CONFIRMATION state.

**Steps:**
1. Open /ops, enter OPS_API_KEY.
2. Find the shipment in the queue, click "Take over".
3. In chat (customer side), type: `Are you there?`
4. Observe: no automated reply (messages buffered).
5. Type: `STOP`
6. Observe: opt-out processes even during takeover.
7. In /ops, click "Release".
8. Try "Take over" again → should fail (400, conversation already released).

**Expected:**
- Step 3 → customer message saved to DB but no agent reply.
- Step 5 → STOP works, opt-out recorded.
- Step 7 → release succeeds.
- Step 8 → takeover returns 400 (already released).

**Ops check:** /ops desk shows pending count. Message count in DB includes buffered messages.

---

## Scenario 9: Ops Console — Metrics, Filters, Verification

**Proves:** Ops dashboard metrics, shipment filtering, delivery verification.

**Setup:** Stack running with some NDRs ingested (run "Sync NDRs").

**Steps:**
1. Open /ops, enter OPS_API_KEY.
2. Observe dashboard: contacted count, pending count, metrics.
3. Filter shipments by status: `AWAITING_CUSTOMER`.
4. Observe: filtered list shows matching shipments.
5. Filter by status: `RESOLVED`.
6. Observe: previously resolved shipments appear.
7. Open a shipment detail, click "Check delivery" / "Verify".
8. Observe: status updates to REATTEMPT_SCHEDULED (if not already).

**Expected:**
- Step 2 → metrics show contacted > 0.
- Step 3 → filtered rows include NDR shipments.
- Step 5 → resolved shipments (if any) appear.
- Step 7 → verification succeeds, 201 response.

**Ops check:** /api/ops/metrics returns valid JSON with all metric fields.

---

## Scenario 10: Unknown AWB + Flag-Off 404

**Proves:** Graceful error handling + eval endpoint gating.

**Steps (API):**
1. Start conversation with non-existent AWB:
```bash
curl -sS -X POST http://localhost:4000/api/eval/conversations \
  -H 'Content-Type: application/json' \
  -d '{"awb":"NO-SUCH-AWB-XYZ","tms_api_key":"sandbox-key"}'
```
2. Observe: 404 response.

3. Disable eval endpoints (set `ENABLE_EVAL_ENDPOINTS=false` in backend/.env, restart backend):
```bash
curl -sS -X POST http://localhost:4000/api/eval/conversations \
  -H 'Content-Type: application/json' \
  -d '{"awb":"E2E-EVAL-0001","tms_api_key":"sandbox-key"}'
```
4. Observe: 404 response (routes not mounted).

**Expected:**
- Step 1 → 404 (unknown AWB).
- Step 3 → 404 (eval routes disabled when flag off).

**Ops check:** When flag is off, /api/eval/* returns 404 for all methods.

---

## Quick Reference: Key URLs

| URL | Purpose |
|---|---|
| http://localhost:3000 | Landing page + chat |
| http://localhost:3000/demo | Scripted demo (no DB) |
| http://localhost:3000/ops | Ops console (needs OPS_API_KEY) |
| http://localhost:4000/api/health | Backend health check |
| http://localhost:4000/api/eval/conversations | Eval start (needs flag) |

## Quick Reference: Test Commands

```bash
# Unit tests (47 tests, 7 suites)
cd backend && npm test

# Integration tests (22 tests, 3 suites, needs PostgreSQL)
cd backend && export $(grep -v '^#' .env | grep -v '^$' | xargs) && npm run test:int

# Build check
cd backend && npm run build

# Frontend build
cd frontend && npm run build
```

## Quick Reference: TMS Sandbox

```bash
# Create tenant
curl -X POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants \
  -H 'Content-Type: application/json' -d '{"name":"my-tenant"}'

# Create NDR
KEY=...your key...
curl -sS -X POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/ndr \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"reason_code":"CUSTOMER_NOT_REACHABLE","language":"hinglish"}'
```

## Verification Checklist

- [ ] S1: Hinglish reschedule → confirm → single write ✓
- [ ] S2: Duplicate confirmation deduped ✓
- [ ] S3: Lost response reconciled (writes=1, reconciled=true, deduped=true) ✓
- [ ] S4: STOP opt-out → no further writes ✓
- [ ] S5: Tamil flow works end-to-end ✓
- [ ] S6: Address change → TMS updated ✓
- [ ] S7: Refuse delivery → RTO_CONFIRMED ✓
- [ ] S8: Human takeover + STOP + release ✓
- [ ] S9: Ops metrics, filters, verification ✓
- [ ] S10: Unknown AWB 404 + flag-off 404 ✓
