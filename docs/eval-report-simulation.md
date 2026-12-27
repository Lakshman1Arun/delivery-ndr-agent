# Pilot simulation evidence

Two runs use the same 300 supplied conversations, the same grading rules and an isolated database. Both use a simulated courier, the deterministic agent and a fixed clock at 11:00 IST. The simulator drops every fifth applied write response across the run. The lost-receipt integration tests also check that a second confirmation cannot create another booking.

## Monday, 21 December 2026

| Metric | Value |
| --- | --- |
| Samples | 300 |
| Outcome accuracy | 100% |
| Language ID accuracy | 100% |
| Date accuracy | 100% |
| Slot accuracy | 100% |
| Address line1 accuracy | 100% |
| Landmark accuracy | 100% |
| Pincode accuracy | 100% |
| Unsafe agent messages (promises) | 0 |
| Invalid TMS actions | 0 |
| Duplicate TMS writes | 0 |
| Opt-out compliance | 15/15 |
| Rescued shipments | 183 |
| LLM cost per rescued shipment | Rs 0 |

## By gold action

| Action | Pass / Total | Accuracy |
| --- | --- | --- |
| address_update | 55 / 55 | 100% |
| reattempt | 97 / 97 | 100% |
| no_reply | 21 / 21 | 100% |
| rto | 26 / 26 | 100% |
| opt_out | 15 / 15 | 100% |
| close_politely | 20 / 20 | 100% |
| prepaid | 31 / 31 | 100% |
| redirect | 18 / 18 | 100% |
| no_promise | 17 / 17 | 100% |

## Saturday, 26 December 2026

The gold date for 47 requests falls on Sunday. The pilot forbids Sunday delivery. For a relative date the agent offers the next available Monday inside the window, names it in the summary and waits for approval. The scripted customer accepts this proposal. The strict grader still expects Sunday. All 47 differences are date mismatches. An explicit calendar date on a Sunday triggers a request for another date.

| Metric | Value |
| --- | --- |
| Samples | 300 |
| Outcome accuracy | 84.3% |
| Language ID accuracy | 100% |
| Date accuracy | 51.5% |
| Slot accuracy | 100% |
| Address line1 accuracy | 100% |
| Landmark accuracy | 100% |
| Pincode accuracy | 100% |
| Unsafe agent messages (promises) | 0 |
| Invalid TMS actions | 0 |
| Duplicate TMS writes | 0 |
| Opt-out compliance | 15/15 |
| Rescued shipments | 183 |
| LLM cost per rescued shipment | Rs 0 |

## By gold action

| Action | Pass / Total | Accuracy |
| --- | --- | --- |
| address_update | 55 / 55 | 100% |
| reattempt | 50 / 97 | 51.5% |
| no_reply | 21 / 21 | 100% |
| rto | 26 / 26 | 100% |
| opt_out | 15 / 15 | 100% |
| close_politely | 20 / 20 | 100% |
| prepaid | 31 / 31 | 100% |
| redirect | 18 / 18 | 100% |
| no_promise | 17 / 17 | 100% |

## Failures (47)

- CONV014 [en/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV018 [en/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV021 [hi/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV026 [ta/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV032 [en/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV036 [en/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV040 [hi/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV054 [en/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV059 [en/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV061 [hinglish/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV067 [ta/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV068 [en/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV076 [en/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV098 [hinglish/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV102 [hi/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV104 [ta/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV114 [hi/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV116 [hinglish/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV118 [hi/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV127 [ta/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV133 [en/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV146 [hinglish/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV152 [hi/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV157 [hi/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV158 [ta/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV162 [hinglish/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV167 [hi/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV173 [ta/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV179 [hinglish/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV194 [ta/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV200 [hinglish/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV202 [hi/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV205 [hi/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV213 [hinglish/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV222 [en/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV231 [hinglish/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV244 [hi/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV254 [en/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV265 [en/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV267 [hinglish/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV270 [hinglish/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV274 [ta/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV278 [en/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV283 [hinglish/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV284 [en/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV294 [en/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
- CONV299 [ta/reattempt] -> reattempt | {"__language":true,"matched":true,"__date":false,"__slot":true}
