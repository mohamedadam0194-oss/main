import type { SegmentsPayload } from '../kpi/engine';
import { segN, dur, num, binViews, type StatsPayload, type HistPayload, type BinView, type Stat } from './stats';
import { AGE_LABELS } from './finance';

/** Minimum number of orders behind any ranking or "increasing" call. Below it the figure is shown with its n, but nothing is named, ranked or flagged. */
export const MIN_EVIDENCE = 5;
/** A department's delays are "increasing" only when this period has at least MIN_EVIDENCE onsets AND at least MIN_RISE more than the previous equal-length period AND at least 25 % more. */
export const MIN_RISE = 3; export const RISE_RATIO = 1.25;
export const BASELINE_MIN = 10;

export const BN_STAGES = [
  { id: 'registration', label: 'Before warehouse receipt' }, { id: 's1', label: 'Waiting for preparation to start' }, { id: 's2', label: 'Being prepared' },
  { id: 's3', label: 'Ready, waiting for delivery' }, { id: 's4', label: 'Delivered, waiting for verification' }, { id: 's5', label: 'Delivered, waiting for payment confirmation' },
] as const;
export type BnStageId = (typeof BN_STAGES)[number]['id'];
export interface Dept { code: string; name: string }
export const UNASSIGNED: Dept = { code: 'unassigned', name: 'Not recorded' };
export interface Baseline { stage: string; n: number; q1: number | string | null; median: number | string | null; q3: number | string | null; fence: number | string | null; enough: boolean }

/** kpi_stats specs for the page: delay durations (overall, per stage, per department) and department processing time (preparation, start → ready) plus awaiting ages. */
export function bnStatSpecs(depts: Dept[]) {
  const all = [...depts, UNASSIGNED];
  return [{ key: 'delay', metric: 'bn_delayed', segment: 'orders' }, ...BN_STAGES.map((s) => ({ key: `st_${s.id}`, metric: 'bn_delayed', segment: `stage:${s.id}` })),
    ...all.map((d) => ({ key: `dp_${d.code}`, metric: 'bn_delayed', segment: `dept:${d.code}` })), ...all.map((d) => ({ key: `pr_${d.code}`, metric: 'bn_dur', segment: `dur:s2:${d.code}` })),
    { key: 'open_s4', metric: 'ee_open', segment: 's4' }, { key: 'open_s5', metric: 'ee_open', segment: 's5' }, { key: 'late', metric: 'on_time_delivery', segment: 'late' }, { key: 'overdue', metric: 'delayed', segment: 'past_deadline' }];
}
export const bnSeriesSpecs = (depts: Dept[], grain: 'day' | 'week' | 'month') => [{ key: 'onset', metric: 'bn_onset', segments: ['orders'], bucket: grain }, { key: 'onset_dept', metric: 'bn_onset', segments: [...depts, UNASSIGNED].map((d) => `dept:${d.code}`), bucket: grain }];
export const BN_HIST_SPECS = [{ key: 'delay', metric: 'bn_delayed', segment: 'orders' }];

