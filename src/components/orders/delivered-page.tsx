import { Suspense } from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getSessionProfile } from '@/server/session';
import { parseListQuery, hrefWith, type RawParams } from '@/lib/list-query';
import { listDelivered, getDeliveredCounts, PENDING_SECTION_COLUMNS, CONFIRMED_SECTION_COLUMNS, type Section, type DeliveredList } from '@/server/delivered-list';
import { DataTable, type Cell } from '@/components/table/data-table';
import { Toolbar } from '@/components/table/toolbar';
import { StatusBadge } from '@/components/ui/status-badge';
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from '@/components/ui/states';
import { ActionButton } from '@/components/orders/action-button';
import { runCommand } from '@/app/(app)/orders/[id]/actions';
import { availableActions, type OrderState } from '@/domain/available-commands';
import { formatDateTime, formatMoney } from '@/lib/format';
import { ExportLinks } from '@/components/ui/export-links';
import type { Role } from '@/domain/status';

const KEYS = { pending: { page: 'ppage', sort: 'psort', dir: 'pdir' }, confirmed: { page: 'cpage', sort: 'csort', dir: 'cdir' } } as const;
const SECTION_TEXT = {
  pending: { id: 'sec-pending', title: 'Delivered – Pending Confirmation', empty: 'No delivered orders are waiting for verification.', desc: 'Every newly delivered order starts here. Tick the box to record internal verification.' },
  confirmed: { id: 'sec-confirmed', title: 'Delivered – Confirmed', empty: 'No delivered order has been verified yet.', desc: 'Verified deliveries, with who confirmed and when.' },
} as const;

function sectionQuery(params: RawParams, section: Section, columns: typeof PENDING_SECTION_COLUMNS) {
  const k = KEYS[section];
  return parseListQuery({ ...params, page: params[k.page], sort: params[k.sort], dir: params[k.dir] }, columns, { defaultSort: section === 'pending' ? 'delivered_at' : 'confirmed_at', defaultDir: section === 'pending' ? 'asc' : 'desc' });
}

function paymentCell(role: Role, names: Map<string, string>): Cell {
  return function PaymentCell(r) {
    const state = r as unknown as OrderState;
    const acts = availableActions(state, role).filter((a) => a.command === 'confirm_payment' || a.command === 'reverse_payment');
    const who = r.payment_confirmed_by ? names.get(String(r.payment_confirmed_by)) ?? 'Unknown user' : null;
    return (
      <span className="flex flex-col gap-1">
        <StatusBadge status={`Payment ${String(r.payment_status).toLowerCase()}`} tone={r.payment_status === 'Confirmed' ? 'green' : 'yellow'} />
        {r.payment_status === 'Confirmed' && <span className="text-xs text-gray-700">{formatDateTime(r.payment_confirmed_at as string)} · {who}
          {r.payment_amount != null && <> · {formatMoney(r.payment_amount as string, (r.payment_currency as string) ?? 'EGP')}</>}
          {r.payment_method ? <> · {String(r.payment_method)}</> : null}{r.payment_evidence ? <> · ref {String(r.payment_evidence)}</> : null}</span>}
        {acts.map((a) => <ActionButton key={a.command} compact action={runCommand} label={a.label} reasonRequired={a.reason} destructive={a.destructive} payment={a.command === 'confirm_payment'}
          fields={{ orderId: String(r.id), command: a.command, version: String(r.row_version) }} />)}
      </span>
    );
  };
}

function cellsFor(role: Role, names: Map<string, string>): Record<string, Cell> {
  const base: Record<string, Cell> = {
    order_received_at: (r) => formatDateTime(r.order_received_at as string), delivered_at: (r) => formatDateTime(r.delivered_at as string),
    confirmed_at: (r) => formatDateTime(r.confirmed_at as string),
    confirmed_by_name: (r) => (r.confirmed_by ? names.get(String(r.confirmed_by)) ?? 'Unknown user' : '—'),
    payment: paymentCell(role, names),
  };
  base.verify = function VerifyCell(r) {
    const acts = availableActions(r as unknown as OrderState, role).filter((a) => a.command === 'verify_delivery');
    return (
      <span className="flex flex-col gap-1">
        {acts.length === 0 ? <span className="text-sm text-gray-700">Waiting for Sales Operations</span>
          : acts.map((a) => <ActionButton key={a.command} checkbox action={runCommand} label="Verify delivery" reasonRequired={false} destructive={false} fields={{ orderId: String(r.id), command: a.command, version: String(r.row_version) }} />)}
        {r.last_reversal_at ? <span className="text-xs text-yellow-900">Returned after reversal on {formatDateTime(r.last_reversal_at as string)} by {names.get(String(r.last_reversal_by)) ?? 'Unknown user'}: {String(r.last_reversal_reason ?? '')}</span> : null}
      </span>
    );
  };
  base.reverse = function ReverseCell(r) {
    const acts = availableActions(r as unknown as OrderState, role).filter((a) => a.command === 'reverse_verification');
    return acts.length === 0 ? '—' : <span>{acts.map((a) => <ActionButton key={a.command} compact action={runCommand} label="Reverse verification" reasonRequired destructive fields={{ orderId: String(r.id), command: a.command, version: String(r.row_version) }} />)}</span>;
  };
  return base;
}

