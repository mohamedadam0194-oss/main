import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { OrdersListPage } from '@/components/orders/orders-list-page';
import { ExportLinks } from '@/components/ui/export-links';
import { getSessionProfile } from '@/server/session';
import type { RawParams } from '@/lib/list-query';

export const metadata: Metadata = { title: 'Add & Manage Orders' };

async function Actions({ searchParams }: { searchParams: Promise<RawParams> }) {
  const params = await searchParams; const me = await getSessionProfile();
  const canImport = me?.role === 'administrator' || me?.role === 'sales_operations';
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <Link href="/orders/new" className="rounded-control bg-brand px-4 py-2 text-body font-medium text-on-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">Add order</Link>
      {canImport && <><Link href="/orders/import" className="rounded-control border border-brand px-4 py-2 text-body font-medium text-brand">Import from Excel / CSV</Link><Link href="/orders/import/history" className="text-body text-brand underline">Import history</Link></>}
      <ExportLinks endpoint="/api/export/orders" params={params} extra={{ scope: 'all' }} />
    </div>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<RawParams> }) {
  return <OrdersListPage title="Add & Manage Orders" base="/orders" scope="all" searchParams={searchParams} emptyText="There are no orders yet." extra={<Suspense fallback={null}><Actions searchParams={searchParams} /></Suspense>} />;
}
