# Excel / CSV import and export (Part 10)

Status: implemented (migration `20261215000012_import_batches.sql`, `src/lib/import`, `src/lib/export`, `src/app/api/{import,export}`, `src/app/(app)/orders/import`). Verified on local PostgreSQL 16 and in unit tests; **not exercised against Supabase or in a signed-in browser (EA-01)**.

## Files accepted
`.xlsx` (Excel workbook, read with ExcelJS) and `.csv` (UTF-8, BOM allowed, delimiter auto-detected among `, ; tab |`, read with PapaParse). Content is checked, not just the extension: an `.xlsx` must be a ZIP package, a CSV must be valid UTF-8 without binary bytes. Limits: 2 MB, 2000 rows, 40 columns, 5000 characters per cell (the database separately caps a batch at 5000 rows). Older `.xls`, password-protected or damaged workbooks are rejected with a clear message. The worksheet named `Orders` is read; otherwise the first visible sheet (with a warning when there are several). The header row is the first non-empty row within the first 20 rows. “Row N” in reports is the real sheet row (Excel) or record number with the header as row 1 (CSV).

## Columns (template)
`external_source, external_reference, customer_name*, customer_phone*, sales_representative*, order_received_at*, expected_collection_at, order_description*, order_amount, order_type, notes, additional_info` (* required). Headers are matched by exact key, label or common synonyms, shown to the operator and changeable; each file column can fill one field. Unknown columns are ignored.

## Typing rules (same as the order form)
* Phone: text, 7–15 digits, spaces/+/()/- kept exactly. A numeric spreadsheet cell is rejected (leading zeros are already lost) with advice to format the column as Text or retype the value.
* Dates: ISO `2026-06-01`, `2026-06-01 14:30`, `2026-06-01T14:30`, with `Z`/offset, or day-first `01/06/2026[ 14:30]`. **No time zone in the file means Cairo business time**; a date without a time means 00:00 Cairo. Excel date cells are read as wall-clock values. Received date cannot be in the future; expected collection cannot precede it. Exports use the same Cairo wall-clock text/Date cells, so a file re-imports to the same instants.
* Amount: optional, up to 2 decimals, `1,500.50` accepted; empty means unknown (stored NULL, never 0).
* Representative: resolved by code or exact name (case/space-insensitive); unknown, ambiguous or inactive is an error.
* External reference needs a source (column or the “default external source” field).

## Safety
Formula cells, error/boolean cells and text starting with `= @ TAB CR` (or `+`/`-` unless a phone number or amount) are rejected as unsafe spreadsheet content. On export, CSV cells with those prefixes get a leading apostrophe (a leading `+`/`-` is kept for phone- or number-like values); XLSX strings are written as string cells, never formulas. Parsing runs server-side only, inside size/row limits; nothing is executed or evaluated.

## Validation layers
1. Server parse + typed validation for the preview (and again for every revalidation and for the commit). Duplicates are checked inside the file (same external reference; same fingerprint) and against the database (existing external reference = **confirmed**, same fingerprint = **suspected**; rule OD-19, identical to the order form; the TypeScript fingerprint equals `_so_fingerprint`, tested).
2. The commit sends every row (including rejected ones with their reasons) to `import_orders_batch`, which validates again through `create_order`: same field rules, representative checks, duplicate rules, permissions and provenance (`source='import'`, `import_batch_id`, `import_row_number`, `created_by`).

## Commit semantics
* Permission: administrators and Sales Operations only (service role function, operator id from the verified session).
* Mode **all or nothing** (default): any failed or skipped row rejects the batch — outcome `failed`, nothing imported, reasons stored. Mode **valid rows only**: valid rows are imported, others recorded as failed (invalid) or skipped (duplicates); outcome `committed_valid_rows_only`. A file with no valid rows is `failed` in either mode.
* One database transaction per batch. An unexpected database failure aborts everything: no orders, no batch row; the same idempotency key can be retried. Per-row database errors never leak internals (`database_error`, generic message).
* Counts: submitted = imported + failed + skipped, stored on `import_batches` and in the stored result; row-level reasons in `import_errors` (downloadable as CSV/XLSX).
* Retry protection: idempotency key per submission (replay returns the stored result); the same file checksum cannot be imported twice unless explicitly forced (then every row is a duplicate); per-row order keys; advisory locks make concurrent submissions safe.
* Operators can optionally register imported orders in the same transaction.

## Exports
Pages 2, 3 and 4 offer CSV and XLSX of **all rows matching the current filters** (paging ignored), read with the caller’s own session through the role-scoped `*_api` views, so row scope and field masks apply exactly as on screen. The export permission is checked and audited first (`authorize_export`, row count and filters logged; denied attempts logged). Rows are fetched in pages of 1000 in a stable order up to 50 000 rows (else the user is asked to narrow filters). Headers shared with the import template keep the same names, so an export can be edited and imported again (it then reports every row as a duplicate). Excel may drop leading zeros when opening a CSV by double-click; use the XLSX export (phones are text cells) or import the CSV as text.

## Not covered
Import of updates to existing orders, `.xls`, multi-sheet imports, exports of history/finance/user resources (Part 19), background processing of very large files.
