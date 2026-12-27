# Dellivery NDR Rescue Platform

When a cash-on-delivery attempt fails, the desk has 30 minutes to contact the customer. This pilot handles replies in English, Hindi, Hinglish, Tamil and Tanglish, confirms the correction, then verifies it against a transport management system (TMS).

**Try it in one minute** — open the guided demo at `/demo`. Pick a language, request another attempt, confirm, check the lost response and confirm again. The browser illustrates how two confirmations produce one booking. Press **Check final delivery** to see how a booking becomes a verified delivery. Reset and send STOP to see the suppression branch. All examples use fictional data.

## Reviewer access and test logins

- [Live demo](https://delivery-ndr-agent-zeta.vercel.app/demo) opens without signing in. Choose a language, confirm the slot, check the lost receipt, repeat confirmation and check final delivery. The example uses fictional browser data.
- [Live Operations](https://delivery-ndr-agent-zeta.vercel.app/ops) accepts the reviewer key supplied with the submission. The old `/review` link redirects here. Use **Create test shipment** → **Open customer chat**, send “Tomorrow evening please” and confirm. Go back to the shipment to see the TMS ledger. For human handoff, take over a fresh test case before sending a customer message.
- Reviewers see live metrics, the queue, masked shipment details and brand settings. Ordinary cases are read-only with message contents hidden. All users of the shared reviewer key can access the same reviewer test cases. Use fictional data only. The operator key controls the full sandbox and must stay private.
- Customer access uses a private 24-hour link. In Operations, open Shipments, choose a customer case and select **Copy 24-hour chat link**.
- [Grading API](https://dellivery-ndr-api-flbk.onrender.com/api/health) uses the origin `https://dellivery-ndr-api-flbk.onrender.com`. Submit the sandbox tenant key in the start request as documented below. Free hosting can take about a minute to wake.

## Feature status

| Area | Status and evidence |
|---|---|
| Discovery and architecture | [Pilot scope and metrics](docs/discovery.md) · [System design](ARCHITECTURE.md) |
| NDR ingestion and TMS writes | Implemented. One hosted Hinglish test confirmed a booking and repeated confirmation left the booking and timeline length unchanged. |
| Customer agent | Implemented multilingual chat, corrections, confirmation, reminder, handoff and STOP. The synthetic harness checks opt-out, silence and refusal. |
| Operations | Implemented queue, metrics, takeover, brand controls, ledger replay and delivery checks. The optional status webhook requires a courier adapter. |
| Bonus | PIN serviceability and native Hindi and Tamil responses implemented. Voice calling is outside pilot scope. |

## AI usage log

This summary covers development assistance and runtime behavior for this submission.

| Stage | AI use | Verification |
|---|---|---|
| Development | OpenAI Codex assisted with implementation, debugging, documentation, multilingual rules and test cases. | TypeScript builds, focused tests and Docker builds |
| Review | Codex agents reviewed security, first-time usability and rubric coverage. Findings informed chat isolation, error handling and the demo. | Route tests with PostgreSQL and a simulated courier, plus a hosted sandbox booking |
| Runtime | Local rules extract slots and addresses. An optional OpenAI-compatible provider can classify inconclusive, restricted vocabulary messages. Optional rephrasing is limited to eligible generic prompts. | The deterministic agent works without model credentials. Historical simulation figures below use this mode. |

## Verification checklist

| Check | Expected result | If it fails |
|---|---|---|
| Open [frontend health](https://delivery-ndr-agent-zeta.vercel.app/api/health) and [API health](https://dellivery-ndr-api-flbk.onrender.com/api/health) | Both show `status: ok` and `db: up` | Retry after the API wakes. If only frontend health fails, check BACKEND_URL and redeploy the frontend. |
| Sign in to Operations and select **Run replay** | Two confirmations, one TMS write, verified read-back and blocked repeat | Check the API logs and database migrations. The replay uses a simulated courier and rolls back its records. |
| Select **Sync NDRs** and check **Shipments** | Open shipments appear after import. The priority queue can be empty while customers are deciding. | If the count stays at zero, check the sandbox key and backend poll logs. |
| Take over a fresh sandbox chat and send a customer message | The transcript receives the message and the bot stays silent. Release to resume automation. | Verify the same tracking number in both views. |
| Confirm a new slot on a disposable shipment | One completed booking in the ledger. Delivery remains pending until the courier reports delivery. | If verification is pending, check courier state before any manual correction. |
| Send STOP, then send another message via the grading endpoint | One acknowledgement, then an empty messages array | Check the opt-out record and the conversation ID. Use a new sandbox order for further testing. |

### Reviewer shortcuts

- **Public preview** — import the GitHub repository into Vercel. Choose `frontend` as Root Directory, select Next.js and leave environment variables empty. Share the resulting `/demo` link. No database, sandbox key or operator key is required for this path.
- **Full submission** — use Docker locally or connect Vercel to the separately hosted NestJS service and PostgreSQL. [Deployment steps](docs/submission.md)
- **Operator walkthrough** — open `/ops` and click **Run replay**. The real ledger handles a lost response and a duplicate confirmation using the simulated courier. The transaction rolls back. In a live sandbox, choose **Open a fresh customer chat**, confirm a slot, then use **Check delivery** on the shipment. The queue ranks contact deadlines, write errors, human handoffs and pending verifications. Brand and reason groups flag repeat failures.
- **Evidence** — [PostgreSQL replay test](backend/test/integration/eval-endpoints.e2e-spec.ts), [queue and parser regressions](backend/test/unit/critical.spec.ts), [GitHub Actions](.github/workflows/checks.yml). The public demo is scripted. Only the full stack exercises NestJS, PostgreSQL and the ledger.

```
TMS sandbox (poll, dedup)          customer chat (WhatsApp-style web)         ops console
   NDR events ──► ndr ingestion ──► conversation agent ──► idempotent write-back ──► live list
                   (state machine  (deterministic multilingual NLU,            + timeline
                    + dedup)        optional LLM assist, safety-guarded)        + human takeover
```

| Layer | Stack |
|---|---|
| Backend API | NestJS (TypeScript), Prisma ORM, PostgreSQL, zod |
| Frontend | Next.js (App Router), Tailwind CSS, Recharts, Lucide icons |
| Agent | Deterministic conversation state machine + multilingual rule NLU (en / hi / Hinglish / ta) + optional LLM assist (OpenAI-compatible provider) |
| Infra | Docker, Docker Compose, env-based config, health checks |

**New to enterprise development?** Read [`docs/beginners-guide.md`](docs/beginners-guide.md) — every concept used here is explained in plain words, plus a step-by-step local setup.

---

## Local setup

Prerequisites include Docker Engine with Compose v2, Git, Bash, OpenSSL, curl, Python 3 and an internet connection. Start from the [environment template](.env.example).

```bash
# 1) clone this repo, then:
cp -n .env.example .env

# 2) create your own TMS sandbox key and paste it into .env as TMS_API_KEY
bash scripts/setup-tms-tenant.sh

# 3) Start Docker and generate OPS_API_KEY once
bash scripts/start-local.sh
```

The console at `/ops` accepts the operator or reviewer key from the root `.env` file. Set `REVIEWER_API_KEY` to a separate value generated with `openssl rand -hex 32`. Set it on the backend only. Leaving it empty disables reviewer login. Compose binds both ports to loopback.

Then open:

- **Ops console + customer chat**: http://localhost:3000
- **API health**: http://localhost:4000/api/health

Sign into **Ops** and select **Open a fresh customer chat**. To share a link, open **Shipments**, select a shipment and choose **Copy 24-hour chat link**. Older links require a fresh invitation.

For a specific test shipment, create a sandbox NDR. In the same signed-in tab, open the landing page and enter its tracking number (AWB).

```bash
KEY=...your TMS_API_KEY from .env...
curl -sS -X POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/ndr \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"reason_code":"CUSTOMER_NOT_REACHABLE","language":"hinglish"}'
# copy the "awb" from the response into http://localhost:3000
```

Try it in any language: *"kal shaam bhej do"*, *"कल शाम को भेज दीजिए"*, *"நாளை மாலை அனுப்புங்கள்"*, or "deliver tomorrow evening".

### Show a recovery to a reviewer

In **Ops → Run replay**, check that a lost receipt and a second confirmation produce one booking. Open a shipment to see the ledger and the source of the latest courier check. For a manual correction, select the agreed date and time in IST. The desk separates booked attempts from verified deliveries. [Courier notifications and restart recovery](docs/api.md#courier-notifications-and-recovery) explain what happens during an outage.

### Screenshots

| Ops dashboard | Shipment detail + takeover | Customer chat (Tamil) |
| --- | --- | --- |
| ![dashboard](docs/assets/ops-dashboard.png) | ![detail](docs/assets/ops-detail.png) | ![chat](docs/assets/chat-tamil-final.png) |

---

## The exact evaluation endpoints

Enabled with `ENABLE_EVAL_ENDPOINTS=true` on an isolated evaluation deployment:

```
POST /api/eval/conversations               {"awb": "...", "tms_api_key": "..."}
  -> {"conversation_id": "...", "messages": [{"text": "..."}]}

POST /api/eval/conversations/{id}/messages {"text": "kal shaam bhej do"}
  -> {"messages": [{"text": "..."}]}
```

The message endpoint returns only after **all** actions triggered by the message — including the TMS write-back and its read-back verification — have finished. Repeated requests never duplicate operations; a TMS that loses a successful write's response is reconciled by reading the shipment state back (never re-written blind).

## Deploy

See [free hosting steps](docs/free-hosting.md) and [the hosting guide](docs/submission.md) for GitHub, Vercel and the connected API. Enable evaluation only in an isolated grading environment.

## Tests, evaluation, evidence

```bash
# inside backend/ with npm ci and a dedicated test database
npm run build && npm test
# Point DATABASE_URL at a disposable test database. Integration tests clear test rows.
npm run db:migrate
npm run test:int
npm run eval:sim -- --file=test/fixtures/synthetic.jsonl
# With the separate pilot pack installed:
npm run eval:sim -- --file=../data/sample_conversations.jsonl
npm run eval:live  # explicitly writes to the configured sandbox
```

### Submission evidence

Run the full test suite on a disposable database. Earlier runs covered **64 unit tests and 33 integration tests**. See the checks workflow for the submitted revision. These include the two exact evaluation endpoints, retry and reconciliation, a cached shipment from a different sandbox, duplicate confirmation, customer takeover, STOP and automatic delivery checks.

| Pilot replay | Passed | What happened |
|---|---:|---|
| Monday, 21 Dec 2026 | 300/300 | All requests matched the supplied labels. |
| Saturday, 26 Dec 2026 | 253/300 | 47 requests targeted Sunday. The agent proposed Monday and required explicit confirmation. The grader expected the original date. |

Both simulations used the same 300 cases and an isolated database with the LLM disabled. Each recorded 15/15 opt-outs, zero duplicate or invalid courier writes and zero prohibited promises detected. The simulator lost every fifth applied write response. ₹0 covers model usage only. Only the courier’s DELIVERED status counts as verified delivery.

[Full results and scoring](docs/evaluation.md) · [Per-action results](docs/eval-report-simulation.md) · [Operator walkthrough](docs/submission.md)

## Repository map

```
backend/
  prisma/schema.prisma          # shipments, conversations, messages, timeline, Operation ledger…
  src/tms/                      # TMS client (retries/backoff/rate limit/pagination) + operation ledger
  src/agent/                    # orchestrator, state machine, multilingual NLU, templates, LLM provider
  src/safety/                   # PII masking, content guard (STOP/abuse/forbidden promises), language detection
  src/ndr/  src/reminders/      # ingestion poller + webhook; one-reminder scheduler + ops handoff
  src/eval/                     # EXACT eval endpoints + eval harness (sim + live) + simulator (test double)
  src/ops/                      # console API: metrics, filters, detail, takeover, operator actions
  test/unit/  test/integration/
frontend/
  app/chat/[id]/                # WhatsApp-style customer chat
  app/ops/…                     # dashboard, shipments table, shipment detail (+takeover), brands
docker-compose.yml              # db + backend + frontend, one command
docs/                           # discovery, technical decisions, api, evaluation, deployment,
                                # beginners guide, walkthrough prep, implementation status
```

## Key design decisions (short version)

1. **Deterministic-first agent** — a state machine + rule-based multilingual NLU; the optional LLM only assists extraction on inconclusive input and may only *rephrase* template drafts. Addresses never leave the system (legal). See the two calendar runs above. Full reasoning: `docs/technical-decisions.md`.
2. **Idempotency is a durable ledger** — deterministic operation IDs (booking identity uses AWB, date and slot) sent as the TMS `Idempotency-Key`, intents persisted before calls, every write verified by read-back, ambiguous outcomes reconciled from the TMS state. The regression suite checks repeated confirmation and lost responses.
3. **Message safety** — every outgoing message passes a forbidden-promises guard (refunds, discounts, free delivery, invented payments); 0 violations across 300 conversations in 4 languages.
4. **STOP works in any state** — even after resolution; TMS opt-out + audit record + ack, nothing further.

## Configuration highlights

| Env | Default | Purpose |
|---|---|---|
| `TMS_API_KEY` | – | Your sandbox tenant key (create via `scripts/setup-tms-tenant.sh`) |
| `ENABLE_EVAL_ENDPOINTS` | false | Enable only for isolated grading |
| `OPS_API_KEY` | required | Private operator bearer key, at least 32 characters |
| `REVIEWER_API_KEY` | optional | Separate restricted reviewer key, at least 32 characters. Rotate after judging. |
| `REMINDER_DELAY_MINUTES` | 240 | One reminder after this much silence (set 1 for demos) |
| `OPT_OUT_SCOPE` | shipment | `shipment` for sandbox / `customer` for production — both implemented |
| `LLM_API_KEY` | – | Optional assist (any OpenAI-compatible endpoint incl. GLM, Groq, Ollama) |

Backend settings: `backend/.env.example` and `docs/deployment.md`.

## Docs index

- [Discovery note](docs/discovery.md) — users, workflows, metrics, scope, risks, kickoff findings
- [Technical decisions](docs/technical-decisions.md) — the 12 decisions and their reasons
- [API reference](docs/api.md) — every endpoint, the metrics definitions
- [Evaluation harness](docs/evaluation.md) — modes, grading rules, latest results
- [Deployment](docs/deployment.md) — Railway / Render / Docker, with a smoke test
- [Beginner's guide](docs/beginners-guide.md) — enterprise concepts in plain words
- [Walkthrough prep](docs/walkthrough-prep.md) — the role-play, scoping answers, week-1 metrics
- [Implementation status](docs/implementation-status.md) — requirement by requirement, with evidence

## Notes on data & secrets

The pilot datasets (2,000 NDR events, 300 conversations) are downloaded into `data/` via `scripts/fetch-pilot-data.sh` and are **gitignored** — do not commit customer data. No API keys are committed; `.env` is ignored by git. The sandbox is required for connected courier actions. Model access is optional.
