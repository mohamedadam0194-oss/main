# Realtime synchronisation (Part 11)

Status: database layer and browser core implemented and verified locally (PostgreSQL 16 with a stub Realtime publication; unit tests with fake timers). **Real Supabase Realtime delivery has not been exercised** (no signed-in users on the preprod project yet), so no network latency has been measured.

## Why signals instead of publishing the business tables
Supabase `postgres_changes` on `orders` & co. would deliver row contents. The Part 04 model keeps those tables closed to API roles and exposes data only through `*_api` views that scope rows and mask phone/amount/notes per role. Publishing the tables would either bypass those masks or force direct table access. So the tables are **not** published (a test asserts the only published table is `sync_events`).

## Mechanism
1. Triggers on orders, stage events, confirmations, notes, assignments, SLA settings, calendars, app settings, import batches and profiles append a row to `public.sync_events`: `id` (strictly increasing identity), `at`, `scope`, `scope_id`, `entity`, `order_id`, internal `tx`. No customer, phone, amount, note or status value is ever written there.
2. `sync_events` is in the `supabase_realtime` publication. Realtime evaluates its RLS policy per subscriber (`app_private.sync_visible`): `staff` → administrator/Sales Operations; `warehouse`; `finance`; `user:<id>` → that user only (a Sales rep’s own orders, assigned warehouse users, role changes); `config` → any active user. API roles have SELECT only (never insert/update/delete); anonymous callers and unknown users receive nothing; JWT claims are ignored.
3. A change notifies the scopes of the order’s **old and new** state (e.g. leaving Finance’s scope after a delivery reversal, losing an assignment, rep reassignment notify both owners). Scope rules mirror `order_visible_for` (tests compare).
4. Within one transaction identical signals collapse (unique index), so a multi-event transition sends one signal per scope/entity/order. Old signals are pruned opportunistically after 2 days; they exist only for reconnect replay.

## Browser behaviour (`src/lib/realtime/core.ts`, `SyncProvider` in the app shell)
* One scoped subscription per tab. A signal triggers `router.refresh()`: the current server-rendered page (list, detail, queue, SLA, analytics — and every later dashboard or report, since they are all server components) re-reads through the permission-aware views. No full page reload, no client-side copy of data to go stale, no unauthorised payload.
* De-duplication by id; out-of-order signals still invalidate (idempotent) and never lower the high-water mark; refreshes are debounced (400 ms) and rate-limited (≥1.5 s apart); `session` signals (role/active change) refresh immediately so permission changes apply at once.
* Reconnect: after any gap the client asks for “everything visible to me with id > last seen”; any result, or any failure to ask, causes one refresh. First subscription does the same for the window between page load and connect. Status indicator (Live / Reconnecting / Offline / paused) is a polite live region.
* Hidden tabs pause refreshing and catch up when visible. Cleanup on unmount, sign-out navigation and tab close (`removeChannel`, listeners and timers removed). Time-driven changes without writes (SLA clocks) keep using `AutoRefresh`.

## Not covered / limits
Real WebSocket delivery, per-user JWT refresh while connected, behaviour under very high signal volume (bulk import of 200 rows ≈ 4 signals per order, coalesced by the browser), presence/cursors, and offline write queues (mutations are never queued locally).
