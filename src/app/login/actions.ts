'use server';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { safeNext } from '@/lib/auth/routes';

const schema = z.object({ email: z.string().trim().email().max(254), password: z.string().min(1).max(200) });

export async function signIn(_prev: { error?: string } | undefined, form: FormData): Promise<{ error?: string }> {
  const parsed = schema.safeParse({ email: form.get('email'), password: form.get('password') });
  if (!parsed.success) return { error: 'Enter a valid email and password.' };
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  // One generic message for every failure: no account enumeration.
  if (error) return { error: 'Sign-in failed. Check your email and password.' };
  redirect(safeNext(String(form.get('next') ?? '')));
}
