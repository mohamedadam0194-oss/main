import type { Direction } from '../kpi/dictionary';
import { formatDuration } from '../format';

export interface RepMoney { currency: string; total: number | string; n: number }
export interface SalesRow {
  rep_id: string | null; name: string; submitted: number; delivered: number; pending: number; completed: number; cancelled: number; delayed: number; cohort: number; cohort_delivered: number;
  processing_avg: number | string | null; processing_n: number; cycle_avg: number | string | null; cycle_n: number; sub_wh_avg: number | string | null; sub_wh_n: number; sub_wh_invalid: number;
  value_orders: number | null; value_recorded: number | null; value: RepMoney[] | null;
}
export interface SalesPayload { rows: SalesRow[]; money_visible: boolean }

/** Below this many contributing orders a rate or mean is shown but flagged, and ranked on its own merit — never hidden or inflated. */
export const MIN_SAMPLE = 5;
export const MAX_COMPARE = 12; export const MAX_CHARTED = 6;

export interface Measure { id: string; label: string; direction: Direction; kind: 'count' | 'percent' | 'duration'; metric: string; segment: string; sample: (r: SalesRow) => number; value: (r: SalesRow) => number | null; note: string }
const n = (x: number | string | null): number | null => (x === null || x === undefined ? null : Number(x));
export const rate = (r: SalesRow) => (r.cohort > 0 ? (r.cohort_delivered / r.cohort) * 100 : null);
export const MEASURES: Measure[] = [
  { id: 'submitted', label: 'Submitted', direction: 'higher', kind: 'count', metric: 'submitted', segment: 'orders', sample: (r) => r.submitted, value: (r) => r.submitted, note: 'Orders submitted by Sales in the period (later cancellations stay counted).' },
  { id: 'delivered', label: 'Delivered', direction: 'higher', kind: 'count', metric: 'delivered', segment: 'orders', sample: (r) => r.delivered, value: (r) => r.delivered, note: 'Orders delivered in the period.' },
  { id: 'pending', label: 'Pending', direction: 'lower', kind: 'count', metric: 'pending', segment: 'orders', sample: (r) => r.pending, value: (r) => r.pending, note: 'Open backlog at the end of the period.' },
  { id: 'completed', label: 'Completed', direction: 'higher', kind: 'count', metric: 'completed', segment: 'orders', sample: (r) => r.completed, value: (r) => r.completed, note: 'Orders completed in the period.' },
  { id: 'cancelled', label: 'Cancelled', direction: 'lower', kind: 'count', metric: 'cancelled', segment: 'orders', sample: (r) => r.cancelled, value: (r) => r.cancelled, note: 'Orders cancelled in the period.' },
  { id: 'delayed', label: 'Delayed', direction: 'lower', kind: 'count', metric: 'delayed', segment: 'orders', sample: (r) => r.delayed, value: (r) => r.delayed, note: 'Open orders past their date or SLA target.' },
  { id: 'delivery_rate', label: 'Delivery completion rate', direction: 'higher', kind: 'percent', metric: 'delivery_completion', segment: 'denominator', sample: (r) => r.cohort, value: rate, note: 'Of orders received in the period, the share delivered by its end.' },
  { id: 'processing', label: 'Average processing time', direction: 'lower', kind: 'duration', metric: 'avg_processing', segment: 'valid_pairs', sample: (r) => r.processing_n, value: (r) => n(r.processing_avg), note: 'Preparation start → ready, orders completed in the period.' },
  { id: 'cycle', label: 'Average cycle time', direction: 'lower', kind: 'duration', metric: 'avg_cycle', segment: 'valid_pairs', sample: (r) => r.cycle_n, value: (r) => n(r.cycle_avg), note: 'Order receipt → completion, orders completed in the period.' },
  { id: 'sub_wh', label: 'Submission → warehouse receipt', direction: 'lower', kind: 'duration', metric: 'sub_to_wh', segment: 'valid_pairs', sample: (r) => r.sub_wh_n, value: (r) => n(r.sub_wh_avg), note: 'Mean time from Sales submission to the warehouse receiving the order, orders received by the warehouse in the period.' },
];
export const MEASURE_BY_ID = new Map(MEASURES.map((m) => [m.id, m]));

export function fmtMeasure(m: Measure, v: number | null): string { return v === null ? 'N/A' : m.kind === 'percent' ? `${v.toFixed(1)}%` : m.kind === 'duration' ? formatDuration(v) : v.toLocaleString('en-US'); }

