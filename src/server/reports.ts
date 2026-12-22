import 'server-only';
import { adminRpc } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { rpcFilters, type KpiQuery } from '@/lib/kpi/filters';
import type { SegmentsPayload } from '@/lib/kpi/engine';
import type { StatsPayload, RepCount } from '@/lib/analytics/stats';
import type { SalesPayload } from '@/lib/analytics/sales';
import type { FinMoney } from '@/lib/analytics/finance';
import { REP_SPECS } from '@/lib/analytics/delivery';
import { statSpecsFor, orderSpecsFor, assembleFamily, type FamilyDef, type OrderListRow, type SummaryRow } from '@/lib/reports/families';
import { MAX_EXPORT_ROWS } from '@/lib/export/build';

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T | null> { const { data, error } = await adminRpc().rpc(fn, args); return error ? null : (data as T); }
export interface Page<T> { total: number; rows: T[] }
export interface HistoryRow { id: string; seq: number; order_id: string; order_number: string; customer_name: string; rep_name: string | null; event_type: string; effective_at: string; recorded_at: string; actor_id: string | null; actor_name: string | null; actor_role: string | null; dept_code: string | null; dept_name: string | null; reason: string | null;
  corrects_event_id: string | null; previous_values: unknown; new_values: unknown; current_status: string; current_payment: string; current_verification: string }
export interface SnapshotRow { order_id: string; order_number: string; customer_name: string; rep_id: string | null; rep_name: string | null; dept_code: string | null; current_status: string; registered_at: string | null; wh_received_at: string | null; prep_start_at: string | null; ready_at: string | null; delivered_at: string | null; verified_at: string | null; paid_at: string | null; cancelled_at: string | null; status_at: string; verification_at: string; payment_at: string }
export interface DiffRow { order_id: string; order_number: string; customer_name: string; rep_name: string | null; status_before: string | null; status_after: string; verification_before: string | null; verification_after: string; payment_before: string | null; payment_after: string }
export interface ActivityRow { id: string; at: string; actor_id: string | null; actor_name: string | null; action: string; entity: string | null; entity_id: string | null; detail: unknown }

/** All history reads take the VERIFIED session user as actor; a failed call is null (shown as an error), never an empty list. */
export const historyEvents = (actor: string, filters: Record<string, string>, limit: number, offset: number) => call<Page<HistoryRow>>('history_events', { p_actor: actor, p_filters: filters, p_limit: limit, p_offset: offset });
export const historySnapshot = (actor: string, asOf: Date, basis: string, filters: Record<string, string>, limit: number, offset: number) => call<Page<SnapshotRow> & { as_of: string; basis: string }>('history_snapshot', { p_actor: actor, p_as_of: asOf.toISOString(), p_basis: basis, p_filters: filters, p_limit: limit, p_offset: offset });
export const historyDiff = (actor: string, t1: Date, t2: Date, basis: string, filters: Record<string, string>, limit: number, offset: number) => call<Page<DiffRow>>('history_diff', { p_actor: actor, p_t1: t1.toISOString(), p_t2: t2.toISOString(), p_basis: basis, p_filters: filters, p_limit: limit, p_offset: offset });
export const historyActivity = (actor: string, filters: Record<string, string>, limit: number, offset: number) => call<Page<ActivityRow> & { visible: boolean }>('history_activity', { p_actor: actor, p_filters: filters, p_limit: limit, p_offset: offset });
export async function recentImports(limit = 8) { const db = await createClient(); const { data, error } = await db.from('import_history_api').select('id, file_name, format, mode, outcome, rows_submitted, rows_succeeded, rows_failed, rows_skipped, created_at').order('created_at', { ascending: false }).limit(limit); return error ? null : data; }

export interface FamilyTables { summary: SummaryRow[]; orders: ReturnType<typeof assembleFamily>['orders']; total: number; truncated: boolean; error: boolean }
/** The tables of one report family under the active period and filters: the same functions the pages use, so totals reconcile; every order the caller may see, none they may not. */
export async function familyTables(actor: string, def: FamilyDef, q: KpiQuery): Promise<FamilyTables> {
  const base = { p_actor: actor, p_filters: rpcFilters(q.filters), p_mode: q.mode, p_from: q.period.from.toISOString(), p_to: q.period.to.toISOString() }; const specs = statSpecsFor(def);
  const [seg, stats, list, reps, drep, money] = await Promise.all([
    call<SegmentsPayload>('kpi_segments', base), specs.length ? call<StatsPayload>('kpi_stats', { ...base, p_specs: specs }) : Promise.resolve({} as StatsPayload),
    call<{ total: number; truncated: boolean; rows: OrderListRow[] }>('kpi_export_orders', { ...base, p_specs: orderSpecsFor(def), p_max: MAX_EXPORT_ROWS }),
    def.extras.includes('sales_reps') ? call<SalesPayload>('kpi_sales_by_rep', base) : Promise.resolve(null), def.extras.includes('delivery_reps') ? call<RepCount[]>('kpi_rep_counts', { ...base, p_specs: REP_SPECS }) : Promise.resolve(null),
    def.extras.includes('money') ? call<FinMoney>('kpi_finance_money', base) : Promise.resolve(null)]);
  if (seg === null || list === null) return { summary: [], orders: [], total: 0, truncated: false, error: true };
  const info = await ordersInfo(list.rows.map((r) => r.order_id));
  const t = assembleFamily(def, { seg, stats, list, salesReps: reps as SalesPayload | null, deliveryReps: drep, money }, info, { from: q.period.from, to: q.period.to });
  return { ...t, total: list.total, truncated: list.truncated, error: false };
}
/** Customer, representative, department and statuses come from the caller's OWN scoped view, so field masks apply exactly as on screen. */
async function ordersInfo(ids: string[]): Promise<Map<string, Record<string, unknown>>> {
  const db = await createClient(); const out = new Map<string, Record<string, unknown>>(); const uniq = [...new Set(ids)];
  for (let i = 0; i < uniq.length; i += 150) { const { data } = await db.from('orders_api').select('id, customer_name, sales_representative_name, responsible_department_name, order_status, delivery_confirmation_status, payment_status, expected_collection_at').in('id', uniq.slice(i, i + 150)); for (const r of data ?? []) if (r.id) out.set(r.id, r); }
  return out;
}
