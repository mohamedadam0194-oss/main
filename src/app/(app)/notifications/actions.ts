'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireSession } from '@/server/session';
import { adminRpc } from '@/lib/supabase/admin';

/** Marks the caller's own notifications read (all of them, or the ids given). The function only ever touches rows owned by the actor. */
export async function markNotificationsReadAction(ids?: string[]): Promise<{ ok: boolean }> {
  const me = await requireSession('/dashboard');
  const p = z.array(z.string().uuid()).max(100).optional().safeParse(ids);
  if (!p.success) return { ok: false };
  const { error } = await adminRpc().rpc('mark_notifications_read', { p_actor: me.id, p_ids: p.data && p.data.length > 0 ? p.data : null });
  if (error) return { ok: false };
  revalidatePath('/', 'layout');
  return { ok: true };
}
