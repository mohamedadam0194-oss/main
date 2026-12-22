import 'server-only';
import { adminRpc } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import type { SegmentsPayload } from '@/lib/kpi/engine';
import { rpcFilters, type KpiQuery } from '@/lib/kpi/filters';
import type { Period } from '@/lib/kpi/periods';
import { buildCards, buildOps, buildDeptDelays, type CardView, type OpsView, type DeptDelay, type SeriesPayload, type RepRow, type MoneyPayload } from '@/lib/dashboard/build';
import type { Grain } from '@/lib/dashboard/config';

export interface DashboardRaw { a: SegmentsPayload | null; b: SegmentsPayload | null; series: SeriesPayload | null; reps: RepRow[] | null; money: MoneyPayload | null; deptNames: Record<string, string>; repOptions: { id: string; name: string }[]; deptOptions: { id: string; name: string }[] }
export interface DashboardCore { cards: CardView[]; ops: OpsView[]; deptDelays: DeptDelay[] }

const iso = (p: Period) => ({ p_from: p.from.toISOString(), p_to: p.to.toISOString() });
export function seriesSpecs(grain: Grain) {
  return [
    { key: 'delivered', metric: 'delivered', segments: ['orders'], bucket: grain }, { key: 'received', metric: 'received', segments: ['orders'], bucket: grain },
    { key: 'delivery_rate', metric: 'trend_delivery_rate', segments: ['numerator', 'denominator'], bucket: grain }, { key: 'on_time', metric: 'on_time_delivery', segments: ['numerator', 'denominator'], bucket: grain },
    { key: 'pay_events', metric: 'payment_events', segments: ['confirmed'], bucket: grain }, { key: 'pay_rate', metric: 'trend_payment_rate', segments: ['numerator', 'denominator'], bucket: grain },
  ];
}
/** The actor is the verified session user: every figure is computed over the orders THAT user may see. A failed call yields null for that part only (shown as an error, never as zero). */
export async function loadDashboard(actor: string, q: KpiQuery, grain: Grain): Promise<DashboardRaw> {
  const db = adminRpc(); const base = { p_actor: actor, p_filters: rpcFilters(q.filters), p_mode: q.mode };
  const call = async <T,>(fn: string, args: Record<string, unknown>): Promise<T | null> => { const { data, error } = await db.rpc(fn, args); return error ? null : (data as T); };
  const user = await createClient();
  const [a, b, series, reps, money, repRows, deptRows] = await Promise.all([
    call<SegmentsPayload>('kpi_segments', { ...base, ...iso(q.period) }),
    q.compare.period ? call<SegmentsPayload>('kpi_segments', { ...base, ...iso(q.compare.period) }) : Promise.resolve(null),
    call<SeriesPayload>('kpi_series', { ...base, ...iso(q.period), p_specs: seriesSpecs(grain) }),
    call<RepRow[]>('kpi_by_rep', { ...base, ...iso(q.period) }),
    call<MoneyPayload>('kpi_money', { ...base, ...iso(q.period) }),
    user.from('sales_representatives').select('id, name').order('name'), user.from('departments').select('id, code, name').order('name'),
  ]);
  const deptNames: Record<string, string> = {}; for (const d of deptRows.data ?? []) if (d.code) deptNames[d.code] = d.name;
  return { a, b, series, reps, money, deptNames, repOptions: (repRows.data ?? []).map((r) => ({ id: r.id, name: r.name })), deptOptions: (deptRows.data ?? []).map((d) => ({ id: d.id, name: d.name })) };
}
export function dashboardCore(raw: DashboardRaw): DashboardCore { return { cards: buildCards(raw.a, raw.b), ops: buildOps(raw.a), deptDelays: buildDeptDelays(raw.a, raw.deptNames) }; }

export interface DrillResult { total: number; rows: { order_id: string; order_number: string; value_seconds: number | null; at: string | null }[]; error: boolean }
export async function loadDrill(actor: string, q: KpiQuery, metric: string, segment: string, page: number, size: number, window?: { from: Date; to: Date }, valueWindow?: { from: number; to: number | null }): Promise<DrillResult> {
  const base = { p_actor: actor, p_metric: metric, p_segment: segment, ...iso(q.period), p_filters: rpcFilters(q.filters), p_mode: q.mode, p_limit: size, p_offset: (page - 1) * size };
  const { data, error } = valueWindow ? await adminRpc().rpc('kpi_drilldown_value', { ...base, p_v_from: valueWindow.from, p_v_to: valueWindow.to }) : window ? await adminRpc().rpc('kpi_drilldown_window', { ...base, p_at_from: window.from.toISOString(), p_at_to: window.to.toISOString() }) : await adminRpc().rpc('kpi_drilldown', base);
  if (error) return { total: 0, rows: [], error: true }; return { ...(data as Omit<DrillResult, 'error'>), error: false };
}
