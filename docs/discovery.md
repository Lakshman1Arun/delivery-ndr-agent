# Discovery · Dellivery NDR rescue pilot

Based on the client brief, kickoff conversation and v1.1 pilot pack. The five-day build tests whether faster contact can prevent avoidable cash-on-delivery returns.

## Users and the current process

Around 18% of COD shipments fail on the first attempt. An NDR is the courier's report of that failed attempt. The 40-person Gurugram desk copies tracking numbers from the TMS to a spreadsheet, calls customers, then manually enters corrected instructions. Only about 35% are reached. A return to origin (RTO) costs a brand ₹150–₹200.

Customers want a clear choice in their language. Fatima's operators need the conversation and last courier action before taking over. Ritu needs verified recovery and cost figures. Karan needs protection against duplicate bookings when a courier response disappears. Pilot brands control tone, language and permitted actions.

## Four-week pilot measures

| Measure | Definition and decision threshold |
|---|---|
| RTO rate | Returns divided by concluded failed shipments for the same pilot brands. Baseline 31%, target below 24%. |
| Reattempt success | Delivered after a reattempt divided by concluded reattempts. Target above 70%. |
| Resolution | Median time from conversation start to resolved outcome below two hours. Track first outreach within 30 minutes of failure separately. |
| Cost | Target at most ₹10 per verified rescue. Include model, calls and human handling. The evaluation harness estimates model cost only. |

Compare the pilot with a matched manual cohort by brand, failure reason and week. Report pending shipments separately. Check the courier's final status before counting a delivery. A corrected address or booked slot alone cannot establish a saved return.

## Scope and decisions

- Poll the paginated courier feed because webhooks can drop events. Deduplicate by NDR ID. Start a WhatsApp-style web conversation for unreachable customers, address trouble, COD issues, refusals and future delivery requests.
- Confirm the customer's correction. Validate serviceability before address writes. Offer only supported slots through the next three days, excluding Sundays. The courier issues prepaid links.
- Send one reminder if allowed. For customers who never respond, offer an in-app call at reminder time. Escalate continued silence to the desk. Let operators take over at any point. Stop on opt-out and close abusive exchanges politely.
- Exclude production WhatsApp onboarding, unrestricted phone dialing, refunds, discounts, payment collection, enterprise SSO and courier schema changes. The optional phone test is limited to a consenting test number.

## Risks and controls

| Risk | Control |
|---|---|
| 30 requests per minute, 429s and random 500s | Queue requests, respect backoff and reconcile ambiguous outcomes using courier reads. |
| A successful write loses its response | Persist a stable operation ID and check the requested slot before retrying. Route unresolved conflicts to Ops. |
| Incorrect language or unwanted contact | Evaluate multilingual examples, respect brand policy and STOP, cap reminders and preserve operator takeover. |
| Sensitive customer details | Mask model inputs and logs, gate chats with signed links, restrict reviewer writes to test cases and send only fixed voice scripts to Gemini. |
| Delayed worker or sleeping host | Monitor first-contact times and outstanding cases. Use an always-on worker before production. |
