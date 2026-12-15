'use server';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireSession } from '@/server/session';
import { createClient } from '@/lib/supabase/server';
import { adminRpc } from '@/lib/supabase/admin';
import { orderFormSchema, formToObject, fieldErrors, parseAdditionalInfo } from '@/lib/order-input';
import { friendlyError } from '@/server/order-service';
import { localInputToIso } from '@/lib/date-presets';
import type { FormState } from '../../new/actions';

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export async function updateOrderAction(_prev: FormState | undefined, form: FormData): Promise<FormState> {
  const me = await requireSession('/orders');
  const values: Record<string, string> = {}; for (const [k, v] of form.entries()) if (typeof v === 'string') values[k] = v;
  const ids = z.object({ orderId: z.string().uuid(), version: z.coerce.number().int().positive() }).safeParse({ orderId: form.get('orderId'), version: form.get('version') });
  if (!ids.success) return { message: 'The form expired. Reload the page and try again.', values };
  const p = orderFormSchema.safeParse(formToObject(form));
  if (!p.success) return { errors: fieldErrors(p.error.issues), message: 'Please fix the highlighted fields.', values };
  const v = p.data;
  const db = await createClient();
  const cur = await db.from('orders_api').select('*').eq('id', ids.data.orderId).maybeSingle();
  if (cur.error || !cur.data) return { message: 'This order could not be loaded.', values };
  const o = cur.data;
  const info = v.additionalInfo ? parseAdditionalInfo(v.additionalInfo) : { ok: true as const, value: {} };
  if (!info.ok) return { message: info.error, values };
  // send only what actually differs from the stored row
  const want: Record<string, unknown> = {
    customer_name: v.customerName, customer_phone: v.customerPhone, order_description: v.description, order_received_at: localInputToIso(v.receivedAt),
    expected_collection_at: v.expectedCollectionAt ? localInputToIso(v.expectedCollectionAt) : null, notes: v.notes || null, additional_info: info.value,
    order_amount: v.amount ? Number(v.amount) : null, order_type: v.orderType || null, sales_representative_id: v.repId,
  };
  const changes: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(want)) {
    const stored = (o as Record<string, unknown>)[k];
    const eq = k.endsWith('_at') ? (val ? new Date(val as string).getTime() === new Date(stored as string).getTime() : stored == null)
      : k === 'order_amount' ? (val === null ? stored == null : Number(stored) === val) : same(val, stored ?? (k === 'additional_info' ? {} : null));
    if (!eq && !(k === 'customer_phone' && stored == null)) changes[k] = val;   // masked (null) phone is never "changed" by a role that cannot see it
  }
  if (Object.keys(changes).length === 0) redirect(`/orders/${ids.data.orderId}`);
  const reason = String(form.get('reason') ?? '').trim() || null;
  const { data, error } = await adminRpc().rpc('update_order', {
    p_order: ids.data.orderId, p_actor: me.id, p_expected_version: ids.data.version, p_changes: changes, p_reason: reason,
    p_override_duplicate: v.overrideDuplicate, p_override_reason: v.overrideReason || null,
  });
  if (error) return { message: friendlyError(error), values };
  const r = data as { changed: boolean; duplicate?: 'suspected'; total_matches?: number };
  if (r.duplicate) return { duplicate: { kind: 'suspected', matches: [], visible: 0, total: r.total_matches ?? 1 }, values };
  revalidatePath(`/orders/${ids.data.orderId}`); revalidatePath('/orders');
  redirect(`/orders/${ids.data.orderId}`);
}
