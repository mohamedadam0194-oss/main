import Link from 'next/link';
import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { getSessionProfile } from '@/server/session';
import { createClient } from '@/lib/supabase/server';
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from '@/components/ui/states';
import { StatusBadge } from '@/components/ui/status-badge';
import { formatDateTime } from '@/lib/format';

export const metadata = { title: 'Import history' };
const LABEL: Record<string, string> = { committed: 'Imported', committed_valid_rows_only: 'Valid rows only', failed: 'Nothing imported', rolled_back: 'Rolled back', pending: 'Pending', validated: 'Validated' };
const TONE: Record<string, 'green' | 'yellow' | 'red' | 'gray'> = { committed: 'green', committed_valid_rows_only: 'yellow', failed: 'red', rolled_back: 'red' };

async function History() {
  const me = await getSessionProfile(); if (!me) redirect('/login');
  if (!['administrator', 'sales_operations'].includes(me.role)) redirect('/forbidden');
  const db = await createClient();
  const { data, error } = await db.from('import_history_api').select('*').order('created_at', { ascending: false }).limit(100);
  if (error) return <ErrorState title="Import history could not be loaded" retryHref="/orders/import/history" />;
  if (!data || data.length === 0) return <EmptyState title="No imports yet">Imported files appear here with their outcome and counts.</EmptyState>;
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white"><table className="min-w-full text-left text-sm">
      <caption className="sr-only">Import batches</caption>
      <thead className="bg-gray-50 text-xs uppercase text-gray-600"><tr>{['When', 'File', 'Format', 'Mode', 'Outcome', 'Submitted', 'Imported', 'Failed', 'Skipped', 'Operator'].map((h) => <th key={h} scope="col" className="px-3 py-2">{h}</th>)}</tr></thead>
      <tbody className="divide-y divide-gray-100">{data.map((b) => (
        <tr key={b.id}><td className="px-3 py-2"><Link className="text-blue-800 underline" href={`/orders/import/${b.id}`}>{formatDateTime(b.created_at)}</Link></td><td className="px-3 py-2">{b.file_name}</td><td className="px-3 py-2 uppercase">{b.format}</td>
          <td className="px-3 py-2">{b.mode === 'all_or_nothing' ? 'All or nothing' : 'Valid rows only'}</td><td className="px-3 py-2"><StatusBadge status={LABEL[b.outcome ?? ''] ?? b.outcome} tone={TONE[b.outcome ?? ''] ?? 'gray'} /></td>
          <td className="px-3 py-2">{b.rows_submitted}</td><td className="px-3 py-2">{b.rows_succeeded}</td><td className="px-3 py-2">{b.rows_failed}</td><td className="px-3 py-2">{b.rows_skipped}</td><td className="px-3 py-2">{b.operator_name ?? '—'}</td></tr>))}</tbody>
    </table></div>
  );
}
export default function Page() {
  return (<><p className="mb-2 text-sm"><Link href="/orders/import" className="text-blue-800 underline">← Import orders</Link></p><PageHeader title="Import history" /><Suspense fallback={<TableSkeleton />}><History /></Suspense></>);
}
