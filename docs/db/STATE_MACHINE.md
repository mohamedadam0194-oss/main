# State machine and atomic updates (Part 03)

## Authority
`public.transition_order(order_id, command, actor_id, idempotency_key, expected_version, effective_at, reason, payload)` — **the only code path that may change lifecycle columns**. Enforced by trigger `orders_lifecycle_guard` (direct UPDATE of status columns, `registered_at`, `responsible_department_id`, `delay_reason`, or INSERT in a non-New state raises SO001). `EXECUTE` is granted to `service_role` only; the server boundary (`src/server/transition-service.ts`) passes the actor taken from the verified session. Limitation (honest): the guard is a session flag; a caller with raw SQL rights could set it. Part 04 removes UPDATE/EXECUTE rights from API roles so this is unreachable from clients.

## Canonical vs derived
| Kind | Where | Notes |
|---|---|---|
| Canonical current state | `orders`: `order_status`, `warehouse_status`, `delivery_status`, `delivery_confirmation_status`, `payment_status`, `registered_at`, `responsible_department_id`, `delay_reason` | CHECK `orders_status_combination` forbids contradictory combos (second line of defence) |
| Canonical history | `order_stage_events` (append-only) | one row per fact; reversals/corrections are new rows |
| Derived, written in the same transaction | `order_status_history`, `order_stage_snapshots`, `delivery_confirmations`, `payment_confirmations`, `command_log`, `order_assignments` | a failure of any insert rolls back everything (tested) |
| Derived on read | `v_current_valid_events`, `v_order_milestones`, `v_orders_current` queues | no stored duplicates |
Consistency checks (tested): replaying `order_status_history` gives the current `order_status`; completion events = reopen events + (1 if Completed).

## Commands
| Command | Roles | From → effect | Events written |
|---|---|---|---|
| register | admin, sales_ops | New (unregistered) → sets `registered_at` | order_registered |
| warehouse_receive | admin, warehouse | New (registered) → Pending Preparation; dept = Warehouse | warehouse_received (+department_reassigned) |
| start_preparation | admin, warehouse | Pending Preparation → Preparing | preparation_started |
| complete_preparation | admin, warehouse | Preparing; milestone only, once | preparation_completed |
| mark_ready | admin, warehouse | Preparing → Ready for Collection (records preparation_completed if missing) | [preparation_completed], ready_for_collection |
| record_handover | admin, warehouse, sales_ops | Ready; milestone only, once | customer_handover |
| record_delivery | admin, warehouse, sales_ops | Ready → Delivered; confirmation Pending; payment untouched; needs handover (or `with_handover`) | [customer_handover], delivery_recorded |
| verify_delivery | admin, sales_ops | Delivered, confirmation Pending → Confirmed; Completed if payment Confirmed (same UPDATE) | delivery_verified [, order_completed] |
| confirm_payment | admin, finance | Delivered, payment Pending → Confirmed (+amount/evidence); Completed if verified | payment_confirmed [, order_completed] |
| reverse_verification | admin, sales_ops (+reason) | Confirmed → Pending; Completed → Delivered | delivery_verification_reversed [, order_reopened] |
| reverse_payment | admin, finance (+reason) | Confirmed → Pending; Completed → Delivered | payment_reversed [, order_reopened] |
| cancel | admin, sales_ops; sales = own New only (+reason) | New…Ready → Cancelled; open stages closed `cancelled`; previous values kept | order_cancelled |
| uncancel | admin (+reason) | Cancelled → previous status | order_uncancelled |
| reverse_delivery | admin (+reason) | Delivered/Completed → Ready for Collection; both confirmations and payment cascade-reversed | delivery_reversed [, order_reopened] |
| apply_correction | admin (+reason) | re-dates a valid lifecycle event; original kept, replacement + correction event written | correction_applied, replacement event |
| reassign_department | admin, sales_ops | updates responsible department + assignment history | department_reassigned |
| set_delay_reason | admin, sales_ops, warehouse (+reason) | sets `delay_reason` | delay_reason_set |
Server-time-only commands (verify/reverse/confirm) reject a client `effective_at`. Other effective times must be ≤ now and ≥ the latest valid milestone.

## Errors (SQLSTATE)
SO001 invalid_transition · SO002 stale_version · SO003 forbidden · SO004 validation · SO005 idempotency_conflict (key reused for a different command/order/actor). Same key + same request ⇒ stored result returned with `replayed: true`, no new rows.

## Concurrency
`SELECT … FOR UPDATE` on the order serialises writers; idempotency is checked after the lock (so concurrent duplicates replay); optional `expected_version` rejects lost updates. Completion is set in the same UPDATE as the second confirmation, so exactly one `order_completed` is emitted.

## Known gaps (tracked)
- Creation/submission events and duplicate detection: Part 06. SLA rule lookup into snapshots (`sla_setting_id`, targets): Part 09 (columns exist, currently NULL).
- Row-level scoping (Warehouse "assigned work", Sales "own"): Part 04 (role checks only here, plus Sales-own for cancel).
- Real Supabase RPC execution as `service_role`: unverified (no access, EA-01); verified here by calling the function as a superuser on PostgreSQL 16.
