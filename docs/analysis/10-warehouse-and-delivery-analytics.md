# 10 — Warehouse and delivery analytics (Part 15)

Page 5, `/analytics`, sections **Warehouse analytics** and **Delivery analytics** (each streams in on its own; both share one cached set of six database calls). They use the shared period/filter form (eight periods, custom dates, grain, every Part 12 filter, as-of vs current).

## Warehouse — definitions
| Figure | Definition |
|---|---|
| Received by warehouse | warehouse receipt (latest valid `warehouse_received`) in the period |
| Pending preparation | at period end: received by the warehouse, preparation not started (plus "registered, awaiting receipt" shown beside it) |
| Preparing | preparation started, not ready, not delivered |
| Ready for collection | ready, not delivered |
| Delayed | open warehouse-stage orders past their expected date, or over an SLA target (SLA part *unavailable* without targets) |
| Preparation completion rate | cohort received by the warehouse in the period: ready by period end ÷ cohort |
| Avg wait before preparation | warehouse receipt → preparation start, orders started in the period |
| Preparation time min / mean / median / max | preparation start → ready, orders that became ready in the period (valid pairs only) |
Each open order is in **exactly one stage**, the one its latest event puts it in: awaiting receipt → awaiting start → preparing → awaiting collection. An order ready without a registration record is still warehouse work. Age in stage = cutoff − time it entered the stage.
**Stages with the longest waits:** per stage, mean/median/max of completed time in stage (registration→receipt, receipt→start, start→ready, ready→delivered), plus mean and oldest age of orders sitting in it now; the stage with the longest mean completed time is highlighted and named together with the stage holding the oldest open order. "Preparing" is active work, the others waits; all are time-in-stage so they are comparable.
Charts: status distribution, processing trend (received vs ready per period), preparation performance and wait over time (mean per period, gaps where nothing is measurable), pending by stage, delays by stage, delay-duration distribution (< 1 h, 1–6 h, 6–24 h, 1–3 d, 3–7 d, 7+ d; open-ended last bin).

## Delivery — definitions
Delivered total / daily / weekly / monthly (three charts) · delivered verified vs unverified (cohort delivered in the period) · verification rate · average ready → delivery with min/median/max · on-time rate (deliveries without an expected date left out of both sides and counted) · average verification time · delivered vs pending (received cohort) · deliveries by representative (verified/unverified stacked; late and overdue in the table) · verification trend (count and mean time) · delay-duration distributions.
**Late vs overdue are different sets** and say so on the page: *Delivered late (history)* = deliveries made in the period after the expected date (`on_time_delivery/late`, value = how late); *Overdue now (open work)* = orders still undelivered past their date at the period end (`delayed/past_deadline`, value = how overdue). A delivery that is reversed leaves delivered-late and returns to overdue.

## Missing endpoints, repeated stages
Pairs with a missing endpoint or an end before its start are **listed and linked, never averaged or zero-filled**; they appear under "Left out" with counts. Repeated stage events: the latest record (by sequence) is the one in force, even if its time is earlier; reversed deliveries clear delivery, handover, verification and payment as of the reversal.

## Navigation and scope
Every card, table cell, stage row, bar, bucket and histogram bin opens `/dashboard/drill` with the same period/filters/mode; time buckets use Cairo-midnight windows (`b`, `bg`), histogram bins use value windows (`vf`, `vt`). Everything is computed for the verified session user over the orders that user may see.
