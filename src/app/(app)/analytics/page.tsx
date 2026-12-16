import type { Metadata } from 'next';
import { PageHeader, PendingModule } from '@/components/ui/states';
import { SlaPerformance } from '@/components/analytics/sla-performance';
import type { RawParams } from '@/lib/list-query';

export const metadata: Metadata = { title: 'Full Analytics & Business Intelligence' };

export default function Page({ searchParams }: { searchParams: Promise<RawParams> }) {
  return (
    <>
      <PageHeader title="Full Analytics & Business Intelligence" />
      <SlaPerformance searchParams={searchParams} />
      <PendingModule part="Parts 12–18">Sales, warehouse, delivery, Finance and bottleneck analytics are built after the KPI engine. Only the SLA performance table above is available now.</PendingModule>
    </>
  );
}
