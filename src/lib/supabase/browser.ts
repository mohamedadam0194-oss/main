import { createBrowserClient } from '@supabase/ssr';
import { publicEnv } from './env';
import type { Database } from '@/types/database';

export function createClient() {
  const { url, anonKey } = publicEnv();
  return createBrowserClient<Database>(url, anonKey);
}
