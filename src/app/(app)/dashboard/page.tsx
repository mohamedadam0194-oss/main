import type { Metadata } from 'next';
import { PageHeader, PendingModule } from '@/components/ui/states';

export const metadata: Metadata = { title: 'Overview Dashboard' };

export default function Page() {
  return (
    <>
      <PageHeader title="Overview Dashboard" />
      <PendingModule part="Part 13">The KPI cards and charts need the KPI engine (Part 12) first. No figures are shown until they can be calculated from real orders.</PendingModule>
    </>
  );
}
