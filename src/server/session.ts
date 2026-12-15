import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { canAccess, type Role } from '@/lib/auth/routes';

export interface SessionProfile { id: string; fullName: string; role: Role }

/**
 * Authoritative identity check. Verifies the JWT with Supabase (getUser, not just the cookie),
 * then loads the profile through profiles_api (RLS/grants apply). Inactive or profile-less users get null.
 */
export const getSessionProfile = cache(async (): Promise<SessionProfile | null> => {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return null;
  const { data } = await supabase.from('profiles_api').select('id, full_name, role, active').eq('id', auth.user.id).maybeSingle();
  if (!data || !data.active || !data.id || !data.role || !data.full_name) return null;
  return { id: data.id, fullName: data.full_name, role: data.role as Role };
});

/** For pages, layouts and server actions: redirects to /login or /forbidden unless the path is allowed for the verified role. */
export async function requireSession(path: string): Promise<SessionProfile> {
  const me = await getSessionProfile();
  if (!me) redirect('/login');
  if (!canAccess(path, me.role)) redirect('/forbidden');
  return me;
}
