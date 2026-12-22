import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import { safeSearchTerm, type ColumnDef, type ListQuery } from '@/lib/list-query';
import { QUEUES, WARNINGS } from '@/domain/queues';
import type { OrderRow } from './orders-list';

export const PENDING_COLUMNS: ColumnDef[] = [
  { key: 'order_number', label: 'Order', sortable: true },
  { key: 'customer_name', label: 'Customer', sortable: true },
  { key: 'sales_representative_name', label: 'Sales rep' },
  { key: 'order_received_at', label: 'Received', sortable: true },
  { key: 'order_status', label: 'Current status' },
  { key: 'responsible_department_name', label: 'Department' },
  { key: 'expected_collection_at', label: 'Expected collection', sortable: true },
  { key: 'waiting_seconds', label: 'Waiting in stage', sortable: true },
  { key: 'delay_seconds', label: 'Delay', sortable: true },
  { key: 'sla_status', label: 'SLA status', virtual: true },
  { key: 'delay_reason', label: 'Delay reason' },
  { key: 'warnings', label: 'Warnings', virtual: true },
  { key: 'actions', label: 'Actions', virtual: true },
];
const ALWAYS = ['id', 'row_version', 'order_status', 'warehouse_status', 'delivery_status', 'delivery_confirmation_status', 'payment_status', 'registered_at',
  'responsible_department_code', 'preparation_completed_at', 'handover_at', 'newly_registered', 'collection_overdue', 'collection_approaching', 'long_wait', 'q_delayed', 'sla_class', 'sla_stage', 'sla_deadline_at', 'sla_calendar_mode', 'sla_target_seconds', 'sla_elapsed_seconds'];

export interface PendingList { rows: OrderRow[]; total: number; error: boolean }

export async function listPending(db: SupabaseClient<Database>, q: ListQuery, extraSelect: string[] = []): Promise<PendingList> {
  const cols = Array.from(new Set([...ALWAYS, ...extraSelect, ...q.columns.filter((k) => !PENDING_COLUMNS.find((c) => c.key === k)?.virtual)]));
  let query = db.from('pending_queue_api').select(cols.join(','), { count: 'exact' });
  const queue = QUEUES.find((x) => x.key === q.queue); if (queue) query = query.eq(queue.flag, true);
  const warn = WARNINGS.find((x) => x.key === q.warn); if (warn) query = query.eq(warn.flag, true);
  if (q.rep) query = query.eq('sales_representative_id', q.rep);
  if (q.dept) query = query.eq('responsible_department_id', q.dept);
  if (q.q) { const t = safeSearchTerm(q.q); if (t) query = query.or(`order_number.ilike.%${t}%,customer_name.ilike.%${t}%`); }
  if (q.dateRange) query = query.gte('order_received_at', q.dateRange.from.toISOString()).lt('order_received_at', q.dateRange.to.toISOString());
  const from = (q.page - 1) * q.size;
  query = query.order(q.sort, { ascending: q.dir === 'asc', nullsFirst: false }).order('id').range(from, from + q.size - 1);
  const { data, count, error } = await query;
  if (error) return { rows: [], total: 0, error: true };
  return { rows: (data ?? []) as unknown as OrderRow[], total: count ?? 0, error: false };
}

export interface QueueCounts { total_unique: number; new_orders: number; new_registered: number; pending_preparation: number; preparing: number; ready_for_collection: number;
  delayed: number; pending_delivery_confirmation: number; pending_payment: number; both_checks_pending: number; collection_overdue: number; collection_approaching: number; long_wait: number;
  sla_breached: number; sla_approaching: number; sla_within: number; sla_unavailable: number }

export async function getQueueCounts(db: SupabaseClient<Database>): Promise<QueueCounts | null> {
  const { data, error } = await db.from('pending_queue_counts_api').select('*').maybeSingle();
  if (error || !data) return null;
  return data as unknown as QueueCounts;
}
