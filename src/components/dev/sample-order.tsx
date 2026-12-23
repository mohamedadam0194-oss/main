'use client';
import { ProgressSteps } from '@/components/orders/progress-steps';
import { OrderForm } from '@/components/orders/order-form';
import { ImportWizard } from '@/components/orders/import-wizard';
import { ActionButton } from '@/components/orders/action-button';
import { NoteForm } from '@/components/orders/note-form';
import { StatusBadge } from '@/components/ui/status-badge';
import { PageHeader } from '@/components/ui/states';
import { formatDateTime } from '@/lib/format';

/** Invented data for the /dev/ui order screens. Never real. */
const M = { registered_at: '2026-03-10T08:35:00Z', warehouse_received_at: '2026-03-10T11:00:00Z', preparation_started_at: '2026-03-11T08:00:00Z', preparation_completed_at: '2026-03-11T13:00:00Z', ready_at: '2026-03-11T13:10:00Z', handover_at: '2026-03-12T10:00:00Z', delivered_at: '2026-03-12T10:20:00Z', verified_at: '2026-03-12T15:00:00Z', payment_confirmed_at: null };
const noop = async () => ({ ok: false, message: 'Sample screen — nothing is saved.' });
const dl = (k: string, v: React.ReactNode) => <div><dt className="text-note text-muted">{k}</dt><dd className="mt-0.5 text-body"><bdi>{v}</bdi></dd></div>;

export function SampleOrderPage({ stage = 'late' as 'late' | 'early' }) {
  const m = stage === 'early' ? { registered_at: M.registered_at, warehouse_received_at: M.warehouse_received_at } : M;
  return (
    <>
      <p className="mb-2 text-body"><span className="inline-flex min-h-11 items-center text-brand underline">← Back to list</span></p>
      <PageHeader title="Order SO-10482"><span className="inline-flex h-10 items-center rounded-control border border-control px-4 text-body font-medium">Edit order</span></PageHeader>
      <div className="mb-6"><ProgressSteps milestones={m} /></div>
      <section aria-labelledby="st" className="mb-6 rounded-group border border-line bg-surface p-4">
        <h2 id="st" className="mb-3 text-section">Statuses</h2>
        <dl className="grid grid-cols-2 gap-4 md:grid-cols-5">
          {dl('Order', <StatusBadge status={stage === 'early' ? 'Pending preparation' : 'Delivered'} />)}{dl('Warehouse', <StatusBadge status="Handed over" />)}{dl('Delivery', <StatusBadge status="Delivered" />)}
          {dl('Delivery confirmation', <StatusBadge status="Confirmed" />)}{dl('Payment', <StatusBadge status="Pending" />)}
        </dl>
      </section>
      <section aria-labelledby="ov" className="mb-6 rounded-group border border-line bg-surface p-4">
        <h2 id="ov" className="mb-3 text-section">Order</h2>
        <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {dl('Customer', 'Nile Trading Co.')}{dl('Phone', '+20 100 555 0101')}{dl('Sales rep', 'Mona Hassan')}{dl('Department', 'Warehouse')}
          {dl('Received', formatDateTime('2026-03-10T08:30:00Z'))}{dl('Expected collection', formatDateTime('2026-03-12T09:00:00Z'))}{dl('Amount', 'EGP 48,200.00')}{dl('Type', 'Wholesale')}
        </dl>
      </section>
      <section aria-labelledby="ac" className="mb-6 rounded-group border border-line bg-surface p-4">
        <h2 id="ac" className="mb-3 text-section">Actions</h2>
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton action={noop} label="Confirm payment" reasonRequired={false} destructive={false} payment fields={{ orderId: 'x', command: 'confirm_payment', version: '1' }} />
          <ActionButton action={noop} label="Cancel order" reasonRequired destructive fields={{ orderId: 'x', command: 'cancel', version: '1' }} />
        </div>
      </section>
      <section aria-labelledby="nt" className="max-w-xl rounded-group border border-line bg-surface p-4">
        <h2 id="nt" className="mb-3 text-section">Notes</h2><NoteForm action={noop} orderId="x" visibilities={['internal', 'sales']} />
      </section>
    </>
  );
}
const PROTECTED = { order: 'New', warehouse: null, delivery: 'Not Delivered', confirmation: 'Pending Confirmation', payment: 'Pending', department: null };
export function SampleOrderForm() {
  return (<><PageHeader title="New order" /><OrderForm mode="create" action={noop as never} reps={[{ id: 'r1', name: 'Mona Hassan' }, { id: 'r2', name: 'Karim Adel' }]} canRegister defaults={{ receivedAt: '2026-03-12T09:00' }} hidden={{}} cancelHref="/dev/ui/order-new" protectedStatuses={PROTECTED} /></>);
}
export function SampleImport() { return (<><PageHeader title="Import orders" /><ImportWizard /></>); }
