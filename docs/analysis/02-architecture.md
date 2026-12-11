# 02 — Architecture (Part 01 design; nothing implemented yet)

## 1. Layers and boundaries
| Layer | Location (planned) | Responsibility | May import |
|---|---|---|---|
| Presentation | `src/app/**`, `src/components/**` | Routes (App Router), reusable UI, charts, forms; no business rules, no SQL | server actions / API route handlers, types |
| Server boundary | `src/server/actions/**`, `src/app/api/**` | AuthN/Z check, Zod validation, idempotency key, call domain service, map errors | domain, db |
| Domain / business logic | `src/domain/**` | Pure TS: state machine, SLA calc, KPI definitions, import validation, duplicate rules | nothing external (unit-testable) |
| Database operations | `src/server/db/**`, `supabase/migrations/**` | Typed queries, RPC calls to transactional SQL functions, RLS, views | generated DB types |
| Shared contracts | `src/lib/schemas/**`, `src/types/database.ts` | Zod schemas, generated types, enums (single source of truth) | — |
Rules: state transitions happen only in a Postgres function (`SECURITY INVOKER`/definer as designed in Part 03) called from the server boundary; the TS state machine mirrors the same table and is tested for parity. Client never holds the service-role key. Realtime = notification only; data re-fetched through RLS-scoped queries.

## 2. Stack decisions (safe technical choices)
Next.js App Router + strict TypeScript; Tailwind + shadcn/Radix-style component library; Supabase Postgres/Auth/Realtime (`@supabase/ssr`); Zod; Recharts; `exceljs` or SheetJS-compatible reader for XLSX (formula-safe), `papaparse` for CSV; Vitest (unit/integration), Playwright (E2E, pre-installed Chromium); pgTAP or SQL-script tests for RLS/constraints; Vercel hosting. ESLint + `tsc --noEmit` + `next build` gate.

## 3. Dependency graph (parts)
```
P01 → P02 → P03 → P04 → P05 → P06 → P07 → P08
                 P09 (needs P02,P03) → feeds P07,P13..18
P10 (needs P02,P04,P06) ; P11 (needs P05..P08) ; P12 (needs P02,P03,P09)
P12 → P13 → P14 → P15 → P16 → P17 → P18 → P19 (uses P10,P12)
P20,P21 (all) → P22 → P23 → P24
```
Re-test hooks: P11 re-run after P13–18; P21 re-runs P12 cases; P18 re-runs analytics+Realtime; P19 rechecks imports.

