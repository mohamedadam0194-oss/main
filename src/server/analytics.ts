import 'server-only';
import { adminRpc } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import type { SegmentsPayload } from '@/lib/kpi/engine';
import { rpcFilters, type KpiQuery } from '@/lib/kpi/filters';
import type { Period } from '@/lib/kpi/periods';
import type { SeriesPayload } from '@/lib/dashboard/build';
import type { SalesPayload } from '@/lib/analytics/sales';
import type { Grain } from '@/lib/dashboard/config';

/** Metric families the Warehouse, Delivery, Finance and Efficiency pages never read; skipping them saves most of a kpi_segments call (migration 25). */
const SKIP_BOTTLENECKS = ['bn', 'bo'];
const iso = (p: Period) => ({ p_from: p.from.toISOString(), p_to: p.to.toISOString() });
async function call<T>(fn: string, args: Record<string, unknown>): Promise<T | null> { const { data, error } = await adminRpc().rpc(fn, args); return error ? null : (data as T); }

export interface AdvancedRaw { a: SegmentsPayload | null; b: SegmentsPayload | null }
/** The actor is the verified session user: every figure covers only the orders THAT user may see. A failed call is null (shown as unavailable), never zero. */
export async function loadAdvanced(actor: string, q: KpiQuery): Promise<AdvancedRaw> {
  const base = { p_actor: actor, p_filters: rpcFilters(q.filters), p_mode: q.mode };
  const [a, b] = await Promise.all([call<SegmentsPayload>('kpi_segments', { ...base, ...iso(q.period) }), q.compare.period ? call<SegmentsPayload>('kpi_segments', { ...base, ...iso(q.compare.period) }) : Promise.resolve(null)]);
  return { a, b };
}
export interface RepSeriesRow { key: string; rep_id: string | null; bucket: string; segment: string; n: number }
export interface RepSeriesPayload { axes: Partial<Record<Grain, string[]>>; rows: RepSeriesRow[] }
export interface SalesRaw { sales: SalesPayload | null; series: RepSeriesPayload | null; repOptions: { id: string; name: string }[]; deptOptions: { id: string; name: string }[] }
export async function loadSales(actor: string, q: KpiQuery, grain: Grain, charted: string[] | null): Promise<SalesRaw> {
  const base = { p_actor: actor, p_filters: rpcFilters(q.filters), p_mode: q.mode }; const user = await createClient();
  const specs = [{ key: 'submitted', metric: 'submitted', segments: ['orders'], bucket: grain }, { key: 'delivered', metric: 'delivered', segments: ['orders'], bucket: grain }];
  const [sales, series, reps, depts] = await Promise.all([
    call<SalesPayload>('kpi_sales_by_rep', { ...base, ...iso(q.period) }),
    call<RepSeriesPayload>('kpi_rep_series', { ...base, ...iso(q.period), p_specs: specs, p_reps: charted && charted.length ? charted : null }),
    user.from('sales_representatives').select('id, name').order('name'), user.from('departments').select('id, name').order('name'),
  ]);
  return { sales, series, repOptions: (reps.data ?? []).map((r) => ({ id: r.id, name: r.name })), deptOptions: (depts.data ?? []).map((d) => ({ id: d.id, name: d.name })) };
}
export type { SeriesPayload };

// ---- Warehouse and delivery analytics (Part 15) ----
import { cache } from 'react';
import type { StatsPayload, SeriesStatsPayload, HistPayload, RepCount } from '@/lib/analytics/stats';
import { BIN_EDGES } from '@/lib/analytics/stats';
import { WH_STAT_SPECS } from '@/lib/analytics/warehouse';
import { DEL_STAT_SPECS, REP_SPECS } from '@/lib/analytics/delivery';

