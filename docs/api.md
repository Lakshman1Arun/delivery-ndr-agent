# API reference

Base URL: `http://localhost:4000` locally (all routes under the `api` prefix). The frontend proxies `/api/*` to this service, so from the browser everything is same-origin.

## Health

```
GET /api/health   -> { status, db, time }
```

## Evaluation endpoints (the exact test contract)

Mounted **only** when `ENABLE_EVAL_ENDPOINTS=true` (otherwise 404).

### Start a conversation

```
POST /api/eval/conversations
{ "awb": "DLV...", "tms_api_key": "tms_..." }

200 -> { "conversation_id": "cuid", "messages": [{ "text": "..." }] }
404 -> missing NDR, 401 -> rejected key, 503 -> courier unavailable
```

Reads the shipment's NDR from the real TMS sandbox **with the supplied key**, persists it, and starts the correct conversation for its failure reason. Repeated starts reuse the open conversation and never duplicate writes.

### Deliver a customer message

```
POST /api/eval/conversations/{conversation_id}/messages
{ "text": "kal shaam 6 baje ke baad bhej dena" }

200 -> { "messages": [{ "text": "..." }] }
```

Processes the message fully — language detection, intent + entities, clarification if needed, **TMS write-back and its read-back verification** — and only then returns. Never an optimistic reply. Safe on repeated requests; STOP is honoured in any conversation state.

## Customer chat channel (web)

Start requires operator authentication. Reviewers can invite only on reviewer test cases. For transcripts, messages and SSE use the returned chatToken as the bearer credential. It expires after 24 hours and is scoped to one conversation. Share the link with the intended customer through a trusted channel. A link holder can read and reply. Rotating OPS_API_KEY expires all links.

```
POST /api/chat/start                      { awb } -> { conversationId, chatToken, messages[] }
POST /api/chat/conversations/:id/invite    {} -> { chatToken }
GET  /api/chat/conversations/:id           -> { conversationId, status, language, messages[] }
POST /api/chat/conversations/:id/messages  { text } -> { messages: [...] }   // agent replies
GET  /api/chat/conversations/:id/events    (SSE stream of new messages)
```

## TMS webhook (optional; polling is primary)

```
POST /api/webhooks/tms/ndr    { event: "ndr.created", data: <NDR event> } -> 202 { accepted }
```

## Ops console

```
GET  /api/ops/metrics                                   -> see below
GET  /api/ops/shipments?q=&status=&reason=&brand=&language=&outcome=&page=&pageSize=
GET  /api/ops/shipments/:awb                            -> full detail (masked PII)
POST /api/ops/sync                                       -> { processed }   // manual NDR poll
POST /api/ops/conversations/:id/takeover   { operator }
POST /api/ops/conversations/:id/release     { operator }
POST /api/ops/conversations/:id/messages     { operator, text }   // human-agent message
POST /api/ops/conversations/:id/resolve      { operator, outcome? }
POST /api/ops/shipments/:awb/actions         { type, payload, operator }
   type ∈ SCHEDULE_REATTEMPT | UPDATE_ADDRESS | SET_PREPAID | CONFIRM_RTO
GET  /api/ops/brands
PUT  /api/ops/brands/:id   { tone?, languages?, allowedActions?, reminderDelayMinutes?, maxReminders? }
```

### Metrics payload

```json
{
  "totalNdr": 41, "contacted": 44, "activeConversations": 12, "resolved": 19,
  "rescued": 16, "rescuedPct": 36.4, "rescuedPctOfConcluded": 84.2,
  "rto": 3, "optedOut": 4, "handoffs": 6, "failedOps": 0,
  "avgMinutesToResolve": 0.4, "medianMinutesToResolve": 0.3,
  "byOutcome": { "REATTEMPT_SCHEDULED": 12, "ADDRESS_UPDATED": 3, "...": 0 },
  "byLanguage": { "en": 21, "hinglish": 9, "hi": 8, "ta": 6 },
  "byReason": { "CUSTOMER_NOT_REACHABLE": 20, "...": 24 }
}
```

- **rescued** = shipments whose outcome is REATTEMPT_SCHEDULED / ADDRESS_UPDATED / PREPAID_INITIATED (RTO prevented).
- **rescued %** of contacted (denominator: everyone we reached) and **of concluded** (rescued / (rescued + RTO confirmed)) are both reported; the definition matters and is documented here rather than hidden.
- Evaluation-simulation rows (`source=EVAL_SIM`) are excluded from all console metrics.

## Timeline event types

