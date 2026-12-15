import { describe, it, expect } from 'vitest';
import { parseListQuery, safeSearchTerm, hrefWith, type ColumnDef } from '@/lib/list-query';
import { QUEUES, WARNINGS } from '@/domain/queues';
import { formatDateTime, formatDuration, formatDate, formatNumber, formatMoney, EMPTY } from '@/lib/format';
import { PRIMARY_PAGES, isActive } from '@/lib/nav';
import { toneFor } from '@/domain/status-style';

const cols: ColumnDef[] = [{ key: 'order_number', label: 'Order', sortable: true }, { key: 'customer_name', label: 'Customer', sortable: true }, { key: 'notes', label: 'Notes', defaultVisible: false }];
const opt = { defaultSort: 'order_number', now: new Date('2026-12-15T10:00:00Z') };

describe('parseListQuery', () => {
  it('defaults', () => {
    const q = parseListQuery({}, cols, opt);
    expect(q).toMatchObject({ page: 1, size: 25, sort: 'order_number', dir: 'desc', columns: ['order_number', 'customer_name'], dateRange: null });
  });
  it('never trusts sort/columns/size/page from the URL', () => {
    const q = parseListQuery({ sort: 'customer_phone; drop table', size: '9999', page: '-3', dir: 'sideways', cols: 'evil,notes' }, cols, opt);
    expect(q).toMatchObject({ sort: 'order_number', size: 25, page: 1, dir: 'desc', columns: ['notes'] });
  });
  it('accepts valid sort, size, page and presets', () => {
    const q = parseListQuery({ sort: 'customer_name', dir: 'asc', size: '50', page: '3', range: 'this_week' }, cols, opt);
    expect(q).toMatchObject({ sort: 'customer_name', dir: 'asc', size: 50, page: 3 });
    expect(q.dateRange?.from.toISOString()).toBe('2026-12-12T22:00:00.000Z');
  });
  it('reports an invalid custom range instead of silently ignoring it', () => {
    const q = parseListQuery({ range: 'custom', from: '2026-12-05', to: '2026-12-01' }, cols, opt);
    expect(q.dateRange).toBeNull(); expect(q.rangeError).toBeTruthy();
  });
  it('status is allow-listed', () => {
    expect(parseListQuery({ status: 'Delivered' }, cols, { ...opt, statusValues: ['Delivered'] }).status).toBe('Delivered');
    expect(parseListQuery({ status: "x' or 1=1" }, cols, { ...opt, statusValues: ['Delivered'] }).status).toBeUndefined();
  });
});
describe('search and links', () => {
  it('strips PostgREST/LIKE syntax from search text', () => { expect(safeSearchTerm('a,b)%_(c*"d')).toBe('a b c d'); });
  it('hrefWith preserves active filters and overrides', () => {
    expect(hrefWith('/orders', { q: 'ali', page: '3', range: 'today' }, { page: 1, sort: 'customer_name' })).toBe('/orders?q=ali&page=1&range=today&sort=customer_name');
    expect(hrefWith('/orders', { q: 'ali' }, { q: null })).toBe('/orders');
  });
});
describe('formatting', () => {
  it('uses business timezone and dd Mon yyyy', () => {
    expect(formatDateTime('2026-12-15T22:30:00Z')).toBe('16 Dec 2026, 00:30');
    expect(formatDate('2026-07-15T21:30:00Z')).toBe('16 Jul 2026');
  });
  it('shows an em dash for missing, never 0 or Invalid Date', () => {
    expect(formatDate(null)).toBe(EMPTY); expect(formatDateTime('garbage')).toBe(EMPTY); expect(formatNumber(null)).toBe(EMPTY); expect(formatMoney(undefined)).toBe(EMPTY);
  });
  it('numbers and money', () => { expect(formatNumber('1234567.5')).toBe('1,234,567.5'); expect(formatMoney('1500')).toBe('1,500 EGP'); });
});
describe('navigation and status tones', () => {
  it('exactly six primary pages in the required order', () => {
    expect(PRIMARY_PAGES.map((p) => p.label)).toEqual(['Overview Dashboard', 'Add & Manage Orders', 'Delivered Orders', 'Pending Orders', 'Full Analytics & Business Intelligence', 'Reports & Complete History']);
  });
  it('nested routes keep their parent active', () => { expect(isActive('/orders/abc', '/orders')).toBe(true); expect(isActive('/ordersx', '/orders')).toBe(false); });
  it('colour semantics', () => {
    expect(toneFor('Completed')).toBe('green'); expect(toneFor('Confirmed')).toBe('green'); expect(toneFor('Pending Confirmation')).toBe('yellow');
    expect(toneFor('Preparing')).toBe('blue'); expect(toneFor('Cancelled')).toBe('gray'); expect(toneFor('Preparing', true)).toBe('red'); expect(toneFor(null)).toBe('gray');
  });
});

describe('queue and warning filters', () => {
  const opt2 = { defaultSort: 'order_number', now: new Date('2026-12-15T10:00:00Z') };
  it('accepts every defined queue and warning, ignores anything else', () => {
    for (const q of QUEUES) expect(parseListQuery({ queue: q.key }, cols, opt2).queue).toBe(q.key);
    for (const w of WARNINGS) expect(parseListQuery({ warn: w.key }, cols, opt2).warn).toBe(w.key);
    expect(parseListQuery({ queue: "x'; drop", warn: 'nope' }, cols, opt2)).toMatchObject({ queue: undefined, warn: undefined });
    expect(parseListQuery({ rep: 'not-a-uuid', dept: '' }, cols, opt2)).toMatchObject({ rep: undefined, dept: undefined });
  });
  it('there are exactly seven queues with distinct flags', () => {
    expect(QUEUES.map((q) => q.label)).toEqual(['New Orders', 'Pending Warehouse Preparation', 'Preparing', 'Ready for Collection', 'Delayed Orders', 'Pending Delivery Confirmation', 'Pending Payment Confirmation']);
    expect(new Set(QUEUES.map((q) => q.flag)).size).toBe(7);
  });
});
describe('formatDuration', () => {
  it.each([[0, '<1m'], [59, '<1m'], [60, '1m'], [3599, '59m'], [3600, '1h 0m'], [5 * 3600 + 12 * 60, '5h 12m'], [86400, '1d 0h'], [2 * 86400 + 3 * 3600, '2d 3h']])('%s s -> %s', (s, want) => { expect(formatDuration(s)).toBe(want); });
  it('missing or invalid shows an em dash', () => { for (const v of [null, undefined, '', 'x', -5]) expect(formatDuration(v as never)).toBe('—'); expect(formatDuration('90')).toBe('1m'); });
});

describe('delivered page params', () => {
  const o = { defaultSort: 'delivered_at', defaultDir: 'asc' as const, now: new Date('2026-12-15T10:00:00Z') };
  it('section default direction applies unless the URL says otherwise; payment filter is allow-listed', () => {
    expect(parseListQuery({}, cols, o).dir).toBe('asc'); expect(parseListQuery({ dir: 'desc' }, cols, o).dir).toBe('desc');
    expect(parseListQuery({ payment: 'Confirmed' }, cols, o).payment).toBe('Confirmed'); expect(parseListQuery({ payment: 'x' }, cols, o).payment).toBeUndefined();
  });
});
