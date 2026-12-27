# Dellivery · NDR Rescue

An agent for failed cash-on-delivery shipments. It asks what went wrong in the customer's language, collects a correction, waits for confirmation and writes the result to the courier system. The desk tracks bookings separately from deliveries confirmed by the courier.

[Live Operations](https://delivery-ndr-agent-zeta.vercel.app/ops) · [Guided demo](https://delivery-ndr-agent-zeta.vercel.app/demo) · [API health](https://dellivery-ndr-api-flbk.onrender.com/api/health) · [Discovery](docs/discovery.md) · [Architecture](ARCHITECTURE.md)

## Reviewer access and test logins

Enter the **reviewer key** supplied with the submission at **Operations → Sign in**. No username is needed. Reviewers use the live dashboard, real PostgreSQL records and a courier sandbox. They can inspect masked cases and brand policies. They can write only to shared reviewer test cases. Use fictional information.

Operators can choose **Start chat for an existing AWB** to open a customer chat for an untouched shipment from the courier feed. **Create test shipment** generates a new AWB and opens its Ops record.

The operator key also permits feed sync, brand edits and ordinary shipment changes. Keep it private. Customer links expire after 24 hours. The key-free guided demo uses fictional browser data.

## Live demo

1. Open [API health](https://dellivery-ndr-api-flbk.onrender.com/api/health) first. Wait for `status: ok` and `db: up` if the service is waking.
2. Sign in and select **Create test shipment**. The courier generates a fresh tracking number (AWB) and failed-delivery event (NDR).
3. On the untouched shipment choose **Test no-reply call**. Answer within two minutes and allow microphone access. Listen to the date. Say “no” to evening, “yes” to morning, then “yes” to confirm the read-back. Wait for the spoken courier result. The call ends and the chat shows the booking.
4. Use browser Back to inspect **Reattempt booked**, the slot in IST, the ledger and the shipment timeline. **Check delivery** reads courier status. A booking alone does not prove delivery.
5. Select **Dashboard → Run replay**. This controlled failure test uses the real ledger and a simulated courier in a rolled-back transaction. Two confirmations and a lost response should yield one write, verified read-back and a blocked repeat.
6. Create another test shipment for **Take over**. Copy the customer link to a private window, send a customer message, then reply from Ops. The AI stays silent until **Release to AI**. Allow 20 seconds between test shipment creations.

For the regular chat path, choose **Open customer chat** instead of the call and try “Kal shaam ko bhej do”. Ask to change the time before confirming. Use a fresh case for STOP.

<details>
<summary>See the pilot screens</summary>

| Operations | Shipment detail | Tamil chat |
|---|---|---|
| ![Dashboard](docs/assets/ops-dashboard.png) | ![Shipment details](docs/assets/ops-detail.png) | ![Tamil chat](docs/assets/chat-tamil-final.png) |

[Shipment list](docs/assets/ops-shipments.png)

</details>

## 20-minute technical walkthrough

| Time | What to demonstrate | What to explain |
|---|---|---|
| 0–2 min | [Discovery note](docs/discovery.md) | Why unreachable COD customers lead to returns, the ₹150–₹200 exposure and the four-week success targets |
| 2–5 min | Create a case, open the timeline and show the AWB | [Ingestion](backend/src/ndr/ndr.service.ts) scans paginated events, deduplicates IDs and covers dropped webhooks |
| 5–9 min | Run the no-reply call, select a slot, change it and approve | [Orchestrator](backend/src/agent/agent.orchestrator.ts) maintains the proposal, applies brand rules and requires explicit confirmation |
| 9–12 min | Show **Run replay** and the ledger | [Write recovery](backend/src/tms/operation-ledger.service.ts) checks a lost receipt against the requested outcome before retrying |
| 12–15 min | Show filters, takeover, release and STOP | [Permissions](backend/src/ops/operator.guard.ts), signed links, opt-out and the boundary between the agent and an operator |
| 15–18 min | Compare interventions with verified deliveries | [Delivery checks](backend/src/delivery-check/delivery-check.service.ts), RTO rate, resolution time and why a booking is not a proven saving |
| 18–20 min | Show the [evaluation harness](backend/src/eval/run-eval-cli.ts) and one [failure test](backend/test/integration/tms-client-reliability.e2e-spec.ts) | Explain the simulation result, calendar sensitivity, costs and what requires production validation |

## Feature status

| Requirement | Implementation and evidence |
|---|---|
| M1 · Discovery | [Users, workflow, targets, scope, risks and assumptions](docs/discovery.md) |
| M2 · TMS | [HTTP client](backend/src/tms/tms-client.service.ts) with rate limiting, pagination, backoff, idempotency keys and read-back on uncertain writes |
| M3 · Agent | Reason-specific opening, English, Hindi, Hinglish, Tamil and Tanglish, scheduling, address and PIN validation, landmarks, prepaid, refusal, abuse, one reminder and handoff. See [agent](backend/src/agent) and [scheduler](backend/src/reminders/reminders.service.ts). |
| M4 · Write-back | [Ledger and recovery](backend/src/tms/operation-ledger.service.ts), shipment history, courier verification and RTO |
| M5 · Operations | [Dashboard](frontend/app/ops), queue, filters, conversation, takeover, resolution time, contacted, resolved and rescued metrics |
| M6 · Safety | [PII masking and content checks](backend/src/safety), opt-out, no refund or discount promises, restricted keys and scoped customer links |
| G1 · Evaluation | 300-case harness, per-outcome accuracy and estimated ₹ model cost per successful intervention |
| G2 · Brands | [Brand settings](backend/src/brands/brands.controller.ts) and [enforcement tests](backend/test/integration/brand-policy.e2e-spec.ts) for languages, actions, reminders and tone |
| Bonus | PIN serviceability, Hindi and Tamil script, in-app voice calls and an opt-in outbound phone test adapter |

## Calling and Gemini

A customer who has never replied can receive one in-app call alongside the scheduled reminder. Their signed chat must be open to see the call. The two-minute offer expires, and the existing handoff deadline still applies. Declining a call never cancels the order. The chat accepts STOP. Call offers and responses appear in the timeline.

- **Answer** starts a hands-free call. English uses bundled Kokoro neural speech clips for the actual weekday, day of the month and delivery window. English recognition uses a local TensorFlow.js keyword model. No speech API key is needed for this path. Hindi and Tamil use installed voices and browser recognition. Some browsers use an online recognition service. Use HTTPS or localhost and grant microphone access.
- Say “yes” to request a slot or “no” to hear another time on the same date. The assistant offers evening, morning and afternoon in that order. A separate “yes” after the read-back authorizes the booking. A “no” at confirmation clears the proposal. “STOP” opts out. Silence or unclear speech gets one spoken retry. You can pause, replay, use the buttons or end the call. Ending the call cannot retract an already submitted confirmation.
- If English playback fails, the browser tries an installed voice. If device speech is unavailable, the server can synthesize a backup using `GEMINI_API_KEY` and `GEMINI_TTS_MODEL`. It caches scripted lines containing at most the public calendar date and slot. No names, addresses, tracking numbers or customer recordings are sent to Gemini. You can opt into English browser recognition before answering or after an unclear reply. It may send speech online.
- For an actual phone notification, configure `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`, `VOICE_TEST_TO` and `VOICE_TEST_AWB` on the backend. Use a consenting tester's verified number in E.164 format. Set the exact untouched test AWB before the reminder. Only that AWB can trigger a call to the fixed number. The phone prompt directs the tester back to chat. The provider may charge for calls. A provider acceptance is recorded separately from proof of answer.
- Phone dialing stays off without that configuration. `VOICE_ENABLED=false` disables both call paths. Automated evaluation does not initiate calls. Never put credentials in frontend settings.

## Local setup

Install Docker with Compose v2, Git, Bash, curl, Python 3 and OpenSSL. Start from [.env.example](.env.example).

```bash
cp -n .env.example .env
bash scripts/setup-tms-tenant.sh
# Paste the returned TMS_API_KEY into .env.
openssl rand -hex 32
# Save this separate value as REVIEWER_API_KEY in .env.
bash scripts/start-local.sh
```

The launcher generates OPS_API_KEY if needed. Set different keys of at least 32 characters. Leaving REVIEWER_API_KEY empty disables reviewer access. Open [local Ops](http://localhost:3000/ops) or [local health](http://localhost:4000/api/health). Operators can use **Sync NDRs from TMS** to import open failures. A clear queue can mean customers are still deciding.

For hosting, follow [Render, Neon and Vercel setup](docs/free-hosting.md). The Next.js project uses `frontend` as its root and `BACKEND_URL` as the API origin without `/api`. Use a separate sandbox for judging. Free services may sleep, which delays polling and reminders.

## Grading contract

Set `ENABLE_EVAL_ENDPOINTS=true` on the isolated grading backend. The grader supplies its own TMS sandbox key. The hosted origin is `https://dellivery-ndr-api-flbk.onrender.com`.

```text
POST /api/eval/conversations
{"awb":"...","tms_api_key":"..."}
→ {"conversation_id":"...","messages":[{"text":"..."}]}

POST /api/eval/conversations/{id}/messages
{"text":"Kal shaam ko bhej do"}
→ {"messages":[{"text":"..."}]}
```

The second endpoint waits for the agent's actions, including write-back. See [API details](docs/api.md).

## Tests and evaluation

Use a disposable PostgreSQL database for tests. Integration fixtures can remove test data. Set DATABASE_URL in the backend shell first.

```bash
bash scripts/fetch-pilot-data.sh
cd backend
npm ci
npm run db:migrate
npm run build
npm test
npm run test:int
npm run eval:sim -- --file=../data/sample_conversations.jsonl
```

The 27 December 2026 deterministic simulation matched **300/300** expected outcomes from pilot pack v1.1. It reported 15/15 compliant opt-outs, zero invalid TMS actions, zero duplicate writes and zero unsafe promise flags. The simulator loses every fifth successful write response. The result is date-sensitive, especially when a requested slot lands on Sunday. Hidden tests and live courier failures can produce different results.

The harness counted 183 reattempt, address and prepaid outcomes. Its ₹0 model cost per intervention reflects disabled language-model calls. Actual delivery success, voice, infrastructure and operator costs require separate measurement. The harness writes reports locally under the ignored `backend/eval-results/` directory. `npm run eval:live` creates sandbox orders and consumes API quota.

## AI usage log

- OpenAI Codex assisted implementation, failure analysis, tests, browser verification, documentation and reviewer access controls.
- Runtime parsing and policy enforcement run locally. An optional OpenAI-compatible model helps with restricted ambiguous inputs. Optional rephrasing is limited to eligible prompts. The ledger and state machine control courier writes.
- Kokoro-82M generated the bundled English prompts offline. Gemini TTS optionally voices server-defined prompts. Automated provider tests use mocked responses and never dial a customer.
