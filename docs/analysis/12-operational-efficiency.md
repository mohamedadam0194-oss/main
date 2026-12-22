# 12 — End-to-end operational efficiency (Part 17)

Page 5, `/analytics`, section **End-to-end operational efficiency**. Two database calls (`kpi_segments`, `kpi_stats`), one per-request cache.

## The five stages
| | Stage | Completed duration | Kind |
|---|---|---|---|
| s1 | warehouse receipt → preparation start | `wh_wait` | waiting |
| s2 | preparation start → ready for collection | `avg_preparation` | active, plus a hand-off wait — separated only for orders that have `preparation_completed` (start → completed = active; completed → ready = wait) |
| s3 | ready → delivered | `avg_delivery` | waiting for the customer; split at the handover event only for orders that have one |
| s4 | delivery → internal verification | `avg_verification` | waiting (Sales Operations) — **overlaps s5** |
| s5 | delivery → payment confirmation | `avg_payment` | waiting (Finance) — **overlaps s4** |
Per stage: completed (n) with min / mean / median / max over every order with both timestamps in a valid order (missing and out-of-order pairs listed and linked, never averaged); pending now with the age of each open stage (a reopened verification or payment stage restarts its clock at the reversal); delayed (open and past the SLA target recorded at entry); % within target (stages completed in the period against that recorded target); mean wait (waiting stages: the stage mean; s2: the hand-off wait; "not separable" when the events are absent); share of the cycle.
**Never in completed durations:** open (incomplete) stages — they appear only as "pending now". **Unavailable, not zero:** delayed and % within target for a stage with no SLA target.

## Matched cohort and the overlap
Shares use a **matched cohort**: orders that *completed in the period* with warehouse receipt, start, ready, delivery, verification and payment all recorded and in order (n shown; "completed but not matchable" listed and linked; fewer than 5 matched orders is flagged as low evidence). Measuring every stage on the same orders makes the shares comparable; the per-stage min/mean/max use all valid pairs (larger, different samples) and are labelled so.
Verification and payment both start at delivery. For every matched order: **cycle (receipt → completion) = s1 + s2 + s3 + post**, where *post* = delivery → completion = the longer of s4 and s5. s4 + s5 is never added (it double counts the overlap). Two presentations:
1. **Elapsed shares** of s4 and s5 (each ÷ cycle) — labelled "elapsed — not additive".
2. **Additive attribution** — post-delivery time goes to whichever confirmation finished last (or "both together" on a tie); with s1–s3 the parts add up to 100 % of the cycle.
**Longest stage** = largest mean elapsed time among the five on the matched cohort (ties reported as ties); the **critical path** (the parts that add up) names the longest of s1, s2, s3 and delivery → completion.

## Verified fixture
Delivery 10:00, verification 12:00, payment 13:00 → verification 2 h, payment 3 h, delivery → completion 3 h elapsed (cycle 7 h = 1 + 2 + 1 + 3, not 9 h). Reverse order (payment 12:00, verification 13:00) → 3 h, 2 h, still 3 h. Missing events, out-of-order times, reopening (verification reversed and redone: the final verification counts and completion moves; as of an earlier cutoff the order is still pending, aged from the reversal) and a payment reversed after completion are all covered by tests.
