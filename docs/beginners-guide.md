# Beginner's guide — how this system works and how to run it

You said you're new to enterprise development, so this page explains every concept the project uses, in the order you'll meet it. Read it once alongside the README and the walkthrough will make sense.

## The pieces of this project

```
GitHub repo (you create this)
└── dellivery-ndr-agent/
    ├── backend/          NestJS + TypeScript API + Prisma + PostgreSQL
    ├── frontend/         Next.js + React + Tailwind web app
    ├── docs/             the documents the evaluation grades
    ├── scripts/          helper shell scripts
    ├── docker-compose.yml   runs EVERYTHING with one command
    └── .env              your secrets — never committed to GitHub
```

Three programs run in production:

1. **PostgreSQL** — the database. It stores shipments, conversations, messages, timelines, and the all-important **operation ledger**.
2. **Backend (NestJS, port 4000)** — the "server". It talks to the TMS sandbox, runs the AI agent, exposes the HTTP API.
3. **Frontend (Next.js, port 3000)** — the "website". Ops console + customer chat. It also *proxies* `/api/*` calls to the backend so the browser only ever knows one address.

## Enterprise concepts you'll hit, in plain words

**Environment variables (.env)** — configuration that lives outside the code: database address, API keys, feature flags. You copy `.env.example` to `.env` and fill it in. `.gitignore` excludes `.env` so secrets never reach GitHub. "Env flag" = one of these switches, e.g. `ENABLE_EVAL_ENDPOINTS=true` turns the test hooks on.

**Docker** — packaging a program with its exact runtime so it runs identically everywhere. A `Dockerfile` is the recipe; `docker-compose.yml` runs the whole stack (database + backend + frontend) as one command: `docker compose up --build`. Install Docker Desktop (docker.com) and that command is the entire setup.

**ORM (Prisma)** — instead of writing SQL by hand, you describe your tables in `prisma/schema.prisma` and Prisma generates type-safe database code. A **migration** (`prisma/migrations/…`) is a recorded SQL change; `prisma migrate deploy` applies pending migrations when the backend container starts — that's how the database gets its tables.

**API endpoints** — URLs programs call. `POST /api/eval/conversations` means "send an HTTP POST to that path with a JSON body". The two `/api/eval/...` endpoints are **the exact contract the automated evaluation calls — do not rename anything about them**.

**Webhook vs polling** — a webhook is the TMS *pushing* an event to us; polling is us *asking* every N minutes. The kickoff call said the TMS webhook drops events, so we poll (and also accept the webhook).

**Idempotency** — the property that doing the same operation twice has the effect of doing it once. The sandbox "sometimes processes a write but loses the response" — a naive retry then double-books a courier. Our ledger gives every logical action a deterministic ID and sends it as an `Idempotency-Key` header, so retries are safe. This is the single most important reliability idea in the project.

**State machine** — the conversation can only be in one of a fixed list of states (AWAITING_CUSTOMER, COLLECTING_INFORMATION, AWAITING_CONFIRMATION, RESOLVED, …) and only moves along allowed transitions. The LLM fills in data; it never decides the flow.

## Running it, step by step (local)

```bash
# 0) one-time install: Docker Desktop, Git, Node 20+ (nodejs.org)

# 1) get the code
git clone https://github.com/<you>/dellivery-ndr-agent.git
cd dellivery-ndr-agent

# 2) configure
cp .env.example .env
./scripts/setup-tms-tenant.sh     # prints TMS_API_KEY=... — paste it into .env

# 3) run EVERYTHING (database + backend + frontend)
docker compose up --build
# first build takes a few minutes; watch it finish

# 4) open the app
#   console + chat:  http://localhost:3000
#   API health:      http://localhost:4000/api/health
```

Useful follow-ups (all optional):

```bash
docker compose exec backend npm test          # 37 unit tests
docker compose exec backend npm run test:int  # 20 integration tests (uses the compose DB)
docker compose exec backend npm run eval:sim  # 300-conversation eval harness
docker compose logs -f backend                # watch the API logs
docker compose down                           # stop everything
```

## Playing with the agent (2 minutes)

1. Open `http://localhost:3000` — type any AWB that has an open NDR in the sandbox (or create one with `POST /v1/sandbox/ndr`, see README).
2. Reply as the customer in any language: "kal shaam bhej do", "நாளை மாலை அனுப்புங்கள்", "deliver tomorrow evening".
3. Watch it confirm, then check the timeline and the TMS operations ledger in `/ops/shipments/<awb>`.

## Where the money decisions live (walkthrough prep)

- **Wrong reschedule to the ops head** → `docs/walkthrough-prep.md` (role-play script, step by step).
- **Scoping trade-offs** → `docs/discovery.md` (scope/non-scope/risks) and `docs/technical-decisions.md` (12 decisions with reasons).
- **What to measure in week 1** → `docs/walkthrough-prep.md` §3.
