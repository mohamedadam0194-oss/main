import { NavLinks } from './nav-links';
import { MobileNav } from './mobile-nav';
import { SyncProvider } from '@/components/realtime/sync-provider';
import type { SessionProfile } from '@/server/session';

export function AppShell({ me, children }: { me: SessionProfile; children: React.ReactNode }) {
  const isAdmin = me.role === 'administrator';
  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">Skip to content</a>
      <aside className="fixed inset-y-0 left-0 hidden w-64 overflow-y-auto border-r border-gray-200 bg-white p-4 lg:block">
        <p className="mb-6 px-3 text-base font-semibold">Sales Operations</p>
        <NavLinks isAdmin={isAdmin} />
      </aside>
      <div className="lg:pl-64">
        <header className="flex items-center justify-between gap-3 border-b border-gray-200 bg-white px-4 py-3">
          <MobileNav isAdmin={isAdmin} />
          <span className="ml-auto"><SyncProvider /></span>
          <span className="text-sm text-gray-700">{me.fullName} · <span className="capitalize">{me.role.replace('_', ' ')}</span></span>
          <form action="/auth/signout" method="post"><button type="submit" className="rounded border border-gray-400 px-3 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">Sign out</button></form>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto max-w-[1400px] p-4 lg:p-6">{children}</main>
      </div>
    </div>
  );
}
