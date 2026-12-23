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
import { LinkTabs } from '@/components/ui/link-tabs';
import { PendingBoard } from './pending-board';
import { OrderSheet } from './order-sheet';
import { AutoRefresh } from '@/components/ui/auto-refresh';
import { ExportLinks } from '@/components/ui/export-links';
import { SLA_LABELS, SLA_TONES, stageLabel, type SlaClass } from '@/domain/sla';
import type { Role } from '@/domain/status';


async function Content({ searchParams }: { searchParams: Promise<RawParams> }) {
  const params = await searchParams;
  const me = await getSessionProfile(); if (!me) redirect('/login');
  const columns = PENDING_COLUMNS.filter((c) => !(c.key === 'actions' && !['administrator', 'warehouse', 'sales_operations'].includes(me.role)));
  const query = parseListQuery(params, columns, { defaultSort: 'waiting_seconds' }); const view = (Array.isArray(params.view) ? params.view[0] : params.view) === 'board' ? 'board' : 'table'; const peek = Array.isArray(params.peek) ? params.peek[0] : params.peek;
  const db = await createClient();
  const [list, counts, reps, depts] = await Promise.all([listPending(db, query, view === 'board' ? QUEUES.map((q) => q.flag) : []), getQueueCounts(db), db.from('sales_representatives').select('id, name').order('name'), db.from('departments').select('id, name').order('name')]);
  const retry = hrefWith('/pending', params, {});
  const cardCount: Record<string, number | undefined> = counts ? {
    new: counts.new_orders, pending_preparation: counts.pending_preparation, preparing: counts.preparing, ready: counts.ready_for_collection, delayed: counts.delayed,
    pending_delivery_confirmation: counts.pending_delivery_confirmation, pending_payment: counts.pending_payment } : {};
  const warnCount: Record<string, number | undefined> = counts ? { overdue: counts.collection_overdue, approaching: counts.collection_approaching, long_wait: counts.long_wait } : {};

  const cells: Record<string, Cell> = {
    order_status: function StatusCell(r) { return <span className="flex flex-wrap items-center gap-1"><StatusBadge status={r.order_status as string} />{r.newly_registered ? <span className="rounded-control bg-brand-soft px-1.5 text-note text-brand">newly registered</span> : null}</span>; },
    order_received_at: (r) => formatDateTime(r.order_received_at as string), expected_collection_at: (r) => formatDateTime(r.expected_collection_at as string),
    waiting_seconds: (r) => formatDuration(r.waiting_seconds as number), delay_seconds: (r) => formatDuration(r.delay_seconds as number | null),
    sla_status: function SlaCell(r) {
      const k = ((r.sla_class as string) || 'unavailable') as SlaClass;
      return (
        <span className="flex flex-col gap-1">
          <StatusBadge status={SLA_LABELS[k]} tone={SLA_TONES[k]} />
          {k !== 'unavailable' && <span className="text-note text-ink">{stageLabel(String(r.sla_stage))} · due {formatDateTime(r.sla_deadline_at as string)} <span className="text-muted">({r.sla_calendar_mode === 'working' ? 'working hours' : 'elapsed time'})</span></span>}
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
        <section aria-label="Queue summary">
          <LinkTabs label="Queues" active={query.queue ?? 'all'} tabs={[{ key: 'all', label: 'All unfinished', count: counts.total_unique, href: hrefWith('/pending', params, { queue: null, page: 1 }), hint: 'Unique orders' },
            ...QUEUES.map((q) => ({ key: q.key, label: q.label, count: cardCount[q.key] ?? 0, href: hrefWith('/pending', params, { queue: q.key, page: 1 }), hint: q.hint }))]} />
          <p className="mb-2 flex flex-wrap items-center gap-2 text-note">
            <span className="text-muted">Warnings:</span>
            {WARNINGS.map((w) => <Link key={w.key} prefetch={false} href={hrefWith('/pending', params, { warn: query.warn === w.key ? null : w.key, page: 1 })} aria-current={query.warn === w.key ? 'true' : undefined}
              className={`inline-flex min-h-8 items-center rounded-badge border px-2.5 ${query.warn === w.key ? 'border-brand bg-brand-soft font-semibold text-brand' : 'border-line'}`}>{w.label}: {warnCount[w.key] ?? 0}</Link>)}
            <span className="ms-auto text-muted">SLA: <b className="text-ink">{counts.sla_breached}</b> breached, <b className="text-ink">{counts.sla_approaching}</b> approaching, <b className="text-ink">{counts.sla_within}</b> within, <b className="text-ink">{counts.sla_unavailable}</b> without a target</span>
          </p>
          <details className="mb-3 text-note"><summary className="list-item cursor-pointer py-1 text-brand">How these counts work</summary>
            <p className="mt-1 text-ink">Queues are filters over the same orders, so their sum can exceed the unique total: {counts.both_checks_pending} order{counts.both_checks_pending === 1 ? ' is' : 's are'} waiting for <em>both</em> confirmations, and delayed orders also stay in their stage.
              {' '}{counts.new_registered} of {counts.new_orders} new order{counts.new_orders === 1 ? ' is' : 's are'} registered and waiting for warehouse receipt.</p></details>
        </section>
      ) : <div className="mb-4"><ErrorState title="Queue counts could not be loaded" retryHref={retry} /></div>}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <ExportLinks endpoint="/api/export/pending" params={params} />
        <div role="group" aria-label="View" className="inline-flex rounded-control border border-control p-0.5">
          {(['table', 'board'] as const).map((v) => <Link key={v} prefetch={false} href={hrefWith('/pending', params, { view: v === 'table' ? null : v })} aria-current={view === v ? 'true' : undefined} className={`inline-flex min-h-9 items-center rounded-badge px-3 text-body font-medium capitalize ${view === v ? 'bg-brand text-on-fill' : 'text-muted hover:text-ink'}`}>{v}</Link>)}
        </div>
      </div>
      <Toolbar base="/pending" query={query} columns={view === 'board' ? [] : columns} reps={reps.data ?? []} depts={depts.data ?? []} params={params} layoutKey="pending" keep={{ queue: query.queue, warn: query.warn, view: view === 'board' ? 'board' : undefined }} />
      {list.error ? <ErrorState title="Pending orders could not be loaded" retryHref={retry} />
        : list.rows.length === 0 ? <EmptyState title={filtered ? 'No orders match these filters' : 'No unfinished orders'}>{filtered ? 'Clear the queue, warning or date filter to see more.' : 'Every order is delivered and confirmed, or cancelled.'}</EmptyState>
        : view === 'board' ? <PendingBoard rows={list.rows} params={params} detailHref={(r) => hrefWith(`/orders/${String(r.id)}`, { back: hrefWith('/pending', params, {}) }, {})} />
        : <DataTable base="/pending" params={params} columns={columns} query={query} rows={list.rows} total={list.total} cells={cells}
            detailHref={(r) => hrefWith(`/orders/${String(r.id)}`, { back: hrefWith('/pending', params, {}) }, {})} />}
      {peek && <Suspense fallback={null}><OrderSheet id={peek} /></Suspense>}
    </>
  );
}

export function PendingPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  return (
    <>
      <PageHeader title="Pending Orders" />
      <p className="mb-4 text-body text-ink">“Waiting in stage” is elapsed clock time since the stage began. <strong>SLA status</strong> comes from the targets configured in System settings (working hours and holidays only where a calendar is configured) and is recalculated automatically as time passes. <strong>Collection overdue</strong> compares the expected collection date and is separate from the SLA deadline. “Collection due soon” and “Long wait” appear only when their windows are set in System settings. This page refreshes every minute.</p>
      <AutoRefresh seconds={60} />
      <Suspense fallback={<TableSkeleton />}><Content searchParams={searchParams} /></Suspense>
    </>
  );
}