## 4. Data model (design; details/DDL in Part 02)
Conventions: `uuid` PK (`gen_random_uuid()`), `timestamptz` everywhere, phones `text`, money `numeric(14,2)`, enums via `text` + CHECK or Postgres enum (decide in Part 02: lookup-checked text for easy evolution), `row_version int` on mutable tables, soft-delete via `archived_at`, FKs `ON DELETE RESTRICT` (no cascades — retention-safe).
| Table | Purpose | Key columns / constraints |
|---|---|---|
| `departments` | Sales, Sales Operations, Warehouse, Finance (+admin) | `id`, `code` unique, `name`, `active` |
| `profiles` | 1:1 with `auth.users`; role, dept | `id` PK/FK auth.users, `role` CHECK in 5 roles, `department_id`, `active`, `sales_representative_id` nullable |
| `sales_representatives` | reps (may or may not be users) | `id`, `name`, `profile_id` nullable unique, `active` |
| `orders` | one row per order | `id`, `order_number` unique generated (sequence, formatted), `external_source`,`external_reference` (unique together, partial), `customer_name`, `customer_phone` text, `sales_representative_id` FK, `order_received_at`, `submitted_at`, `registered_at`, `expected_collection_at` (nullable), 5 status columns + CHECK combo table (§02-business §2), `responsible_department_id` FK, `delay_reason`, `order_description`, `order_amount numeric(14,2)` nullable ≥0, `currency` char(3), `notes`, `additional_info jsonb`, `created_by`, `created_at`, `updated_at`, `row_version`, `archived_at`, `source` (manual/import), `import_batch_id` nullable |
| `order_assignments` | rep / dept / user assignment history | `order_id`, `kind`, `assignee_*`, `valid_from`, `valid_to`, `actor_id`, `reason` |
| `order_stage_events` | **immutable event log** (the fact table) | `id`, `order_id`, `event_type` (dictionary §6), `effective_at`, `recorded_at`, `actor_id`, `actor_role`, `department_id` (at event time), `previous` jsonb, `new` jsonb, `reason`, `notes`, `idempotency_key` unique, `corrects_event_id` FK nullable, `batch_id` nullable |
| `order_status_history` | per-domain status transitions (queryable view of changes) | `order_id`, `domain`, `from_value`, `to_value`, `event_id` FK, `effective_at`, `recorded_at`, `actor_id` |
| `order_stage_snapshots` | one row per stage interval: entry/exit event, SLA rule version + calendar snapshot, target, outcome (`completed`/`cancelled`/`open`) | `order_id`, `stage`, `entered_event_id`, `exited_event_id`, `sla_rule_id`, `target_seconds`, `warning_seconds`, `calendar_id`, `department_id` |
| `delivery_confirmations` | verification records (confirm/reverse pairs) | `order_id`, `action` (confirmed/reversed), `actor_id`, `at` (server), `reason`, `event_id` |
| `payment_confirmations` | Finance confirmations/reversals | same + `amount`, `currency`, `evidence_ref`, `method` |
| `payments` (receipts) | optional actual receipts (partial payments) | `order_id`, `amount`, `currency`, `received_at`, `reference`, `reversed_event_id` |
| `operational_notes` | internal notes | `order_id`, `author_id`, `body`, `visibility`, `created_at` |
| `activity_logs` | security/admin/audit (logins, exports, config, role changes) | `actor_id`, `action`, `entity`, `entity_id`, `detail jsonb`, `at` |
| `sla_settings` (+ `sla_setting_versions`) | targets (never edited in place; new effective version) | `department_id`, `stage`, `order_type`, `target_value`, `unit`, `warning_threshold`, `effective_from`, `active`, `responsible_department_id` |
| `business_calendars`, `calendar_hours`, `calendar_holidays`, `app_settings` | tz, week start, collection cutoff, currency, cohort basis; versioned | `key`, `value`, `effective_from` |
| `import_batches`, `import_errors` | import history | `id`, `operator_id`, `file_name`, `file_sha256`, `format`, `mode`, `submitted/succeeded/failed/skipped`, `outcome`, `idempotency_key` unique; errors per row with reason |
| Views | `v_orders_current`, `v_current_valid_events`, `v_queue_membership`, `v_order_durations` — computed from events, never duplicate facts | RLS-aware (`security_invoker = on`) |
Canonical vs derived: `orders` status columns are **canonical current state**; `order_stage_events` is the **canonical history**; `order_status_history`, snapshots and views are derived in the same transaction (consistent by construction) and reconciled by a verification query in Part 03/21.

## 5. Role / action matrix (Part 04 will implement; ● allowed, ○ conditional, – denied)
Resources: O=orders, Ev=events/history, C=delivery confirmation, P=payment, N=notes, S=SLA/settings, U=users, I=imports/exports, A=analytics, L=activity logs.
| Action | Admin | Sales Ops | Sales | Warehouse | Finance |
|---|---|---|---|---|---|
| View O | ● all | ● all | ○ own reps’ orders | ○ assigned/dept, no amounts | ○ delivered/finance-relevant (+amounts) |
| View customer phone/name | ● | ● | ○ own | ○ assigned (name+phone needed for handover) | ○ name; phone [OD-11] |
| View amounts | ● | ● | ○ own [OD-11] | – | ● |
| Create / submit O | ● | ● | ○ own | – | – |
| Edit O fields | ● | ● | ○ own, pre-warehouse | – | – |
| Update status: receipt/start/ready/handover | ● | ○ delivery/handover | – | ○ assigned | – |
| Record delivery | ● | ● | – | ○ assigned | – |
| Confirm delivery (verify) | ● | ● | – | – | – |
| Confirm payment | ● | – | – | – | ● |
| Reverse verification | ● | ○ authorised [OD-05] | – | – | – |
| Reverse payment | ● | – | – | – | ○ authorised [OD-05] |
| Cancel | ● | ● | ○ own, New | – | – |
| Exceptional correction / reverse delivery / un-cancel | ● | – | – | – | – |
| Add notes | ● | ● | ○ own | ○ assigned | ○ |
| Export | ● | ● (ops scope) | ○ own | ○ assigned, no amounts | ○ finance scope [OD-11] |
| Import | ● | ● | – | – | – |
| Manage SLA/settings | ● | – | – | – | – |
| Manage users | ● | – | – | – | – |
| View analytics | ● | ● | ○ own metrics | ○ warehouse | ○ finance |
| View activity logs | ● | – | – | – | – |
| Hard delete | ○ explicit, audited, restricted [OD-04] | – | – | – | – |
Enforcement tiers: UI hides → server action checks → RLS/column grants/`SECURITY DEFINER` RPC checks (authoritative). Roles stored in `profiles` (not in user-editable JWT metadata); escalation blocked by RLS + trigger on `profiles.role`.

