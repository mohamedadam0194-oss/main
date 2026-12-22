import type { Metadata } from 'next';
import { PageHeader, PendingModule } from '@/components/ui/states';
import { SlaPerformance } from '@/components/analytics/sla-performance';
import { AnalyticsMain, WarehouseDeliverySections } from '@/components/analytics/analytics-page';
import type { RawParams } from '@/lib/list-query';

export const metadata: Metadata = { title: 'Full Analytics & Business Intelligence' };

export default function Page({ searchParams }: { searchParams: Promise<RawParams> }) {
  return (
    <>
      <PageHeader title="Full Analytics & Business Intelligence" />
      <AnalyticsMain searchParams={searchParams} />
      <WarehouseDeliverySections searchParams={searchParams} />
      <details open id="sla" className="mb-4 rounded-lg border border-gray-200 bg-gray-50"><summary className="cursor-pointer px-3 py-2.5 text-base font-semibold">SLA performance</summary><div className="p-3 pt-1"><SlaPerformance searchParams={searchParams} /></div></details>
      <PendingModule part="Parts 17–18">End-to-end operational efficiency and bottleneck analysis are built next. Advanced overview, Sales, warehouse, delivery, Finance and SLA analytics are available now.</PendingModule>
    </>
  );
}
