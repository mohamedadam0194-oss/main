import 'server-only';
import { adminRpc } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import type { SegmentsPayload } from '@/lib/kpi/engine';
import { rpcFilters, type KpiQuery } from '@/lib/kpi/filters';
import type { Period } from '@/lib/kpi/periods';
import type { SeriesPayload } from '@/lib/dashboard/build';
import type { SalesPayload } from '@/lib/analytics/sales';
import type { Grain } from '@/lib/dashboard/config';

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
