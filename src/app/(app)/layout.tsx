import { Suspense } from 'react';
import { requireSession } from '@/server/session';
import { AppShell } from '@/components/shell/app-shell';
import { TableSkeleton } from '@/components/ui/states';

// Cache Components: request-time data (cookies/session) must sit behind Suspense, so the static shell is prerendered
// and the verified-identity gate renders per request. Children are only rendered after the gate resolves.
async function Gate({ children }: { children: React.ReactNode }) {
  const me = await requireSession('/dashboard');
  return <AppShell me={me}>{children}</AppShell>;
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={<div className="p-6"><TableSkeleton rows={3} /></div>}><Gate>{children}</Gate></Suspense>;
}
