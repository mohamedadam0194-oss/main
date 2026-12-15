import type { Metadata } from 'next';
import { OrdersListPage } from '@/components/orders/orders-list-page';
import { PendingModule } from '@/components/ui/states';
import type { RawParams } from '@/lib/list-query';

export const metadata: Metadata = { title: 'Delivered Orders' };

export default function Page({ searchParams }: { searchParams: Promise<RawParams> }) {
  return <OrdersListPage title="Delivered Orders" base="/delivered" scope="delivered" searchParams={searchParams} emptyText="No orders have been delivered yet."
    extra={<div className="mb-4"><PendingModule part="Part 08">The Pending-Confirmation / Confirmed sections and the verification and payment check-boxes are not built yet. Open an order to use its verify and payment actions. The date filter here uses the received date.</PendingModule></div>} />;
}
