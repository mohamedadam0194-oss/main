import type { Metadata } from 'next';
import { OrdersListPage } from '@/components/orders/orders-list-page';
import { PendingModule } from '@/components/ui/states';
import type { RawParams } from '@/lib/list-query';

export const metadata: Metadata = { title: 'Add & Manage Orders' };

export default function Page({ searchParams }: { searchParams: Promise<RawParams> }) {
  return <OrdersListPage title="Add & Manage Orders" base="/orders" scope="all" searchParams={searchParams} emptyText="There are no orders yet."
    extra={<div className="mb-4"><PendingModule part="Part 06">The order form (create, edit, duplicate checks and import) is not available yet, so there is no Add button. Existing orders can be searched, filtered and opened here.</PendingModule></div>} />;
}
