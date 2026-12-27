# Deployment guide

For the public reviewer demo, use [Vercel setup](submission.md). For the complete sandbox, configure a strong `OPS_API_KEY` in the **backend** environment. The web console asks for this key. All operations routes and the TMS webhook require an Authorization bearer header. Keep evaluation endpoints disabled except on a dedicated evaluation instance. Public customer chat uses synthetic shipments and simulated customer identity only.

## Option A — Railway (recommended, one service each)

Works with the repo as-is (Dockerfiles included). ~15 minutes.

1. **Push to GitHub** (see README if you haven't).
2. On [railway.app](https://railway.app) → **New Project** → **Deploy from GitHub repo** → pick your repo.
3. Add a **PostgreSQL** service (Railway database plugin).
4. Add a **second service** from the same repo: service settings → *Root Directory* = `backend`. The backend Dockerfile is picked up automatically. Set its variables:
   - `DATABASE_URL` = the Railway Postgres connection string (Railway shows it as `Postgres_URL`; make sure it starts with `postgresql://`)
   - `TMS_BASE_URL=https://d2fx6o52qv8n2b.cloudfront.net`
   - `TMS_API_KEY=<your sandbox key>` (create one: `./scripts/setup-tms-tenant.sh`)
   - `ENABLE_EVAL_ENDPOINTS=false`
   - `OPS_API_KEY=<random operator key, at least 32 characters>`
5. First service: *Root Directory* = `frontend`, and in *Variables* set `BACKEND_URL=https://<your-backend-service>.up.railway.app`.
   The frontend build bakes the rewrite target from `BACKEND_URL`, so set this **before the first deploy** (or trigger a redeploy after setting it).
6. Open `https://<frontend>.up.railway.app` — you should see the landing page; `/ops` shows the console.

With evaluation explicitly enabled, your evaluation URL is the frontend domain: `https://<frontend>.up.railway.app/api/eval/conversations`.

**Smoke test it** (replace the URL):

```bash
KEY=$(curl -sS -X POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/tenants \
  -H 'Content-Type: application/json' -d '{"name":"smoke"}' | python3 -c 'import json,sys;print(json.load(sys.stdin)["api_key"])')

AWB=$(curl -sS -X POST https://d2fx6o52qv8n2b.cloudfront.net/v1/sandbox/ndr \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"reason_code":"CUSTOMER_NOT_REACHABLE","language":"hinglish"}' \
  | python3 -c 'import json,sys;print(json.load(sys.stdin)["awb"])')

curl -sS -X POST https://YOUR-APP.up.railway.app/api/eval/conversations \
  -H 'Content-Type: application/json' \
  -d "{\"awb\":\"$AWB\",\"tms_api_key\":\"$KEY\"}"
```

---

## Option B — Render

1. New → PostgreSQL (copy the internal connection string).
2. New → Web Service → repo, **Root Directory** `backend` (Docker). Env as in Option A; expose port `4000`.
3. New → Web Service → repo, **Root Directory** `frontend` (Docker). Env `BACKEND_URL=https://<backend-service>.onrender.com`; expose port `3000`.

## Option C — Any Docker host / VPS

```bash
cp .env.example .env   # set TMS_API_KEY
docker compose up --build -d
# app at :3000, API at :4000, Postgres in the compose network
```

---

## Environment variables (backend)

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | – | PostgreSQL connection string |
| `TMS_BASE_URL` | sandbox URL | TMS API root |
| `TMS_API_KEY` | – | The app's own key (NDR polling, chat demo). **Required** for `/api/chat/start` without a key and for the ops sync |
| `TMS_RATE_LIMIT_PER_MIN` | 24 | Stay below the sandbox's 30/min |
| `TMS_MAX_RETRIES` | 4 | Retry attempts per request (5xx/timeout only) |
| `ENABLE_EVAL_ENDPOINTS` | false | Set true only on a dedicated grading environment — mounts `/api/eval/*` |
| `REMINDER_DELAY_MINUTES` | 240 | One reminder after this many silent minutes (demo: 1) |
| `REMINDER_HANDOFF_MINUTES` | 60 | After the reminder, hand to ops when this expires |
| `NDR_POLL_INTERVAL_MINUTES` | 5 | Poll cadence |
| `OPT_OUT_SCOPE` | shipment | `shipment` (sandbox default) or `customer` (production) |
| `LLM_API_KEY` | – | Optional LLM assist (OpenAI-compatible endpoint) |
| `LLM_BASE_URL` / `LLM_MODEL` | GLM / glm-4-flash | Any OpenAI-compatible provider |
| `LLM_GENERATION` | false | Allow the LLM to rephrase templated replies (still guarded) |

## Verification checklist after deploying

- [ ] `GET /api/health` → `{ "status": "ok", "db": "up" }`
- [ ] `POST /api/eval/conversations` with a fresh sandbox NDR → 200 + initial message
- [ ] A message like "kal shaam bhej do" → confirmation question; "haan sahi hai" → TMS shows the re-attempt (check `GET /v1/shipments/{awb}` in the sandbox)
- [ ] With `ENABLE_EVAL_ENDPOINTS=false` → the eval routes return 404
- [ ] `/ops` dashboard renders metrics; `/ops/shipments/<awb>` shows the transcript + timeline
