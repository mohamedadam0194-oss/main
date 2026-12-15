import { Suspense } from 'react';
import { requireSession } from '@/server/session';

// Cache Components: request-time data (cookies/session) must sit behind Suspense, so the static shell is prerendered
// and the verified-identity gate renders per request. Children are only rendered after the gate resolves.
async function Gate({ children }: { children: React.ReactNode }) {
  const me = await requireSession('/dashboard');
  return (
    <>
      <header className="flex items-center justify-between border-b p-3 text-sm">
        <span>{me.fullName} · {me.role.replace('_', ' ')}</span>
        <form action="/auth/signout" method="post"><button className="underline" type="submit">Sign out</button></form>
      </header>
      {children}
    </>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <Suspense fallback={<p className="p-6 text-sm">Loading…</p>}><Gate>{children}</Gate></Suspense>
    </div>
  );
}
