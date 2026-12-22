# Backup and recovery

Status vocabulary: **verified** (done and observed here), **unavailable** (needs access this environment does not have), **decision** (owner must choose).

## What is actually known about the Supabase project (`arjxezuvfvsljtscgwni`)
| Item | State |
|---|---|
| Supabase plan / tier | **unavailable** — not readable from this environment; check Dashboard → Organization → Billing |
| Automatic daily backups and retention window | **unavailable** — Supabase's published behaviour is that paid plans keep daily backups for a plan-dependent number of days and Free has none you can restore from; confirm in Dashboard → Database → Backups |
| Point-in-time recovery (PITR) | **unavailable** — a paid add-on; if absent, the achievable RPO is the age of the last daily backup (up to ~24 h) |
| **RPO / RTO** | **decision + unavailable** — cannot be measured without a real restore. Proposed targets to confirm: RPO ≤ 24 h without PITR (≤ 2 min with PITR); RTO ≤ 4 h. These are proposals, not measurements |
| Restore into an isolated project | **unavailable** — requires Supabase dashboard/CLI access to create a second project and restore into it. Never restore over production for a test |
| Supabase restore rehearsal evidence | **none** (not simulated) |

## What was verified locally (logical backup/restore, local PostgreSQL 16)
`tests/db/retention.test.ts` populates a database through the real workflow, takes `pg_dump -Fc`, restores it with `pg_restore` into a **different** database, and proves: every table has the same row count and content hash; `history_snapshot` returns identical reconstructed states; all append-only/purge guards are present (>15) and still block deletes in the restored copy; the source was untouched. This shows the schema and data survive a logical dump/restore and that history is reconstructable from the restored copy. It is **not** evidence about Supabase's own backups, durations (RTO) or Auth/Storage.

## Independent logical backup (recommended, owner to schedule)
Supabase backups live with the project; keep a second copy elsewhere:
```bash
pg_dump --format=custom --no-owner --schema=public --file=sales-ops-$(date +%F).dump "$DATABASE_URL"
```
`DATABASE_URL` is the project's direct/pooler connection string, held as a secret by whoever runs it (never pasted into chat or committed). Store the file encrypted, off the Supabase account. Auth users (`auth` schema) are not in this dump; they are recovered by the Supabase backup or re-invited.

## Restore runbook (never over production for a test)
1. Declare the incident; stop writes if corruption is ongoing (pause the Vercel deployment or set the app read-only).
2. Create a **new, empty** Supabase project (or use Dashboard → Backups → restore to a new project when offered).
3. Restore: `pg_restore --no-owner --dbname="$NEW_DATABASE_URL" sales-ops-<date>.dump` (or the dashboard restore).
4. Verify before switching: row counts of `orders` and `order_stage_events`; `select public.history_snapshot(<admin id>, now(), 'recorded', '{}'::jsonb, 5, 0)`; try `delete from order_stage_events` inside a rolled-back transaction (must fail).
5. Re-create Auth users if the restore did not include `auth`; confirm the first administrator can sign in.
6. Point the app's Supabase URL/keys (Vercel env vars) at the restored project; redeploy; run the smoke checks.
7. Record RPO (data lost, by newest order/event timestamp) and RTO (time from step 1 to step 6) in docs/PROGRESS.md.

## Rollback of a bad release
Application: Vercel → Deployments → promote the previous deployment (no data change). Database: migrations are forward-only; a bad migration is fixed by a new migration, or by restoring a backup into a new project (above). Never edit or delete events to "undo": record a correction event.

## Open items
Owner: confirm plan/backups/PITR in the dashboard, choose RPO/RTO and retention (OD-82/83), schedule the independent dump, and allow a rehearsal on a second Supabase project. Until then Supabase recovery is **unverified**.
