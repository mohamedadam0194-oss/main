import 'server-only';
import { adminRpc } from '@/lib/supabase/admin';
import { buildMetrics, type MetricValue, type SegmentsPayload } from '@/lib/kpi/engine';
import { compareValues, type Change } from '@/lib/kpi/compare';
import { rpcFilters, type KpiQuery } from '@/lib/kpi/filters';
import type { Period } from '@/lib/kpi/periods';

export interface KpiResult { a: MetricValue[]; b: MetricValue[] | null; changes: Record<string, Change> | null; error: boolean }

async function segmentsFor(actor: string, period: Period, q: KpiQuery): Promise<SegmentsPayload | null> {
  const { data, error } = await adminRpc().rpc('kpi_segments', { p_actor: actor, p_from: period.from.toISOString(), p_to: period.to.toISOString(), p_filters: rpcFilters(q.filters), p_mode: q.mode });
  return error ? null : (data as SegmentsPayload);
}
/** The actor is the verified session user: every number is computed over the orders THAT user may see. */
export async function computeKpis(actor: string, q: KpiQuery): Promise<KpiResult> {
  const [pa, pb] = await Promise.all([segmentsFor(actor, q.period, q), q.compare.period ? segmentsFor(actor, q.compare.period, q) : Promise.resolve(null)]);
  const a = buildMetrics(pa); const b = q.compare.period ? buildMetrics(pb) : null;
  const changes = b ? Object.fromEntries(a.map((m, i) => [m.id, compareValues(m, b[i])])) : null;
  return { a, b, changes, error: pa === null || (q.compare.period !== null && pb === null) };
}
export interface DrillRow { order_id: string; order_number: string; value_seconds: number | null; at: string | null }
export async function drilldown(actor: string, metric: string, segment: string, period: Period, q: KpiQuery, page: number, size: number): Promise<{ total: number; rows: DrillRow[]; error: boolean }> {
  const { data, error } = await adminRpc().rpc('kpi_drilldown', { p_actor: actor, p_metric: metric, p_segment: segment, p_from: period.from.toISOString(), p_to: period.to.toISOString(), p_filters: rpcFilters(q.filters), p_mode: q.mode, p_limit: size, p_offset: (page - 1) * size });
  if (error) return { total: 0, rows: [], error: true };
  const d = data as { total: number; rows: DrillRow[] }; return { total: d.total, rows: d.rows, error: false };
}
