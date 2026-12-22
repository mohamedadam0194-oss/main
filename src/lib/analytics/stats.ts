import { formatDuration } from '../format';
import type { SegmentsPayload } from '../kpi/engine';
import type { Grain } from '../dashboard/config';

export interface Stat { n: number; measured: number; min: number | null; avg: number | null; median: number | null; max: number | null; sum: number | null }
export type StatsPayload = Record<string, Stat>;
export interface SeriesStatsPayload { axes: Partial<Record<Grain, string[]>>; rows: { key: string; bucket: string; n: number; measured: number; avg: number | null; max: number | null }[] }
export interface HistBin { from: number; to: number | null; n: number }
export interface Hist { bins: HistBin[]; below: number; without_value: number; total: number }
export type HistPayload = Record<string, Hist>;
export interface RepCount { rep_id: string | null; name: string; key: string; n: number }

/** Delay-duration bins in seconds: < 1 h, 1–6 h, 6–24 h, 1–3 days, 3–7 days, 7+ days. */
export const BIN_EDGES = [0, 3600, 21600, 86400, 259200, 604800];
export const BIN_LABELS = ['< 1 h', '1–6 h', '6–24 h', '1–3 days', '3–7 days', '7+ days'];

export const segN = (p: SegmentsPayload | null, metric: string, segment: string): number | null => (p ? (p.segments.find((x) => x.metric === metric && x.segment === segment)?.n ?? 0) : null);
export const dur = (s: number | null | undefined): string => (s === null || s === undefined ? 'N/A' : formatDuration(s) === '—' ? 'N/A' : formatDuration(s));
export const num = (x: number | string | null | undefined): number | null => (x === null || x === undefined ? null : Number(x));
export const pctOf = (a: number | null, b: number | null): number | null => (a === null || b === null || b === 0 ? null : (a / b) * 100);

/** A min / mean / median / max summary of durations. `excluded` lists orders left out because an endpoint was missing or the pair was out of order — shown, never averaged. */
export interface DurationSummary { label: string; n: number; min: string; avg: string; median: string; max: string; raw: Stat | null; excluded: { label: string; n: number; metric: string; segment: string }[]; metric: string; segment: string }
export function summarise(label: string, st: Stat | undefined | null, metric: string, segment: string, excluded: DurationSummary['excluded']): DurationSummary {
  const has = !!st && st.measured > 0;
  return { label, n: st?.measured ?? 0, min: has ? dur(num(st!.min)) : 'N/A', avg: has ? dur(num(st!.avg)) : 'N/A', median: has ? dur(num(st!.median)) : 'N/A', max: has ? dur(num(st!.max)) : 'N/A', raw: st ?? null, excluded: excluded.filter((e) => e.n > 0), metric, segment };
}
export interface BinView { label: string; n: number; from: number; to: number | null }
export function binViews(h: Hist | undefined): BinView[] { return (h?.bins ?? []).map((b, i) => ({ label: BIN_LABELS[i] ?? `${b.from}+`, n: b.n, from: b.from, to: b.to })); }
export function seriesMeans(p: SeriesStatsPayload | null, key: string, grain: Grain): { bucket: string; n: number; avg: number | null; max: number | null }[] {
  const axis = p?.axes[grain]; if (!p || !axis) return []; const rows = p.rows.filter((r) => r.key === key);
  return axis.map((bucket) => { const r = rows.find((x) => x.bucket === bucket); return { bucket, n: r?.measured ?? 0, avg: r && r.measured > 0 ? num(r.avg) : null, max: r && r.measured > 0 ? num(r.max) : null }; });
}
