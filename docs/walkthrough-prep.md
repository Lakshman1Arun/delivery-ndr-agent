# Walkthrough preparation

The evaluation walkthrough will ask you to (1) role-play explaining a wrong reschedule to the ops head, (2) defend scoping trade-offs, (3) say what you'd measure in week 1 of a real rollout. This page prepares you with the actual facts from this build.

---

## 1. Role-play: "the agent scheduled the wrong slot" (to Ritu, ops head)

**The scene**: a customer texted "kal shaam bhej do" (send tomorrow evening) but the TMS now shows tomorrow *morning*. Ritu wants to know what happened and that it can't recur.

**Your script:**

1. **Show the timeline first.** Open the shipment in the ops console. The timeline records every step with an actor: the customer message (masked in logs, raw in the transcript the desk is allowed to see), the intent classified (RESCHEDULE_DELIVERY, entities date=+1 slot=evening, confidence), the confirmation request, the customer's "haan sahi hai", the TMS operation ID, and the verification read-back. If the write had gone out with the wrong payload, the verification step would have failed the operation and flagged it — failed operations appear in the ledger with their error, and the customer gets an honest "we couldn't confirm, our team will follow up" message, never a false success.

2. **Correct it in one click.** In the shipment detail page, as the operator I trigger *Re-attempt* with the corrected slot — it goes through the same idempotent ledger. The deterministic operation ID is derived from the payload, so a *changed* slot is a new, legitimate operation that overwrites the TMS booking; a repeated identical action can never double-book because it maps to the same ID and the same `Idempotency-Key` header (the TMS dedupes on it, and our ledger short-circuits before even calling).

3. **Take over if the customer is upset.** HUMAN_TAKEOVER pauses the AI mid-conversation; the operator replies from the console; everything is attributed in the timeline.

4. **Prevention honest answer**: if the wrong slot genuinely went out, it means the customer confirmed a summary they didn't read carefully — the same failure mode a human caller has. Differences vs the desk today: it's logged end-to-end, it's correctable in one click, and the eval harness (100% on Monday and 84.3% on Saturday outcome accuracy on the 300 gold conversations) gives us a measured baseline to improve on, conversation by conversation.

5. **Cost answer**: correcting a reschedule costs one more TMS write and one message. Double-booking — the failure the courier penalises — is structurally impossible through the ledger (that's what the "no duplicate TMS writes = 0" metric in the harness guards).

## 2. Scoping trade-offs (with the reasons)

| I chose | Over | Why |
|---|---|---|
| Deterministic rule engine first, optional LLM assist | LLM-first agent | Legal (PII), safety (no invented promises), ₹0 cost/rescue vs Ritu's ₹10 ceiling, and measured at 100% on Monday and 84.3% on Saturday on gold conversations. The LLM never controls outcomes. |
| Polling the NDR feed (webhook also accepted) | Webhook-only | Karan said the webhook drops events. Polling is deduped and rate-aware. |
| Ledger with server-side idempotency keys + read-back verification | Simple retries | The sandbox loses responses to successful writes; a vendor double-booked couriers last quarter doing exactly that. |
| Simulated WhatsApp-style channel | Real WhatsApp Business API | The brief allows a simulated channel for the pilot; the conversation service is transport-agnostic for the real integration later. |
| Shipment-scope opt-out by default (customer-scope configurable) | Phone-scope always | Production phones identify a person; the sandbox reuses one phone across all test customers, so phone-scope silently breaks the evaluator's later conversations. Both implemented; documented; one env var. |
| One modular monolith | Microservices | 5-day pilot; no scaling requirement justifies the operational surface. |
| Postgres + Prisma | NoSQL / raw SQL | Relational data (shipments ↔ conversations ↔ timelines ↔ ledger) with typed access; unique constraints are part of the idempotency guarantee. |

**Non-scope you should be able to say out loud**: real WhatsApp API, voice calls (bonus), SSO for the console, refund/discount handling (prohibited by legal), multi-region/HA.

## 3. What I would measure in week 1 of a real rollout

Primary (the brief's own numbers):

1. **RTO rate on pilot brands** — the money metric; target 31% → <24% over 4 weeks.
2. **Re-attempt success rate** (>70%) — did the *rescue* actually convert to a delivered package (read from the TMS after the re-attempt date)?
3. **Median time to resolve** (<2 h) — from NDR event to outcome recorded.
4. **Cost per rescued shipment** (≤₹10) — the harness computes it from real token usage once the LLM is enabled; infra is a fixed cost from the hosting bill.

System health (leading indicators, checked daily):

5. Contact rate within 30 min (poll interval × queue health).
6. TMS write failure + reconciliation rate (should be ~0 after retries; any growth means the sandbox is degrading).
7. Language mix vs the desk's assumption (Hinglish/Tamil share decides staffing).
8. Reminder → reply conversion and no-reply handoff volume (sizes the human desk).
9. Opt-out rate (a compliance canary: if it spikes, our tone is wrong).
10. Human takeover rate by reason (tells us which scenarios to automate next).

Week-1 deliverable to Ritu: a one-page dashboard (already built — `/ops`) + a CSV of conversations where the agent's outcome differed from what the customer's *final* state suggests, reviewed by Fatima's team, feeding lexicon and template fixes weekly.
