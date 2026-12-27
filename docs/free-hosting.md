# Free hosting for the competition demo

## Public source

Extract the clean source archive to a new directory. Keep hidden files including .github and both .dockerignore files. Create an empty public GitHub repository after the brief unlock. In the extracted directory, substitute your repository URL below.

```bash
git init -b main
git add .
git status --short
git commit -m "Dellivery NDR rescue pilot"
git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPOSITORY.git
git push -u origin main
```

Check GitHub Actions → Submission checks. The development repository tracks organiser data in its history. The clean archive omits it.

## Database and credentials

1. In [Neon](https://console.neon.tech), create a Free project. Choose PostgreSQL 16 if available and a region close to the API. Open Connect, turn off connection pooling and copy the full connection string including SSL options.
2. Use the sandbox TMS_API_KEY from your local .env. To obtain a fresh test account, run `bash scripts/setup-tms-tenant.sh` locally.
3. Run `openssl rand -hex 32` locally. Store the result privately as OPS_API_KEY. Run the command again for a separate REVIEWER_API_KEY. Give judges only the reviewer key and the /ops link. Rotate or remove that key after judging.

## API

In [Render](https://dashboard.render.com), choose New → Web Service. Connect the GitHub repository and choose main. Set Root Directory to backend, Language to Docker, Dockerfile Path to ./Dockerfile and Instance Type to Free. Use /api/health under Advanced → Health Check Path. Enter the following environment variables individually. Replace all placeholders. Local voices run first. Set GEMINI_API_KEY only if you want a backup when a device voice is unavailable.

```
DATABASE_URL=<Neon direct connection string>
OPS_API_KEY=<generated key>
REVIEWER_API_KEY=<different generated key>
VOICE_ENABLED=true
GEMINI_API_KEY=<optional server-side TTS key>
TMS_API_KEY=<sandbox key>
TMS_BASE_URL=https://d2fx6o52qv8n2b.cloudfront.net
ENABLE_EVAL_ENDPOINTS=true
NDR_POLL_ENABLED=true
PORT=4000
```

Select Create Web Service. Startup runs migrations and seeds brands. Open https://YOUR-SERVICE.onrender.com/api/health and check for status ok and db up. Use a dedicated competition sandbox. Disable evaluation after grading. The deterministic agent works without LLM credentials.

## Frontend

In [Vercel](https://vercel.com/new), import the same repository on Hobby for an eligible personal project. Select Next.js, edit Root Directory to frontend and add BACKEND_URL with the Render HTTPS origin only, for example https://YOUR-SERVICE.onrender.com. Click Deploy. If you add the variable later, redeploy. Keep credentials on Render.

## Verify and share

1. Open the Vercel production URL in a private window. Check /api/health and /demo. Open /ops and sign in with your operator key. Click Run replay. Verify one booking after a lost receipt and duplicate confirmation.
2. Click Sync NDRs and open a fresh customer chat. A full initial import can take several minutes. Open a shipment to copy its private customer link. Open the link in a private window and request a new slot. Confirmation changes the sandbox shipment.
3. Give the grader the Render HTTPS origin when it requests a base URL. It appends /api/eval/conversations and /api/eval/conversations/{id}/messages. Share the Vercel production URL for the user interface. See [API contracts](api.md).
4. Free Render services sleep after 15 idle minutes. A cold start can take about a minute. Polling and reminders pause during sleep. Before a scheduled review, open the API health URL until the database is up. Free hosting can miss unattended grading timeouts. Monitor [Render usage](https://render.com/docs/free) and [Neon quotas](https://neon.com/pricing).