export interface Ranked { labels: string[]; value: number; text: string; tie: boolean; n: number }
/** Names the top item(s) of a measure among those with enough evidence. A tie names every tied item; no qualifying item names nothing. */
export function topOf(items: { label: string; value: number | null; n: number }[], fmt: (v: number) => string, minN = MIN_EVIDENCE): { top: Ranked | null; insufficient: { label: string; n: number }[] } {
  const ok = items.filter((i) => i.value !== null && i.n >= minN); const insufficient = items.filter((i) => i.n > 0 && i.n < minN).map((i) => ({ label: i.label, n: i.n }));
  if (!ok.length) return { top: null, insufficient }; const max = Math.max(...ok.map((i) => i.value!)); const win = ok.filter((i) => Math.abs(i.value! - max) < 1e-9);
  return { top: { labels: win.map((i) => i.label), value: max, text: fmt(max), tie: win.length > 1, n: win.reduce((a, i) => Math.max(a, i.n), 0) }, insufficient };
}
export type Trend = 'increasing' | 'no_clear_increase' | 'insufficient';
export function trendOf(cur: number, prev: number): { flag: Trend; change: number; pct: number | null } {
  const change = cur - prev; const pct = prev > 0 ? (change / prev) * 100 : null;
  if (cur < MIN_EVIDENCE && prev < MIN_EVIDENCE) return { flag: 'insufficient', change, pct };
  return { flag: cur >= MIN_EVIDENCE && change >= MIN_RISE && cur >= prev * RISE_RATIO ? 'increasing' : 'no_clear_increase', change, pct };
}
export interface StageRow { id: BnStageId; label: string; n: number; mean: number | null; max: number | null; sum: number | null; enough: boolean; onset: number }
export interface DeptRow { dept: Dept; delayed: number; meanDelay: number | null; processing: { n: number; avg: number | null }; onsetCur: number; onsetPrev: number; trend: ReturnType<typeof trendOf>; cells: Record<string, number> }
export interface OutlierRow { stage: BnStageId | string; label: string; baselineN: number; enough: boolean; q1: number | null; q3: number | null; fence: number | null; flagged: number }
export interface BottleneckModel {
  delayedTotal: number | null; delayStats: { n: number; mean: string; median: string; max: string }; aging: BinView[]; stages: StageRow[]; depts: DeptRow[];
  mostDelayedDept: ReturnType<typeof topOf>; longestProcessingDept: ReturnType<typeof topOf>; greatestDelayStage: { byTotal: ReturnType<typeof topOf>; byMean: ReturnType<typeof topOf> }; topCells: { dept: Dept; stage: StageRow['label']; stageId: string; n: number }[];
  exceeded: { overdueNow: number | null; deliveredLate: number | null; onsets: number | null; onsetsPrev: number | null }; awaiting: { verification: number | null; payment: number | null; verificationAge: string; paymentAge: string };
  repeat: { total: number; two: number; threePlus: number }; outliers: OutlierRow[]; unassignedDelays: number; emptyState: string | null; slaConfigured: boolean | null; failed: boolean;
}
const stageLabel = (id: string) => BN_STAGES.find((s) => s.id === id)?.label ?? id;
const mean = (s: Stat | undefined | null) => (s && s.measured > 0 ? num(s.avg) : null);

