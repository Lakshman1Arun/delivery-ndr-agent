# Run and submit the NDR rescue pilot

## The one-minute reviewer path

Open **Try the 60-second demo** on the home page. Select Tamil and click the two customer replies. Check the lost response, confirm again, then check final delivery. The counter should show two confirmations, one booking and one verified delivery. Press **Reset**, then **Send STOP**. This path uses fictional data and browser state. A refresh resets the example.

## Local full stack

1. Install Docker Engine, Compose v2, Bash and OpenSSL. On EndeavourOS, install the packages with `sudo pacman -S --needed docker docker-compose openssl` and start Docker with `sudo systemctl enable --now docker`. Check `docker info` and `docker compose version`.
2. At the repository root, run `bash scripts/start-local.sh`. On the first run it creates an ignored .env and generates the console key. Supply the sandbox TMS_API_KEY requested by the script. If you need a tenant, use `bash scripts/setup-tms-tenant.sh`. Keep the key in the root .env. Use only synthetic sandbox orders.
3. Run the same launcher again. It builds the containers, applies migrations, seeds brands and waits for health checks. Open http://localhost:3000/ops and paste the value of OPS_API_KEY from .env. Use `docker compose ps` for status and `docker compose logs --tail 60 backend` for startup issues. Stop with `docker compose stop` and resume with `docker compose up -d`.
4. Click **Run replay**. The backend creates a temporary shipment inside a database transaction, simulates an applied write with a lost response, verifies the booking by reading the courier state, then repeats the confirmation. The expected result is one write, reconciliation and deduplication. PostgreSQL rolls back the test records.
5. Select **Open a fresh customer chat** on the dashboard. The server checks the first page of open cases for the active courier account and excludes shipments with prior customer replies, operations or opt-outs. If that page is exhausted, use **Sync NDRs** and open a later case. Start with an untouched AWB from the current sandbox.
6. Type **tomorrow afternoon**. Check the exact date in the summary. On Saturdays the assistant offers Monday because Sunday is closed. Select **Change**, request a different slot, and press **Confirm** only when you want the sandbox booking. Each sandbox booking changes the test shipment.
7. From **Shipments**, search for the AWB. Open **TMS operations ledger** and the timeline. A completed booking records the agreed slot. If the courier loses a receipt, the ledger shows reconciliation when read-back verifies the booking. On a failed or ambiguous write, check the courier state before retrying. A 404 can indicate a different sandbox account. Releasing the chat clears the proposal and requires fresh confirmation.

### Reading the dashboard

- The queue lists the first eight actionable shipments and shows the total. Priority is based on failed or stalled writes, first contact overdue by 30 minutes, human handoff, first contact due and recovery follow-up. The timer starts at the latest NDR attempt. A message in chat measures outreach, not a WhatsApp read receipt.
- A completed reschedule, address correction or prepaid action is an intervention. Only a subsequent explicit courier read with DELIVERED counts as verified. With NDR polling enabled, the backend checks up to three eligible orders each minute and revisits pending outcomes after six hours. Reattempt checks start on the scheduled day. **Check delivery** requests a fresh read immediately. A mock courier may stay in a scheduled state indefinitely. The dashboard refreshes its queue every 30 seconds and proposes another check after a day. A later failed attempt starts a new measurement window.
- The repeated patterns panel counts brand and failure reason pairs with at least two shipments. These are leads to investigate. The figures do not establish causation or net savings.
- The handoff brief uses deterministic intent labels and the original customer quote. Read the transcript before taking action. Operator buttons affect the configured sandbox. The lost-response replay uses its own simulator.

## GitHub submission

Use the clean submission archive as the source tree for a new public repository if the working repository contains the organiser's raw files. Verify the competition's repository creation date and public access before sending the URL. A public frontend preview alone cannot serve the grading hooks.


Review `git status --short` and `git diff --check`. Include the new files under .github, scripts, backend and frontend. Exclude .env files with real keys, pilot data, logs and build output. Push to a GitHub repository you control. For an existing remote, run `git add -A`, review `git diff --cached --stat`, commit, then run `git push -u origin HEAD`. The checks workflow builds both apps and runs unit and integration tests with a fresh PostgreSQL container. Wait for a passing run before sharing the commit URL.

## Vercel

**Simplest submission** — import the repository, set Root Directory to `frontend` and select Next.js. Use Node 22 and the default npm install and build settings. Leave BACKEND_URL empty and keep Vercel's system environment variables available during build. Open the generated URL with `/demo` appended. Check in a private window that reviewers have access. This version needs no credentials and displays the guided example.

**Connected sandbox** — use an always-on Docker web service for the API and managed PostgreSQL. The poller and reminder scheduler need a long-running process.

1. Create an empty PostgreSQL database. Create a backend service from the same commit with root directory `backend` and its Dockerfile. Set DATABASE_URL to the service connection string and set TMS_BASE_URL, TMS_API_KEY and OPS_API_KEY. Use `openssl rand -hex 32` to create the operator key. The Docker entrypoint applies migrations and seeds brands. Use one backend replica. Set ENABLE_EVAL_ENDPOINTS=false for the ordinary pilot. Enable it only on an isolated evaluation backend if the rubric requires the eval contract. The webhook requires the same bearer authorization as operations. Polling works independently.
2. Give the API an HTTPS origin. Confirm its `/api/health` responds with status ok and db up. Set CORS_ORIGINS to the actual frontend origin if making direct browser calls. A reverse proxy uses a single browser origin.
3. Set **BACKEND_URL** in the Vercel frontend project to that HTTPS origin, without a trailing /api. Redeploy so Next.js builds the proxy. Keep database credentials, operator keys, provider keys and sandbox keys exclusively on the backend.
4. Test the frontend's `/api/health`, then open `/ops` and run the replay. If the frontend shows the guided mode only, check BACKEND_URL for that deployment environment and rebuild. If you get a 401, verify the backend has an OPS_API_KEY of at least 32 characters and sign in again.

For submission use a dedicated sandbox. The customer web chat models identity through an AWB, and the console accepts a private operator key and a separate REVIEWER_API_KEY for judging. Configure both on the backend. Share only the reviewer key with judges. Real customer records require authenticated customer sessions, individual operator identities and tenant separation. Keep grading credentials in a private channel.

## Independent test run

Use Node 22, PostgreSQL 16 and a disposable database. Integration tests delete test records. Export DATABASE_URL for that disposable database and TMS_BASE_URL=http://127.0.0.1:1, disable NDR_POLL_ENABLED and leave LLM_API_KEY empty. From backend run:

```bash
npm ci
npm run db:migrate
npm run build
npm test
npm run test:int
npm run eval:sim -- --file=test/fixtures/synthetic.jsonl
```

The bundled three cases cover STOP, silence and refusal. The separate pilot pack is required for the full evaluation. Historical reports cover their original revisions only.

For a local build of the Vercel preview, run `cd frontend`, `npm ci`, `VERCEL=1 npm run build` and `npm start` with BACKEND_URL unset. Stop any listener on port 3000 first or use the Docker preview at /demo.