export interface Ranked { row: SalesRow; value: number | null; rank: number | null; lowSample: boolean; sample: number }
/** Competition ranking (1, 2, 2, 4) in the better direction of the measure; reps with no value (N/A) are listed last without a rank. Ties break alphabetically for display only. */
export function rankReps(rows: SalesRow[], m: Measure): Ranked[] {
  const items = rows.map((row) => ({ row, value: m.value(row), sample: m.sample(row) }));
  const have = items.filter((x) => x.value !== null).sort((a, b) => (m.direction === 'lower' ? a.value! - b.value! : b.value! - a.value!) || a.row.name.localeCompare(b.row.name));
  const none = items.filter((x) => x.value === null).sort((a, b) => a.row.name.localeCompare(b.row.name));
  let rank = 0, prev: number | null = null;
  const ranked: Ranked[] = have.map((x, i) => { if (prev === null || Math.abs(x.value! - prev) > 1e-9) rank = i + 1; prev = x.value; return { ...x, rank, lowSample: m.kind !== 'count' && x.sample < MIN_SAMPLE }; });
  return [...ranked, ...none.map((x) => ({ ...x, rank: null, lowSample: m.kind !== 'count' && x.sample < MIN_SAMPLE }))];
}
/** Best value of a measure among the given rows, or null when fewer than two reps have a value or all are equal (nothing to compare). */
export function bestOf(rows: SalesRow[], m: Measure): number | null {
  const v = rows.map((r) => m.value(r)).filter((x): x is number => x !== null); if (v.length < 2 || new Set(v.map((x) => x.toFixed(6))).size < 2) return null; return m.direction === 'lower' ? Math.min(...v) : Math.max(...v);
}
/** Combined row for the selection: counts add up, means are weighted by the number of orders behind each rep's mean, never an average of averages. */
export function totalRow(rows: SalesRow[], name = 'All selected'): SalesRow {
  const sum = (k: keyof SalesRow) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const w = (avg: 'processing_avg' | 'cycle_avg' | 'sub_wh_avg', cnt: 'processing_n' | 'cycle_n' | 'sub_wh_n') => { const t = sum(cnt); return t === 0 ? null : rows.reduce((a, r) => a + (n(r[avg]) ?? 0) * r[cnt], 0) / t; };
  const cur = new Map<string, { total: number; n: number }>(); let visible = false;
  for (const r of rows) if (r.value) { visible = true; for (const x of r.value) { const e = cur.get(x.currency) ?? { total: 0, n: 0 }; e.total += Number(x.total); e.n += x.n; cur.set(x.currency, e); } }
  return { rep_id: null, name, submitted: sum('submitted'), delivered: sum('delivered'), pending: sum('pending'), completed: sum('completed'), cancelled: sum('cancelled'), delayed: sum('delayed'), cohort: sum('cohort'), cohort_delivered: sum('cohort_delivered'),
    processing_avg: w('processing_avg', 'processing_n'), processing_n: sum('processing_n'), cycle_avg: w('cycle_avg', 'cycle_n'), cycle_n: sum('cycle_n'), sub_wh_avg: w('sub_wh_avg', 'sub_wh_n'), sub_wh_n: sum('sub_wh_n'), sub_wh_invalid: sum('sub_wh_invalid'),
    value_orders: visible ? sum('value_orders') : null, value_recorded: visible ? sum('value_recorded') : null, value: visible ? [...cur.entries()].map(([currency, e]) => ({ currency, total: e.total, n: e.n })).sort((a, b) => a.currency.localeCompare(b.currency)) : null };
}
export interface ValueSummary { currency: string; total: number; n: number; average: number }
export function valueSummary(r: SalesRow): { items: ValueSummary[]; coverage: number | null; recorded: number; orders: number } | null {
  if (r.value === null || r.value_orders === null || r.value_recorded === null) return null;
  return { items: r.value.map((x) => ({ currency: x.currency, total: Number(x.total), n: x.n, average: x.n > 0 ? Number(x.total) / x.n : 0 })), coverage: r.value_orders > 0 ? (r.value_recorded / r.value_orders) * 100 : null, recorded: r.value_recorded, orders: r.value_orders };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** `reps` may be repeated (?reps=a&reps=b) or comma separated. Unknown or malformed ids are reported, never guessed; duplicates are dropped; at most MAX_COMPARE. */
export function parseSelection(v: string | string[] | undefined, known?: Set<string>): { ids: string[]; errors: string[] } {
  const parts = (Array.isArray(v) ? v : v ? [v] : []).flatMap((x) => x.split(',')).map((x) => x.trim()).filter(Boolean); const ids: string[] = []; const errors: string[] = [];
  for (const p of parts) { if (!UUID.test(p)) { errors.push(`Ignored an invalid representative “${p.slice(0, 40)}”.`); continue; } const id = p.toLowerCase(); if (known && !known.has(id)) { errors.push('Ignored a representative you cannot see.'); continue; } if (!ids.includes(id)) ids.push(id); }
  if (ids.length > MAX_COMPARE) { errors.push(`At most ${MAX_COMPARE} representatives can be compared; the first ${MAX_COMPARE} are used.`); ids.length = MAX_COMPARE; }
  return { ids, errors };
}
