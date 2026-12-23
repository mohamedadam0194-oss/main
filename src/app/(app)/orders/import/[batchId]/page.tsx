import Link from 'next/link';
import { Suspense } from 'react';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { getSessionProfile } from '@/server/session';
import { createClient } from '@/lib/supabase/server';
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from '@/components/ui/states';
import { StatusBadge } from '@/components/ui/status-badge';
import { formatDateTime } from '@/lib/format';
import { fieldLabel } from '@/lib/import/fields';

export const metadata = { title: 'Import batch' };
const LABEL: Record<string, string> = { committed: 'Imported', committed_valid_rows_only: 'Imported valid rows only', failed: 'Nothing imported', rolled_back: 'Rolled back' };

async function Batch({ params }: { params: Promise<{ batchId: string }> }) {
  const { batchId } = await params; if (!z.string().uuid().safeParse(batchId).success) notFound();
  const me = await getSessionProfile(); if (!me) redirect('/login');
  if (!['administrator', 'sales_operations'].includes(me.role)) redirect('/forbidden');
  const db = await createClient();
  const [b, e, o] = await Promise.all([
    db.from('import_history_api').select('*').eq('id', batchId).maybeSingle(),
    db.from('import_errors_api').select('row_number, column_name, error_code, message, raw_value').eq('batch_id', batchId).order('row_number').limit(500),
    db.from('orders_api').select('id, order_number, customer_name, import_row_number').eq('import_batch_id', batchId).order('import_row_number').limit(50),
  ]);
  if (b.error || e.error || o.error) return <ErrorState title="This import could not be loaded" retryHref={`/orders/import/${batchId}`} />;
  if (!b.data) notFound();
  const x = b.data;
  return (
    <>
      <section className="mb-6 rounded-group border border-line bg-surface p-4">
        <h2 className="mb-2 text-section">{x.file_name} <StatusBadge status={LABEL[x.outcome ?? ''] ?? x.outcome} tone={x.outcome === 'committed' ? 'green' : x.outcome === 'committed_valid_rows_only' ? 'yellow' : 'red'} /></h2>
        <dl className="grid grid-cols-2 gap-3 text-body md:grid-cols-6">
          {[['Submitted', x.rows_submitted], ['Imported', x.rows_succeeded], ['Failed', x.rows_failed], ['Skipped (duplicates)', x.rows_skipped], ['Format', String(x.format).toUpperCase()], ['Mode', x.mode === 'all_or_nothing' ? 'All or nothing' : 'Valid rows only']].map(([k, v]) => <div key={String(k)}><dt className="text-note text-muted">{k}</dt><dd className="text-lg font-semibold">{v}</dd></div>)}
        </dl>
        <p className="mt-2 text-body text-ink">Batch <span className="break-all font-mono text-note">{x.id}</span> · operator {x.operator_name ?? '—'} · started {formatDateTime(x.created_at)} · finished {formatDateTime(x.completed_at)}{x.register_orders ? ' · orders registered on import' : ''}{x.rejected ? ' · rejected as a whole (nothing imported)' : ''}</p>
        {(e.data ?? []).length > 0 && <p className="mt-3 flex gap-2 text-body"><a className="inline-flex min-h-10 items-center rounded-control border border-control px-3" href={`/api/import/${x.id}/errors?format=xlsx`} download>Error report (.xlsx)</a><a className="inline-flex min-h-10 items-center rounded-control border border-control px-3" href={`/api/import/${x.id}/errors?format=csv`} download>Error report (.csv)</a></p>}
      </section>
      <section aria-labelledby="er" className="mb-6"><h2 id="er" className="mb-2 text-section">Row problems ({(e.data ?? []).length}{(e.data ?? []).length === 500 ? '+' : ''})</h2>
        {(e.data ?? []).length === 0 ? <EmptyState title="No row had a problem" /> : (
          <div className="overflow-x-auto rounded-group border border-line bg-surface"><table className="min-w-full text-start text-body"><caption className="sr-only">Row-level problems</caption>
            <thead className="bg-sunken text-note text-muted"><tr><th scope="col" className="px-3 py-2">Row</th><th scope="col" className="px-3 py-2">Column</th><th scope="col" className="px-3 py-2">Reason</th><th scope="col" className="px-3 py-2">Value in file</th></tr></thead>
            <tbody className="divide-y divide-line">{(e.data ?? []).map((r, i) => <tr key={i}><td className="px-3 py-2">{r.row_number}</td><td className="px-3 py-2">{r.column_name ? fieldLabel(r.column_name) : '—'}</td><td className="px-3 py-2">{r.message}</td><td className="px-3 py-2">{r.raw_value ?? '—'}</td></tr>)}</tbody></table></div>)}
      </section>
      <section aria-labelledby="co"><h2 id="co" className="mb-2 text-section">Orders created ({x.rows_succeeded})</h2>
        {(o.data ?? []).length === 0 ? <EmptyState title="No orders were created by this import" /> : (
          <ul className="grid gap-1 text-body md:grid-cols-2">{(o.data ?? []).map((r) => <li key={r.id}>Row {r.import_row_number} → <Link className="inline-flex min-h-11 items-center text-brand underline" href={`/orders/${r.id}`}>{r.order_number}</Link> · {r.customer_name}</li>)}{(x.rows_succeeded ?? 0) > 50 && <li className="text-ink">…and {(x.rows_succeeded ?? 0) - 50} more (search by batch in the exports).</li>}</ul>)}
      </section>
    </>
  );
}
export default function Page(props: { params: Promise<{ batchId: string }> }) {
  return (<><p className="mb-2 text-body"><Link href="/orders/import/history" className="inline-flex min-h-11 items-center text-brand underline">← Import history</Link></p><PageHeader title="Import batch" /><Suspense fallback={<TableSkeleton />}><Batch {...props} /></Suspense></>);
}
