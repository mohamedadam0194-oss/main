import { Suspense } from 'react';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { getSessionProfile } from '@/server/session';
import { safeBack } from '@/lib/auth/routes';
import { availableActions, type OrderState } from '@/domain/available-commands';
import { canEditOrder } from '@/domain/edit-rules';
import { EVENT_LABELS } from '@/domain/event-labels';
import { StatusBadge } from '@/components/ui/status-badge';
import { ErrorState, PageHeader, TableSkeleton, EmptyState } from '@/components/ui/states';
import { ActionButton } from '@/components/orders/action-button';
import { NoteForm } from '@/components/orders/note-form';
import { formatDateTime, formatMoney, formatDuration } from '@/lib/format';
import { SLA_LABELS, SLA_TONES, stageLabel, type SlaClass } from '@/domain/sla';
import { ProgressSteps } from '@/components/orders/progress-steps';
import { BTN_SECONDARY } from '@/components/ui/styles';
import { AutoRefresh } from '@/components/ui/auto-refresh';
import { runCommand, addNote } from './actions';

export const metadata = { title: 'Order detail' };

async function Detail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ back?: string }> }) {
  const { id } = await params; const sp = await searchParams;
  const back = safeBack(sp.back);
  if (!z.string().uuid().safeParse(id).success) notFound();
  const me = await getSessionProfile(); if (!me) redirect('/login');
  const db = await createClient();
  const [o, ev, notes, dc, pc, asg, ms, depts, sla] = await Promise.all([
    db.from('orders_api').select('*').eq('id', id).maybeSingle(),
    db.from('order_events_api').select('*').eq('order_id', id).order('seq'),
    db.from('operational_notes_api').select('*').eq('order_id', id).order('created_at'),
    db.from('delivery_confirmations_api').select('*').eq('order_id', id).order('at'),
    db.from('payment_confirmations_api').select('*').eq('order_id', id).order('at'),
    db.from('order_assignments_api').select('*').eq('order_id', id).is('valid_to', null),
    db.from('order_milestones_api').select('*').eq('order_id', id).maybeSingle(),
    db.from('departments').select('id, name').eq('active', true).order('name'),
    db.from('sla_stage_status_api').select('*').eq('order_id', id).order('entered_at'),
  ]);
  if (o.error || ev.error) return <ErrorState title="This order could not be loaded" retryHref={`/orders/${id}`} />;
  const order = o.data;
  if (!order) notFound();                      // missing OR not visible to this role: indistinguishable on purpose
  const ids = new Set<string>();
  for (const r of [...(ev.data ?? []), ...(notes.data ?? []), ...(dc.data ?? []), ...(pc.data ?? []), ...(asg.data ?? [])]) { const a = (r as { actor_id?: string | null; author_id?: string | null; user_id?: string | null }); [a.actor_id, a.author_id, a.user_id].forEach((x) => x && ids.add(x)); }
  const names = new Map<string, string>();
  if (ids.size) { const p = await db.from('profiles_api').select('id, full_name').in('id', [...ids]); for (const r of p.data ?? []) if (r.id) names.set(r.id, r.full_name ?? '—'); }
  const who = (x: string | null | undefined) => (x ? names.get(x) ?? 'Unknown user' : '—');
  const m = ms.data;
  const actions = availableActions({ ...(order as never as OrderState), preparation_completed_at: m?.preparation_completed_at ?? null, handover_at: m?.handover_at ?? null }, me.role);
  const otherDepts = (depts.data ?? []).filter((d) => d.id !== order.responsible_department_id);
  const noteVis = me.role === 'administrator' || me.role === 'sales_operations' ? ['internal', 'sales', 'warehouse', 'finance'] : [me.role];
  const canSeeAssignments = me.role === 'administrator' || me.role === 'sales_operations';
  const responsible = (asg.data ?? []).filter((a) => a.kind === 'user').map((a) => who(a.user_id));
  const dl = (k: string, v: React.ReactNode) => <div><dt className="text-note text-muted">{k}</dt><dd className="mt-0.5 text-body"><bdi>{v ?? '—'}</bdi></dd></div>;
  return (
    <>
      <p className="mb-2 text-body"><Link href={back} prefetch={false} className="inline-flex min-h-11 items-center gap-1 text-brand underline"><span aria-hidden>←</span> Back to list</Link></p>
      <PageHeader title={`Order ${order.order_number}`}>
        {canEditOrder(me.role, order) && <Link href={`/orders/${id}/edit`} prefetch={false} className={BTN_SECONDARY}>Edit order</Link>}
      </PageHeader>
      <div className="mb-6"><ProgressSteps milestones={m} cancelled={order.order_status === 'Cancelled'} /></div>
      <section aria-labelledby="st" className="mb-6 rounded-group border border-line bg-surface p-4">
        <h2 id="st" className="mb-3 text-section">Statuses</h2>
        <dl className="grid grid-cols-2 gap-4 md:grid-cols-5">
          {dl('Order', <StatusBadge status={order.order_status} />)}{dl('Warehouse', <StatusBadge status={order.warehouse_status} />)}
          {dl('Delivery', <StatusBadge status={order.delivery_status} />)}{dl('Delivery confirmation', <StatusBadge status={order.delivery_confirmation_status} />)}
          {dl('Payment', <StatusBadge status={order.payment_status} />)}
        </dl>
        {order.delay_reason && <p className="mt-3 rounded-control bg-late-bg p-2 text-body text-late-text"><strong>Delay reason:</strong> {order.delay_reason}</p>}
      </section>
      <section aria-labelledby="ov" className="mb-6 rounded-group border border-line bg-surface p-4">
        <h2 id="ov" className="mb-3 text-section">Order</h2>
        <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {dl('Customer', order.customer_name)}{dl('Phone', order.customer_phone)}{dl('Sales rep', order.sales_representative_name)}{dl('Department', order.responsible_department_name)}
          {dl('Submitted', formatDateTime(order.submitted_at))}{dl('Registered', formatDateTime(order.registered_at))}{dl('Received', formatDateTime(order.order_received_at))}{dl('Expected collection', formatDateTime(order.expected_collection_at))}
          {dl('Amount', formatMoney(order.order_amount, order.currency ?? 'EGP'))}{dl('Type', order.order_type)}
          {dl('Responsible users', canSeeAssignments ? (responsible.length ? responsible.join(', ') : 'None assigned') : 'Not visible to your role')}
        </dl>
        {order.order_description && <p className="mt-3 text-body">{order.order_description}</p>}
      </section>
      {m && (
        <section aria-labelledby="mt" className="mb-6 rounded-group border border-line bg-surface p-4">
          <h2 id="mt" className="mb-3 text-section">Stage times</h2>
          <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {dl('Registered', formatDateTime(m.registered_at))}{dl('Received by warehouse', formatDateTime(m.warehouse_received_at))}{dl('Preparation started', formatDateTime(m.preparation_started_at))}
            {dl('Preparation completed', formatDateTime(m.preparation_completed_at))}{dl('Ready for collection', formatDateTime(m.ready_at))}{dl('Customer handover', formatDateTime(m.handover_at))}
            {dl('Delivery recorded', formatDateTime(m.delivered_at))}{dl('Delivery verified', formatDateTime(m.verified_at))}{dl('Payment confirmed', formatDateTime(m.payment_confirmed_at))}
          </dl>
          <p className="mt-2 text-note text-muted">Each time is the actual time of the event; who recorded it, and when, is in the timeline below.</p>
        </section>)}
      <section aria-labelledby="sl" className="mb-6 rounded-group border border-line bg-surface p-4">
        <h2 id="sl" className="mb-3 text-section">SLA by stage</h2>
        {sla.error ? <p className="text-body text-late-text">SLA details could not be loaded.</p> : (sla.data ?? []).length === 0 ? <p className="text-body text-ink">No SLA stages have started for this order yet.</p> : (
          <div className="overflow-x-auto"><table className="min-w-full text-start text-body">
            <thead className="text-note text-muted"><tr><th scope="col" className="pe-4">Stage</th><th scope="col" className="pe-4">Started</th><th scope="col" className="pe-4">Ended</th><th scope="col" className="pe-4">Target</th><th scope="col" className="pe-4">Elapsed</th><th scope="col" className="pe-4">Deadline</th><th scope="col">Status</th></tr></thead>
            <tbody>{(sla.data ?? []).map((r) => { const k = ((r.sla_class as string) || 'unavailable') as SlaClass; return (
              <tr key={r.snapshot_id} className="border-t border-line"><td className="py-1 pe-4">{stageLabel(String(r.stage))}</td><td className="pe-4">{formatDateTime(r.entered_at)}</td><td className="pe-4">{r.is_open ? 'In progress' : formatDateTime(r.exited_at)}</td>
                <td className="pe-4">{r.target_seconds ? formatDuration(r.target_seconds) : '—'} <span className="text-note text-muted">({r.time_basis})</span></td><td className="pe-4">{formatDuration(r.elapsed_seconds)}</td><td className="pe-4">{formatDateTime(r.deadline_at)}</td>
                <td><StatusBadge status={SLA_LABELS[k]} tone={SLA_TONES[k]} /></td></tr>); })}</tbody>
          </table></div>)}
        <p className="mt-2 text-note text-muted">Targets are copied when each stage starts, so later changes to the settings never alter these rows. The SLA deadline is separate from the expected collection date.</p>
        <AutoRefresh seconds={60} />
      </section>
      <section aria-labelledby="ac" className="mb-6 rounded-group border border-line bg-surface p-4">
        <h2 id="ac" className="mb-3 text-section">Actions</h2>
        {actions.length === 0 ? <p className="text-body text-ink">No actions are available to you for this order in its current state.</p> : (
          <div className="flex flex-wrap items-center gap-2">
            {actions.map((a) => <ActionButton key={a.command} action={runCommand} label={a.label} reasonRequired={a.reason} destructive={a.destructive} allowActualTime={a.timeBearing} reasonLabel={a.reasonLabel} departments={a.needsDepartment ? otherDepts : undefined} fields={{ orderId: id, command: a.command, version: String(order.row_version) }} />)}
          </div>)}
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="tl" className="rounded-group border border-line bg-surface p-4">
          <h2 id="tl" className="mb-3 text-section">Timeline</h2>
          {(ev.data ?? []).length === 0 ? <EmptyState title="No events recorded yet" /> : (
            <ol className="space-y-3">
              {(ev.data ?? []).map((e) => (
                <li key={e.id} className="border-s-2 border-brand ps-3 text-body">
                  <p className="font-medium">{EVENT_LABELS[e.event_type ?? ''] ?? e.event_type}</p>
                  <p className="text-ink">{formatDateTime(e.effective_at)} · {who(e.actor_id)}{e.actor_role ? ` (${e.actor_role.replace('_', ' ')})` : ''}</p>
                  {e.reason && <p className="text-ink">Reason: {e.reason}</p>}
                </li>))}
            </ol>)}
        </section>
        <div className="space-y-6">
          <section aria-labelledby="cf" className="rounded-group border border-line bg-surface p-4">
            <h2 id="cf" className="mb-3 text-section">Confirmations</h2>
            {(dc.data ?? []).length + (pc.data ?? []).length === 0 ? <p className="text-body text-ink">No confirmations recorded.</p> : (
              <ul className="space-y-2 text-body">
                {(dc.data ?? []).map((c) => <li key={c.id}>Delivery {c.action} — {who(c.actor_id)}, {formatDateTime(c.at)}{c.reason ? ` — ${c.reason}` : ''}</li>)}
                {(pc.data ?? []).map((c) => <li key={c.id}>Payment {c.action} — {who(c.actor_id)}, {formatDateTime(c.at)}{c.amount ? ` — ${formatMoney(c.amount, c.currency ?? 'EGP')}` : ''}{c.reason ? ` — ${c.reason}` : ''}</li>)}
              </ul>)}
          </section>
          <section aria-labelledby="nt" className="rounded-group border border-line bg-surface p-4">
            <h2 id="nt" className="mb-3 text-section">Notes</h2>
            {(notes.data ?? []).length === 0 ? <p className="mb-3 text-body text-ink">No notes you can see.</p> : (
              <ul className="mb-4 space-y-2 text-body">{(notes.data ?? []).map((n) => <li key={n.id} className="rounded-control bg-sunken p-2"><p>{n.body}</p><p className="text-note text-muted">{who(n.author_id)} · {formatDateTime(n.created_at)} · visible to {n.visibility}</p></li>)}</ul>)}
            <NoteForm action={addNote} orderId={id} visibilities={noteVis} />
          </section>
        </div>
      </div>
    </>
  );
}

export default function Page(props: { params: Promise<{ id: string }>; searchParams: Promise<{ back?: string }> }) {
  return <Suspense fallback={<TableSkeleton />}><Detail {...props} /></Suspense>;
}
