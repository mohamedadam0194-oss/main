# Migration list and actual application status (Part 02)
| # | File | Written | Applied: local PG 16.15 (test DBs) | Applied: Supabase preprod | Applied: production |
|---|---|---|---|---|---|
| 1 | 20261215000001_reference_tables.sql | yes | yes (fresh + upgrade) | **NO — no access (EA-01)** | no |
| 2 | 20261215000002_orders.sql | yes | yes | NO | no |
| 3 | 20261215000003_events_confirmations.sql | yes | yes | NO | no |
| 4 | 20261215000004_sla_imports.sql | yes | yes | NO | no |
| 5 | 20261215000005_views.sql | yes | yes | NO | no |
| 6 | 20261215000006_transition_service.sql | yes | yes | NO | no |
| 7 | 20261215000007_permissions.sql | yes | yes | NO | no |
| 8 | 20261215000008_order_management.sql | yes | yes | NO | no |
| 9 | 20261215000009_pending_queues.sql | yes | yes | NO | no |
| 10 | 20261215000010_delivered_sections.sql | yes | yes | NO | no |
| 11 | 20261215000011_sla.sql | yes | yes | NO | no |
| 12 | 20261215000012_import_batches.sql | yes | yes | NO | no |
| 13 | 20261215000013_realtime.sql | yes | yes | NO | no |
Local test harness uses a stub of `auth.users`/roles (tests/db/stub_supabase.sql): constraint, trigger, index and grant behaviour is real PostgreSQL; **Supabase Auth, RLS policy behaviour, Realtime and PostgREST exposure are not tested**. Run: `npm run test:db` (needs local Postgres + `TEST_DATABASE_URL`, default `postgres://tester:tester@localhost:5432/postgres`, a throwaway local role). Regenerate types: `npm run gen:types` (output from local PG; replace with `supabase gen types` on preprod).
