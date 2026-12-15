import { Suspense } from 'react';
import { requireSession } from '@/server/session';
import { createClient } from '@/lib/supabase/server';
import { EmptyState, ErrorState, PageHeader, PendingModule, TableSkeleton } from '@/components/ui/states';
import { formatDateTime } from '@/lib/format';

export const metadata = { title: 'System settings' };

async function Settings() {
  await requireSession('/admin/settings');      // authoritative, administrator-only
  const db = await createClient();
  const { data, error } = await db.from('app_settings').select('id, key, value, effective_from, reason').order('key').order('effective_from', { ascending: false });
  if (error) return <ErrorState title="Settings could not be loaded" retryHref="/admin/settings" />;
  return (
    <>
      <PendingModule part="Part 09 (SLA and calendars)">Editing settings is not available yet, so no edit controls are shown. Below is what is currently configured (history is append-only).</PendingModule>
      <div className="mt-4">
        {(data ?? []).length === 0 ? <EmptyState title="No settings have been recorded">Defaults in docs/DECISIONS.md apply until settings are configured.</EmptyState> : (
          <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white"><table className="min-w-full text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-600"><tr><th scope="col" className="px-3 py-2">Key</th><th scope="col" className="px-3 py-2">Value</th><th scope="col" className="px-3 py-2">Effective from</th><th scope="col" className="px-3 py-2">Reason</th></tr></thead>
            <tbody className="divide-y divide-gray-100">{(data ?? []).map((s) => <tr key={s.id}><td className="px-3 py-2 font-mono">{s.key}</td><td className="px-3 py-2 font-mono">{JSON.stringify(s.value)}</td><td className="px-3 py-2">{formatDateTime(s.effective_from)}</td><td className="px-3 py-2">{s.reason ?? '—'}</td></tr>)}</tbody>
          </table></div>)}
      </div>
    </>
  );
}
export default function Page() {
  return <><PageHeader title="System settings" /><Suspense fallback={<TableSkeleton rows={3} />}><Settings /></Suspense></>;
}
