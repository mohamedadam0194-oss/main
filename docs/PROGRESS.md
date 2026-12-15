# PROGRESS / HANDOFF

## Session 3b — Part 03 (state machine and atomic updates) — 2026-12-15
**Part status:** coded and verified on local PostgreSQL 16 (database layer + server-boundary unit tests). **Not exercised against Supabase** (EA-01). Next: Part 04.
**Changed paths:** supabase/migrations/20261215000006_transition_service.sql (new: `transition_order`, `command_log`, lifecycle guard trigger, helpers; EXECUTE only for service_role); src/domain/transitions.ts (role/command matrix mirror); src/server/transition-service.ts (Zod + error mapping); tests/db/transitions.test.ts (43 tests), tests/unit/transition-service.test.ts (8), tests/db/helpers.ts, tests/db/schema.test.ts (adapted to guard); vitest.config.ts (alias); src/types/database.ts regenerated (24 relations); docs/db/STATE_MACHINE.md, docs/db/STATUS.md, docs/REQUIREMENTS.md (R03-01..07), docs/analysis/04 §4 evidence.
**Database effects:** local throwaway test DBs only. Supabase/Vercel untouched.
**Commands/outcomes:** `npm test` → 4 files, 82 tests passed, 0 failed, 0 skipped (run 3 times consecutively, stable incl. concurrency tests). `npm run typecheck`, `npm run lint`, `npm run build` clean.
**What the tests prove:** every valid edge; invalid skips and double steps rejected with codes and zero side effects; both confirmation orders → one completion; reversal of verification/payment after completion keeps original events, reopens, leaves the other field unchanged, re-completion works; delivery reversal (admin) cascades; cancellation in preparation (stages closed, workflow frozen, role rules incl. Sales own-New); un-cancel; idempotent replay + key-reuse conflict; stale version; direct writes blocked; corrections preserve originals; two real connections: Finance+SalesOps simultaneous (5 rounds) → exactly 1 completion, duplicate verify → 1 wins, same key concurrently → 1 event set, lost update prevented; injected failure at two points leaves row/event/history/snapshot/log counts unchanged; history replay == current state.
**Defects found by tests and fixed:** (1) setting the second confirmation passed through an illegal "Delivered + both confirmed" row → completion now set in the same UPDATE; (2) `jsonb||jsonb` on a scalar would have built an array (caught on review before test) ; (3) Part 02 tests wrote statuses directly → adapted to the new guard (CHECK still tested).
**Not verified / limits:** Supabase RPC as service_role; RLS (P04); Realtime; SLA lookup into snapshots (NULL until P09); creation/submission events + duplicate rules (P06); guard flag is bypassable only with raw SQL rights, closed by P04 grants; role matrix defaults follow DECISIONS OD-04/05 (unconfirmed by owner).
**Unresolved:** EA-01; OD-04/OD-05 (cancel/reversal rights) now encoded in `_so_allowed` — changing them is a one-line migration + TS matrix change (parity test will flag drift).
**Next:** Part 04 — Authentication and database permissions (R04-01). Local work possible (RLS policies/grants tested with SET ROLE on PG16); real Supabase Auth/JWT tests need EA-01.

