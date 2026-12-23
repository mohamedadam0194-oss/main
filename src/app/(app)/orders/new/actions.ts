'use server';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { dispatchPush } from '@/server/push';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireSession } from '@/server/session';
import { adminRpc } from '@/lib/supabase/admin';
import { orderFormSchema, formToObject, fieldErrors, type FieldErrors } from '@/lib/order-input';
import { createOrder, type DuplicateInfo } from '@/server/order-service';

export interface FormState { message?: string; errors?: FieldErrors; duplicate?: DuplicateInfo; values?: Record<string, string> }

function echo(f: FormData): Record<string, string> {
  const o: Record<string, string> = {}; for (const [k, v] of f.entries()) if (typeof v === 'string') o[k] = v; return o;
}

export async function createOrderAction(_prev: FormState | undefined, form: FormData): Promise<FormState> {
  const me = await requireSession('/orders');                  // verified identity; role re-checked by the database function
  const values = echo(form);
  const key = z.string().min(8).max(100).safeParse(form.get('key'));
  if (!key.success) return { message: 'The form expired. Reload the page and try again.', values };
  const p = orderFormSchema.safeParse(formToObject(form));
  if (!p.success) return { errors: fieldErrors(p.error.issues), message: 'Please fix the highlighted fields.', values };
  const out = await createOrder(adminRpc(), me.id, `ui:${key.data}`, p.data);
  if (out.kind === 'error') return { message: out.message, values };
  if (out.kind === 'duplicate') return { duplicate: out.info, values };
  after(() => dispatchPush());
  revalidatePath('/orders'); revalidatePath('/pending');
  redirect(`/orders/${out.orderId}`);
}
