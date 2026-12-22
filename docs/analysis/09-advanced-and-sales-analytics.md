# 09 — Advanced overview and Sales analytics (Part 14)

Page 5, `/analytics`. Sections: Advanced overview · Sales analytics · SLA performance (Part 9, unchanged) · placeholders for Parts 15–18. One shared period/filter form drives the first two sections (the SLA section keeps its own date filter).

## Controls (shared with page 1 via `filter-bar.tsx`)
Period (eight options), custom dates, chart grain, **comparison: none / previous equivalent period / a second period you choose** (preset or custom dates), and every Part 12 filter: representative, department, warehouse status, delivery, verification, payment, SLA status, date basis, state reading (as of period end vs current), count cancelled in Received. Under "Sales": choose one or several representatives (up to 12; none ticked = all you may see) and the ranking measure.

## Advanced overview — 12 metrics
Received · Delivered · Pending · Verification rate · Pending verifications · Payment confirmation rate · Completed · Average cycle time · Average delivery time · On-time delivery rate · Delayed · Average processing time.
Each card: value, previous (or second) period value, absolute difference (percentage points for rates, time for durations), percentage change, and the direction verdict (Better / Worse / Neutral / No change / Not comparable) with the metric's direction written out (“Higher is better”, “Lower is better”, “No good or bad direction”). Zero base ⇒ "n/a (previous was 0)"; N/A on either side ⇒ not comparable. Definitions are exactly Part 12's; the shared metrics (received, delivered, pending, completed, delayed, pending verifications = "awaiting verification", payment rate) are equal to the Overview Dashboard cards for the same period and filters because both read one payload.

## Sales analytics — per representative
| Column | Definition |
|---|---|
| Submitted | orders with `submitted_at` (Sales submission) in the period; a later cancellation does not remove it |
| Delivered | actual delivery in the period (event) |
| Pending | open backlog at period end |
| Completed | completion (latest of delivered/verified/paid) in the period |
| Cancelled | cancellation time in the period |
| Delayed | open at period end, past expected date or over SLA target |
| Delivery completion rate | cohort received in the period: delivered by period end ÷ cohort (same as the dashboard table) |
| Average processing time | preparation start → ready, orders completed in the period |
| Average cycle time | receipt → completion, orders completed in the period |
| Submission → warehouse receipt | mean (warehouse receipt − Sales submission) over orders the warehouse received in the period; end-before-start pairs are listed as invalid, never averaged |
Rates and means show **n** (orders behind them) and are flagged "(low)" below 5 — still shown and ranked, never hidden.

Views: figures table with totals row (means weighted by n), ranking by any measure (competition ranking, direction-aware, N/A last), orders by representative, delivered vs pending, daily/weekly/monthly volume and deliveries (multi-series, ≤ 6 drawn, all in the data table), side-by-side comparison with "best" marked in each measure's better direction.
**Order value** (total and average): only orders with a recorded amount, non-cancelled, per currency, with coverage ("6 of 8 orders, 75%"), "no amount" counted not zeroed, hidden for roles that may not see amounts. It is the amount **entered on orders**, explicitly **not collected revenue**; collection is shown by Payment confirmation.

## Scope
Everything is computed for the verified session user over the orders that user may see: a Sales user sees only their own representative; Finance/warehouse only their scope; amounts masked per role.

## Drill-downs
Every count, rate and ranking cell opens `/dashboard/drill` with the same period, filters and mode (and `rep=` for a representative); the page's back link returns to analytics.
