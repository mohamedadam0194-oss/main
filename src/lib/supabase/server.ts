import 'server-only';
import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { publicEnv } from './env';
import type { Database } from '@/types/database';

/** Per-request client acting as the signed-in user (anon key + session cookie). Subject to RLS/grants. */
export async function createClient() {
  const store = await cookies(); // first: opts the caller into request-time rendering before any env is read
  await connection(); // the auth client reads the clock while it starts up, so it must only be built for a real request, never during a prerender or prefetch pass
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
