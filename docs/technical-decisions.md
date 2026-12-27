# Technical decisions

Every decision below was made against the pilot's actual constraints (sandbox behavior measured, kickoff call, client brief) — not by default.

## 1. Deterministic-first agent, LLM as an *assist* — not the driver

The conversation engine is a **state machine** (`src/agent/state-machine.ts`) with a deterministic multilingual NLU layer (regex + lexicons covering en / hi / Hinglish / ta). An LLM is optional and only assists intent extraction on inconclusive inputs (OpenAI-compatible provider, env-configured, PII-masked input, zod-validated output).

Why:

- **Safety** (kickoff: "last year someone on the desk offered 10% off and the brand billed us"): templated responses cannot invent refunds/discounts/dates. The LLM never generates business outcomes, only rephrases drafts when `LLM_GENERATION=true`, and every outgoing message still passes a regex content guard.
- **Legal** (Fatima: "don't send customer numbers to ChatGPT"): addresses and pincodes are parsed **locally** and never sent to any model.
- **Cost**: ₹0 LLM cost per rescued shipment in the default setup — directly serves Ritu's ≤ ₹10 ceiling.
- **Measured quality**: the deterministic engine scores **100% on Monday and 84.3% on Saturday outcome accuracy** on the 300 gold conversations (see docs/evaluation.md) — the LLM assist is there for phrasings the lexicons miss, not as a crutch.

Trade-off: genuinely novel phrasings degrade to a clarification question instead of a wrong action. That is the intended failure mode.

## 2. Idempotency is a durable ledger, not a retry loop

The sandbox processes writes but sometimes loses the response, returns random 500s, and enforces 30 req/min. A naive retry double-books re-attempts (this literally happened to a vendor last quarter).

The `Operation` ledger (`src/tms/operation-ledger.service.ts`):

1. `operationId = hash(type + awb + canonical payload)` — deterministic: the same logical action always maps to the same id.
2. The intent is persisted **before** the TMS call (PENDING → IN_PROGRESS).
3. The id is sent as the TMS `Idempotency-Key` header on every attempt.
4. A COMPLETED operation short-circuits — no second TMS call at all (verified by tests).
5. Ambiguous outcomes (5xx/timeout) are resolved by **reading the shipment back**; if the state already reflects the payload, we mark COMPLETED `reconciled` and never re-write.
6. 4xx business errors (BAD_DATE…) are never retried blind — they surface as clarification questions to the customer.
7. A changed payload (customer corrects the slot) is a *new* operation — corrections overwrite the TMS slot through a legitimate new write.

## 3. Rate limiting below the hard limit

A token bucket holds us at 24 req/min (configurable) instead of 30, so steady traffic never sees a 429; when one arrives anyway we honour `Retry-After`. Retries use exponential backoff with jitter on 5xx/timeout only.

## 4. Poll-first NDR ingestion

The TMS webhook drops events (kickoff). We poll `GET /v1/ndr?status=open` (oldest-first feed, so the poller walks backwards from the last page and stops at the first fully-known page — 1–3 requests in steady state), dedupe on `ndr_id`, and also expose a manual "Sync NDRs" button. The webhook endpoint exists and processes pushes too, but it is not the source of truth.

## 5. Modular monolith (NestJS + Prisma + PostgreSQL)

One deployable API, one database, clear module boundaries (tms, agent, conversations, ndr, reminders, ops, eval). No microservices — 5-day pilot, one team, no scaling requirement that justifies the operational surface. The TMS client is behind an interface (`ITmsClient`) so the harness and tests swap in a simulator; the product path only ever talks to the real client.

## 6. Conversation state is persisted, never inferred

`Conversation.stateData` holds the draft (partial slot/address) and the pending action awaiting confirmation. A crash or a duplicate message cannot corrupt it; the customer can correct before confirming. Rapid messages are serialized per conversation (in-process lock + ledger dedupe).

## 7. Opt-out scope is configurable — and here is why

Legal wants: "STOP means never message again." In production phone numbers uniquely identify customers, so phone-level suppression is correct. **But the sandbox assigns one shared phone number to every test customer** — phone-level suppression there would silently kill every subsequent conversation after a single STOP test (found while running the live harness). So: `OPT_OUT_SCOPE=shipment` (default; matches how the TMS itself models opt-out, per-AWB) or `customer` (production). Both are implemented; the choice is documented, not hidden.

## 8. PII strategy

Raw PII lives only in our database (the system of record). Everything else sees masks: logs (`maskForLog`), LLM prompts (`maskForLlm` — phones and pincodes become placeholders), the ops console (masked name/phone; transcript text is the desk's working tool). Masking is unit-tested.

## 9. Why Next.js proxies the API

The evaluation contract requires `POST /api/eval/...` on the deployment. Next.js rewrites `/api/*` to the NestJS service server-side: one public origin, no CORS, works identically locally and in Docker and on Railway.

## 10. Templates in four languages, written by hand

Machine-translated strings were rejected for customer-facing text; the templates (initial messages per failure reason, confirmations, refusals, opt-out ack, reminder, abuse close) were written per language with the correct register (Hinglish in Roman script, Tamil in Tamil script, Hindi in Devanagari) and are covered by the safety tests (`response-templates.spec.ts` asserts no template can promise a refund/discount/free delivery in any of the four languages).

## 11. The eval harness runs the real pipeline, twice

- **simulation mode**: the same `AgentOrchestrator` + ledger against `SimTmsClient` (same interface + business rules + injected failures — every 5th write "succeeds but loses its response"). Free, fast, no rate limits.
- **live mode**: spins fresh NDRs in the real sandbox, drives the backend through the **exact** eval endpoints, then reads the TMS state back — mirroring what the external evaluator does. Rate-aware subset.

The simulator is clearly marked and lives under `src/eval/` + tests; the product path never imports it.

## 12. What I deliberately did NOT build

WhatsApp Business API integration (the brief allows a simulated channel), voice calls (bonus, needs Twilio credentials), auth/SSO (pilot scope — operator is an attributed name), microservices, and a queue system (the reminder poller is a persisted-state interval job; swap for BullMQ when scale demands it).
