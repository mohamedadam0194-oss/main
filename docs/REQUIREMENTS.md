# REQUIREMENTS — Sales Operations Management System

Status legend: PLANNED · BLOCKED · CODED/UNVERIFIED · FAILED · VERIFIED (only with passing evidence).

## Source of truth
- Part 00 (master brief) — received 2026-12-11. Stable IDs `G-*` below.
- Part 01..NN and "MASTER PROMPT 2.0" — **NOT RECEIVED**. Sections 1–18 and the nine original stages are referenced by Part 00 but not supplied. No requirement is invented for them; rows are added when the text arrives.

## A. Global requirements from Part 00
| ID | Requirement | Part | Location | Test | Status | Gap |
|----|-------------|------|----------|------|--------|-----|
| G-01 | Flow: sales submission → warehouse → customer collection → delivery → internal verification → Finance → completion → management BI | 01 | — | — | PLANNED | Stage definitions/fields await Part 01 |
| G-02 | Stack: Next.js App Router, strict TS, Tailwind, reusable component library | 02+ | — | — | PLANNED | No app scaffold yet |
| G-03 | Supabase PostgreSQL/Auth/Realtime, migrations, transactional changes | 02+ | — | — | BLOCKED | No Supabase credentials/project access in session |
| G-04 | Vercel deployment; preprod for dev, production release separate | last | — | — | BLOCKED | Vercel MCP present, target project/owner decision unknown |
| G-05 | Charts (Recharts or equivalent), Zod validation, XLSX-compatible import/export, CSV library | 02+ | — | — | PLANNED | |
| G-06 | Server-side authorization + validation; layered: presentation / server boundary / business logic / DB ops | 02+ | — | — | PLANNED | |
| G-07 | No mock KPIs, simulated live data, invented dates/money, local-only persistence, silent failures, dead buttons, lost history, reduced analytics | all | — | — | PLANNED | Applies to every part |
| G-08 | Maintain REQUIREMENTS / DECISIONS / PROGRESS | all | docs/ | — | CODED/UNVERIFIED | Created this session |
| G-09 | Per-requirement traceability (every field, chart, action, export, edge case) | all | this file | — | PLANNED | |
| G-10 | Final check of index vs sections 1–18 and nine stages | last | — | — | BLOCKED | Index not supplied |

## B. Baseline already in repo (must be preserved or consciously superseded; see DECISIONS D-03)
Source: `index.html` (single file, ~380 lines, Arabic/Egyptian UI, currency ج.م, one commit `435b9ad`).
| ID | Existing behaviour | Location |
|----|--------------------|----------|
| E-01 | Order record: customer, phone, product, rep, amount, paid, payDue, note, createdAt, wh status, follow status, log[] | `readForm`, `modalAct` |
| E-02 | Stages: new → wh → collect → follow → done, plus issue and archived | `STAGES`, `stage()` |
| E-03 | Dashboard: KPIs incl. outstanding amount, per-stage columns, stage bar chart, overdue/stuck flags (stuckNew ≥1d, stuckWh ≥2d, overdue by payDue) | `vDash` |
| E-04 | Orders list with search (customer/phone/product/rep), stage and rep filters | `vOrders`, `filters` |
| E-05 | Audit log per order | `log()` |
| E-06 | Archive view and bulk archive of completed | `vArchive` |
| E-07 | CSV export, copy CSV | `toCSV`, `dlCSV`, `copyCSV` |
| E-08 | Persistence via localStorage + Google Drive/Sheet backup + auto-backup | `persistLocal`, `backupDrive`, `maybeAutoBackup` |
| E-09 | Demo data generator/remover | `demo`, `rmDemo` |
Gaps vs Part 00: no auth/roles, local-only persistence, no collection/verification/Finance stages, demo data, no server validation. These are the migration drivers, not yet traced to Part 01 requirements.
