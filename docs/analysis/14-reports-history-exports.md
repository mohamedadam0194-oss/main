# Part 19 — Reports, complete history and exports

## What page 6 contains
Order history (every event with who, when, department at that time, reason, corrections), Past states (an order or all orders as they stood at the end of a chosen day, optionally compared with a later day), Report exports (Excel and CSV for the seven report families), Import history (latest batches, link to all batches and error reports) and User activity (administrators).

## How the past is rebuilt
`order_stage_events` is append-only. A past state is computed by replaying it; nothing is stored. Two bases (OD-77). Reversals only cancel a milestone that happened earlier in sequence and before the chosen moment.

## Exports
`/api/export/history?view=events|snapshot|diff|activity` and `/api/export/report?family=…&part=summary|orders`. Both: verified session, role allow-list, `authorize_export` (audited, denied attempts too), every matching row, 50,000-row ceiling, UTF-8 BOM CSV with formula neutralisation, Excel with typed cells and two sheets.

## Evidence (local databases only)
See docs/PROGRESS.md session 19.
