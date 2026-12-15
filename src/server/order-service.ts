import 'server-only';
import { localInputToIso } from '@/lib/date-presets';
import { parseAdditionalInfo, type OrderFormInput } from '@/lib/order-input';

export interface DuplicateInfo { kind: 'confirmed' | 'suspected'; matches: { order_id: string; order_number: string }[]; visible: number; total: number }
export type CreateOutcome =
  | { kind: 'created'; orderId: string; orderNumber: string; replayed: boolean }
  | { kind: 'duplicate'; info: DuplicateInfo }
  | { kind: 'error'; message: string };

interface Rpc { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }> }

/** Only our own validation messages ("validation: …") are shown; anything else becomes a generic message (no DB internals leak). */
export function friendlyError(e: { code?: string; message: string }): string {
  if (e.code === 'SO004' && /^validation: /.test(e.message)) return e.message.replace(/^validation: /, '');
  const m: Record<string, string> = {
    SO003: 'You are not allowed to do this for this order.', SO002: 'Someone else changed this order. Reload to see the latest version.',
    SO005: 'This submission was already used. Reload the page and try again.', SO001: 'This order cannot be changed in its current state.',
  };
  return m[e.code ?? ''] ?? 'The change could not be saved. Nothing was modified.';
}

export async function createOrder(rpc: Rpc, actorId: string, key: string, v: OrderFormInput): Promise<CreateOutcome> {
  const info = v.additionalInfo ? parseAdditionalInfo(v.additionalInfo) : { ok: true as const, value: {} };
  if (!info.ok) return { kind: 'error', message: info.error };
  const { data, error } = await rpc.rpc('create_order', {
    p_actor: actorId, p_idempotency_key: key, p_rep: v.repId, p_customer_name: v.customerName, p_customer_phone: v.customerPhone,
    p_received_at: localInputToIso(v.receivedAt), p_description: v.description,
    p_expected_collection_at: v.expectedCollectionAt ? localInputToIso(v.expectedCollectionAt) : null,
    p_notes: v.notes || null, p_additional_info: info.value, p_amount: v.amount ? Number(v.amount) : null, p_order_type: v.orderType || null,
    p_register: v.register, p_override_duplicate: v.overrideDuplicate, p_override_reason: v.overrideReason || null,
  });
  if (error) return { kind: 'error', message: friendlyError(error) };
  const r = data as { created: boolean; order_id?: string; order_number?: string; replayed?: boolean; duplicate?: 'confirmed' | 'suspected'; matches?: DuplicateInfo['matches']; visible_matches?: number; total_matches?: number };
  if (r.created && r.order_id) return { kind: 'created', orderId: r.order_id, orderNumber: r.order_number ?? '', replayed: Boolean(r.replayed) };
  if (r.duplicate) return { kind: 'duplicate', info: { kind: r.duplicate, matches: r.matches ?? [], visible: r.visible_matches ?? 0, total: r.total_matches ?? 0 } };
  return { kind: 'error', message: 'The order could not be created.' };
}
