'use server';
import { after } from 'next/server';
import { dispatchPush } from '@/server/push';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireSession } from '@/server/session';
import { createAdminClient, adminRpc } from '@/lib/supabase/admin';
import { transitionOrder, TransitionError } from '@/server/transition-service';
import { COMMANDS, canRun } from '@/domain/transitions';
import { TIME_BEARING } from '@/domain/available-commands';
import { localInputToIso } from '@/lib/date-presets';

export type ActionState = { ok?: boolean; message?: string };

const commandForm = z.object({
  orderId: z.string().uuid(), command: z.enum(COMMANDS), key: z.string().min(8).max(100),
  version: z.coerce.number().int().positive(), reason: z.string().trim().max(2000).optional(),
  departmentId: z.string().uuid().optional(), effectiveAt: z.string().optional(),
  amount: z.string().trim().regex(/^\d{1,12}(\.\d{1,2})?$/, 'Amount must be a number with up to 2 decimals').optional(),
  method: z.string().trim().max(60).optional(), evidenceRef: z.string().trim().max(200).optional(),
});

/** The actor is the verified session user; role is re-checked here and again inside the database function. */
export async function runCommand(_prev: ActionState | undefined, form: FormData): Promise<ActionState> {
  const me = await requireSession('/orders');
  const p = commandForm.safeParse({ orderId: form.get('orderId'), command: form.get('command'), key: form.get('key'), version: form.get('version'), reason: form.get('reason') || undefined, departmentId: form.get('departmentId') || undefined, effectiveAt: form.get('effectiveAt') || undefined,
    amount: form.get('amount') || undefined, method: form.get('method') || undefined, evidenceRef: form.get('evidenceRef') || undefined });
  if (!p.success) return { message: p.error.issues.some((i) => i.path[0] === 'amount') ? 'Amount must be a number with up to 2 decimals (for example 1500 or 1500.50).' : 'The request was not valid. Reload the page and try again.' };
  if (!canRun(me.role, p.data.command)) return { message: 'Your role may not perform this action.' };
  let effectiveAt: string | undefined;
  if (p.data.effectiveAt) {
    if (!TIME_BEARING.includes(p.data.command)) return { message: 'This action is always recorded at the current time.' };
    const iso = localInputToIso(p.data.effectiveAt);
    if (!iso) return { message: 'The actual time is not a valid date and time.' };
    effectiveAt = iso;
  }
  if (p.data.command === 'reassign_department' && !p.data.departmentId) return { message: 'Choose the new department.' };
  try {
    const r = await transitionOrder(adminRpc(), me.id, { orderId: p.data.orderId, command: p.data.command, idempotencyKey: `ui:${p.data.key}`, expectedVersion: p.data.version, reason: p.data.reason, effectiveAt,
      payload: p.data.command === 'confirm_payment' ? { ...(p.data.amount ? { amount: Number(p.data.amount) } : {}), ...(p.data.method ? { method: p.data.method } : {}), ...(p.data.evidenceRef ? { evidence_ref: p.data.evidenceRef } : {}) }
        : p.data.departmentId ? { department_id: p.data.departmentId } : {} });
    after(() => dispatchPush());
    revalidatePath(`/orders/${p.data.orderId}`); revalidatePath('/orders'); revalidatePath('/pending'); revalidatePath('/delivered'); revalidatePath('/dashboard');
    return { ok: true, message: r.replayed ? 'Already applied.' : 'Done.' };
  } catch (e) {
    if (e instanceof TransitionError) {
      const msg: Record<string, string> = {
        stale_version: 'Someone else changed this order. Reload to see the latest state.', invalid_transition: 'This action is not possible in the order’s current state.',
        forbidden: 'You are not allowed to do this for this order.', validation: 'Please check the details (a reason may be required).', idempotency_conflict: 'This request was already used. Reload and try again.',
      };
      return { message: msg[e.kind] ?? 'The change could not be saved. Nothing was modified.' };
    }
    return { message: 'The change could not be saved. Nothing was modified.' };
  }
}

const noteForm = z.object({ orderId: z.string().uuid(), body: z.string().trim().min(1).max(4000), visibility: z.enum(['internal', 'warehouse', 'finance', 'sales']), key: z.string().min(8).max(100) });

export async function addNote(_prev: ActionState | undefined, form: FormData): Promise<ActionState> {
  const me = await requireSession('/orders');
  const p = noteForm.safeParse({ orderId: form.get('orderId'), body: form.get('body'), visibility: form.get('visibility'), key: form.get('key') });
  if (!p.success) return { message: 'Write a note (up to 4000 characters).' };
  const { error } = await createAdminClient().rpc('add_operational_note', { p_order: p.data.orderId, p_actor: me.id, p_body: p.data.body, p_visibility: p.data.visibility, p_idempotency_key: p.data.key });
  if (error) return { message: error.code === 'SO003' ? 'You may not add this kind of note.' : 'The note could not be saved.' };
  revalidatePath(`/orders/${p.data.orderId}`);
  return { ok: true, message: 'Note added.' };
}