export interface WdRaw { seg: SegmentsPayload | null; stats: StatsPayload | null; series: SeriesPayload | null; seriesStats: SeriesStatsPayload | null; hist: HistPayload | null; reps: RepCount[] | null }
const STAT_SPECS = [...WH_STAT_SPECS, ...DEL_STAT_SPECS.filter((d) => !WH_STAT_SPECS.some((w) => w.key === d.key))];
export function wdCountSpecs(grain: Grain) {
  return [{ key: 'del_day', metric: 'delivered', segments: ['orders'], bucket: 'day' }, { key: 'del_week', metric: 'delivered', segments: ['orders'], bucket: 'week' }, { key: 'del_month', metric: 'delivered', segments: ['orders'], bucket: 'month' },
    { key: 'recv', metric: 'wh_received', segments: ['orders'], bucket: grain }, { key: 'ready', metric: 'wh_ready', segments: ['orders'], bucket: grain }, { key: 'ver', metric: 'verification_events', segments: ['confirmed'], bucket: grain }];
}
export const wdMeanSpecs = (grain: Grain) => [{ key: 'prep', metric: 'avg_preparation', segment: 'valid_pairs', bucket: grain }, { key: 'verif', metric: 'avg_verification', segment: 'valid_pairs', bucket: grain }, { key: 'wait', metric: 'wh_wait', segment: 'valid_pairs', bucket: grain }];
export const HIST_SPECS = [{ key: 'delay', metric: 'wh_delayed', segment: 'orders' }, { key: 'late', metric: 'on_time_delivery', segment: 'late' }, { key: 'over', metric: 'delayed', segment: 'past_deadline' }];

/** One round of database calls shared by the Warehouse and Delivery sections (per-request cache, keyed by primitives, so both sections cost the same six calls). */
export const loadWd = cache(async (actor: string, from: string, to: string, filters: string, mode: string, grain: Grain): Promise<WdRaw> => {
  const base = { p_actor: actor, p_filters: JSON.parse(filters), p_mode: mode, p_from: from, p_to: to };
  const [seg, stats, series, seriesStats, hist, reps] = await Promise.all([
    call<SegmentsPayload>('kpi_segments', { ...base, p_skip: SKIP_BOTTLENECKS }), call<StatsPayload>('kpi_stats', { ...base, p_specs: STAT_SPECS }), call<SeriesPayload>('kpi_series', { ...base, p_specs: wdCountSpecs(grain) }),
    call<SeriesStatsPayload>('kpi_series_stats', { ...base, p_specs: wdMeanSpecs(grain) }), call<HistPayload>('kpi_histogram', { ...base, p_specs: HIST_SPECS, p_edges: BIN_EDGES }), call<RepCount[]>('kpi_rep_counts', { ...base, p_specs: REP_SPECS }),
  ]);
  return { seg, stats, series, seriesStats, hist, reps };
});
export const wdArgs = (q: KpiQuery, grain: Grain) => [q.period.from.toISOString(), q.period.to.toISOString(), JSON.stringify(rpcFilters(q.filters)), q.mode, grain] as const;

