import type { Metadata } from 'next';
import { OrdersListPage } from '@/components/orders/orders-list-page';
import { PendingModule } from '@/components/ui/states';
import type { RawParams } from '@/lib/list-query';

export const metadata: Metadata = { title: 'Pending Orders' };

export default function Page({ searchParams }: { searchParams: Promise<RawParams> }) {
  return <OrdersListPage title="Pending Orders" base="/pending" scope="pending" searchParams={searchParams} emptyText="No orders are waiting for warehouse work."
    extra={<div className="mb-4"><PendingModule part="Part 07">The seven operational queues, waiting-time and SLA columns are not built yet. This list shows every order that is not yet delivered or cancelled.</PendingModule></div>} />;
}
