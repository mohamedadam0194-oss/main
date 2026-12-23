import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('next/link', () => ({ default: ({ href, children, className, ...r }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className} {...(r as object)}>{children}</a> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: () => {} }) }));
vi.mock('server-only', () => ({}));
import { DataTable } from '@/components/table/data-table';
import { Toolbar } from '@/components/table/toolbar';
import { LinkTabs } from '@/components/ui/link-tabs';
import { PendingBoard } from '@/components/orders/pending-board';
import { parseListQuery, hrefWith } from '@/lib/list-query';
import { ORDER_COLUMNS } from '@/server/orders-list';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const cols = ORDER_COLUMNS; const rows = [{ id: 'a1', order_number: 'SO-1', customer_name: 'Ali', order_status: 'Preparing', updated_at: '2026-03-01T10:00:00Z' }];

describe('filters in the URL, shown as chips', () => {
  const params = { q: 'ali', status: 'Preparing', page: '3' }; const query = parseListQuery(params, cols, { defaultSort: 'updated_at' });
  it('every active filter is a chip whose link removes only that filter and returns to page 1', () => {
    const h = html(<Toolbar base="/orders" params={params} query={query} columns={cols} statusLabel="Order status" statusValues={['Preparing']} />);
    expect(h).toContain('Search: ali'); expect(h).toContain('Order status: Preparing');
    expect(h).toContain('href="/orders?status=Preparing&amp;page=1"');          // q removed, status kept
    expect(h).toContain('href="/orders?q=ali&amp;page=1"');                      // status removed, q kept
  });
  it('no filter, no chips; the tab choice survives an Apply through a hidden field', () => {
    const q0 = parseListQuery({}, cols, { defaultSort: 'updated_at' });
    const h = html(<Toolbar base="/pending" query={q0} columns={[]} keep={{ queue: 'ready', view: undefined }} />);
    expect(h).not.toContain('Active filters'); expect(h).toContain('name="queue" value="ready"'); expect(h).not.toContain('name="view"');
  });
  it('the order sheet never travels with sort, paging or filter links; chosen columns do', () => {
    expect(hrefWith('/orders', { q: 'a', peek: 'x', cols: ['order_number', 'customer_name'] }, { page: 2 })).toBe('/orders?q=a&cols=order_number&cols=customer_name&page=2');
    expect(hrefWith('/orders', { q: 'a' }, { peek: 'x' })).toBe('/orders?q=a&peek=x');
  });
});
describe('table and phone cards', () => {
  const query = parseListQuery({}, cols, { defaultSort: 'updated_at' });
  it('renders a table and the same rows as cards, each with a quick-view link that keeps the filters', () => {
    const h = html(<DataTable base="/orders" params={{ q: 'a' }} columns={cols} query={query} rows={rows} total={1} cells={{}} detailHref={(r) => `/orders/${r.id}`} />);
    expect(h).toContain('<table'); expect(h).toContain('min-[720px]:hidden');
    expect((h.match(/href="\/orders\?q=a&amp;peek=a1"/g) ?? []).length).toBe(2);
    expect(h).toContain('aria-label="Quick view of SO-1"');
  });
  it('cards leave out empty values instead of printing dashes', () => {
    const h = html(<DataTable base="/orders" params={{}} columns={cols} query={query} rows={rows} total={1} cells={{}} detailHref={() => '/x'} />);
    const cards = h.slice(h.indexOf('<ul class="space-y-2')); expect(cards).not.toContain('>—<');
  });
  it('the placeholder SLA column is gone from the orders list', () => { expect(cols.find((c) => c.key === 'sla_status')).toBeUndefined(); });
});
describe('tabs and board', () => {
  it('link tabs mark the open tab and show counts', () => {
    const h = html(<LinkTabs label="Queues" active="b" tabs={[{ key: 'a', label: 'A', href: '/a', count: 2 }, { key: 'b', label: 'B', href: '/b', count: 0 }]} />);
    expect(h).toContain('aria-current="page"'); expect((h.match(/aria-current="page"/g) ?? []).length).toBe(1); expect(h).toContain('>2<'); expect(h).toContain('>0<');
  });
  it('board puts each order in its stage column and says when some are not in a stage', () => {
    const h = html(<PendingBoard params={{}} detailHref={(r) => `/orders/${r.id}`} rows={[{ id: '1', order_number: 'SO-1', customer_name: 'A', q_ready: true }, { id: '2', order_number: 'SO-2', customer_name: 'B' }]} />);
    expect(h).toContain('Ready for Collection, 1 on this page'); expect(h).toContain('New Orders, 0 on this page'); expect(h).toContain('1 order(s) on this page are not in a stage column');
    expect(h).toContain('href="/pending?peek=1"');
  });
});
