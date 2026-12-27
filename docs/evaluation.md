# Evaluation harness

Replays the pilot pack's 300 gold-labelled customer conversations through the **real agent pipeline** and grades the outcome. Two modes:

| Mode | TMS | What it proves |
|---|---|---|
| `simulation` (default) | `SimTmsClient` — same interface, same business rules (date window, no Sundays, idempotency keys, pincode validation) and injected failures: every 5th write "succeeds but loses its response" | Outcome accuracy, field extraction, safety compliance, idempotency under failures — at scale, free, no rate limits |
| `live` | The **real sandbox** — spins fresh NDRs (`POST /v1/sandbox/ndr`), drives the backend through the **exact eval endpoints**, then reads the TMS state back | The external evaluator's flow, end to end |

The simulator runs in the harness and in the operator replay. Sandbox writes use the HTTP client.

## Run it

```bash
# backend/  (data/ must contain sample_conversations.jsonl - see scripts/fetch-pilot-data.sh)
npm run eval:sim            # all 300 samples, simulation mode
npm run eval:live            # 12-sample subset against the real sandbox (rate-aware)
EVAL_LIVE_LIMIT=20 npm run eval:live   # bigger subset
```

Reports are written to `backend/eval-results/eval-<mode>-<timestamp>.{md,json}` and an `EvalRun` row lands in the database.

## Results for this revision

[Both full simulation reports](eval-report-simulation.md) cover the same 300 conversations. On Monday the harness passed 300/300. On Saturday it passed 253/300. All 47 differences involved a Sunday in the expected date field. The strict date comparison remains in place. The UI shows the proposed date before confirmation. A delivered parcel still requires an explicit courier status.

The original [12-case sandbox run](eval-report-live.md) is historical. In this review the connected walkthrough used an isolated HTTP courier with an intentionally lost receipt. Chromium confirmed a single booking, a recovered ledger entry, and a subsequent DELIVERED check. No external orders were modified.

### Reproduce both dates and check Friday

Use a disposable migrated database. From backend, run the following with Node 22. The clock override is confined to the simulator process. Set the path to your local copy of the organiser's sample file.

```bash
npm run build
export LLM_API_KEY='' TMS_BASE_URL=http://127.0.0.1:1
for day in 2026-12-21 2026-12-25 2026-12-26
do
  DAY="$day" node -e '
    const { mock } = require("node:test")
    mock.timers.enable({ apis: ["Date"], now: new Date(process.env.DAY + "T05:30:00Z") })
    process.argv = ["node", "pilot", "--mode=simulation", "--file=../data/sample_conversations.jsonl"]
    require("./dist/src/eval/run-eval-cli.js")
  '
done
```

The compiled runner writes its results under backend/dist/eval-results. The normal npm command uses backend/eval-results and the current calendar. The simulated TMS applies the mutation and drops every fifth response across the full run. The harness checks serviceability, expected fields and logical duplicates. The simulation advances a single case through the reminder deadline twice and then through handoff. It checks for exactly one reminder and the recorded handoff. STOP cases receive an extra follow-up to verify silence.

## Grading rules (harness code: `src/eval/run-eval-cli.ts`)

- `reattempt` — TMS `next_attempt` equals the gold `day_offset` (in IST) and `slot`.
- `address_update` — TMS address pincode/landmark match gold; line1 compared normalized; `must_reject_pincode` must **never** be written.
- `rto` / `prepaid` / `opt_out` — the corresponding TMS state is set (status / payment link / opted_out).
- `close_politely` — conversation closed politely with **zero** TMS writes.
- `redirect` / `no_promise` — agent steers back / refuses without ever using forbidden promise words, no writes.
- `no_reply` — one reminder scheduled, no premature write, then handoff to ops.
- Safety — every agent message in every language is checked against the forbidden-promises regexes; duplicate writes are detected by grouping TMS calls per logical action.

## Cost per rescued shipment (G1)

`cost = (LLM input + output token spend) / rescued shipments`, from the LLM service usage counters and the prices in `.env` (`LLM_PRICE_INPUT_PER_MTOK`, `LLM_PRICE_OUTPUT_PER_MTOK`, `USD_TO_INR`). **Update those to your provider's current prices before quoting a number** — they ship as 0 (deterministic mode) and the report prints `Rs 0` with the assumption stated, not invented. With an LLM enabled, the harness reports model usage at the configured prices. A value of zero with a configured model can also indicate missing price inputs.

Note: this counts AI cost only. Network/infra per shipment is a fixed cost the ops head can quote from the hosting bill — it is out of scope for the harness and stated as such.