export function buildBottlenecks(cur: SegmentsPayload | null, prev: SegmentsPayload | null, st: StatsPayload | null, hist: HistPayload | null, baseline: Baseline[] | null, depts: Dept[]): BottleneckModel {
  const n = (p: SegmentsPayload | null, m: string, s: string) => segN(p, m, s) ?? 0; const all = [...depts, UNASSIGNED];
  const stages: StageRow[] = BN_STAGES.map((s) => { const x = st?.[`st_${s.id}`]; const cnt = n(cur, 'bn_delayed', `stage:${s.id}`); return { id: s.id, label: s.label, n: cnt, mean: mean(x), max: x && x.measured > 0 ? num(x.max) : null, sum: x && x.measured > 0 ? num(x.sum) : null, enough: cnt >= MIN_EVIDENCE, onset: n(cur, 'bn_onset', `stage:${s.id}`) }; });
  const rows: DeptRow[] = all.map((d) => { const cells: Record<string, number> = {}; for (const s of BN_STAGES) cells[s.id] = n(cur, 'bn_delayed', `cell:${d.code}:${s.id}`); const pr = st?.[`pr_${d.code}`];
    const oc = n(cur, 'bn_onset', `dept:${d.code}`), op = n(prev, 'bn_onset', `dept:${d.code}`);
    return { dept: d, delayed: n(cur, 'bn_delayed', `dept:${d.code}`), meanDelay: mean(st?.[`dp_${d.code}`]), processing: { n: pr?.measured ?? 0, avg: mean(pr) }, onsetCur: oc, onsetPrev: op, trend: trendOf(oc, op), cells }; })
    .filter((r) => r.delayed > 0 || r.processing.n > 0 || r.onsetCur > 0 || r.onsetPrev > 0 || r.dept.code !== 'unassigned');
  const fmtD = (v: number) => dur(v); const total = cur ? n(cur, 'bn_delayed', 'orders') : null;
  const cells = rows.flatMap((r) => BN_STAGES.map((s) => ({ dept: r.dept, stage: s.label, stageId: s.id as string, n: r.cells[s.id] }))).filter((c) => c.n > 0).sort((a, b) => b.n - a.n || a.dept.name.localeCompare(b.dept.name));
  const bs = new Map((baseline ?? []).map((b) => [b.stage, b])); const outliers: OutlierRow[] = BN_STAGES.filter((s) => s.id !== 'registration').map((s) => { const b = bs.get(s.id); return { stage: s.id, label: s.label, baselineN: b?.n ?? 0, enough: !!b && b.n >= BASELINE_MIN, q1: b ? num(b.q1) : null, q3: b ? num(b.q3) : null, fence: b && b.n >= BASELINE_MIN ? num(b.fence) : null, flagged: n(cur, 'bo_outlier', s.id) }; });
  const dstat = st?.delay; const unassigned = n(cur, 'bn_delayed', 'dept:unassigned');
  let empty: string | null = null; if (cur === null) empty = null; else if (total === 0) empty = 'No order is delayed at the end of this period for these filters. Nothing to rank — and no delay is being hidden: the count is a true zero.'; else if ((total ?? 0) < MIN_EVIDENCE) empty = `Only ${total} delayed order(s): fewer than ${MIN_EVIDENCE}, so no department, stage or cell is ranked or named. The orders are listed below and each opens its source orders.`;
  return {
    delayedTotal: total, delayStats: { n: dstat?.measured ?? 0, mean: dstat && dstat.measured > 0 ? dur(num(dstat.avg)) : 'N/A', median: dstat && dstat.measured > 0 ? dur(num(dstat.median)) : 'N/A', max: dstat && dstat.measured > 0 ? dur(num(dstat.max)) : 'N/A' },
    aging: binViews(hist?.delay).map((b, i) => ({ ...b, label: AGE_LABELS[i] ?? b.label })), stages, depts: rows,
    mostDelayedDept: topOf(rows.map((r) => ({ label: r.dept.name, value: r.delayed, n: r.delayed })), (v) => String(v)),
    longestProcessingDept: topOf(rows.filter((r) => r.dept.code !== 'unassigned').map((r) => ({ label: r.dept.name, value: r.processing.avg, n: r.processing.n })), fmtD),
    greatestDelayStage: { byTotal: topOf(stages.map((s) => ({ label: s.label, value: s.sum, n: s.n })), fmtD), byMean: topOf(stages.map((s) => ({ label: s.label, value: s.mean, n: s.n })), fmtD) },
    topCells: cells.filter((c) => c.n >= MIN_EVIDENCE).slice(0, 5),
    exceeded: { overdueNow: cur ? n(cur, 'delayed', 'past_deadline') : null, deliveredLate: cur ? n(cur, 'on_time_delivery', 'late') : null, onsets: cur ? n(cur, 'bn_onset', 'orders') : null, onsetsPrev: prev ? n(prev, 'bn_onset', 'orders') : null },
    awaiting: { verification: cur ? n(cur, 'ops', 'delivered_unverified') : null, payment: cur ? n(cur, 'ops', 'delivered_awaiting_payment') : null,
      verificationAge: st?.open_s4 && st.open_s4.measured > 0 ? `mean ${dur(num(st.open_s4.avg))}, oldest ${dur(num(st.open_s4.max))}` : '—', paymentAge: st?.open_s5 && st.open_s5.measured > 0 ? `mean ${dur(num(st.open_s5.avg))}, oldest ${dur(num(st.open_s5.max))}` : '—' },
    repeat: { total: n(cur, 'bn_repeat', 'repeat'), two: n(cur, 'bn_repeat', 'episodes_2'), threePlus: n(cur, 'bn_repeat', 'episodes_3plus') }, outliers, unassignedDelays: unassigned, emptyState: empty, slaConfigured: cur?.sla_configured ?? null, failed: cur === null,
  };
}
export { stageLabel };
