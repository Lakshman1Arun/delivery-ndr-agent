# Dellivery NDR architecture

## Request flow

```mermaid
flowchart LR
  U[Customer and operator browsers] --> V[Next.js on Vercel]
  V --> C
  V --> O
  T[Courier TMS] -->|Poll or NDR webhook| I[Ingestion]
  I --> A[NestJS orchestrator]
  G[Grading API] --> A
  C[Customer chat] <--> A
  A -->|Eligible text| L[Optional language model]
  A -->|Confirmed action| W[Operation ledger]
  W -->|Write with idempotency key| T
  T -->|Read back shipment| W
  A <--> D[(PostgreSQL)]
  W <--> D
  O[Operations console] <--> B[Ops API]
  B <--> D
  B --> W
  S[Reminder and delivery workers] <--> D
  S --> T
  S -->|No reply| VQ[One voice offer in timeline]
  VQ --> C
  C --> L[Local speech synthesis]
  L -->|Playback unavailable| GM[Server-side Gemini TTS]
  VQ -->|Configured AWB only| PH[Twilio test number]
```

Next.js on Vercel proxies API requests to NestJS on Render. The grader can call Render directly. Prisma manages the Neon PostgreSQL schema. The guided demo runs separately in the browser.

## Data model

| Records | Relationship and purpose |
|---|---|
| Brand and Shipment | One brand has many shipments. The unique AWB identifies a shipment. Brand settings control actions, language, tone and reminders. |
| NdrEvent | Many events per shipment. The courier event ID deduplicates ingestion. Attempt time determines the latest failure. |
| Conversation and Message | A shipment can have multiple conversations. Each stores channel, draft, pending action and deadlines. Messages preserve the transcript. |
| Operation and TimelineEvent | A shipment has many write attempts and timeline entries. A deterministic operation ID links a write to its receipt and audit history. |
| CustomerOptOut | Stores suppression records for customer-level opt-out. The sandbox defaults to shipment-level suppression. |
| EvalRun and EvalResult | A run groups per-case outcomes and aggregate performance and cost measurements. |

## Failure handling

1. A confirmed change creates an operation before the outbound request. Booking identity uses AWB, date and slot, so changing the operator note keeps the same key.
2. A missing booking response triggers a courier lookup. A matching slot completes the write through reconciliation. Conflicting courier state requires review.
3. A worker inspects interrupted writes after five minutes. Temporary read failures can be retried for up to 30 minutes from operation creation. A stalled confirmation with no active write goes to the desk.
4. Delivery checks use the most recent failed attempt and the courier status. The dashboard reports completed interventions separately from confirmed deliveries.

See the [database schema](backend/prisma/schema.prisma), [ledger](backend/src/tms/operation-ledger.service.ts), [API reference](docs/api.md) and [recovery tests](backend/test/integration/ledger-idempotency.e2e-spec.ts).

## Decisions and trade-offs

- Database-backed write intent and courier read-back add latency and consume the rate budget. They allow recovery after a lost receipt. A repeated booking uses the same AWB, date and slot identity. The recovery worker checks interrupted operations and routes unresolved cases to staff.
- Local parsing keeps address processing inside the service. Limited optional model input reduces exposure and limits coverage of unfamiliar wording.
- Polling compensates for missed webhooks. Free service sleep delays reminders and delivery checks. A single API replica keeps the in-process rate limiter and conversation locks coordinated.
- Separate operator and restricted reviewer credentials plus expiring chat links simplify a sandbox pilot. Anyone holding a valid customer link can use it. Per-user roles, encrypted tenant credential storage and full tenant isolation remain production work.
- The courier must report delivery before the desk counts a verified rescue. A confirmed reschedule alone records an intervention.


## Voice and consent

The reminder worker claims a unique call event for an unanswered conversation. The signed customer session can answer or decline once. Slot buttons submit an ordinary customer message and the orchestrator waits for confirmation. The page plays a bundled greeting, then tries device speech if playback fails. If needed, the backend requests a fixed Gemini greeting with no shipment data. Tapping Speak explicitly starts a single browser recognition attempt. English keywords are classified locally with TensorFlow.js. The browser may process Hindi and Tamil remotely. Only the selected time or STOP enters the chat API. A short-lived failure cache prevents repeated provider calls. Optional phone requests use the configured test destination only. An uncertain call response is never retried automatically.
