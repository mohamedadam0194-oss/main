'use server';
import { z } from 'zod';
import { requireSession } from '@/server/session';
import { createAdminClient } from '@/lib/supabase/admin';

/** Remembers this phone for the signed-in person so push alerts can reach it. */
export async function registerDeviceAction(token: string): Promise<{ ok: boolean }> {
  const me = await requireSession('/dashboard');
  const p = z.string().min(20).max(4096).safeParse(token); if (!p.success) return { ok: false };
  const { error } = await createAdminClient().rpc('register_device_token' as never, { p_actor: me.id, p_token: p.data, p_platform: 'android' } as never);
  return { ok: !error };
}
