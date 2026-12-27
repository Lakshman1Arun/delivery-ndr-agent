# Implementation status

Original build recorded 21 December 2026. Historical verification covered 64 unit tests, 33 integration tests, two calendar replays and the mobile browser walkthrough. Prior live results are historical.

## Mandatory

| Req | Status | Evidence |
|---|---|---|
| M1 Discovery note (max 2 pages) | TESTED | `docs/discovery.md` — brief + transcript findings (9 kickoff facts beyond the brief), metrics, scope, risks |
| M2 TMS integration: retries + backoff + jitter | TESTED | `tms-client-reliability.e2e-spec.ts` — 5xx retried (3 calls), 429 Retry-After honoured, 4xx never retried, network errors exhausted after N attempts |
| M2 Rate limiting | TESTED | Token bucket at 24/min (unit test) + 429 path (integration) |
| M2 Pagination | TESTED | `ndrPages` follows `next_page`, no skips/dupes (integration test) |
| M2 Idempotent write-backs (no double reschedule) | TESTED | `ledger-idempotency.e2e-spec.ts` — dedupe (no 2nd TMS call), lost-response reconciliation (write applied, response lost → COMPLETED via read-back, exactly 1 write), BAD_DATE not retried, corrections = new op |
| M3 Conversation per failure reason | TESTED | reason-specific initial messages ×5 reasons ×4 languages (unit test) |
| M3 Multilingual replies | TESTED | live browser session in Tamil script; live eval 12/12; sim harness language accuracy 100% |
| M3 Structured outcome (slot / address + pincode check / landmark / prepaid) | TESTED | sim harness: date 100% Monday and 51.5% Saturday, slot 100%, pincode 100%, landmark 100%; serviceability check via `GET /v1/pincodes/:pin` before any address write |
| M3 Confirmation + one reminder | TESTED | AWAITING_CONFIRMATION flow in eval e2e; reminder eligibility unit tests; handoff after grace period |
| M3 Closes politely on refusal / abuse | TESTED | gold `close_politely` 20/20 simulation, 2/2 historical live; zero writes on abuse (harness) |
| M4 Outcomes update TMS | TESTED | re-attempt / address / prepaid / RTO verified by reading the sandbox back (live eval) |
| M4 Per-shipment timeline | TESTED | every event recorded with actor/source/operationId; rendered in console |
| M5 Ops console: list + filters + search + pagination | IMPLEMENTED | `/ops/shipments` (status, reason, language, outcome filters, AWB search, pagination) — verified in browser |
| M5 Conversation view + human takeover | TESTED | takeover → AI paused → operator message lands in transcript → release; exercised in browser |
| M5 Metrics (contacted, resolved, rescued %, time to resolve) | TESTED | `/ops/ops` computed from DB, verified live in browser; definitions documented in api.md |
| M6 PII masked in prompts and logs | TESTED | unit tests for maskForLog/maskForLlm; addresses never sent to LLM (local parser) |
| M6 No refund/discount promises | TESTED | content guard on every outgoing message; harness: 0 unsafe messages across 300 conversations; all templates in 4 languages safety-tested |
| M6 STOP opt-out | TESTED | works in ANY state (even after resolution); TMS opt-out + audit row + ack; opt-out compliance 15/15 sim, 2/2 live |

## Evaluation contract (non-negotiable)

| Req | Status | Evidence |
|---|---|---|
| `POST /api/eval/conversations` exact shape | TESTED | eval e2e suite + live harness (fresh sandbox NDRs) |
| `POST /api/eval/conversations/{id}/messages` returns only after write-back completes | TESTED | TMS state present before response (asserted in tests; observed live) |
| Per-request TMS key | TESTED | eval start uses the caller's key; conversation stores it for subsequent writes |
| Repeated requests safe / lost-response tolerant | TESTED | duplicate confirm → 0 new writes; lost-response reconciliation covered |
| Env flag gating | TESTED | 404 with flag off (integration test) |

## Good to have

| Req | Status | Evidence |
|---|---|---|
| G1 Eval harness (300 conversations) + outcome accuracy | TESTED | `npm run eval:sim` → 300/300 Monday and 253/300 Saturday; full report in docs/evaluation.md |
| G1 ₹ cost per rescued shipment | IMPLEMENTED | computed from measured token usage × configured prices; Rs 0 in deterministic mode (assumption stated, prices configurable — not invented) |
| G2 Brand config (tone, actions, languages, reminder delay) | TESTED | Brand permissions and reminder delay affect behaviour. Tone and language preferences are editable, with limited runtime enforcement. |
| Bonus: pincode serviceability check | TESTED | before every address write (kickoff requirement) |
| Bonus: replies in Tamil / Hindi script | TESTED | browser-verified Tamil conversation end-to-end |

## Engineering

| Item | Status | Evidence |
|---|---|---|
| Unit tests | TESTED | Historical run, 64/64 passing (jest) |
| Integration tests | TESTED | Historical run, 33/33 passing (supertest + local PG; TMS behaviour covered by a local flaky fake, no external flakiness in CI) |
| Dockerfiles + docker-compose | IMPLEMENTED | db + backend (migrations+seed on start) + frontend (standalone) |
| Health-check endpoint | IMPLEMENTED | `GET /api/health` (+ container HEALTHCHECKs) |
| Docs (api, evaluation, deployment, decisions, discovery) | IMPLEMENTED | `docs/` |
| `.env.example` / secrets hygiene | IMPLEMENTED | `.env` gitignored; no keys in repo; data/ gitignored (PII) |
| Live deployment | DOCUMENTED | `docs/deployment.md` — Railway/Render/compose paths with a smoke test script; set `ENABLE_EVAL_ENDPOINTS=true` only in a private evaluation sandbox |

## Known limitations (honest list)

1. Saturday date scoring includes 47 Sunday targets. See [the two full simulation runs](eval-report-simulation.md).
2. The LLM assist is implemented and pluggable but was not exercised with a live provider key in this build (no key available); the deterministic engine is the measured baseline.
3. The console uses a shared bearer key. Operator display names are self-reported; per-user identity and roles are future work.
4. Voice-call bonus not attempted (needs Twilio credentials).
5. The SSE chat stream exists but the UI polls/refreshes; fine at pilot scale, documented in technical-decisions.
6. First NDR backfill (2,000 events) consumes the TMS rate budget for a couple of minutes; steady-state polls are 1–3 requests (by design, verified).

## Submission revision

The reviewer path and current access rules are in [submission.md](submission.md). Operations accepts a private operator key or a restricted reviewer key. The conversation list uses the latest operational conversation when filtering. Chat refreshes on a timer and preserves messages during human takeover. The queue applies the pilot contact target and includes verification follow-ups. The browser-only preview is a scripted example. The full-stack replay exercises the write ledger using a fake TMS and isolated transaction. Historical pilot metrics above were measured on an earlier implementation.
