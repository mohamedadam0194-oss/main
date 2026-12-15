import type { Metadata } from 'next';
import { PageHeader, PendingModule } from '@/components/ui/states';

export const metadata: Metadata = { title: 'Reports & Complete History' };

export default function Page() {
  return (
    <>
      <PageHeader title="Reports & Complete History" />
      <PendingModule part="Part 19">History search and the CSV/XLSX export families are built there. No export button is shown because none works yet.</PendingModule>
    </>
  );
}
