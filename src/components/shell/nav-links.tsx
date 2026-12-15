'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { PRIMARY_PAGES, ADMIN_PAGES, isActive } from '@/lib/nav';

export function NavLinks({ isAdmin, onNavigate }: { isAdmin: boolean; onNavigate?: () => void }) {
  const path = usePathname();
  const link = (href: string, label: string) => {
    const active = isActive(path, href);
    return (
      <li key={href}>
        <Link href={href} onClick={onNavigate} aria-current={active ? 'page' : undefined}
          className={`block rounded px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${active ? 'bg-blue-50 font-semibold text-blue-900' : 'text-gray-800 hover:bg-gray-100'}`}>
          {label}
        </Link>
      </li>
    );
  };
  return (
    <nav aria-label="Main">
      <ul className="space-y-1">{PRIMARY_PAGES.map((p) => link(p.href, p.label))}</ul>
      {isAdmin && (
        <>
          <p className="mt-6 px-3 text-xs font-semibold uppercase tracking-wide text-gray-500">Administration</p>
          <ul className="mt-1 space-y-1">{ADMIN_PAGES.map((p) => link(p.href, p.label))}</ul>
        </>
      )}
    </nav>
  );
}
