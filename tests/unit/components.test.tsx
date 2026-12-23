import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

let pathname = '/orders/123';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('next/link', () => ({ default: ({ href, children, ...r }: { href: string; children: React.ReactNode }) => <a href={href} {...r}>{children}</a> }));

import { NavLinks } from '@/components/shell/nav-links';
import { StatusBadge } from '@/components/ui/status-badge';
import { EmptyState, ErrorState, PendingModule } from '@/components/ui/states';
import { DataTable } from '@/components/table/data-table';
import { Toolbar } from '@/components/table/toolbar';
import { parseListQuery } from '@/lib/list-query';
import { columnsFor } from '@/server/orders-list';
import { OrderForm } from '@/components/orders/order-form';
import { ActionButton } from '@/components/orders/action-button';

vi.mock('server-only', () => ({}));

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe('navigation', () => {
  it('renders the six primary pages in order, marks the parent of a nested route as current', () => {
    const h = html(<NavLinks isAdmin={false} />);
    // Accessible name = the full page name (screen-reader-only text); the visible label is the short one.
    const names = [...h.matchAll(/<a [^>]*>.*?<span class="sr-only">([^<]+)<\/span>/g)].map((m) => m[1]);
    expect(names).toEqual(['Overview Dashboard', 'Add &amp; Manage Orders', 'Delivered Orders', 'Pending Orders', 'Full Analytics &amp; Business Intelligence', 'Reports &amp; Complete History']);
    const visible = [...h.matchAll(/<span aria-hidden="true" class="[^"]*">([^<]+)<\/span>/g)].map((m) => m[1]);
    expect(visible).toEqual(['Overview', 'Orders', 'Delivered', 'Pending', 'Analytics', 'Reports']);
    expect(h.match(/aria-current="page"/g)).toHaveLength(1);
    expect(h).toMatch(/href="\/orders"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/orders"/);
    expect(h).not.toContain('/admin/');
  });
  it('administration links appear only for administrators', () => {
    pathname = '/admin/users';
    const h = html(<NavLinks isAdmin />);
    expect(h).toContain('href="/admin/users"'); expect(h).toContain('href="/admin/settings"');
  });
});

describe('status badge', () => {
  it('always carries a text label, not colour alone', () => {
    for (const s of ['Completed', 'Pending Confirmation', 'Preparing', 'Cancelled']) expect(html(<StatusBadge status={s} />)).toContain(s);
    expect(html(<StatusBadge status="Preparing" overdue />)).toMatch(/overdue/);
    // Tones are design tokens now: green = done, gray = void (cancelled / inactive).
    expect(html(<StatusBadge status="Completed" />)).toContain('bg-done-bg'); expect(html(<StatusBadge status="Cancelled" />)).toContain('bg-void-bg'); expect(html(<StatusBadge status="Preparing" overdue />)).toContain('bg-late-bg');
  });
});

describe('states', () => {
  it('empty / error / pending have proper roles; error offers retry and hides internals', () => {
    expect(html(<EmptyState title="Nothing" />)).toContain('role="status"');
    const e = html(<ErrorState retryHref="/orders?q=a" />);
    expect(e).toContain('role="alert"'); expect(e).toContain('href="/orders?q=a"'); expect(e).toContain('Retry');
    expect(html(<PendingModule part="Part 99">x</PendingModule>)).toContain('Not built yet');
  });
});

describe('table and toolbar', () => {
  const cols = columnsFor('sales_operations');
  const params = { q: 'ali', range: 'today', page: '2', size: '10' };
  const query = parseListQuery(params, cols, { defaultSort: 'updated_at' });
  const rows = [{ id: 'a1', order_number: 'SO-1', customer_name: 'Ali', updated_at: '2026-12-15T10:00:00Z' }];
  it('sort and pagination links keep the active filters; sorted column exposes aria-sort', () => {
    const h = html(<DataTable base="/orders" params={params} columns={cols} query={query} rows={rows} total={45} cells={{}} detailHref={(r) => `/orders/${r.id}`} />);
    expect(h).toContain('aria-sort="descending"');
    expect(h).toMatch(/href="\/orders\?q=ali&amp;range=today&amp;page=1&amp;size=10"/);   // Previous
    expect(h).toMatch(/href="\/orders\?q=ali&amp;range=today&amp;page=3&amp;size=10"/);   // Next
    expect(h).toContain('Page 2 of 5'); expect(h).toContain('Showing 11–20 of 45');
    expect(h).toContain('href="/orders/a1"');
  });
  it('first page has no active Previous link', () => {
    const q1 = parseListQuery({}, cols, { defaultSort: 'updated_at' });
    const h = html(<DataTable base="/orders" params={{}} columns={cols} query={q1} rows={rows} total={1} cells={{}} detailHref={() => '/x'} />);
    expect(h).toMatch(/aria-disabled="true">Previous/);
  });
  it('toolbar offers all eight date presets and every visible column toggle', () => {
    const h = html(<Toolbar base="/orders" query={query} columns={cols} statusLabel="Order status" statusValues={['New']} />);
    for (const l of ['Today', 'Yesterday', 'This Week', 'Last Week', 'This Month', 'Last Month', 'This Year', 'Custom Date Range']) expect(h).toContain(`>${l}<`);
    expect(h.match(/name="cols"/g)).toHaveLength(cols.length);
    expect(h).toContain('type="search"');
  });
  it('field-masked columns are not offered to roles that cannot see them', () => {
    expect(columnsFor('finance').map((c) => c.key)).not.toContain('customer_phone');
    expect(columnsFor('warehouse').map((c) => c.key)).not.toContain('order_amount');
    expect(columnsFor('administrator').map((c) => c.key)).toContain('order_amount');
  });
});

describe('order form', () => {
  const props = { action: async () => ({}), reps: [{ id: 'r1', name: 'Rep One' }], defaults: { receivedAt: '2026-06-01T09:00' }, hidden: {}, cancelHref: '/orders',
    protectedStatuses: { order: 'New', warehouse: null, delivery: 'Not Delivered', confirmation: 'Pending Confirmation', payment: 'Pending', department: null } };
  it('marks required fields, shows protected statuses as read-only text (no inputs for them)', () => {
    const h = html(<OrderForm mode="create" canRegister {...props} />);
    for (const n of ['repId', 'customerName', 'customerPhone', 'receivedAt', 'description']) expect(h).toMatch(new RegExp(`name="${n}"[^>]*required|required[^>]*name="${n}"`));
    expect(h).toContain('Protected statuses'); expect(h).toContain('Pending Confirmation'); expect(h).toContain('Assigned when the warehouse receives the order');
    for (const n of ['order_status', 'warehouse_status', 'delivery_status', 'payment_status', 'orderStatus', 'paymentStatus']) expect(h).not.toContain(`name="${n}"`);
    expect(h).toContain('name="key"'); expect(h).not.toContain('Possible duplicate');
  });
  it('the Register-now option exists only for roles that may register', () => {
    expect(html(<OrderForm mode="create" canRegister {...props} />)).toContain('name="register"');
    expect(html(<OrderForm mode="create" canRegister={false} {...props} />)).not.toContain('name="register"');
  });
  it('edit mode asks for a reason and carries the version', () => {
    const h = html(<OrderForm mode="edit" canRegister={false} {...props} hidden={{ orderId: 'o1', version: '3' }} />);
    expect(h).toContain('Reason for change'); expect(h).toContain('name="version" value="3"'); expect(h).toContain('Save changes');
  });
});

describe('action dialog', () => {
  const base = { action: async () => ({}), label: 'Start preparation', fields: { orderId: 'o1', command: 'start_preparation', version: '2' }, reasonRequired: false, destructive: false };
  it('is a labelled modal dialog with hidden ids, an idempotency key slot and Cancel/Confirm', () => {
    const h = html(<ActionButton {...base} />);
    expect(h).toContain('<dialog'); expect(h).toMatch(/aria-labelledby="[^"]+-t"/); expect(h).toContain('name="orderId" value="o1"'); expect(h).toContain('name="version" value="2"'); expect(h).toContain('name="key"');
    expect(h).toContain('Cancel'); expect(h).toContain('Confirm'); expect(h).not.toContain('name="reason"'); expect(h).not.toContain('name="effectiveAt"');
  });
  it('shows the actual-time field only for time-bearing actions, a department chooser only for reassignment, and a labelled required reason', () => {
    expect(html(<ActionButton {...base} allowActualTime />)).toContain('name="effectiveAt"');
    const d = html(<ActionButton {...base} departments={[{ id: 'd1', name: 'Finance' }]} />); expect(d).toContain('name="departmentId"'); expect(d).toContain('Finance');
    const r = html(<ActionButton {...base} reasonRequired reasonLabel="Delay reason" />); expect(r).toContain('Delay reason'); expect(r).toMatch(/name="reason"[^>]*required|required[^>]*name="reason"/);
  });
  it('destructive actions are visually and textually distinct', () => { expect(html(<ActionButton {...base} destructive />)).toContain('may reopen the order'); });
});

describe('page 3 controls', () => {
  const base = { action: async () => ({}), label: 'Verify delivery', fields: { orderId: 'o1', command: 'verify_delivery', version: '2' }, reasonRequired: false, destructive: false };
  it('verification is an UNCHECKED checkbox that is labelled and opens a confirmation dialog', () => {
    const h = html(<ActionButton {...base} checkbox />);
    expect(h).toMatch(/<input[^>]*type="checkbox"/); expect(h).not.toMatch(/<input[^>]*checked=""/); expect(h).toContain('Verify delivery'); expect(h).toContain('<dialog');
  });
  it('payment confirmation asks only for details the user actually has (all optional); reversal asks for a required reason', () => {
    const p = html(<ActionButton {...base} label="Confirm payment" payment />);
    for (const n of ['amount', 'method', 'evidenceRef']) { expect(p).toContain(`name="${n}"`); expect(p).not.toMatch(new RegExp(`name="${n}"[^>]*required`)); }
    expect(html(<ActionButton {...base} label="Reverse verification" reasonRequired destructive />)).toMatch(/name="reason"[^>]*required|required[^>]*name="reason"/);
  });
});
