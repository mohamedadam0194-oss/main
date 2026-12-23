import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
vi.mock('next/link', () => ({ default: ({ href, children, ...r }: { href: string; children: React.ReactNode }) => <a href={href} {...(r as object)}>{children}</a> }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({}) }));
vi.mock('@/server/session', () => ({ getSessionProfile: async () => null }));
vi.mock('@/server/analytics', () => ({}));
import { TABS, parseTab, AnalyticsTabs } from '@/components/analytics/analytics-page';

describe('analytics tabs live in the URL', () => {
  it('eight tabs; an unknown or missing tab opens Overview', () => {
    expect(TABS.map((t) => t.key)).toEqual(['overview', 'sales', 'warehouse', 'delivery', 'efficiency', 'bottlenecks', 'finance', 'sla']);
    expect(parseTab(undefined)).toBe('overview'); expect(parseTab('nope')).toBe('overview'); expect(parseTab(['finance', 'sales'])).toBe('finance');
  });
  it('tab links keep the period and filters and change only the tab', () => {
    const h = renderToStaticMarkup(<AnalyticsTabs raw={{ range: 'this_month', compare: 'previous', tab: 'sales' }} tab="sales" />);
    expect(h).toContain('href="/analytics?range=this_month&amp;compare=previous&amp;tab=finance"'); expect(h).toContain('href="/analytics?range=this_month&amp;compare=previous"'); expect((h.match(/aria-current="page"/g) ?? []).length).toBe(1);
  });
  it('only the open tab reads data: each loader is called from its own branch, none from the page body', () => {
    const src = readFileSync('src/components/analytics/analytics-page.tsx', 'utf8');
    const content = src.slice(src.indexOf('async function Content'), src.indexOf('async function gridParams'));
    expect(content).toContain("tab === 'overview' || tab === 'sales'"); for (const t of ['warehouse', 'delivery', 'efficiency', 'bottlenecks', 'finance']) expect(content).toContain(`tab === '${t}' && `);
    const page = readFileSync('src/app/(app)/analytics/page.tsx', 'utf8'); expect(page).toContain("tab === 'sla'"); expect(page).not.toMatch(/Warehouse|Delivery|Finance/);
  });
});
