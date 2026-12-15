import { Suspense } from 'react';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { getSessionProfile } from '@/server/session';
import { createClient } from '@/lib/supabase/server';
import { OrderForm } from '@/components/orders/order-form';
import { ErrorState, PageHeader, TableSkeleton, EmptyState } from '@/components/ui/states';
import { isoToLocalInput } from '@/lib/date-presets';
import { canEditOrder } from '@/domain/edit-rules';
import { updateOrderAction } from './actions';

export const metadata = { title: 'Edit order' };

async function Edit({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const me = await getSessionProfile(); if (!me) redirect('/login');
  const db = await createClient();
  const [o, reps] = await Promise.all([db.from('orders_api').select('*').eq('id', id).maybeSingle(), db.from('sales_representatives').select('id, name').eq('active', true).order('name')]);
  if (o.error || reps.error) return <ErrorState title="The order could not be loaded" retryHref={`/orders/${id}/edit`} />;
  const order = o.data; if (!order) notFound();
  if (!canEditOrder(me.role, order)) return <EmptyState title="You cannot edit this order">{me.role === 'sales' ? 'Sales can edit their own orders until they are registered.' : 'Completed and cancelled orders can only be corrected by an administrator.'}</EmptyState>;
  const info = order.additional_info && typeof order.additional_info === 'object' && !Array.isArray(order.additional_info) ? Object.entries(order.additional_info as Record<string, unknown>).map(([k, v]) => `${k}: ${String(v)}`).join('\n') : '';
  const repOptions = me.role === 'sales' ? (reps.data ?? []).filter((r) => r.id === order.sales_representative_id) : (reps.data ?? []);
  return (
    <OrderForm mode="edit" action={updateOrderAction} reps={repOptions} canRegister={false} cancelHref={`/orders/${id}`}
      hidden={{ orderId: id, version: String(order.row_version) }}
      defaults={{ repId: order.sales_representative_id ?? '', customerName: order.customer_name ?? '', customerPhone: order.customer_phone ?? '', receivedAt: isoToLocalInput(order.order_received_at),
        expectedCollectionAt: isoToLocalInput(order.expected_collection_at), amount: order.order_amount ?? '', description: order.order_description ?? '', orderType: order.order_type ?? '', notes: order.notes ?? '', additionalInfo: info }}
      protectedStatuses={{ order: order.order_status ?? '', warehouse: order.warehouse_status, delivery: order.delivery_status ?? '', confirmation: order.delivery_confirmation_status ?? '', payment: order.payment_status ?? '', department: order.responsible_department_name }} />
  );
}
export default function Page(props: { params: Promise<{ id: string }> }) {
  return (
    <>
      <PageHeader title="Edit order" />
      <Suspense fallback={<TableSkeleton rows={5} />}><Edit {...props} /></Suspense>
    </>
  );
}
