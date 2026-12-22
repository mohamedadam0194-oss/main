# 13 — Bottlenecks and delay analysis (Part 18)

Page 5, `/analytics`, section **Bottlenecks and delay analysis**. Six database calls, one per-request cache. The previous equivalent period is always loaded (the comparison window is part of the definition of "increasing").

## Definitions
| Term | Definition |
|---|---|
| **Delayed order** | Part 12's: open at the cutoff and (past its expected collection date with nothing delivered, **or** an open SLA stage past its target). `bn_delayed/orders` equals `delayed/orders` exactly (tested for every range, mode and filter). |
| **Stage of a delay** | before warehouse receipt · waiting for preparation to start · being prepared · ready, waiting for delivery · delivered, waiting for verification · delivered, waiting for payment. Past-the-date delays sit in the stage the order is in; SLA delays in the stage whose target was exceeded. |
| **Department** | The order's responsible department **at the time the stage began** (the `department_id` stored on the stage-entering event, which is the responsible department at that moment). "Not recorded" when none was stored — shown, never guessed. Today's department is never used for attribution. A reassignment after the stage began does not move the delay. |
| **Delay** | Time past the limit: now − expected date, or elapsed − SLA target (the larger when both apply). |
| **Aging bands** | < 1 day, 1–3, 3–7, 7–14, 14–30, 30+ days of delay. |
| **Delay onset** | An order whose expected date fell in the period and which was not delivered at that moment (department and stage as of that moment). Basis of the trend chart and the comparison. |
| **Repeat delay** | An order with **two or more delay episodes**. An episode is an undelivered stretch that overlaps the time past the expected date; a delivery ends it and a reversed delivery starts a new one. A duplicate record of the same delivery is not a second episode; an on-time delivery that is later reversed counts only the stretch after the date. |
| **Comparison window** | The previous equivalent period (same calendar unit, as everywhere on this page). |
| **"Increasing"** | A department is flagged only when this period has ≥ 5 delay onsets **and** ≥ 3 more than the previous window **and** ≥ 25 % more. Both windows < 5 ⇒ "not enough evidence". Anything else ⇒ "no clear increase". Numbers are always shown. |
| **Unusually long wait (outlier)** | An *open* stage whose age exceeds the Tukey fence Q3 + 1.5 × IQR of that stage's completed durations over the 90 days ending at the period end — judged only when that baseline has ≥ 10 completed durations; otherwise "not judged", with the sample size. |
| **Minimum evidence** | 5 orders for any ranking or naming; below it the group is listed with its n and cannot win. Ties name every tied group. |

## What the page answers
Department with the most delayed orders · department with the longest average processing (start → ready, by department at stage entry) · stage causing the greatest delay (by total delay time, with the longest average shown beside it) · exceeded expected collection dates (open now / delivered late / new this period) · delivered awaiting verification and awaiting payment (with ages) · repeated delays · unusually long waits · increasing department delays · delays by department and stage (department × stage counts) · delayed orders by age · average delay (mean, median, longest) · top bottlenecks (department × stage cells with ≥ 5 orders) · trend of new delays over time, overall and by department.
**Not done on purpose:** no forecast, no "fault", no ranking on thin evidence. Rows overlap (an order can sit in several stages or departments; verification and payment overlap), so rows do not add up — the order total is shown separately and explained on the page.
**Empty states:** a true zero (nothing delayed), or fewer than 5 delayed orders (nothing is named; the orders are still linked).

## Drill-down
Every figure opens its orders (`bn_delayed`, `bn_onset`, `bn_repeat`, `bo_outlier`, `ee_open`, `ops`, …) with the active period, filters and mode; department names appear in the page title. The drill page now accepts segments with digits and hyphens (`s4`, `cell:sales-ops2:s5`) — a defect from Part 17 where such links showed "Unknown figure".
