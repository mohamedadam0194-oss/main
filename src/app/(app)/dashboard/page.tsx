import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHeader } from '@/components/ui/states';
import { DashboardPage } from '@/components/dashboard/dashboard-page';
import type { RawParams } from '@/lib/list-query';

export const metadata: Metadata = { title: 'Overview Dashboard' };

export default function Page({ searchParams }: { searchParams: Promise<RawParams> }) {
  return (
    <>
      <PageHeader title="Overview Dashboard">
        <nav aria-label="Detail pages" className="flex flex-wrap gap-3 text-sm"><Link href="/orders" className="text-blue-800 underline">Manage orders</Link><Link href="/pending" className="text-blue-800 underline">Pending orders</Link><Link href="/delivered" className="text-blue-800 underline">Delivered orders</Link><Link href="/analytics" className="text-blue-800 underline">Full analytics</Link></nav>
      </PageHeader>
      <DashboardPage searchParams={searchParams} />
    </>
  );
}
