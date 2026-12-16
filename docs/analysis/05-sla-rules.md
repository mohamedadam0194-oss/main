# SLA rules (Part 09)

Status: implemented in migration `20261215000011_sla.sql`; verified on local PostgreSQL 16 (see `docs/PROGRESS.md`). **Not exercised against Supabase (EA-01).**
Nothing here contains a business target: every target and every warning window is administrator-configured data.

## Stages: entry and end
| Stage | Starts (entry) | Ends | Stage owner (default responsible) |
|---|---|---|---|
| Registration | order submitted (creation) | registered | Sales Operations |
| Preparation start | received by the warehouse | preparation started | Warehouse |
| Preparation completion | preparation started | preparation completed (`mark_ready` records it together with readiness) | Warehouse |
| Ready to delivery | ready for collection | delivery recorded | Warehouse |
| Delivery to verification | delivery recorded | delivery verified | Sales Operations |
| Delivery to payment | delivery recorded | payment confirmed | Finance |
Registered → received by the warehouse has no SLA stage (AMB-05). A reversal closes the old interval as `reopened` (excluded from SLA results) and starts a new one at the reversal time.
Cancelled intervals are excluded.

## Rule data
`sla_settings` rows: department, stage, order type (empty = all types), target value + unit (minutes, hours, days), warning threshold %, effective date, active flag, responsible department, optional calendar. Rows are immutable except `active`; every change is a new version (`supersedes_id`) written by `admin_save_sla_rule` and audited in `activity_logs`. “days” is only accepted for elapsed (calendar-less) rules because a working “day” is ambiguous; use hours with a working calendar.

## Precedence at stage entry
1. A rule whose order type equals the order’s order type beats a rule for all types.
2. A rule for the order’s responsible department at entry beats a rule for the stage owner department.
3. For the same department/stage/type the version with the latest `effective_from` ≤ the entry time wins. If that newest version is **inactive**, that key contributes no rule (so lookup falls through to less specific keys, and finally to “unavailable”).
Future-dated versions are ignored until they take effect. Entry time is the stage’s effective time (back-dated entries use the version in force *then*).

## Snapshot (BR-28)
At entry `order_stage_snapshots` copies rule id, target seconds, warning seconds, calendar id and calendar mode. The snapshot is immutable (`tg_snapshot_guard`) and a calendar used by a rule or snapshot is locked (`tg_calendar_lock`, `tg_calendar_immutable`), so later configuration changes never alter existing stages or the way their time is measured.

## Time bases
* **Elapsed calendar time** — wall-clock seconds; used when no calendar is attached. Always labelled “elapsed calendar time”.
* **Working hours** — weekly periods per weekday in the calendar’s time zone, minus holidays. Overnight and weekends pause the clock; a stage entered after hours starts counting at the next opening. Labelled “working hours”. A working calendar with no periods (or missing) makes the interval **unavailable**.
* The expected collection date is a different deadline. It is shown/filtered separately (“Collection overdue”) and is never used as an SLA target.

## Classification
Open: `within` → `approaching` (elapsed ≥ warning) → `breached` (elapsed > target). Closed: `completed_within` (elapsed ≤ target) / `completed_outside`. `unavailable` when there is no target or elapsed time cannot be measured — it is never reported as within SLA. Exactly the target is not a breach. Computed at read time from `now()`, so an order becomes breached with no write; pages refresh themselves every minute (`AutoRefresh`).
The Delayed queue includes SLA-breached orders in addition to a recorded delay reason or an overdue collection (BR-29).

## Warning windows (settings, not code)
`collection_approaching_hours` and `long_wait_hours` in `app_settings` (append-only, newest wins, clearing = off). Until set, “Collection due soon” and “Long wait” do not exist.

## Missing configuration
No rule → `unavailable` / “SLA not configured” on lists, order detail and counts; analytics shows these records separately and excludes them from rates.

## Performance
`sla_performance_api` groups intervals by stage, responsible department and the Cairo day the stage started; rates in the UI use only records with a target. Role scope follows the order scope (`order_visible`).
