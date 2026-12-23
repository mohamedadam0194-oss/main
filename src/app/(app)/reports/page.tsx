import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { PageHeader, TableSkeleton, ErrorState, EmptyState } from '@/components/ui/states';
import { getSessionProfile } from '@/server/session';
import { createClient } from '@/lib/supabase/server';
import { parseKpiQuery } from '@/lib/kpi/filters';
import { parseHistory, parseSnapshot } from '@/lib/reports/history';
import { historyEvents, historySnapshot, historyDiff, historyActivity, recentImports } from '@/server/reports';
import { EventFeed, SnapshotView, ActivityLog, PAGE } from '@/components/reports/history-sections';
import { ReportExports } from '@/components/reports/report-exports';
import { FilterBar } from '@/components/dashboard/filter-bar';
import { formatDateTime } from '@/lib/format';
import type { RawParams } from '@/lib/list-query';

export const metadata: Metadata = { title: 'Reports & Complete History' };
const clock = () => new Date();
const Section = ({ id, title, children }: { id: string; title: string; children: React.ReactNode }) => <details open id={id} className="mb-4 rounded-group border border-line bg-canvas"><summary className="cursor-pointer px-3 py-2.5 text-section">{title}</summary><div className="p-3 pt-1">{children}</div></details>;

async function Content({ searchParams }: { searchParams: Promise<RawParams> }) {
  const raw = await searchParams; const me = await getSessionProfile(); if (!me) redirect('/login');
  const staff = me.role === 'administrator' || me.role === 'sales_operations'; const query = parseKpiQuery(raw, clock()); const h = parseHistory(raw); const s = parseSnapshot(raw);
  const db = await createClient(); const [reps, depts] = await Promise.all([db.from('sales_representatives').select('id, name').order('name'), db.from('departments').select('id, code, name').order('name')]);
  const repOptions = (reps.data ?? []).map((r) => ({ id: r.id, name: r.name })); const deptCodes = (depts.data ?? []).map((d) => ({ code: d.code, name: d.name })); const deptOptions = (depts.data ?? []).map((d) => ({ id: d.id, name: d.name }));
  const [events, snap, diff, activity, imports] = await Promise.all([
    staff && h.errors.length === 0 ? historyEvents(me.id, h.filters, PAGE, (h.page - 1) * PAGE) : Promise.resolve(undefined),
    staff && s.asOf ? historySnapshot(me.id, s.asOf, s.basis, s.filters, PAGE, (s.page - 1) * PAGE) : Promise.resolve(undefined),
    staff && s.asOf && s.compareTo ? historyDiff(me.id, s.asOf, s.compareTo, s.basis, s.filters, PAGE, 0) : Promise.resolve(undefined),
    me.role === 'administrator' ? historyActivity(me.id, {}, PAGE, 0) : Promise.resolve(undefined), staff ? recentImports(8) : Promise.resolve(undefined)]);
  return (
    <>
      <nav aria-label="Reports sections" className="mb-3 flex flex-wrap gap-4 text-body"><a href="#events" className="inline-flex min-h-10 items-center text-brand underline">Order history</a><a href="#snapshots" className="inline-flex min-h-10 items-center text-brand underline">Past states</a><a href="#exports" className="inline-flex min-h-10 items-center text-brand underline">Report exports</a><a href="#imports" className="inline-flex min-h-10 items-center text-brand underline">Import history</a>{me.role === 'administrator' && <a href="#activity" className="inline-flex min-h-10 items-center text-brand underline">User activity</a>}</nav>
      {staff ? (
        <>
          <Section id="events" title="Order history — every event, with who and when"><EventFeed h={h} raw={raw} data={events ?? null} reps={repOptions} depts={deptCodes} /></Section>
          <Section id="snapshots" title="Past states — an order, or all orders, as they stood on a given day"><SnapshotView s={s} raw={raw} snap={snap ?? null} diff={diff ?? null} reps={repOptions} depts={deptCodes} /></Section>
        </>
      ) : <Section id="events" title="Order history"><p className="text-body text-ink">The complete history search and past-state reconstruction are available to administrators and Sales Operations. Each order’s own timeline is on its page.</p></Section>}
      <Section id="exports" title="Report exports — Excel and CSV">
        {me.role === 'administrator' || me.role === 'sales_operations' || me.role === 'finance' ? <FilterBar action="/reports#exports" query={query} raw={raw} grain="day" repOptions={repOptions} deptOptions={deptOptions} hideRepFilter={false} /> : null}
        {query.errors.length > 0 && <ul role="alert" className="mb-2 list-disc rounded-control border border-wait-fill bg-wait-bg p-3 ps-7 text-body text-wait-text">{query.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
        <ReportExports role={me.role} raw={raw} />
      </Section>
      <Section id="imports" title="Import history">
        {!staff ? <p className="text-body text-ink">Import history is visible to administrators and Sales Operations.</p> : imports === null ? <ErrorState title="Import history could not be loaded" retryHref="/reports#imports" /> : !imports || imports.length === 0 ? <EmptyState title="No imports yet" /> : (
          <><ul className="space-y-1 text-body">{imports.map((b) => <li key={b.id}><Link prefetch={false} className="inline-flex min-h-10 items-center text-brand underline" href={`/orders/import/${b.id}`}>{b.file_name}</Link> — {b.format?.toUpperCase()}, {b.mode}, {b.outcome} · {b.rows_succeeded} imported, {b.rows_failed} rejected, {b.rows_skipped} skipped of {b.rows_submitted} · {formatDateTime(b.created_at)}</li>)}</ul>
            <p className="mt-2 text-body"><Link prefetch={false} href="/orders/import/history" className="inline-flex min-h-10 items-center text-brand underline">All batches and their error reports</Link></p></>)}
      </Section>
      {me.role === 'administrator' && <Section id="activity" title="User activity"><ActivityLog raw={raw} data={activity ?? null} /></Section>}
    </>
  );
}
export default function Page({ searchParams }: { searchParams: Promise<RawParams> }) {
  return (<><PageHeader title="Reports & Complete History" /><Suspense fallback={<TableSkeleton rows={8} />}><Content searchParams={searchParams} /></Suspense></>);
}
