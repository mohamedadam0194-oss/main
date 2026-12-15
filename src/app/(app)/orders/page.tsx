import type { Metadata } from 'next';
import Link from 'next/link';
import { OrdersListPage } from '@/components/orders/orders-list-page';
import { PendingModule } from '@/components/ui/states';
import type { RawParams } from '@/lib/list-query';

export const metadata: Metadata = { title: 'Add & Manage Orders' };

export default function Page({ searchParams }: { searchParams: Promise<RawParams> }) {
  return <OrdersListPage title="Add & Manage Orders" base="/orders" scope="all" searchParams={searchParams} emptyText="There are no orders yet."
    extra={<div className="mb-4 flex flex-wrap items-center gap-3">
      <Link href="/orders/new" className="rounded bg-blue-800 px-4 py-2 text-sm font-medium text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">Add order</Link>
      <PendingModule part="Part 10">Import and export of orders are not available yet, so no import or export controls are shown.</PendingModule>
    </div>} />;
}
