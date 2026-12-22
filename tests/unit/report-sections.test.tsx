import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { writeFileSync } from 'node:fs';
import { EventFeed, SnapshotView, ActivityLog } from '@/components/reports/history-sections';
import { ReportExports } from '@/components/reports/report-exports';
import { parseHistory, parseSnapshot } from '@/lib/reports/history';

const ev = (i: number) => ({ id: `e${i}`, seq: i, order_id: `o${i}`, order_number: `SO-000${i}`, customer_name: 'A very long customer name for Egypt Trading and Distribution Co.', rep_name: 'Rep', event_type: i % 2 ? 'delivery_verification_reversed' : 'payment_confirmed', effective_at: '2026-03-02T10:00:00Z', recorded_at: '2026-03-03T11:00:00Z', actor_id: 'u', actor_name: 'Mona Abdelrahman', actor_role: 'sales_operations', dept_code: 'warehouse', dept_name: 'Warehouse', reason: 'wrong delivery note, re-check with the customer before confirming again', corrects_event_id: i === 3 ? 'x' : null, previous_values: null, new_values: null, current_status: 'Delivered', current_payment: 'Pending', current_verification: 'Pending Confirmation' });
const snap = (i: number) => ({ order_id: `o${i}`, order_number: `SO-000${i}`, customer_name: 'Customer', rep_id: null, rep_name: 'Rep', dept_code: 'warehouse', current_status: 'Delivered', registered_at: null, wh_received_at: null, prep_start_at: null, ready_at: null, delivered_at: null, verified_at: null, paid_at: null, cancelled_at: null, status_at: 'Completed', verification_at: 'Confirmed', payment_at: 'Confirmed' });
const reps = [{ id: '123e4567-e89b-42d3-a456-426614174000', name: 'Rep One' }]; const depts = [{ code: 'warehouse', name: 'Warehouse' }];
const raw = { h_customer: 'acme', s_at: '2026-03-02', s_cmp: '2026-03-05' };
const page = () => (<>
  <EventFeed h={parseHistory(raw)} raw={raw} data={{ total: 60, rows: [1, 2, 3, 4, 5].map(ev) }} reps={reps} depts={depts} />
  <SnapshotView s={parseSnapshot(raw)} raw={raw} snap={{ total: 2, rows: [snap(1), snap(2)] }} diff={{ total: 1, rows: [{ order_id: 'o1', order_number: 'SO-0001', customer_name: 'C', rep_name: 'R', status_before: 'Completed', status_after: 'Delivered', verification_before: 'Confirmed', verification_after: 'Pending Confirmation', payment_before: 'Confirmed', payment_after: 'Confirmed' }] }} reps={reps} depts={depts} />
  <ActivityLog raw={raw} data={{ visible: true, total: 1, rows: [{ id: 'a', at: '2026-03-02T10:00:00Z', actor_id: 'u', actor_name: 'Admin', action: 'export_generated', entity: 'history', entity_id: null, detail: {} }] }} />
  <ReportExports role="administrator" raw={raw} /></>);
describe('Reports page sections', () => {
  const html = renderToStaticMarkup(page());
  it('shows who/when for events, links each order to its timeline, and keeps filters in every export link', () => {
    expect(html).toContain('Mona Abdelrahman'); expect(html).toContain('/orders/o1#tl'); expect(html).toContain('recorded'); expect(html).toContain('corrects an earlier event'); expect(html).toContain('Page 1 of 3');
    expect(html).toContain('/api/export/history?'); expect(html).toMatch(/\/api\/export\/history\?[^"]*h_customer=acme[^"]*view=events/); expect(html).toMatch(/\/api\/export\/history\?[^"]*s_at=2026-03-02[^"]*view=diff|\/api\/export\/history\?[^"]*view=diff/); expect([...html.matchAll(/href="(\/api\/export[^"]*)"/g)].some((m) => /page=/.test(m[1]))).toBe(false);   // exports cover every row, so no page parameter travels with them
  });
  it('offers Excel and CSV for each of the seven families to an administrator and only the families a role may export otherwise', () => {
    for (const f of ['kpi', 'sales', 'warehouse', 'delivery', 'finance', 'efficiency', 'bottlenecks']) expect(html).toContain(`family=${f}`);
    expect((html.match(/Excel \(\.xlsx\)/g) ?? []).length).toBeGreaterThanOrEqual(14);
    const fin = renderToStaticMarkup(<ReportExports role="finance" raw={{}} />); expect(fin).toContain('family=finance'); expect(fin).not.toContain('family=sales');
    const ops = renderToStaticMarkup(<ReportExports role="sales_operations" raw={{}} />); expect(ops).toContain('family=sales'); expect(ops).not.toContain('family=finance');
    for (const role of ['sales', 'warehouse'] as const) { const x = renderToStaticMarkup(<ReportExports role={role} raw={{}} />); expect(x).not.toContain('/api/export/report'); expect(x).toContain('no report exports'); }
  });
  it('non-administrators are told activity is restricted; failures say so instead of showing an empty list', () => {
    expect(renderToStaticMarkup(<ActivityLog raw={{}} data={{ visible: false, total: 0, rows: [] }} />)).toContain('administrators only');
    expect(renderToStaticMarkup(<EventFeed h={parseHistory({})} raw={{}} data={null} reps={[]} depts={[]} />)).toContain('could not be loaded');
    expect(renderToStaticMarkup(<EventFeed h={parseHistory({})} raw={{}} data={{ total: 0, rows: [] }} reps={[]} depts={[]} />)).toContain('No events match');
  });
  it('optionally writes the HTML for the browser layout check', () => { if (process.env.REPORTS_HTML_OUT) writeFileSync(process.env.REPORTS_HTML_OUT, html); expect(true).toBe(true); });
});
