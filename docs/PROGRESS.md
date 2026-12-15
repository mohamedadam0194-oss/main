# Progress & Handoff
Status vocabulary: planned · blocked · coded/unverified · failed · verified (see REQUIREMENTS.md for the local-test qualifier).

## Handoff — Part 02 (2026-12-15)
- **Part / last verified requirement**: Part 02 coded and tested **locally only**. Last passing: R-DB-09. R-DB-07 is NOT fully done (see below).
- **Branch / revision**: `claude/inspiring-mccarthy-q4p1f1` at base `435b9ad`; all Part 01–02 work is **uncommitted/untracked** (docs/, supabase/, scripts/, src/types/). Nothing pushed.
- **Changes**: docs/{ARCHITECTURE,DECISIONS,REQUIREMENTS,PROGRESS,SCHEMA}.md; supabase/migrations/20261215000001..5; supabase/tests/{00_supabase_shim,01_harness,10_schema_tests,20_upgrade_before,21_upgrade_after}.sql; scripts/db-test.sh; src/types/database.ts. `index.html` untouched.
- **Database effects**: **none on Supabase** (no project connected). Migrations were applied only to throwaway local PostgreSQL 16 instances, then destroyed.
- **Executed checks (actual)**:
  - `bash scripts/db-test.sh` → fresh DB: 96 passed / 0 failed / 96; upgrade DB (0001–0004 + data, then 0005): 7 / 0 / 7; "ALL PASSED".
  - Mutation check: removing constraint `orders_completed_rule` made 4 tests fail (C02, C03, C06, I03) — tests are able to fail; migration restored and rerun green.
  - `supabase gen types typescript` against the migrated local DB → src/types/database.ts (788 lines); `tsc --strict --noEmit` exit 0.
- **Failed / skipped / unrun**:
  - Not run on Supabase (AC-02). Supabase-specific behaviour (auth.users triggers, realtime publication, PostgREST exposure of the `public` schema, default grants Supabase adds to `public`) is only emulated by a shim → **must be re-tested on preprod**. Note: Supabase grants `anon/authenticated` default privileges on new public tables; migrations explicitly REVOKE, and test S04 would catch regressions, but only on the shim.
  - No query-plan/benchmark evidence for indexes (Part 22).
  - No ER diagram tool render — Mermaid source only (docs/SCHEMA.md).
  - Concurrency, forced mid-transaction failure: Part 03.
- **Pending decisions / access**: OD-13 (currency) and OD-20 (department seed list) before seed data; AC-02 Supabase preprod; AC-05 MASTER PROMPT 2.0; Arabic/RTL confirmation (prototype is RTL).
- **First unfinished ID**: R-DB-07 remainder = apply migrations to Supabase preprod and re-run the suite there. Next part: **Part 03** (state machine & atomic updates) can proceed locally on the same harness.
- **Safe next action**: commit current work to the session branch (awaiting user OK), then start Part 03 (transition RPCs + tests incl. concurrency using two psql sessions).

## Log
- 2026-12-15 Part 01: analysis docs. 
- 2026-12-15 Part 02: repo cloned (AC-01 resolved); 5 migrations + 103-check test suite + generated types.
