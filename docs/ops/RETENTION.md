# Retention policy

**Rule: keep everything, forever. No purge job exists and none is added** (OD-82). Orders are archived (`archived_at`), never deleted.

| Data | Protection (enforced in the database, also against the service role) |
|---|---|
| Orders | DELETE blocked, TRUNCATE blocked (migration 22), archive via `archived_at` |
| Event log, status history, delivery/payment confirmations, payments ledger, notes, audit log, command log, app settings | UPDATE, DELETE and TRUNCATE blocked (append-only) |
| Stage snapshots, SLA versions | DELETE blocked; only the documented close-out update allowed |
| Order assignments, import batches, import errors | DELETE and TRUNCATE blocked (migration 22); updates allowed (close an assignment, record batch progress) |
| Users, representatives, departments | cannot be deleted while any history row references them (foreign keys); deactivate instead |
| Allow-listed as purgeable | `sync_events` (data-free Realtime notices), calendar configuration while unused. Listed with reasons in `tests/db/retention.test.ts`; adding a table without protection or allow-listing fails that test |

Corrections are new events (`corrects_event_id`), never edits. Exports are produced only through `authorize_export` (audited; denied attempts are logged) and are capped at 50,000 rows.
No retention period was supplied by the business; if one is legally required (e.g. a statutory deletion deadline), that is an owner decision (OD-82) and would need a reviewed archival design — nothing is auto-deleted meanwhile.
