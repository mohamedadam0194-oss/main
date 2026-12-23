import Link from 'next/link';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { getSessionProfile } from '@/server/session';
import { availableActions, type OrderState } from '@/domain/available-commands';
import { StatusBadge } from '@/components/ui/status-badge';
import { formatDateTime, formatDuration } from '@/lib/format';
import { SheetFrame } from './sheet-frame';
import { BTN_PRIMARY, BTN_SECONDARY } from '@/components/ui/styles';

/** Read-only summary of one order, opened from a list row. Doing something (verify, confirm, cancel…) happens on the order page, with its confirmation and reason fields. */
export async function OrderSheet({ id }: { id: string }) {
  if (!z.string().uuid().safeParse(id).success) return null;
  const me = await getSessionProfile(); if (!me) return null;
  const db = await createClient();
  const { data: o, error } = await db.from('orders_api').select('*').eq('id', id).maybeSingle();
  if (error) return <SheetFrame title="Order"><p role="alert" className="text-late-text">This order could not be loaded. <Link href={`/orders/${id}`} className="underline">Open the order page</Link></p></SheetFrame>;
  if (!o) return <SheetFrame title="Order"><p>This order is not available to you.</p></SheetFrame>;   // missing and not-visible look the same, as on the order page
  const next = availableActions(o as never as OrderState, me.role)[0];
  return <SheetFrame title={`Order ${o.order_number}`}><OrderSheetBody id={id} o={o as Record<string, unknown>} next={next?.label ?? null} /></SheetFrame>;
}

/** The sheet's content, separate from loading so the sample screens can render it with fixed data. */
export function OrderSheetBody({ id, o, next }: { id: string; o: Record<string, unknown>; next: string | null }) {
  const r = o; const s = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : null);
  const row = (k: string, v: React.ReactNode) => <div className="flex justify-between gap-4 py-2"><dt className="text-note text-muted">{k}</dt><dd className="text-body text-end">{v ?? '—'}</dd></div>;
  return (
    <>
      <p className="text-body"><bdi>{s('customer_name') ?? '—'}</bdi></p>
      <div className="mt-3 flex flex-wrap gap-2"><StatusBadge status={s('order_status')} /><StatusBadge status={s('delivery_status')} /><StatusBadge status={s('payment_status')} /></div>
      {s('delay_reason') && <p className="mt-3 rounded-control bg-late-bg p-2 text-body text-late-text"><b>Delay reason:</b> {s('delay_reason')}</p>}
      <dl className="mt-3 divide-y divide-line">
        {row('Warehouse', <StatusBadge status={s('warehouse_status')} />)}{row('Delivery check', <StatusBadge status={s('delivery_confirmation_status')} />)}
        {row('Received', formatDateTime(s('order_received_at')))}{row('Expected collection', formatDateTime(s('expected_collection_at')))}
        {row('Sales representative', s('sales_representative_name'))}{row('Department', s('responsible_department_name'))}
        {typeof r.waiting_seconds === 'number' && row('Waiting in stage', formatDuration(r.waiting_seconds))}
      </dl>
      <div className="mt-5 flex flex-col gap-2">
        {next && <Link href={`/orders/${id}`} prefetch={false} className={BTN_PRIMARY}>{next}</Link>}
        <Link href={`/orders/${id}`} prefetch={false} className={next ? BTN_SECONDARY : BTN_PRIMARY}>Open full order</Link>
        {next && <p className="text-note text-muted">The order page asks you to confirm before anything changes.</p>}
      </div>
    </>
  );
}
