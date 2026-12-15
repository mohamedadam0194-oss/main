import 'server-only';
import { createClient as createSupabase } from '@supabase/supabase-js';
import type { Database } from '@/types/database';

/** Service-role client. Server-only (the 'server-only' import fails the build if a client component imports this). Never expose or log the key. */
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Service role is not configured (SUPABASE_SERVICE_ROLE_KEY).');
  return createSupabase<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
