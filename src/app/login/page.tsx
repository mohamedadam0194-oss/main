import { Suspense } from 'react';
import { LoginForm } from './login-form';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { LoginView } from './login-view';

async function Form({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const sp = await searchParams; // request-time: the configured/unconfigured notice must reflect runtime env, not build-time env
  return (
    <>
      {!isSupabaseConfigured() && (
        <p role="alert" className="rounded-control border border-wait-fill bg-wait-bg p-3 text-body text-wait-text">
          Authentication is not configured for this environment. An administrator must set the Supabase variables listed in .env.example.
        </p>
      )}
      <LoginForm next={sp.next ?? ''} />
    </>
  );
}

export default function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  return <LoginView><Suspense fallback={null}><Form searchParams={searchParams} /></Suspense></LoginView>;
}
