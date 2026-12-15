import type { Metadata } from 'next';
import { PendingPage } from '@/components/orders/pending-page';
import type { RawParams } from '@/lib/list-query';

export const metadata: Metadata = { title: 'Pending Orders' };

export default function Page({ searchParams }: { searchParams: Promise<RawParams> }) {
  return <PendingPage searchParams={searchParams} />;
}
