import { Suspense } from 'react';
import Link from 'next/link';
import { NavLinks } from './nav-links';
import { MobileNav } from './mobile-nav';
import { CountedSidebarNav, CountedMobileNav } from './counted-nav';
import { UserMenu } from './user-menu';
import { EelafLogo, EelafMark } from '@/components/brand/eelaf-logo';
import { CommandMenu } from './command-menu';
import { NotificationSlot } from './notification-slot';
import { PRIMARY_PAGES, ADMIN_PAGES } from '@/lib/nav';
import { SyncProvider } from '@/components/realtime/sync-provider';
import type { SessionProfile } from '@/server/session';

const commandPages = (isAdmin: boolean) => [...PRIMARY_PAGES, ...(isAdmin ? ADMIN_PAGES : [])].map((p) => ({ id: p.href, label: p.label, href: p.href }));

/** Presentational frame: the real shell and the development-only sample screens fill the same slots, so what is reviewed is what ships. */
export function AppShellFrame({ sidebarNav, mobileNav, status, user, search, children }: { search?: React.ReactNode; sidebarNav: React.ReactNode; mobileNav: React.ReactNode; status: React.ReactNode; user: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-canvas text-ink">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-control focus:bg-surface focus:px-3 focus:py-2">Skip to content</a>
      <aside className="fixed inset-y-0 start-0 z-20 hidden w-14 flex-col overflow-y-auto border-e border-line bg-surface px-2 py-3 min-[720px]:flex min-[1100px]:w-56 min-[1100px]:px-3">
        <Link href="/dashboard" className="mb-5 flex h-10 items-center justify-center gap-2.5 rounded-control min-[1100px]:justify-start min-[1100px]:ps-2" aria-label="Sales Operations, overview">
          <EelafMark size={32} className="min-[1100px]:hidden" /><EelafLogo height={32} className="hidden min-[1100px]:block" label="EELAF Sales Operations" />
        </Link>
        {sidebarNav}
      </aside>
      <div className="min-[720px]:ps-14 min-[1100px]:ps-56">
        <header className="sticky top-0 z-10 flex h-14 items-center gap-3 border-b border-line bg-surface/95 px-4 min-[720px]:px-6">
          <Link href="/dashboard" className="flex items-center gap-2 min-[720px]:hidden" aria-label="Sales Operations, overview"><EelafLogo height={28} label="EELAF" /><span className="text-section text-muted">Sales Operations</span></Link>
          <span className="ms-auto flex items-center gap-3">{search}{status}{user}</span>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto min-w-0 max-w-[1400px] px-4 pb-24 pt-6 outline-none min-[720px]:px-6 min-[720px]:pb-10 min-[720px]:pt-8">{children}</main>
      </div>
      {mobileNav}
    </div>
  );
}

export function AppShell({ me, children }: { me: SessionProfile; children: React.ReactNode }) {
  const isAdmin = me.role === 'administrator';
  return (
    <AppShellFrame
      sidebarNav={<Suspense fallback={<NavLinks isAdmin={isAdmin} />}><CountedSidebarNav isAdmin={isAdmin} /></Suspense>}
      mobileNav={<Suspense fallback={<MobileNav isAdmin={isAdmin} />}><CountedMobileNav isAdmin={isAdmin} /></Suspense>}
      search={<CommandMenu pages={commandPages(isAdmin)} />} status={<><SyncProvider /><Suspense fallback={null}><NotificationSlot /></Suspense></>} user={<UserMenu name={me.fullName} role={me.role} />}>
      {children}
    </AppShellFrame>
  );
}
