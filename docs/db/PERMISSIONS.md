# Permissions (Part 04)

**Status: coded; verified on local PostgreSQL 16 with `SET ROLE` + a stubbed `auth.uid()`. NOT verified against Supabase Auth/PostgREST/Realtime (EA-01).**

## Model
- `anon`: no grants anywhere. `authenticated`: no base-table access except SELECT on 7 non-sensitive reference tables (RLS policy `ref_read`) and SELECT on 13 `*_api` views.
- Reads go through `*_api` views (security_barrier, owner-executed) that scope rows by the caller's role from `public.profiles` via `auth.uid()`. JWT claims (`role`, metadata) are never trusted.
- Writes happen only through `service_role` SECURITY DEFINER functions: `transition_order`, `add_operational_note`, `admin_upsert_profile`, `authorize_export`. The server passes the actor id taken from the **verified** session.
- Helpers live in unexposed schema `app_private`; five view helpers are executable by `authenticated` because Postgres evaluates view functions as the caller.
- Extensions are installed in schema `extensions`, not `public`, so no extension functions are exposed.

## Row scope
administrator, sales_operations: all. sales: orders of their own rep. warehouse: warehouse department, open user assignment, or a registered order still in New (waiting for warehouse receipt; Part 07). finance: Delivered orders or orders with a payment confirmation.

## Field masks (OD-11 defaults, owner-unconfirmed)
Phone hidden from finance. Amount hidden from warehouse. Notes/additional info/external refs: admin, sales_ops (notes and additional info also sales). Event old/new values hidden from warehouse. payments_api: admin+finance. activity_logs and profile administration: admin only.

## SLA views (Part 09)
`sla_stage_status_api` and `sla_performance_api` (and the rebuilt `pending_queue_api`) are scoped by `order_visible` and expose no customer, phone or amount columns. SLA rules, calendars and warning windows are readable by any signed-in user (non-sensitive configuration, `ref_read`) but writable only through the administrator-only service-role functions `admin_save_sla_rule`, `admin_set_sla_active`, `admin_save_calendar`, `admin_set_setting` (all audited). The SLA clock helpers in `app_private` are executable by `authenticated` only because Postgres checks view functions as the caller.

## Import and export (Part 10)
Imports: `import_orders_batch` (service role only) — administrators and Sales Operations; the operator id comes from the verified session; the database re-validates every row. History and row errors are visible to administrators and Sales Operations only (`import_history_api`, `import_errors_api`). Exports: read through the caller’s own session and the scoped `*_api` views (so scope and masks match the screen) after `authorize_export` allows the resource and audits it. API routes answer JSON 401 when signed out and reject cross-site state-changing requests (Origin check).

## Realtime (Part 11)
The only table in the `supabase_realtime` publication is `sync_events` (data-free signals). API roles have SELECT on it through a row-level policy (`app_private.sync_visible`): staff / warehouse / finance / own user / config scopes. No business table is published; no API role can write signals. See docs/analysis/07-realtime.md.

## Guards
`profiles_guard` blocks role/status/id changes by signed-in users; `admin_upsert_profile` keeps at least one active administrator and audits every change. Denied exports are audited (function returns `allowed=false` so the audit row commits; the server must answer 403).

## App wiring (unverified against real Supabase)
`src/proxy.ts` refreshes the session and redirects anonymous users (optimistic only; fails closed when env is missing). The authoritative check is `requireSession()` (`getUser()` + `profiles_api`) in the `(app)` layout and each action. `/admin/users` is administrator-only; user creation uses the service-role client (server-only import), rolls back the auth user if the profile call fails.

## First administrator (needs the owner)
There is no first administrator until the owner creates an auth user in the Supabase dashboard and inserting one `profiles` row for that user (role `administrator`, active) with the SQL editor. This is deliberately a manual owner step: no function can create the first administrator. Do not share credentials in chat.