## Session 3 — Part 02 (relational schema and migrations) — 2026-12-15
**Branch:** claude/tender-keller-i18wq5. **Part status:** written + verified on local PostgreSQL 16 only; **NOT applied to Supabase** (no access, EA-01).
**Changed paths:** supabase/migrations/20261215000001..05_*.sql (5 migrations); src/domain/status.ts; src/types/database.ts (generated, 23 relations); scripts/gen-db-types.ts; tests/db/{helpers,schema.test,upgrade.test}.ts, tests/db/stub_supabase.sql; docs/db/ER.md, docs/db/STATUS.md; Next.js 16 scaffold (package.json, src/app, tsconfig strict, eslint, tailwind); index.html moved to legacy/index.html (git mv). Docs: REQUIREMENTS (R02-01..08), DECISIONS (OD-18, ST-09..11).
**Database effects:** only throwaway local test databases (created and dropped by tests). Supabase preprod/production untouched. Vercel project sales-dashboard only read (no deployments, no env vars, no changes).
**Commands/outcomes:** `npm test` → 2 files, 31 tests passed, 0 failed, 0 skipped (fresh migration, upgrade 1-3→4-5 with data/timestamp preservation, uniqueness, invalid FKs, contradictory status combinations, append-only events, RLS enabled/forced, no anon/authenticated grants, TS vocab == DB CHECKs). `npm run typecheck` clean; `npm run lint` clean; `npm run build` succeeded (default template page only).
**Defects found and fixed this part (by the tests):** (1) CHECK evaluating to NULL let `Preparing` with NULL warehouse_status through → check wrapped in coalesce(...,false); (2) TRUNCATE not blocked on leaf append-only tables → statement triggers added in migration 5.
**Not tested / limits:** Supabase Auth, real RLS policies (none yet; deny-by-default), Realtime, PostgREST exposure, query plans/perf (P22), migration on Supabase (blocked). Stub `auth.users` only emulates the table.
**Unresolved:** EA-01 (Supabase preprod credentials via secure env settings), OD-01..18 defaults in force, OD-18 order types. Vercel: project chosen (sales-dashboard) but not Git-linked and not deployed; first meaningful deploy planned after Part 05 shell (default template is not deployed).
**Incident (resolved):** copying the create-next-app scaffold also copied its `.git`, which replaced this repo's git config (lost `origin`) and put commits on a stray `main`. Remote re-added, branch rebuilt on top of Part 01 (0194233) with the same content, stray branch deleted; history verified intact. Lesson: copy scaffolds without dotfiles `.git`.
**Next:** Part 03 — State machine and atomic updates (R03-01). Can proceed on local PG16 (transition SQL function + concurrency/failure tests); Supabase-specific verification stays blocked.

## Session 2 — Part 01 (business analysis & architecture) — 2026-12-11
**Mode:** single part. Parts 01–24 text received; only Part 01 executed. No application code written (per Part 01).
**Changed paths (docs only):** docs/REQUIREMENTS.md (rewritten as ledger, 79 rows), docs/DECISIONS.md (rewritten: OD-01..17, ST-01..08, EA-01..06, OP-01..06), docs/analysis/01-business-rules.md, 02-architecture.md, 03-kpi-dictionary.md, 04-roadmap-acceptance-glossary.md. `index.html` untouched.
**Database effects:** none (no database connected).
**Commands & outcomes:** tool probe — docker CLI present but daemon not running; psql 16.15 present; supabase CLI absent; vercel CLI absent; no SUPABASE/VERCEL env vars; `gh api` repo access OK (default branch of repo is a `claude/*` branch). Ledger coverage script: all 20 F, 13 E, 22 D IDs present in acceptance matrix; all 24 parts present in ledger (0 missing). No automated tests exist yet: 0 run / 0 passed / 0 failed.
**Evidence status:** Part 01 deliverables are CODED/UNVERIFIED (reviewed by coverage script and walkthroughs on paper only; walkthroughs W1–W6 become executed tests in P03/P08/P21). Nothing is VERIFIED.
**Walkthroughs done (paper):** verification-first, payment-first, reverse verification after completion, reverse payment after completion, cancel during preparation, cross-period delivery (docs/analysis/01 §7).
**Ambiguities raised:** AMB-01..AMB-10 (01-business-rules §8). Notable: Received basis (AMB-01/OD-03), prep-complete vs ready (AMB-03), re-completion cycle time (AMB-06), unowned registered→warehouse-receipt hop (AMB-05), original sections 1–18 text not supplied (AMB-08).
**Failures:** none. **Blocked:** G-03/G-04, P20 restore evidence, P23 (EA-01..EA-04).

### Unresolved IDs needing owner input (highest impact first)
1. EA-01 Supabase preprod credentials (via secure environment settings) — blocks applying P02 migrations and every RLS/Realtime test.
2. OD-05/OD-04 who may cancel/reverse/correct. 3. OD-06 payment before delivery + partial payments. 4. OD-01 timezone/week/calendar. 5. OD-03 “Received” basis. 6. OD-07 duplicate identity. 7. OD-11 export/sensitive-field scope. 8. OD-16 UI language. Others have editable defaults in DECISIONS.md.

### Next
**Part 02 — Relational schema and migrations.** First unfinished ID: R02-01. Can proceed now on: Next.js scaffold, migration SQL, local PostgreSQL 16 constraint tests, type generation from SQL; applying to Supabase preprod stays BLOCKED (EA-01) and will be reported as “written, not applied”.

## Session 1 — Part 00 baseline (2026-12-11)
Repo inspected; docs skeleton created; blockers recorded. See git history.
