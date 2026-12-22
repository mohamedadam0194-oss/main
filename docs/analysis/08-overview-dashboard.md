# 08 — Overview Dashboard (Part 13)

Page: `/dashboard`. Detail: `/dashboard/drill`. Every figure comes from the Part 12 engine plus migration 15; nothing is computed in the browser and nothing is sample data.

## Controls
Period (the eight options: Today, Yesterday, This Week, Last Week, This Month, Last Month, This Year, Custom Date Range), chart grain (daily/weekly/monthly), comparison (none / previous period), and under "More filters": representative, department, warehouse status, delivery, verification, payment, SLA status, date basis (received vs entered in system), state reading (as of period end vs current), count cancelled in Received. The selected dates are always written out (Africa/Cairo, half-open ranges, last included day shown). Invalid input is explained, never silently replaced.

## The 12 cards (each number opens the exact orders behind it)
| Card | Set of orders (metric / segment) | Population |
|---|---|---|
| Received | received / orders | received in period, not cancelled by period end |
| Delivered | delivered / orders | delivery effective time in period |
| Pending | pending / orders | open backlog at period end (includes earlier periods) |
| Delivered, awaiting verification | delivery_confirmation / pending_confirmation | delivered in period, not verified |
| Delivered, verified | delivery_confirmation / numerator | delivered in period, verified |
| Payment confirmed | payment_confirmation / numerator | delivered in period, payment confirmed |
| Payment pending | payment_confirmation / pending_payment | delivered in period, payment not confirmed |
| Fully completed | completed / orders | completion (latest of delivered/verified/paid) in period |
| Cancelled | cancelled / orders | cancellation time in period (undone cancellations excluded) |
| Delayed | delayed / orders | open at period end and past expected date or over SLA target |
| Overall delivery rate | delivery_completion (numerator ÷ denominator) | cohort received in period |
| Payment confirmation rate | payment_confirmation (numerator ÷ denominator) | cohort delivered in period |

Counts of nothing are a real `0`; rates with no denominator are `N/A` (never 0 %); a failed query is `Unavailable` (never 0).

## Overlapping classifications (documented on the page)
- *Ready for collection* includes *Waiting for customer collection* (waiting = not yet handed to the customer).
- An order delivered but neither verified nor paid is in both *Delivered, unverified* and *Delivered, awaiting payment*.
- *Approaching SLA breach* and *Delayed by department* overlap only when an order has one stage near its limit and another over it.
- Operational lists are a position at period end; event cards (Delivered, Completed, Cancelled) are different measures and are not expected to equal them.
- Cards are not a partition: Pending ≠ Received − Delivered because Pending is a backlog and includes earlier periods.

## Charts
Delivery: deliveries per period (grain switch), delivered vs pending (cohort), delivery completion rate trend, on-time rate trend. Sales: orders by representative, intake per period, distribution (share), top 5 by volume, comparative table (received, delivered, completed, delivery rate). Finance: confirmed vs pending, payment confirmation rate (+ trend), confirmations per period, payment values.
Rate points whose denominator is zero are gaps (N/A). Every chart has a text alternative and a data table; bars link to the orders of that bucket (`kpi_drilldown_window`) or representative. Charts are server-rendered SVG (Recharts is not installed; no client JavaScript is needed to read them).

## Money
Shown only from records: *confirmed* = amount on the latest non-reversed payment confirmation of each order in the confirmed set; *pending* = `order_amount` of delivered orders awaiting payment. Per currency; orders/payments without an amount are counted and listed as "not included", never added as 0. Hidden for roles that may not see amounts (warehouse). With no amounts in the period: "no monetary value is shown".

## Permissions and freshness
All data functions take the verified session user as actor and only see orders that user may see (Sales: own representative; warehouse: warehouse scope; Finance: delivered scope). Refresh: Part 11 Realtime signals trigger `router.refresh()`; the page also refreshes every 60 s because SLA states change with the clock.
