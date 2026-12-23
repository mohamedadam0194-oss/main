import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('next/link', () => ({ default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a> }));
vi.mock('server-only', () => ({}));
import { FlowBand } from '@/components/dashboard/flow-band';
import { WorkList } from '@/components/dashboard/work-list';
import { FilterBar } from '@/components/dashboard/filter-bar';
import { SAMPLE_WORK, sampleOverview } from '@/components/dev/sample-overview';
import { buildOps, buildCards } from '@/lib/dashboard/build';
import { parseKpiQuery } from '@/lib/kpi/filters';
import { DashboardView } from '@/components/dashboard/dashboard-view';
import { dashboardHref } from '@/lib/dashboard/links';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
describe('flow band', () => {
  it('shows the same counts as the operational list, each linking to its orders, and N/A when unknown', () => {
    const d = sampleOverview(); const h = html(<FlowBand ops={d.ops} cards={d.cards} raw={d.raw} />);
    expect(h).toContain('>9<'); expect(h).toContain('>7<'); expect(h).toContain('>22<'); expect(h).toContain('>4<'); expect(h).toContain('>68<');
    expect(h).toContain('segment=in_warehouse'); expect(h).toContain('segment=delivered_awaiting_payment');
    const none = html(<FlowBand ops={buildOps(null)} cards={buildCards(null, null)} raw={{}} />);
    expect(none).toContain('N/A'); expect(none).not.toMatch(/>0</);
  });
});
describe('work list', () => {
  it('rows open the order sheet through ?peek=, keep the filters, and show one next step', () => {
    const raw = { range: 'this_week' }; const h = html(<WorkList list={SAMPLE_WORK} raw={raw} />);
    expect(h).toContain('range=this_week'); expect(h).toContain('peek=1'); expect(h).toContain('Record customer handover');
    expect(dashboardHref(raw, { peek: 'x' })).toContain('peek=x'); expect(dashboardHref({ ...raw, peek: 'x' })).not.toContain('peek');   // the sheet never leaks into filter links
  });
  it('error and empty states are honest', () => {
    expect(html(<WorkList list={{ items: [], title: 'Needs attention', error: true }} raw={{}} />)).toMatch(/could not be loaded/);
    expect(html(<WorkList list={{ items: [], title: 'Needs attention', error: false }} raw={{}} />)).toMatch(/Nothing is waiting/);
  });
});
describe('filters live in the URL', () => {
  it('the period select submits a GET form to the page itself', () => {
    const q = parseKpiQuery({ range: 'this_week' }, new Date('2026-03-18T10:00:00Z')); const h = html(<FilterBar action="/dashboard" query={q} raw={{ range: 'this_week' }} grain="day" repOptions={[]} deptOptions={[]} />);
    expect(h).toContain('method="get"'); expect(h).toContain('action="/dashboard"'); expect(h).toContain('name="range"');
  });
});
describe('overview', () => {
  it('keeps all 12 figures, three tabs and a headline row', () => {
    const h = html(<DashboardView d={sampleOverview()} />);
    expect((h.match(/<article[^>]*aria-label=/g) ?? []).length).toBe(12); expect(h).toContain('data-testid="headline"');
    for (const t of ['Delivery', 'Sales', 'Finance']) expect(h).toContain(`>${t}</button>`);
  });
});
