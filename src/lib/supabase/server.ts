import 'server-only';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { publicEnv } from './env';
import type { Database } from '@/types/database';

/** Per-request client acting as the signed-in user (anon key + session cookie). Subject to RLS/grants. */
export async function createClient() {
  const store = await cookies(); // first: opts the caller into request-time rendering before any env is read
  const { url, anonKey } = publicEnv();
  return createServerClient<Database>(url, anonKey, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try { list.forEach(({ name, value, options }) => store.set(name, value, options)); } catch { /* called from a Server Component: the proxy refreshes cookies */ }
      },
    },
  });
}
