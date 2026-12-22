# 11 — Finance analytics (Part 16)

Page 5, `/analytics`, section **Finance analytics**. Shared period/filter form; seven database calls per load (one per-request cache).

## Counts (visible to every role within its order scope)
Payment confirmed / payment pending (orders delivered in the period, as of its end) · confirmation rate (confirmed ÷ delivered) · average delivery → payment confirmation time with n, min, mean, median, max (valid pairs; missing and out-of-order endpoints listed) · confirmed in the period (events, any delivery date; split by whether delivery is verified — payment is independent of verification) · awaiting confirmation now (all delivered unpaid orders, split verified/unverified) · **overdue payment confirmations**.
**Overdue** = a delivered, unconfirmed order whose open *delivery → payment* stage is past the SLA target that applied when it was delivered. Without a configured target the figure is **Unavailable** (never 0); with one, the card states how many pending orders have a target (orders delivered before a target existed are not classified) and how many are approaching.
Charts: confirmed vs pending, status distribution (four exclusive parts: confirmed · pending with delivery verified · pending not yet verified · pending after a reversal), daily and monthly confirmations, confirmation-rate trend (gaps where nothing was delivered), pending by age (< 1, 1–3, 3–7, 7–14, 14–30, 30+ days).

## Money — three different quantities, per currency, never mixed
| Quantity | Source | Visible to |
|---|---|---|
| **Order value** | `orders.order_amount` of orders delivered in the period | administrator, sales_operations, sales, finance |
| **Awaiting confirmation (order value)** | `order_amount` of delivered, unconfirmed orders at period end — labelled order value, *not* "collectible" | same |
| **Confirmed receipts** | amount on the **in-force** payment confirmation record (latest confirmed record before the cutoff, only while the latest valid confirmation event is not reversed), in the record's own currency | administrator, finance |
| **Outstanding balance** | delivered, unconfirmed order: order value − net receipts in the receipts ledger (`payments`, reversals subtract) in the order's currency, never below 0 | administrator, finance |
| **Receipts ledger, net** | `payments` receipts − reversals received in the period | administrator, finance |
Rules (OD-55…60): partial receipts live in the ledger and reduce the balance of an unconfirmed order (OD-06); a **confirmed** order is settled by Finance — a smaller receipt is a *variance* to explain, never a collectible balance; ledger receipts in another currency, a negative net, or a missing order amount make a balance **unsupported/missing** (listed, not summed); overpaid orders show balance 0 and are flagged; receipt currency ≠ order currency is flagged; currencies are never added; a missing amount is counted and never zero while a recorded 0 is a genuine zero; repeated confirmations count once (latest record); reversals apply only as of the cutoff in as-of mode. Totals state their coverage ("14 of 17 confirmations have an amount") with links to the orders left out. If nothing has an amount the totals are suppressed with an explanation.
Collections: daily and monthly confirmed receipts for one currency (switchable), confirmations without an amount reported separately, ledger receipts shown as a separate series and never added to confirmed receipts.

## Permissions
All functions take the verified session user and see only that user's orders. Money-valued sets are released by `kpi_members_all` only to roles that may see them, so a crafted drill-down, statistic or histogram URL returns nothing for others. Live-update signals carry no data (Part 11). Closed two earlier gaps: Part 14 `order_value` drill-downs were visible to every role; Part 13's confirmed amount ignored the as-of date and was visible to Sales roles.