function SectionView({ section, list, params, query, columns, role, retry, filtered }: { section: Section; list: DeliveredList; params: RawParams; query: ReturnType<typeof sectionQuery>; columns: typeof PENDING_SECTION_COLUMNS; role: Role; retry: string; filtered: boolean }) {
  const t = SECTION_TEXT[section];
  return (
    <section aria-labelledby={t.id} className="mb-8">
      <h2 id={t.id} className="text-lg font-semibold">{t.title} <span className="text-sm font-normal text-gray-700">({list.total})</span></h2>
      <p className="mb-2 text-sm text-gray-700">{t.desc}</p>
      {list.error ? <ErrorState title={`${t.title} could not be loaded`} retryHref={retry} />
        : list.rows.length === 0 ? <EmptyState title={filtered ? 'No orders match these filters' : t.empty} />
        : <DataTable base="/delivered" params={params} columns={columns} query={query} rows={list.rows} total={list.total} cells={cellsFor(role, list.names)} keys={KEYS[section]} caption={t.title}
            detailHref={(r) => hrefWith(`/orders/${String(r.id)}`, { back: hrefWith('/delivered', params, {}) }, {})} />}
    </section>
  );
}

async function Content({ searchParams }: { searchParams: Promise<RawParams> }) {
  const params = await searchParams;
  const me = await getSessionProfile(); if (!me) redirect('/login');
  const showReverse = ['administrator', 'sales_operations'].includes(me.role);
  const confirmedCols = CONFIRMED_SECTION_COLUMNS.filter((c) => c.key !== 'reverse' || showReverse);
  const pq = sectionQuery(params, 'pending', PENDING_SECTION_COLUMNS), cq = sectionQuery(params, 'confirmed', confirmedCols);
  const db = await createClient();
  const [pl, cl, counts, reps] = await Promise.all([listDelivered(db, pq, 'pending', PENDING_SECTION_COLUMNS), listDelivered(db, cq, 'confirmed', confirmedCols), getDeliveredCounts(db), db.from('sales_representatives').select('id, name').order('name')]);
  const retry = hrefWith('/delivered', params, {});
  const filtered = Boolean(pq.q || pq.rep || pq.payment || pq.dateRange);
  return (
    <>
      {counts && <p className="mb-3 text-sm" aria-live="polite">{counts.total} delivered order{counts.total === 1 ? '' : 's'}: <strong>{counts.pending_confirmation}</strong> awaiting verification, <strong>{counts.confirmed}</strong> verified. Payment: <strong>{counts.payment_pending}</strong> pending, <strong>{counts.payment_confirmed}</strong> confirmed. <span className="text-gray-700">(Verification and payment are independent.)</span></p>}
      <div className="mb-3"><ExportLinks endpoint="/api/export/delivered" params={params} /></div>
      <Toolbar base="/delivered" query={pq} columns={[]} dateLabel="Delivery date" reps={reps.data ?? []}
        extraSelects={[{ name: 'payment', label: 'Payment', value: pq.payment, options: [{ value: 'Pending', label: 'Pending' }, { value: 'Confirmed', label: 'Confirmed' }] }]} />
      <SectionView section="pending" list={pl} params={params} query={pq} columns={PENDING_SECTION_COLUMNS} role={me.role as Role} retry={retry} filtered={filtered} />
      <SectionView section="confirmed" list={cl} params={params} query={cq} columns={confirmedCols} role={me.role as Role} retry={retry} filtered={filtered} />
      <p className="text-xs text-gray-700">Looking for an order that is not delivered yet? Use <Link href="/orders" className="underline">Add &amp; Manage Orders</Link> or <Link href="/pending" className="underline">Pending Orders</Link>.</p>
    </>
  );
}

export function DeliveredPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  return (
    <>
      <PageHeader title="Delivered Orders" />
      <Suspense fallback={<TableSkeleton />}><Content searchParams={searchParams} /></Suspense>
    </>
  );
}
