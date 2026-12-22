import { Suspense } from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getSessionProfile } from '@/server/session';
import { parseListQuery, hrefWith, type RawParams } from '@/lib/list-query';
import { listPending, getQueueCounts, PENDING_COLUMNS } from '@/server/pending-list';
import { DataTable, type Cell } from '@/components/table/data-table';
import { Toolbar } from '@/components/table/toolbar';
import { StatusBadge } from '@/components/ui/status-badge';
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from '@/components/ui/states';
import { ActionButton } from '@/components/orders/action-button';
import { runCommand } from '@/app/(app)/orders/[id]/actions';
import { QUEUES, WARNINGS } from '@/domain/queues';
import { availableActions, WORKFLOW_COMMANDS, type OrderState } from '@/domain/available-commands';
import { formatDateTime, formatDuration } from '@/lib/format';
import { AutoRefresh } from '@/components/ui/auto-refresh';
import { ExportLinks } from '@/components/ui/export-links';
import { SLA_LABELS, SLA_TONES, stageLabel, type SlaClass } from '@/domain/sla';
import type { Role } from '@/domain/status';

const TONE_CARD = 'rounded-lg border bg-white p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';

async function Content({ searchParams }: { searchParams: Promise<RawParams> }) {
  const params = await searchParams;
  const me = await getSessionProfile(); if (!me) redirect('/login');
  const columns = PENDING_COLUMNS.filter((c) => !(c.key === 'actions' && !['administrator', 'warehouse', 'sales_operations'].includes(me.role)));
  const query = parseListQuery(params, columns, { defaultSort: 'waiting_seconds' });
  const db = await createClient();
  const [list, counts, reps, depts] = await Promise.all([listPending(db, query), getQueueCounts(db), db.from('sales_representatives').select('id, name').order('name'), db.from('departments').select('id, name').order('name')]);
  const retry = hrefWith('/pending', params, {});
  const cardCount: Record<string, number | undefined> = counts ? {
    new: counts.new_orders, pending_preparation: counts.pending_preparation, preparing: counts.preparing, ready: counts.ready_for_collection, delayed: counts.delayed,
    pending_delivery_confirmation: counts.pending_delivery_confirmation, pending_payment: counts.pending_payment } : {};
  const warnCount: Record<string, number | undefined> = counts ? { overdue: counts.collection_overdue, approaching: counts.collection_approaching, long_wait: counts.long_wait } : {};

  const cells: Record<string, Cell> = {
    order_status: function StatusCell(r) { return <span className="flex flex-wrap items-center gap-1"><StatusBadge status={r.order_status as string} />{r.newly_registered ? <span className="rounded bg-blue-50 px-1.5 text-xs text-blue-900">newly registered</span> : null}</span>; },
    order_received_at: (r) => formatDateTime(r.order_received_at as string), expected_collection_at: (r) => formatDateTime(r.expected_collection_at as string),
    waiting_seconds: (r) => formatDuration(r.waiting_seconds as number), delay_seconds: (r) => formatDuration(r.delay_seconds as number | null),
    sla_status: function SlaCell(r) {
      const k = ((r.sla_class as string) || 'unavailable') as SlaClass;
      return (
        <span className="flex flex-col gap-1">
          <StatusBadge status={SLA_LABELS[k]} tone={SLA_TONES[k]} />
          {k !== 'unavailable' && <span className="text-xs text-gray-700">{stageLabel(String(r.sla_stage))} · due {formatDateTime(r.sla_deadline_at as string)} <span className="text-gray-600">({r.sla_calendar_mode === 'working' ? 'working hours' : 'elapsed time'})</span></span>}
        </span>
      );
    },
    warnings: function WarnCell(r) {
      const w = WARNINGS.filter((x) => r[x.flag]);
      return w.length === 0 ? '—' : <span className="flex flex-col gap-1">{w.map((x) => <StatusBadge key={x.key} status={x.label} tone={x.key === 'overdue' ? 'red' : 'yellow'} />)}</span>;
    },
    actions: function ActionsCell(r) {
      const state = r as unknown as OrderState;
      const acts = availableActions(state, me.role as Role).filter((a) => WORKFLOW_COMMANDS.includes(a.command));
      if (acts.length === 0) return '—';
      return <span className="flex flex-wrap gap-1">{acts.map((a) => <ActionButton key={a.command} compact action={runCommand} label={a.label} reasonRequired={a.reason} destructive={a.destructive} allowActualTime={a.timeBearing}
        fields={{ orderId: String(r.id), command: a.command, version: String(r.row_version) }} />)}</span>;
    },
  };
  const filtered = Boolean(query.q || query.queue || query.warn || query.rep || query.dept || query.dateRange);
  return (
    <>
      {counts ? (
        <section aria-label="Queue summary" className="mb-4">
          <ul className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
            <li><Link prefetch={false} href={hrefWith('/pending', params, { queue: null, page: 1 })} aria-current={!query.queue ? 'true' : undefined} className={`${TONE_CARD} block border-blue-300 ${!query.queue ? 'ring-2 ring-blue-700' : ''}`}>
              <span className="block text-xs text-gray-700">All unfinished (unique orders)</span><span className="text-2xl font-semibold">{counts.total_unique}</span></Link></li>
            {QUEUES.map((q) => (
              <li key={q.key}><Link prefetch={false} href={hrefWith('/pending', params, { queue: q.key, page: 1 })} title={q.hint} aria-current={query.queue === q.key ? 'true' : undefined}
                className={`${TONE_CARD} block border-gray-200 ${query.queue === q.key ? 'ring-2 ring-blue-700' : ''}`}>
                <span className="block text-xs text-gray-700">{q.label}</span><span className="text-2xl font-semibold">{cardCount[q.key] ?? 0}</span></Link></li>))}
          </ul>
          <p className="mt-2 text-xs text-gray-700">Queues are filters over the same orders, so their sum can exceed the unique total: {counts.both_checks_pending} order{counts.both_checks_pending === 1 ? ' is' : 's are'} waiting for <em>both</em> confirmations, and delayed orders also stay in their stage queue.
            {' '}{counts.new_registered} of {counts.new_orders} new order{counts.new_orders === 1 ? ' is' : 's are'} registered and waiting for warehouse receipt.</p>
          <p className="mt-1 text-xs text-gray-700">SLA: <strong>{counts.sla_breached}</strong> breached, <strong>{counts.sla_approaching}</strong> approaching, <strong>{counts.sla_within}</strong> within, <strong>{counts.sla_unavailable}</strong> without a configured target.</p>
          <p className="mt-1 flex flex-wrap gap-2 text-xs">
            {WARNINGS.map((w) => <Link key={w.key} prefetch={false} href={hrefWith('/pending', params, { warn: query.warn === w.key ? null : w.key, page: 1 })} aria-current={query.warn === w.key ? 'true' : undefined}
              className={`rounded border px-2 py-0.5 ${query.warn === w.key ? 'border-blue-700 bg-blue-50 font-semibold' : 'border-gray-300'}`}>{w.label}: {warnCount[w.key] ?? 0}</Link>)}
          </p>
        </section>
      ) : <div className="mb-4"><ErrorState title="Queue counts could not be loaded" retryHref={retry} /></div>}
      <div className="mb-3"><ExportLinks endpoint="/api/export/pending" params={params} /></div>
      <Toolbar base="/pending" query={query} columns={columns} reps={reps.data ?? []} depts={depts.data ?? []}
        extraSelects={[
          { name: 'queue', label: 'Queue', value: query.queue, options: QUEUES.map((q) => ({ value: q.key, label: q.label })) },
          { name: 'warn', label: 'Warning', value: query.warn, options: WARNINGS.map((w) => ({ value: w.key, label: w.label })) }]} />
      {list.error ? <ErrorState title="Pending orders could not be loaded" retryHref={retry} />
        : list.rows.length === 0 ? <EmptyState title={filtered ? 'No orders match these filters' : 'No unfinished orders'}>{filtered ? 'Clear the queue, warning or date filter to see more.' : 'Every order is delivered and confirmed, or cancelled.'}</EmptyState>
        : <DataTable base="/pending" params={params} columns={columns} query={query} rows={list.rows} total={list.total} cells={cells}
            detailHref={(r) => hrefWith(`/orders/${String(r.id)}`, { back: hrefWith('/pending', params, {}) }, {})} />}
    </>
  );
}

export function PendingPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  return (
    <>
      <PageHeader title="Pending Orders" />
      <p className="mb-4 text-sm text-gray-700">“Waiting in stage” is elapsed clock time since the stage began. <strong>SLA status</strong> comes from the targets configured in System settings (working hours and holidays only where a calendar is configured) and is recalculated automatically as time passes. <strong>Collection overdue</strong> compares the expected collection date and is separate from the SLA deadline. “Collection due soon” and “Long wait” appear only when their windows are set in System settings. This page refreshes every minute.</p>
      <AutoRefresh seconds={60} />
      <Suspense fallback={<TableSkeleton />}><Content searchParams={searchParams} /></Suspense>
    </>
  );
}
