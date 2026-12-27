# Discovery note — Dellivery NDR rescue pilot

*Forward-deployed engineer, 5-day placement. Sources: client brief (Ritu Malhotra), kick-off call transcript (Ritu, Karan, Fatima), TMS sandbox API, 2,000 NDR events, 300 sample conversations.*

## Business problem

About 18% of COD shipments fail on the first attempt (NDR). The 40-person NDR desk in Gurugram calls customers from a spreadsheet, reaches only ~35%, and usually after the courier has already queued the return. Each RTO costs the brand ₹150–₹200 in two-way freight, and brands churn over RTO rates. Dellivery wants every NDR customer contacted on chat within 30 minutes, in their language, with the fix written back into the TMS so the courier app shows it on the next run.

## Users and stakeholders

| Who | Role in this system |
|---|---|
| NDR desk operators (Fatima's team, 40 people) | Human takeover for hard conversations; handle no-reply handoffs |
| Ritu (ops head) | Reads the rescued % and cost per rescued shipment; demos Friday |
| Karan (TMS) | Owns the sandbox API; cares that we don't double-book re-attempts |
| Brands (10 in pilot: Wakefit, boAt, Plum, …) | Config: tone, allowed actions, languages; billed if we over-promise |
| Customers | Get contacted in en / hi / Hinglish (Roman) / ta; some abusive, some deny ordering |

## Today's process (as-is)

NDR event lands in TMS → analyst copies the AWB into a spreadsheet → calls the customer → if reachable, agrees a slot / address fix and re-enters it in the TMS. Webhook exists but drops events; the TMS returns 500s under load; 30 req/min per key. About 65% of customers are never reached before RTO.

## Proposed process (to-be, this pilot)

TMS NDR feed (poll, paginated, deduped) → conversation agent (deterministic state machine + multilingual NLU, LLM optional) → WhatsApp-style web chat in the customer's language → **idempotent** TMS write-back (re-attempt / address / prepaid / RTO / opt-out) → ops console with live list, takeover, metrics and per-shipment timeline. One automated reminder if silent, then handoff to the desk.

## Success metrics (4 weeks)

- RTO rate on pilot brands: 31% → **< 24%**
- Re-attempt success: **> 70%**
- Median time to resolve: **< 2 hours**
- Cost per rescued shipment: **≤ ₹10** (finance; measured by the eval harness)
- Ops-facing: contacted within 30 min, rescued % of concluded conversations, opt-out compliance

## Scope (pilot)

Five failure reasons in the sandbox (CUSTOMER_NOT_REACHABLE, ADDRESS_ISSUE, COD_NOT_READY, CUSTOMER_REFUSED, FUTURE_DELIVERY_REQUESTED); four languages; outcomes: re-attempt (today→+3 days, no Sundays, morning/afternoon/evening), address update with pincode serviceability check, prepaid switch via TMS payment link, RTO, opt-out; one reminder then handoff; human takeover.

## Non-scope

Real WhatsApp Business API (simulated channel this pilot); voice calls; refunds/discounts/promises of any kind (legal); changing TMS data model; auth/SSO for the console (operator identity is a name field); multi-tenant production hardening; SLA-grade infra.

## Assumptions

- Sandbox behavior mirrors production API shapes; rate limit and flakiness do too.
- The pinned brand configs (allowed actions) can start permissive and be tightened in week 1.
- "One reminder" means exactly one; handoff grace period configurable (60 min default).

## Risks & mitigations

| Risk | Mitigation |
|---|---|
| Double-booked re-attempt (vendor did this last quarter; couriers penalised) | Deterministic operation ledger + `Idempotency-Key` header + read-back verification + reconciliation on lost responses |
| TMS 500s / 429s / dropped webhooks | Retries with backoff+jitter, global limiter at 24/min, poll-first ingestion |
| Legal: PII in third-party AI logs | Local deterministic NLU for addresses; PII masking before any LLM call; masked logs |
| Legal: no refunds/discounts promises | Template-first responses; regex safety guard on every outgoing message |
| STOP compliance | Opt-out endpoint + per-shipment suppression + audit table; verified in tests |
| Hinglish/Tamil nuance | Eval harness on the 300 gold conversations before shipping (see docs/evaluation.md) |

## Findings from the kick-off call (beyond the brief)

1. **Poll, don't trust the webhook** — Karan: webhook "drops events sometimes, so poll anyway".
2. **Idempotency-Key header** — the TMS dedupes server-side **if** we send the key; without it a retried reschedule double-books.
3. **Pincode serviceability endpoint exists** (`GET /v1/pincodes/{pin}`) — check *before* writing an address; the TMS rejects unserviceable pincodes.
4. **The TMS sends the payment link** for prepaid — we never generate payment claims ourselves.
5. **Cost ceiling: ₹10/rescued** — Ritu needs a finance story above that.
6. **Abusive customers: "just end politely"** (Fatima) — no arguing, no second strike.
7. **"I never ordered this"** — don't argue; if the customer insists, mark RTO.
8. **One reminder, then it goes to my team** — no spam, ever.
9. **No Sundays for re-attempts**; slots are morning/afternoon/evening only.
