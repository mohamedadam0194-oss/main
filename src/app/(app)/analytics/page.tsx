import type { Metadata } from 'next';
import { PageHeader, PendingModule } from '@/components/ui/states';

export const metadata: Metadata = { title: 'Full Analytics & Business Intelligence' };

export default function Page() {
  return (
    <>
      <PageHeader title="Full Analytics & Business Intelligence" />
      <PendingModule part="Parts 12–18">Sales, warehouse, delivery, Finance and bottleneck analytics are built after the KPI engine.</PendingModule>
    </>
  );
}
