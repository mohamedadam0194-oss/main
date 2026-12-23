import Link from 'next/link';
import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/server/session';
import { ImportWizard } from '@/components/orders/import-wizard';
import { PageHeader, TableSkeleton } from '@/components/ui/states';

export const metadata = { title: 'Import orders' };

async function Gate() {
  const me = await getSessionProfile(); if (!me) redirect('/login');
  if (!['administrator', 'sales_operations'].includes(me.role)) redirect('/forbidden');
  return <ImportWizard />;
}
export default function Page() {
  return (
    <>
      <p className="mb-2 flex gap-4 text-body"><Link href="/orders" className="inline-flex min-h-11 items-center text-brand underline">← Back to orders</Link><Link href="/orders/import/history" className="inline-flex min-h-11 items-center text-brand underline">Import history</Link></p>
      <PageHeader title="Import orders" />
      <Suspense fallback={<TableSkeleton rows={3} />}><Gate /></Suspense>
    </>
  );
}
