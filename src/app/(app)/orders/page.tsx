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
      <Link href="/orders/new" className="rounded bg-blue-800 px-4 py-2 text-sm font-medium text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">Add order</Link>
      {canImport && <><Link href="/orders/import" className="rounded border border-blue-800 px-4 py-2 text-sm font-medium text-blue-900">Import from Excel / CSV</Link><Link href="/orders/import/history" className="text-sm text-blue-800 underline">Import history</Link></>}
      <ExportLinks endpoint="/api/export/orders" params={params} extra={{ scope: 'all' }} />
    </div>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<RawParams> }) {
  return <OrdersListPage title="Add & Manage Orders" base="/orders" scope="all" searchParams={searchParams} emptyText="There are no orders yet." extra={<Suspense fallback={null}><Actions searchParams={searchParams} /></Suspense>} />;
}
