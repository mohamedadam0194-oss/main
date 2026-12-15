import { Suspense } from 'react';
import { LoginForm } from './login-form';
import { isSupabaseConfigured } from '@/lib/supabase/env';

async function Form({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const sp = await searchParams; // request-time: the configured/unconfigured notice must reflect runtime env, not build-time env
  return (
    <>
      {!isSupabaseConfigured() && (
        <p role="alert" className="rounded border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900">
          Authentication is not configured for this environment. An administrator must set the Supabase variables listed in .env.example.
        </p>
      )}
      <LoginForm next={sp.next ?? ''} />
    </>
  );
}

export default function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-4 p-6">
      <h1 className="text-xl font-semibold">Sales Operations</h1>
      <Suspense fallback={null}><Form searchParams={searchParams} /></Suspense>
    </main>
  );
}
