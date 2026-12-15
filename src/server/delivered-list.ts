import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import { safeSearchTerm, type ColumnDef, type ListQuery } from '@/lib/list-query';
import type { OrderRow } from './orders-list';

export type Section = 'pending' | 'confirmed';

const common: ColumnDef[] = [
  { key: 'order_number', label: 'Order', sortable: true },
  { key: 'customer_name', label: 'Customer', sortable: true },
  { key: 'sales_representative_name', label: 'Sales rep' },
];
export const PENDING_SECTION_COLUMNS: ColumnDef[] = [...common,
  { key: 'order_received_at', label: 'Order date', sortable: true },
  { key: 'delivered_at', label: 'Actual delivery', sortable: true },
  { key: 'payment', label: 'Payment', virtual: true },
  { key: 'verify', label: 'Internal verification', virtual: true },
];
export const CONFIRMED_SECTION_COLUMNS: ColumnDef[] = [...common,
  { key: 'delivered_at', label: 'Actual delivery', sortable: true },
  { key: 'confirmed_at', label: 'Confirmed on', sortable: true },
  { key: 'confirmed_by_name', label: 'Confirmed by', virtual: true },
  { key: 'payment', label: 'Payment', virtual: true },
  { key: 'reverse', label: 'Actions', virtual: true },
];
const ALWAYS = ['id', 'row_version', 'order_status', 'delivery_confirmation_status', 'payment_status', 'confirmed_by', 'last_reversal_at', 'last_reversal_by', 'last_reversal_reason',
  'payment_confirmed_at', 'payment_confirmed_by', 'payment_amount', 'payment_currency', 'payment_method', 'payment_evidence', 'responsible_department_code'];

export interface DeliveredList { rows: OrderRow[]; total: number; error: boolean; names: Map<string, string> }

export async function listDelivered(db: SupabaseClient<Database>, q: ListQuery, section: Section, columns: ColumnDef[]): Promise<DeliveredList> {
  const cols = Array.from(new Set([...ALWAYS, ...columns.filter((c) => !c.virtual).map((c) => c.key)]));
  let query = db.from('delivered_queue_api').select(cols.join(','), { count: 'exact' }).eq(section === 'pending' ? 'section_pending' : 'section_confirmed', true);
  if (q.rep) query = query.eq('sales_representative_id', q.rep);
  if (q.q) { const t = safeSearchTerm(q.q); if (t) query = query.or(`order_number.ilike.%${t}%,customer_name.ilike.%${t}%`); }
  if (q.payment) query = query.eq('payment_status', q.payment);
  if (q.dateRange) query = query.gte('delivered_at', q.dateRange.from.toISOString()).lt('delivered_at', q.dateRange.to.toISOString());
  const from = (q.page - 1) * q.size;
  query = query.order(q.sort, { ascending: q.dir === 'asc', nullsFirst: false }).order('id').range(from, from + q.size - 1);
  const { data, count, error } = await query;
  const names = new Map<string, string>();
  if (error) return { rows: [], total: 0, error: true, names };
  const rows = (data ?? []) as unknown as OrderRow[];
  const ids = new Set<string>();
  for (const r of rows) for (const k of ['confirmed_by', 'payment_confirmed_by', 'last_reversal_by']) { const v = r[k]; if (typeof v === 'string') ids.add(v); }
  if (ids.size) { const p = await db.from('profiles_api').select('id, full_name').in('id', [...ids]); for (const x of p.data ?? []) if (x.id) names.set(x.id, x.full_name ?? '—'); }
  return { rows, total: count ?? 0, error: false, names };
}

export interface DeliveredCounts { total: number; pending_confirmation: number; confirmed: number; payment_pending: number; payment_confirmed: number }
export async function getDeliveredCounts(db: SupabaseClient<Database>): Promise<DeliveredCounts | null> {
  const { data, error } = await db.from('delivered_queue_counts_api').select('*').maybeSingle();
  return error || !data ? null : (data as unknown as DeliveredCounts);
}
