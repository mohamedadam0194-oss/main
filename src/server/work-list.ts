import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/types/database';
import { availableActions, type OrderState } from '@/domain/available-commands';
import type { Role } from '@/lib/auth/routes';

export interface WorkItem { id: string; number: string; customer: string; status: string; next: string | null; late: boolean; waitingSeconds: number | null; kind: 'open' | 'delivered' }
export interface WorkList { items: WorkItem[]; title: string; error: boolean }

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const toItem = (r: Row, role: Role, kind: WorkItem['kind']): WorkItem => ({
  id: str(r.id), number: str(r.order_number) || '—', customer: str(r.customer_name) || '—', status: str(r.order_status) || '—',
  next: availableActions(r as unknown as OrderState, role)[0]?.label ?? null, late: r.q_delayed === true || r.collection_overdue === true,
  waitingSeconds: typeof r.waiting_seconds === 'number' ? r.waiting_seconds : null, kind,
});

/** Orders that need someone's attention, in the order that matters to the signed-in role. Every row comes from the role-scoped views, so only orders the person may see appear. */
export async function loadWorkList(db: SupabaseClient<Database>, role: Role, limit = 8): Promise<WorkList> {
  const wantsDelivered = role === 'finance' || role === 'sales_operations' || role === 'administrator';
  const wantsOpen = role !== 'finance';
  const [open, delivered] = await Promise.all([
    wantsOpen ? db.from('pending_queue_api').select('*').order('delay_seconds', { ascending: false, nullsFirst: false }).order('waiting_seconds', { ascending: false, nullsFirst: false }).limit(limit) : null,
    wantsDelivered ? db.from('delivered_queue_api').select('*').eq('section_pending', true).limit(limit) : null,
  ]);
  if ((open && open.error) || (delivered && delivered.error)) return { items: [], title: 'Needs attention', error: true };
  const o = ((open?.data ?? []) as unknown as Row[]).map((r) => toItem(r, role, 'open'));
  const d = ((delivered?.data ?? []) as unknown as Row[]).map((r) => toItem(r, role, 'delivered'));
  const items = (role === 'finance' || role === 'sales_operations' ? [...d, ...o] : [...o, ...d]).slice(0, limit);
  return { items, title: role === 'finance' ? 'Waiting for payment' : 'Needs attention', error: false };
}
