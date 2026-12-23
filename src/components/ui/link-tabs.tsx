import Link from 'next/link';

export interface LinkTab { key: string; label: string; href: string; count?: number | null; hint?: string }

/** Tabs that are links: the open tab lives in the URL, only that tab's data is fetched, and Back works. Scrolls sideways on a phone instead of wrapping. */
export function LinkTabs({ label, tabs, active }: { label: string; tabs: LinkTab[]; active: string }) {
  return (
    <nav aria-label={label} className="mb-4 overflow-x-auto border-b border-line">
      <ul className="flex min-w-max gap-1">
        {tabs.map((t) => {
          const on = t.key === active;
          return (
            <li key={t.key}>
              <Link prefetch={false} href={t.href} title={t.hint} aria-current={on ? 'page' : undefined} className={`-mb-px inline-flex min-h-11 items-center gap-2 border-b-2 px-4 text-body font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand ${on ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink'}`}>
                {t.label}{t.count != null && <span className="rounded-badge bg-sunken px-1.5 text-note tabular-nums text-ink">{t.count}</span>}
              </Link>
            </li>);
        })}
      </ul>
    </nav>
  );
}