## 6. Event dictionary
`recorded_at`, `actor`, `order_id`, `previous`, `new`, `effective_at` on all. “Reason” = required.
| event_type | Reason | Transition / effect |
|---|---|---|
| order_submitted | – | creates order, New |
| order_created | – | row insert fact (system) |
| order_registered | – | registered_at set |
| order_edited | – | field diff |
| warehouse_received | – | New → Pending Preparation |
| preparation_started | – | → Preparing |
| preparation_completed | – | milestone |
| ready_for_collection | – | → Ready for Collection |
| customer_handover | – | handover milestone |
| delivery_recorded | – | → Delivered; confirmation=Pending |
| delivery_verified | – | confirmation=Confirmed |
| delivery_verification_reversed | ✔ | confirmation=Pending |
| payment_confirmed | – | payment=Confirmed (+amount/evidence) |
| payment_reversed | ✔ | payment=Pending |
| order_completed | – | system; derived |
| order_reopened | – | system; Completed → Delivered after reversal |
| order_cancelled / order_uncancelled | ✔ | → Cancelled / restore |
| rep_reassigned / department_reassigned | ✔ (rep) | assignment only |
| delay_reason_set | ✔ | delay_reason update |
| correction_applied / delivery_reversed | ✔ | exceptional, links `corrects_event_id` |
| note_added | – | note |
| duplicate_flagged / duplicate_overridden | ✔ (override) | flag |
| import_batch_created / import_committed / import_rolled_back / import_row_failed | – | batch outcome |
| export_generated, login, role_changed, setting_changed | – | in `activity_logs` |

## 7. Retention, backup, recovery (proposed unless marked confirmed)
- **Retention:** indefinite for orders, events, confirmations, logs [OD-13 to confirm legal needs]. No scheduled deletion. Soft-delete/archival. Event/audit tables append-only (REVOKE UPDATE/DELETE + trigger).
- **Backup (PROPOSED, not confirmed — Supabase plan unknown):** (1) Supabase managed daily backup (retention per plan); (2) PITR if plan allows; (3) independent weekly logical dump (`pg_dump`) to separate storage, encrypted, access limited to Admin/owner; (4) pre-migration backup checkpoint before every prod migration. **Targets proposed:** RPO ≤ 24h without PITR / ≤ 15min with; RTO ≤ 4h. Responsibility: owner [OD-13]. Evidence required in Part 20: restore rehearsal into isolated project with counts/relations/events/permissions compared.
- **Accidental change/corruption:** event log is append-only; reconstruct state from events (replay check query); restore to isolated project, diff, targeted fix.
- **Failed migration:** migrations forward-only, wrapped in transactions, tested on fresh + upgrade; rollback = restore point + compensating migration; app rollback = Vercel instant rollback (code must remain compatible with N-1 schema: expand/contract).

## 8. Environments and release
| Env | Purpose | Status (verified now) |
|---|---|---|
| Local | Unit tests; SQL constraint tests on local PostgreSQL 16 (no Supabase Auth/Realtime) | psql 16.15 present; Docker daemon not running; Supabase CLI absent |
| Preprod | Supabase preprod project + Vercel preview/preprod; RLS/Realtime/E2E/perf tests; isolated fixtures (test schema or separate project; users `test_<role>`) | **BLOCKED**: no credentials/project |
| Production | Separate Supabase project + Vercel production project | **BLOCKED**, untouched |
Release path: feature branch → CI (`tsc`, lint, unit, build) → preprod deploy + migrations → Part 21 suite green → owner approval → backup checkpoint → reviewed migrations applied to prod → Vercel production deploy of the tagged revision → smoke tests (read-only, no metric contamination, dedicated smoke account) → record evidence. Rollback: Vercel rollback + restore/compensating migration. GitHub: repo `mohamedadam0194-oss/main`; default branch currently a `claude/*` branch — branch policy to be set by owner [EA-04].

## 9. Legacy baseline
`index.html` (single-file localStorage/Drive tracker, Arabic) is preserved untouched. Plan: when the Next.js scaffold is created (Part 02+), move it to `legacy/index.html` with `git mv` (history kept); retire only after parity review against E-01…E-09 and owner sign-off [OD-15]. Local-only persistence is not carried into the new system (Part 00).
