import { AppShellFrame } from '@/components/shell/app-shell';
import { NavLinks } from '@/components/shell/nav-links';
import { MobileNav } from '@/components/shell/mobile-nav';
import { CommandMenu } from '@/components/shell/command-menu';
import { PRIMARY_PAGES } from '@/lib/nav';
import { UserMenu } from '@/components/shell/user-menu';

const COUNTS = { pending: 18, delivered: 4 };

/** The real shell with fixed sample navigation counts and no live connection. */
export function ShellScreen({ children, role = 'administrator' }: { children: React.ReactNode; role?: 'administrator' | 'warehouse' }) {
  const isAdmin = role === 'administrator';
  return (
    <AppShellFrame search={<CommandMenu pages={PRIMARY_PAGES.map((p) => ({ id: p.href, label: p.label, href: p.href }))} />} sidebarNav={<NavLinks isAdmin={isAdmin} counts={COUNTS} />} mobileNav={<MobileNav isAdmin={isAdmin} counts={COUNTS} />}
      status={<span role="status" className="inline-flex items-center gap-1.5 text-note text-muted"><span aria-hidden className="size-2 rounded-full bg-done-fill" /><span className="sr-only md:not-sr-only">Live</span></span>}
      user={<UserMenu name="Mona Hassan" role={role} />}>
      {children}
    </AppShellFrame>
  );
}
