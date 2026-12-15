import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import { safeSearchTerm, type ColumnDef, type ListQuery } from '@/lib/list-query';
import type { Role } from '@/domain/status';

export type Scope = 'all' | 'delivered' | 'pending';
export const OPEN_STATES = ['New', 'Pending Preparation', 'Preparing', 'Ready for Collection'] as const;

export const ORDER_COLUMNS: ColumnDef[] = [
  { key: 'order_number', label: 'Order', sortable: true },
  { key: 'customer_name', label: 'Customer', sortable: true },
  { key: 'customer_phone', label: 'Phone', defaultVisible: false },
  { key: 'sales_representative_name', label: 'Sales rep' },
  { key: 'order_received_at', label: 'Received', sortable: true },
  { key: 'expected_collection_at', label: 'Expected collection', sortable: true },
  { key: 'order_status', label: 'Order status', sortable: true },
  { key: 'warehouse_status', label: 'Warehouse' },
  { key: 'delivery_status', label: 'Delivery' },
  { key: 'delivery_confirmation_status', label: 'Delivery confirmation' },
  { key: 'payment_status', label: 'Payment' },
  { key: 'responsible_department_name', label: 'Department' },
  { key: 'sla_status', label: 'SLA status', virtual: true },
  { key: 'order_amount', label: 'Amount', sortable: true, defaultVisible: false },
  { key: 'updated_at', label: 'Last update', sortable: true },
];
/** Columns a role can ever see (mirrors the field masks in the *_api views; the view remains the authority). */
export function columnsFor(role: Role): ColumnDef[] {
  return ORDER_COLUMNS.filter((c) => !(c.key === 'customer_phone' && role === 'finance') && !(c.key === 'order_amount' && role === 'warehouse'));
}

export interface OrderRow { id: string; [k: string]: unknown }
export interface OrderList { rows: OrderRow[]; total: number; error: boolean }

export async function listOrders(db: SupabaseClient<Database>, q: ListQuery, scope: Scope, statusColumn: string): Promise<OrderList> {
  const cols = Array.from(new Set(['id', 'row_version', 'order_status', ...q.columns.filter((k) => !ORDER_COLUMNS.find((c) => c.key === k)?.virtual)]));
  let query = db.from('orders_api').select(cols.join(','), { count: 'exact' });
  if (scope === 'delivered') query = query.eq('delivery_status', 'Delivered');
  if (scope === 'pending') query = query.in('order_status', [...OPEN_STATES]);
  if (q.status) query = query.eq(statusColumn, q.status);
  if (q.rep) query = query.eq('sales_representative_id', q.rep);
  if (q.dept) query = query.eq('responsible_department_id', q.dept);
  if (q.q) {
    const t = safeSearchTerm(q.q);
    if (t) query = query.or(`order_number.ilike.%${t}%,customer_name.ilike.%${t}%,order_description.ilike.%${t}%`);
  }
  if (q.dateRange) query = query.gte('order_received_at', q.dateRange.from.toISOString()).lt('order_received_at', q.dateRange.to.toISOString());
  const from = (q.page - 1) * q.size;
  query = query.order(q.sort, { ascending: q.dir === 'asc', nullsFirst: false }).order('id').range(from, from + q.size - 1);
  const { data, count, error } = await query;
  if (error) return { rows: [], total: 0, error: true };       // details are not shown to users
  return { rows: (data ?? []) as unknown as OrderRow[], total: count ?? 0, error: false };
}