// ---- Finance analytics (Part 16) ----
import { AGE_EDGES, FIN_STAT_SPECS, FIN_HIST_SPECS, type FinMoney, type CollectionsPayload } from '@/lib/analytics/finance';
export interface FinRaw { seg: SegmentsPayload | null; stats: StatsPayload | null; series: SeriesPayload | null; hist: HistPayload | null; money: FinMoney | null; colDay: CollectionsPayload | null; colMonth: CollectionsPayload | null; colGrain: CollectionsPayload | null }
export const finSeriesSpecs = (grain: Grain) => [{ key: 'ev_day', metric: 'payment_events', segments: ['confirmed'], bucket: 'day' }, { key: 'ev_month', metric: 'payment_events', segments: ['confirmed'], bucket: 'month' }, { key: 'rate', metric: 'trend_payment_rate', segments: ['numerator', 'denominator'], bucket: grain }];
/** Finance section: seven database calls, one per-request cache. Money functions release only what the verified user's role may see. */
export const loadFinance = cache(async (actor: string, from: string, to: string, filters: string, mode: string, grain: Grain): Promise<FinRaw> => {
  const base = { p_actor: actor, p_filters: JSON.parse(filters), p_mode: mode, p_from: from, p_to: to };
  const [seg, stats, series, hist, money, colDay, colMonth] = await Promise.all([
    call<SegmentsPayload>('kpi_segments', { ...base, p_skip: SKIP_BOTTLENECKS }), call<StatsPayload>('kpi_stats', { ...base, p_specs: FIN_STAT_SPECS }), call<SeriesPayload>('kpi_series', { ...base, p_specs: finSeriesSpecs(grain) }),
    call<HistPayload>('kpi_histogram', { ...base, p_specs: FIN_HIST_SPECS, p_edges: AGE_EDGES }), call<FinMoney>('kpi_finance_money', base),
    call<CollectionsPayload>('kpi_collections_series', { ...base, p_bucket: 'day' }), call<CollectionsPayload>('kpi_collections_series', { ...base, p_bucket: 'month' }),
  ]);
  return { seg, stats, series, hist, money, colDay, colMonth, colGrain: null };
});

// ---- End-to-end efficiency (Part 17) ----
import { EE_STAT_SPECS } from '@/lib/analytics/efficiency';
export interface EeRaw { seg: SegmentsPayload | null; stats: StatsPayload | null }
/** Two database calls, per-request cache. */
export const loadEfficiency = cache(async (actor: string, from: string, to: string, filters: string, mode: string): Promise<EeRaw> => {
  const base = { p_actor: actor, p_filters: JSON.parse(filters), p_mode: mode, p_from: from, p_to: to };
  const [seg, stats] = await Promise.all([call<SegmentsPayload>('kpi_segments', { ...base, p_skip: SKIP_BOTTLENECKS }), call<StatsPayload>('kpi_stats', { ...base, p_specs: EE_STAT_SPECS })]);
  return { seg, stats };
});

// ---- Bottlenecks (Part 18) ----
import { bnStatSpecs, bnSeriesSpecs, BN_HIST_SPECS, type Dept, type Baseline } from '@/lib/analytics/bottlenecks';
export interface BnRaw { cur: SegmentsPayload | null; prev: SegmentsPayload | null; stats: StatsPayload | null; hist: HistPayload | null; baseline: Baseline[] | null; series: SeriesPayload | null; depts: Dept[] }
/** Bottlenecks: the previous equivalent period (same calendar unit, as everywhere else) is ALWAYS loaded: the comparison window is part of the definition of "increasing". Six calls, one per-request cache. */
export const loadBottlenecks = cache(async (actor: string, from: string, to: string, pFrom: string, pTo: string, filters: string, mode: string, grain: Grain): Promise<BnRaw> => {
  const user = await createClient(); const { data } = await user.from('departments').select('code, name').order('name'); const depts: Dept[] = (data ?? []).filter((d) => d.code).map((d) => ({ code: d.code as string, name: d.name }));
  const base = { p_actor: actor, p_filters: JSON.parse(filters), p_mode: mode }; const cur = { p_from: from, p_to: to };
  const prev = { p_from: pFrom, p_to: pTo };
  const [c, p, stats, hist, baseline, series] = await Promise.all([
    call<SegmentsPayload>('kpi_segments', { ...base, ...cur }), call<SegmentsPayload>('kpi_segments', { ...base, ...prev }), call<StatsPayload>('kpi_stats', { ...base, ...cur, p_specs: bnStatSpecs(depts) }),
    call<HistPayload>('kpi_histogram', { ...base, ...cur, p_specs: BN_HIST_SPECS, p_edges: AGE_EDGES }), call<Baseline[]>('kpi_stage_baseline', { ...base, p_to: to }), call<SeriesPayload>('kpi_series', { ...base, ...cur, p_specs: bnSeriesSpecs(depts, grain) }),
  ]);
  return { cur: c, prev: p, stats, hist, baseline, series, depts };
});
