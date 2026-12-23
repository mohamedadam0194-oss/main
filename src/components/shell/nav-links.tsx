'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutDashboard, ClipboardList, PackageCheck, Clock3, ChartColumn, FileClock, Users, Settings, Ellipsis, type LucideIcon } from 'lucide-react';
import { PRIMARY_PAGES, ADMIN_PAGES, BAR_PAGES, isActive } from '@/lib/nav';

export type NavCounts = { pending: number | null; delivered: number | null };
const ICONS: Record<string, LucideIcon> = {
  '/dashboard': LayoutDashboard, '/orders': ClipboardList, '/delivered': PackageCheck, '/pending': Clock3, '/analytics': ChartColumn, '/reports': FileClock, '/admin/users': Users, '/admin/settings': Settings,
};
const countFor = (href: string, c?: NavCounts) => (href === '/pending' ? c?.pending : href === '/delivered' ? c?.delivered : null) ?? null;

type Page = { href: string; label: string; short: string };

function Item({ page, active, counts, onNavigate, variant }: { page: Page; active: boolean; counts?: NavCounts; onNavigate?: () => void; variant: 'side' | 'bar' | 'sheet' }) {
  const Icon = ICONS[page.href]; const n = countFor(page.href, counts);
  const base = 'relative flex items-center gap-3 rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';
  const tone = active ? 'bg-brand-soft font-semibold text-brand' : 'text-ink hover:bg-sunken';
  const size = variant === 'bar' ? 'min-h-14 flex-1 flex-col justify-center gap-0.5 px-1 text-note' : variant === 'sheet' ? 'min-h-12 px-3' : 'min-h-10 justify-center px-3 min-[1100px]:justify-start';
  return (
    <Link href={page.href} onClick={onNavigate} aria-current={active ? 'page' : undefined} title={page.label} className={`${base} ${tone} ${size}`}>
      <span className="relative shrink-0"><Icon size={20} aria-hidden />{n ? <span aria-hidden className="absolute -end-1.5 -top-1.5 size-2 rounded-full bg-brand min-[1100px]:hidden" /> : null}</span>
      <span className="sr-only">{page.label}</span>
      <span aria-hidden className={variant === 'side' ? 'hidden min-[1100px]:inline' : ''}>{page.short}</span>
      {n ? <span className={`rounded-badge bg-sunken px-1.5 text-note font-medium text-ink ${variant === 'side' ? 'ms-auto hidden min-[1100px]:inline' : variant === 'bar' ? 'absolute end-2 top-1' : 'ms-auto'}`}><span className="sr-only">{`, ${n} open`}</span><span aria-hidden>{n > 999 ? '999+' : n}</span></span> : null}
    </Link>
  );
}

/** Sidebar (icons only below 1100px) and the "More" sheet list. */
export function NavLinks({ isAdmin, counts, onNavigate, variant = 'side' }: { isAdmin: boolean; counts?: NavCounts; onNavigate?: () => void; variant?: 'side' | 'sheet' }) {
  const path = usePathname();
  const pages = variant === 'sheet' ? PRIMARY_PAGES.filter((p) => !(BAR_PAGES as readonly string[]).includes(p.href)) : PRIMARY_PAGES;
  return (
    <nav aria-label={variant === 'sheet' ? 'More' : 'Main'}>
      <ul className="space-y-1">{pages.map((p) => <li key={p.href}><Item page={p} active={isActive(path, p.href)} counts={counts} onNavigate={onNavigate} variant={variant} /></li>)}</ul>
      {isAdmin && (
        <>
          <p className="mt-6 px-3 text-note font-medium text-muted min-[1100px]:block max-[1099px]:sr-only">Administration</p>
          <ul className="mt-1 space-y-1">{ADMIN_PAGES.map((p) => <li key={p.href}><Item page={p} active={isActive(path, p.href)} counts={counts} onNavigate={onNavigate} variant={variant} /></li>)}</ul>
        </>
      )}
    </nav>
  );
}

/** Bottom bar on phones: Overview, Orders, Pending, Delivered and More. */
export function BottomBar({ counts, onMore, moreActive }: { counts?: NavCounts; onMore: () => void; moreActive: boolean }) {
  const path = usePathname();
  const pages = BAR_PAGES.map((h) => PRIMARY_PAGES.find((p) => p.href === h)!);
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface px-2 pb-[env(safe-area-inset-bottom)] min-[720px]:hidden">
      {pages.map((p) => <Item key={p.href} page={p} active={isActive(path, p.href)} counts={counts} variant="bar" />)}
      <button type="button" onClick={onMore} aria-haspopup="dialog" className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-control px-1 text-note focus-visible:outline-2 focus-visible:outline-brand ${moreActive ? 'text-brand' : 'text-ink'}`}>
        <Ellipsis size={20} aria-hidden /><span>More</span>
      </button>
    </nav>
  );
}
