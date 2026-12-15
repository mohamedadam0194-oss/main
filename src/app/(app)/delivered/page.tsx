import type { Metadata } from 'next';
import { DeliveredPage } from '@/components/orders/delivered-page';
import type { RawParams } from '@/lib/list-query';

export const metadata: Metadata = { title: 'Delivered Orders' };

export default function Page({ searchParams }: { searchParams: Promise<RawParams> }) {
  return <DeliveredPage searchParams={searchParams} />;
}