`NDR_RECEIVED`, `CONVERSATION_STARTED`, `CUSTOMER_MESSAGE`, `INTENT_CLASSIFIED`, `CONFIRMATION_REQUESTED`, `CUSTOMER_CONFIRMED`, `TMS_OPERATION_STARTED/COMPLETED/RECONCILED/DEDUPLICATED/FAILED`, `OUTCOME_RECORDED`, `ADDRESS_UPDATED`, `RTO_CONFIRMED`, `OPT_OUT`, `ABUSE_DETECTED`, `REMINDER_SENT`, `HANDOFF_TO_OPS`, `TAKEOVER_STARTED`, `TAKEOVER_RELEASED`, `OPERATOR_MESSAGE`, `CONVERSATION_CLOSED`.

Every event stores: type, description (PII-masked), actor (AI/CUSTOMER/SYSTEM/OPERATOR), source, conversation id, related operation id and structured metadata.

## Submission update

Use an operator bearer key for all Ops routes and the TMS webhook. The optional reviewer bearer key grants limited access to the same console. `GET /api/ops/session` returns the current role. Reviewers can read the queue, metrics, brands and masked shipment history, and run replay. `POST /api/chat/reviewer-case` creates a fresh sandbox NDR and a REVIEW conversation. The courier supplies the AWB. Requests are limited to one creation every 20 seconds per backend process. Only reviewer shipments permit reviewer takeover, replies, customer invites, verification and operator actions. Sync, webhook ingestion, brand edits and arbitrary chat starts remain operator-only. Interactive sign-in uses session storage. The health endpoint returns HTTP 503 if the database is unavailable.

| Method | Route | Result |
|---|---|---|
| GET | /api/ops/desk | Highest-priority eight cases, queue size, outreach and terminal delivery counts, and recurring reasons |
| POST | /api/ops/shipments/:awb/verify | Read the courier status for this AWB and append a DELIVERY_CHECK event. No courier write. |
| POST | /api/ops/replay | Simulate a lost response followed by an identical confirmation, returning the write count and reconciliation flags. Rolls back test rows. |

The historical rescued field counts shipments with completed recovery operations. See the desk endpoint for verified deliveries. The 30-minute measure uses the first chat outreach timestamp and latest failed-attempt timestamp.

## Courier notifications and recovery

An authenticated courier adapter can send `POST /api/webhooks/tms/status` with the operator bearer header and `{"data":{"awb":"YOUR_SANDBOX_AWB"}}`. The adapter must be configured separately. A notification triggers a fresh shipment lookup with the account associated with the latest conversation. The API ignores status claims in the notification. A successful read returns HTTP 200 with the courier status and adds a shipment timeline entry. An unavailable read returns 503. If a competing update wins during the lookup, the API returns 409 and the caller can refresh. Polling works without an adapter. Eligible failed background reads become due again after ten minutes, successful pending checks after six hours.

The ledger checks for interrupted writes every minute. After five minutes without completion, it reads the original courier account. A matching receipt completes the ledger entry. A transient read failure moves it to `VERIFY_PENDING` with read-only retries until the operation is 30 minutes old. A mismatch, missing account context or exhausted retry window requires operator review. A confirmation interrupted outside the ledger also goes to the desk. Check the timeline before any correction. Operator actions pause while verification is pending.

The grading start route reports absent NDRs as 404, rejected courier credentials as 401 and unavailable or malformed upstream feeds as 503. The operator shipment detail returns `availableDates` using the same India calendar as the agent. Reattempts for the same shipment, date and slot share one booking identity across agent and operator notes.


## No-reply voice call

- A reviewer or operator can POST to `/api/chat/conversations/:id/test-call` for an untouched REVIEW case. This advances its single reminder and returns a signed chat token. Normal cases use the scheduled deadline.
- GET `/api/chat/conversations/:id` includes a nullable voice offer during the two-minute ringing window.
- POST `/api/chat/conversations/:id/call` accepts an action of `answer` or `decline` with the customer bearer token. Only the first response is accepted. The response includes an `answered` boolean. An answer includes the pinned date, language and prompts in `call`.
- POST `/api/chat/conversations/:id/call/choice` accepts `{"action":"propose","slot":"morning"}`. Slots are morning, afternoon and evening. Send `confirm` or `change` with the same slot only after the customer answers the read-back. Results are `confirm`, `booked`, `declined` or `uncertain`. Only `booked` indicates success. STOP uses the normal messages endpoint.
- POST `/api/chat/conversations/:id/call/audio` requests backup audio only when local speech is unavailable. It requires the signed customer token and an answered, eligible call within five minutes of answering. The optional body `{"line":"confirm_morning"}` selects a server-defined line. The result is a Base64 WAV in `audio`, or null when unavailable.
