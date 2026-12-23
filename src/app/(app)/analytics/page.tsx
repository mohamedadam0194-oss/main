import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageHeader } from '@/components/ui/states';
import { SlaPerformance } from '@/components/analytics/sla-performance';
import { AnalyticsMain, AnalyticsTabs, parseTab } from '@/components/analytics/analytics-page';
import type { RawParams } from '@/lib/list-query';

export const metadata: Metadata = { title: 'Full Analytics & Business Intelligence' };

async function Body({ searchParams }: { searchParams: Promise<RawParams> }) {
  const raw = await searchParams; const tab = parseTab(raw.tab);
  return (
    <>
      <AnalyticsTabs raw={raw} tab={tab} />
      {tab === 'sla' ? <SlaPerformance searchParams={searchParams} /> : <AnalyticsMain searchParams={searchParams} tab={tab} />}
    </>
  );
}
export default function Page({ searchParams }: { searchParams: Promise<RawParams> }) {
  return (
    <>
      <PageHeader title="Full Analytics & Business Intelligence" />
      <Suspense fallback={null}><Body searchParams={searchParams} /></Suspense>
    </>
  );
}
