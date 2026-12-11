# 03 — KPI Dictionary (specification for Part 12; no implementation yet)

## Global rules
- Timezone **[D: Africa/Cairo, OD-01]**, ranges half-open `[start, end)` in business tz, converted to UTC for queries. Week start **[D: Sunday, OD-01]**. Presets: Today, Yesterday, This Week, Last Week, This Month, Last Month, This Year, Custom (inclusive end date converted to next-day exclusive). Selected dates displayed.
- Population: non-archived orders visible to the user (RLS). Cancelled excluded from standard completion denominators.
- Distinct order counts; reversals/repeated stages never double count (use `v_current_valid_events`).
- Missing timestamp ⇒ order excluded from that metric and counted in a visible “excluded: n” note; never `updated_at`, never zero. Zero denominator / invalid duration / unreliable ⇒ **N/A** (distinct from 0 and from “no data”).
- Modes: **Historical** (events whose effective_at falls in range) vs **Current/as-of** (state at cutoff = end of range or now). Each KPI states which.
- Comparison: previous equivalent period (same length, immediately prior) or user-chosen second period; absolute and % change; % change N/A when base = 0; direction per metric (higher-better / lower-better / neutral).
- Every chart segment/card exposes contributing order IDs (drill-down list with same filters and date basis).
- Filters (all KPIs): date preset, representative, warehouse status, delivery status, payment status, verification status, department, SLA status.

| ID | Metric | Unit / grain | Population & timestamp | Numerator / formula | Denominator | Exclusions | Mode | Direction |
|---|---|---|---|---|---|---|---|---|
| KPI-01 | Received | count, order | orders with `order_received_at` in range [AMB-01; basis configurable] | distinct orders | – | cancelled shown separately? included (they were received); archived excluded | Historical | neutral |
| KPI-02 | Delivered | count | orders with a current valid `delivery_recorded` effective_at in range | distinct | – | delivery reversed (not valid) | Historical throughput | higher |
| KPI-03 | Pending | count | incomplete non-cancelled orders as-of cutoff, cohort = received ≤ cutoff | distinct | – | cancelled, completed | As-of | lower |
| KPI-04 | Delivery completion rate % | % | cohort: eligible orders received in range, non-cancelled | cohort orders delivered by cutoff (or ever, per mode) | cohort orders | cancelled; same cohort both sides | Cohort | higher |
| KPI-05 | Delivery confirmation rate % | % | delivered eligible orders in cohort | internally confirmed (current valid) | delivered eligible | undelivered | Cohort | higher |
| KPI-06 | Payment confirmation rate % | % | eligible payment orders = delivered, non-cancelled [OD-06] | payment Confirmed | eligible | undelivered, cancelled | Cohort | higher |
| KPI-07 | Completed | count | orders whose current valid completion effective_at in range | distinct satisfying delivered ∧ verified ∧ paid | – | reopened & not re-completed | Historical | higher |
| KPI-08 | On-time delivery % | % | deliveries in range with expected_collection_at present | `delivered_at ≤ expected_collection_at` | deliveries with deadline | no deadline (count shown) | Historical | higher |
| KPI-09 | Avg preparation time | duration (mean; also min/max) | valid pairs `preparation_started_at`→`ready_at` completed in range | mean(ready − start) | valid pairs | open/cancelled/negative | Historical | lower |
| KPI-10 | Avg delivery time | duration | `ready_at`→`delivered_at` | mean | valid pairs | | Historical | lower |
| KPI-11 | Avg verification time | duration | `delivered_at`→`verified_at` (current valid) | mean | valid pairs | | Historical | lower |
| KPI-12 | Avg payment confirmation time | duration | `delivered_at`→`payment_confirmed_at` | mean | valid pairs | | Historical | lower |
| KPI-13 | Avg cycle time | duration | `order_received_at`→latest valid `completed_at` | mean | completed in range | not completed | Historical | lower |
| KPI-14 | Avg processing / waiting time | duration | active vs waiting intervals [OD-10] | mean of sums per order | orders with all bounding events | partial chains | Historical | lower |
| KPI-15 | Delayed | count | non-cancelled orders past SLA or expected deadline with relevant stage unsatisfied at cutoff | distinct | – | SLA not configured ⇒ “unavailable” (not counted as not delayed) | As-of | lower |
| KPI-16 | Completed-late (history) | count | completed/delivered past deadline/SLA | distinct | – | | Historical | lower |
Notes: KPI-11/12 are separate means; verification and Finance overlap and are never summed (Part 17: delivery 10:00, verify 12:00, pay 13:00 ⇒ 2h, 3h, completion 3h). Event throughput (KPI-02) is separate from cohort rate (KPI-04). Monetary KPIs (Parts 14/16): totals only from recorded amounts with coverage % shown; order value ≠ confirmed receipts ≠ outstanding; per-currency; absent amount ≠ 0.
Drill-down query for each KPI = the numerator/denominator predicate as a parameterised SQL view with identical filters (single definition shared by card, chart, table, export).
