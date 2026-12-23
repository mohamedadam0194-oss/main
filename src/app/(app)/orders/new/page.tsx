import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getSessionProfile } from '@/server/session';
import { createClient } from '@/lib/supabase/server';
import { OrderForm } from '@/components/orders/order-form';
import { ErrorState, PageHeader, TableSkeleton, EmptyState } from '@/components/ui/states';
import { isoToLocalInput } from '@/lib/date-presets';
import { createOrderAction } from './actions';

export const metadata = { title: 'New order' };

async function NewOrder() {
  const me = await getSessionProfile(); if (!me) redirect('/login');
  if (!['administrator', 'sales_operations', 'sales'].includes(me.role)) redirect('/forbidden');
  const db = await createClient();
  let q = db.from('sales_representatives').select('id, name, profile_id').eq('active', true).order('name');
  if (me.role === 'sales') q = q.eq('profile_id', me.id);        // Sales submit only for their own representative record
  const { data: reps, error } = await q;
  if (error) return <ErrorState title="The form could not be prepared" retryHref="/orders/new" />;
  if (!reps || reps.length === 0) return me.role === 'sales'
    ? <EmptyState title="No sales representative is linked to your account">Ask an administrator to link your user to a sales representative before submitting orders.</EmptyState>
    : <EmptyState title="No sales representatives yet">An administrator adds them by name in Settings, then they can be chosen here.</EmptyState>;
  const canRegister = me.role !== 'sales';
  return (
    <OrderForm mode="create" action={createOrderAction} reps={reps.map((r) => ({ id: r.id, name: r.name }))} canRegister={canRegister}
      defaults={{ receivedAt: isoToLocalInput(new Date().toISOString()), repId: reps.length === 1 ? reps[0].id : '' }} hidden={{}} cancelHref="/orders"
      protectedStatuses={{ order: 'New', warehouse: null, delivery: 'Not Delivered', confirmation: 'Pending Confirmation', payment: 'Pending', department: null }} />
  );
}
export default function Page() {
  return (
    <>
      <p className="mb-2 text-body"><Link href="/orders" className="inline-flex min-h-11 items-center text-brand underline">← Back to orders</Link></p>
      <PageHeader title="New order" />
      <Suspense fallback={<TableSkeleton rows={5} />}><NewOrder /></Suspense>
    </>
  );
}
