'use client';
import Link from 'next/link';
import { useId, useRef, useState } from 'react';
import { TARGET_FIELDS, fieldLabel, type FieldKey } from '@/lib/import/fields';
import type { Issue, RawTable, ValidatedRow } from '@/lib/import/types';
import { StatusBadge } from '@/components/ui/status-badge';

interface Preview { file: { name: string; format: 'xlsx' | 'csv'; sha256: string; sheetName: string | null; warnings: string[] }; table: RawTable; mapping: Record<string, number | null>; mappingIssues: string[]; rows: ValidatedRow[]; summary: Summary }
interface Summary { submitted: number; valid: number; invalid: number; duplicate: number }
interface Result { batch_id?: string; outcome?: string; mode?: string; submitted?: number; succeeded?: number; failed?: number; skipped?: number; rejected?: boolean; replayed?: boolean; blocked?: string; imported?: boolean }
type Edits = Record<string, Partial<Record<FieldKey, string>>>;

const input = 'w-full rounded border border-gray-400 bg-white px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-blue-700';
const btn = 'rounded bg-blue-800 px-4 py-2 text-sm font-medium text-white disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';
const outcomeTone = (o?: string) => (o === 'committed' ? 'green' : o === 'committed_valid_rows_only' ? 'yellow' : o === 'failed' || o === 'rolled_back' ? 'red' : 'gray') as 'green' | 'yellow' | 'red' | 'gray';
const OUTCOME_LABEL: Record<string, string> = { committed: 'Imported', committed_valid_rows_only: 'Imported valid rows only', failed: 'Nothing imported', rolled_back: 'Rolled back' };

async function post<T>(url: string, init: RequestInit): Promise<{ ok: true; data: T } | { ok: false; message: string; code?: string }> {
  try {
    const res = await fetch(url, { method: 'POST', credentials: 'same-origin', ...init });
    const json = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, message: json?.error?.message ?? 'The request failed. Nothing was changed.', code: json?.error?.code };
    return { ok: true, data: json as T };
  } catch { return { ok: false, message: 'The server could not be reached. Nothing was changed; check your connection and try again.' }; }
}

export function ImportWizard() {
  const uid = useId(); const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'preview' | 'validate' | 'commit' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mapping, setMapping] = useState<Record<string, number | null>>({});
  const [edits, setEdits] = useState<Edits>({}); const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [rows, setRows] = useState<ValidatedRow[]>([]); const [summary, setSummary] = useState<Summary | null>(null); const [mapIssues, setMapIssues] = useState<string[]>([]);
  const [defaultSource, setDefaultSource] = useState(''); const [overrideReason, setOverrideReason] = useState('');
  const [mode, setMode] = useState<'all_or_nothing' | 'valid_rows_only'>('all_or_nothing'); const [register, setRegister] = useState(false);
  const [key, setKey] = useState(''); const [result, setResult] = useState<Result | null>(null); const [showAll, setShowAll] = useState(false); const [confirming, setConfirming] = useState(false);
  const dlg = useRef<HTMLDialogElement>(null);

  const body = (extra: Record<string, unknown> = {}) => JSON.stringify({ table: preview!.table, mapping, edits, overrides, defaultSource: defaultSource || null, overrideReason: overrideReason || null, ...extra });
  const apply = (d: { rows: ValidatedRow[]; summary: Summary; mappingIssues: string[] }) => { setRows(d.rows); setSummary(d.summary); setMapIssues(d.mappingIssues); };

  async function onUpload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(null); setResult(null);
    const f = fileRef.current?.files?.[0]; if (!f) { setError('Choose a file first.'); return; }
    const fd = new FormData(); fd.set('file', f); fd.set('defaultSource', defaultSource);
    setBusy('preview'); const r = await post<Preview>('/api/import/preview', { body: fd }); setBusy(null);
    if (!r.ok) { setError(r.message); return; }
    setPreview(r.data); setMapping(r.data.mapping); setEdits({}); setOverrides({}); apply(r.data); setKey(crypto.randomUUID()); setShowAll(false);
  }
  async function revalidate(next?: { mapping?: Record<string, number | null>; edits?: Edits; overrides?: Record<string, boolean> }) {
    setError(null); setBusy('validate');
    const r = await post<{ rows: ValidatedRow[]; summary: Summary; mappingIssues: string[] }>('/api/import/validate', { headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ table: preview!.table, mapping: next?.mapping ?? mapping, edits: next?.edits ?? edits, overrides: next?.overrides ?? overrides, defaultSource: defaultSource || null, overrideReason: overrideReason || null }) });
    setBusy(null); if (!r.ok) { setError(r.message); return; } apply(r.data);
  }
  async function commit(allowReimport = false) {
    setConfirming(false); dlg.current?.close(); setError(null); setBusy('commit');
    const r = await post<Result>('/api/import/commit', { headers: { 'Content-Type': 'application/json' }, body: body({ mode, register, key, sha256: preview!.file.sha256, fileName: preview!.file.name, format: preview!.file.format, allowReimport }) });
    setBusy(null); if (!r.ok) { setError(r.message); return; } setResult(r.data);
  }
  const reset = () => { setPreview(null); setResult(null); setRows([]); setSummary(null); setEdits({}); setOverrides({}); setError(null); if (fileRef.current) fileRef.current.value = ''; };

  const needs = rows.filter((r) => r.status !== 'valid'); const shown = showAll ? rows.slice(0, 200) : needs.slice(0, 200);
  const blockedByMapping = mapIssues.length > 0; const willSkip = (summary?.invalid ?? 0) + (summary?.duplicate ?? 0);
  const canCommit = !!summary && !blockedByMapping && summary.valid > 0 && (mode === 'valid_rows_only' || willSkip === 0) && busy === null;
  const tableEdit = (row: number, col: FieldKey, v: string) => setEdits((e) => ({ ...e, [String(row)]: { ...(e[String(row)] ?? {}), [col]: v } }));

  if (result) return <ResultPanel result={result} onAgain={reset} onForce={result.blocked ? () => commit(true) : undefined} />;

  return (
    <div className="space-y-6">
      <section aria-labelledby={`${uid}-up`} className="rounded-lg border border-gray-200 bg-white p-4">
        <h2 id={`${uid}-up`} className="mb-2 font-semibold">1. Choose a file</h2>
        <p className="mb-3 text-sm text-gray-700">Excel (.xlsx) or CSV (UTF-8), up to 2 MB and 2000 rows. Download a template to see the columns: <a className="underline" href="/api/import/template?format=xlsx" download>Excel template</a> · <a className="underline" href="/api/import/template?format=csv" download>CSV template</a>. Nothing is saved until you confirm in step 4.</p>
        <form onSubmit={onUpload} className="flex flex-wrap items-end gap-3">
          <label className="text-sm font-medium">File<input ref={fileRef} type="file" accept=".xlsx,.csv" required className="mt-1 block text-sm font-normal" /></label>
          <label className="text-sm font-medium">Default external source <span className="font-normal text-gray-600">(optional)</span><input value={defaultSource} onChange={(e) => setDefaultSource(e.target.value)} maxLength={100} className={`${input} mt-1 w-48`} /></label>
          <button className={btn} disabled={busy !== null}>{busy === 'preview' ? 'Reading…' : preview ? 'Read a different file' : 'Read file'}</button>
        </form>
      </section>
      {error && <p role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-900">{error}</p>}

      {preview && summary && (
        <>
          <section aria-labelledby={`${uid}-map`} className="rounded-lg border border-gray-200 bg-white p-4">
            <h2 id={`${uid}-map`} className="mb-1 font-semibold">2. Check the columns</h2>
            <p className="mb-3 text-sm text-gray-700">{preview.file.name} · {preview.file.format.toUpperCase()}{preview.file.sheetName ? ` · sheet “${preview.file.sheetName}”` : ''} · {preview.table.rows.length} data rows. Match each field to a column of your file.</p>
            {preview.file.warnings.map((w) => <p key={w} className="mb-1 text-sm text-yellow-900">⚠ {w}</p>)}
            <div className="grid gap-3 md:grid-cols-3">
              {TARGET_FIELDS.map((f) => (
                <label key={f.key} className="text-sm font-medium">{f.label}{f.required ? ' *' : ''}
                  <select value={mapping[f.key] ?? ''} onChange={(e) => { const m = { ...mapping, [f.key]: e.target.value === '' ? null : Number(e.target.value) }; setMapping(m); void revalidate({ mapping: m }); }} className={`${input} mt-1`}>
                    <option value="">— not mapped —</option>{preview.table.headers.map((h, i) => <option key={i} value={i}>{h || `(column ${i + 1})`}</option>)}
                  </select></label>))}
            </div>
            {mapIssues.map((m) => <p key={m} role="alert" className="mt-2 text-sm text-red-800">{m}</p>)}
          </section>

          <section aria-labelledby={`${uid}-rows`} className="rounded-lg border border-gray-200 bg-white p-4">
            <h2 id={`${uid}-rows`} className="mb-2 font-semibold">3. Review and correct</h2>
            <p className="mb-2 text-sm" aria-live="polite"><strong>{summary.submitted}</strong> rows: <span className="text-green-800"><strong>{summary.valid}</strong> ready</span> · <span className="text-red-800"><strong>{summary.invalid}</strong> need correction</span> · <span className="text-yellow-900"><strong>{summary.duplicate}</strong> duplicates</span></p>
            <div className="mb-2 flex flex-wrap items-center gap-3 text-sm">
              <label className="flex items-center gap-1"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />Show rows that are ready too</label>
              <button type="button" className="rounded border border-gray-400 px-3 py-1" disabled={busy !== null} onClick={() => revalidate()}>{busy === 'validate' ? 'Checking…' : 'Re-check all rows'}</button>
              {needs.length > shown.length && <span className="text-gray-700">Showing the first {shown.length} of {showAll ? rows.length : needs.length}.</span>}
            </div>
            {shown.length === 0 ? <p className="rounded bg-green-50 p-3 text-sm text-green-900">{needs.length === 0 ? 'Every row is ready to import.' : 'No rows to show.'}</p> : (
              <div className="overflow-x-auto"><table className="min-w-full text-left text-sm">
                <caption className="sr-only">Typed preview of the import rows</caption>
                <thead className="bg-gray-50 text-xs uppercase text-gray-600"><tr><th scope="col" className="px-2 py-1">Row</th><th scope="col" className="px-2 py-1">Status</th><th scope="col" className="px-2 py-1">Customer</th><th scope="col" className="px-2 py-1">Phone</th><th scope="col" className="px-2 py-1">Received</th><th scope="col" className="px-2 py-1">What to fix</th></tr></thead>
                <tbody className="divide-y divide-gray-100">{shown.map((r) => <RowView key={r.row} r={r} edit={(c, v) => tableEdit(r.row, c, v)} edited={edits[String(r.row)] ?? {}} override={Boolean(overrides[String(r.row)])} setOverride={(b) => { const o = { ...overrides, [String(r.row)]: b }; setOverrides(o); }} />)}</tbody>
              </table></div>)}
            {Object.keys(edits).length + Object.values(overrides).filter(Boolean).length > 0 && <button type="button" className={`${btn} mt-3`} disabled={busy !== null} onClick={() => revalidate()}>{busy === 'validate' ? 'Checking…' : 'Apply corrections and re-check'}</button>}
            {Object.values(overrides).some(Boolean) && <label className="mt-3 block text-sm font-medium">Reason for importing possible duplicates (required)<input value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} maxLength={500} className={`${input} mt-1`} /></label>}
          </section>

          <section aria-labelledby={`${uid}-go`} className="rounded-lg border border-gray-200 bg-white p-4">
            <h2 id={`${uid}-go`} className="mb-2 font-semibold">4. Import</h2>
            <fieldset className="space-y-2 text-sm"><legend className="font-medium">If some rows have problems</legend>
              <label className="flex items-start gap-2"><input type="radio" name={`${uid}-mode`} checked={mode === 'all_or_nothing'} onChange={() => setMode('all_or_nothing')} className="mt-1" /><span><strong>Import nothing</strong> unless every row is valid (recommended). The problems are listed so you can fix the file.</span></label>
              <label className="flex items-start gap-2"><input type="radio" name={`${uid}-mode`} checked={mode === 'valid_rows_only'} onChange={() => setMode('valid_rows_only')} className="mt-1" /><span><strong>Import only the valid rows</strong> and skip the rest. The skipped rows, with reasons, are recorded and can be downloaded.</span></label>
            </fieldset>
            <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={register} onChange={(e) => setRegister(e.target.checked)} />Register the imported orders now (otherwise they stay as New submissions)</label>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" className={btn} disabled={!canCommit} onClick={() => { setConfirming(true); dlg.current?.showModal(); }}>{busy === 'commit' ? 'Importing…' : `Import ${summary.valid} order${summary.valid === 1 ? '' : 's'}…`}</button>
              {!canCommit && busy === null && <span className="text-sm text-gray-700">{blockedByMapping ? 'Fix the column mapping first.' : summary.valid === 0 ? 'No row is valid yet.' : 'Some rows still have problems: correct them, or choose “Import only the valid rows”.'}</span>}
            </div>
          </section>
          <dialog ref={dlg} aria-labelledby={`${uid}-cd`} className="m-auto w-full max-w-md rounded-lg p-0 backdrop:bg-black/40" onClose={() => setConfirming(false)}>
            <div className="space-y-3 p-5"><h2 id={`${uid}-cd`} className="text-lg font-semibold">Import now?</h2>
              <p className="text-sm">{mode === 'all_or_nothing' ? <>All <strong>{summary.valid}</strong> orders will be created together or not at all.</> : <><strong>{summary.valid}</strong> orders will be created; <strong>{willSkip}</strong> row{willSkip === 1 ? '' : 's'} will be skipped and listed in the report.</>}{register ? ' They will be registered.' : ''} The server checks every row again first.</p>
              <div className="flex justify-end gap-2"><button type="button" className="rounded border border-gray-400 px-3 py-1.5 text-sm" onClick={() => dlg.current?.close()}>Cancel</button><button type="button" className={btn} disabled={!confirming} onClick={() => commit(false)}>Import</button></div></div>
          </dialog>
        </>
      )}
    </div>
  );
}

function RowView({ r, edit, edited, override, setOverride }: { r: ValidatedRow; edit: (c: FieldKey, v: string) => void; edited: Partial<Record<FieldKey, string>>; override: boolean; setOverride: (b: boolean) => void }) {
  const cols = Array.from(new Set(r.issues.map((i) => i.column).filter((c): c is FieldKey => c !== null)));
  const tone = r.status === 'valid' ? 'green' : r.status === 'duplicate' ? 'yellow' : 'red';
  const suspected = r.issues.some((i) => i.code === 'duplicate_suspected' || (i.code === 'duplicate_in_file' && i.column === null));
  return (
    <tr className="align-top">
      <td className="px-2 py-1 font-medium">{r.row}</td><td className="px-2 py-1"><StatusBadge status={r.status === 'valid' ? 'Ready' : r.status === 'duplicate' ? 'Duplicate' : 'Needs correction'} tone={tone} /></td>
      <td className="px-2 py-1">{r.values.customer_name || '—'}</td><td className="px-2 py-1">{r.values.customer_phone || '—'}</td><td className="px-2 py-1">{r.values.order_received_at || '—'}</td>
      <td className="px-2 py-1">
        {r.issues.map((i: Issue, k) => <p key={k} className="text-red-800">{i.column ? `${fieldLabel(i.column)}: ` : ''}{i.message}</p>)}
        {cols.length > 0 && <div className="mt-1 grid gap-1 md:grid-cols-2">{cols.map((c) => <label key={c} className="text-xs">{fieldLabel(c)}<input className={input} aria-label={`Row ${r.row} ${fieldLabel(c)}`} value={edited[c] ?? r.values[c] ?? ''} onChange={(e) => edit(c, e.target.value)} /></label>)}</div>}
        {suspected && <label className="mt-1 flex items-center gap-2 text-xs"><input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} />Import anyway (this is a different order)</label>}
      </td>
    </tr>
  );
}

function ResultPanel({ result, onAgain, onForce }: { result: Result; onAgain: () => void; onForce?: () => void }) {
  if (result.blocked) return (
    <div role="alert" className="rounded-lg border border-yellow-400 bg-yellow-50 p-4 text-sm text-yellow-900">
      <p className="font-medium">This exact file was already imported.</p>
      <p className="mt-1">Importing it again would find every row as a duplicate. <Link className="underline" href={`/orders/import/${result.batch_id}`}>See the earlier import</Link>.</p>
      <div className="mt-3 flex gap-2">{onForce && <button type="button" onClick={onForce} className="rounded border border-yellow-800 px-3 py-1.5">Import it again anyway</button>}<button type="button" onClick={onAgain} className="rounded border border-gray-400 px-3 py-1.5">Choose another file</button></div>
    </div>
  );
  const o = result.outcome ?? '';
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4" role="status">
      <h2 className="mb-2 text-lg font-semibold">Import result <StatusBadge status={OUTCOME_LABEL[o] ?? o} tone={outcomeTone(o)} /></h2>
      <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-5">
        {[['Submitted', result.submitted], ['Imported', result.succeeded], ['Failed', result.failed], ['Skipped (duplicates)', result.skipped]].map(([k, v]) => <div key={String(k)}><dt className="text-xs uppercase text-gray-600">{k}</dt><dd className="text-2xl font-semibold">{v ?? 0}</dd></div>)}
        <div><dt className="text-xs uppercase text-gray-600">Batch</dt><dd className="break-all text-xs">{result.batch_id}</dd></div>
      </dl>
      {result.rejected && <p className="mt-3 text-sm text-red-900">The batch was rejected as a whole because some rows have problems, so <strong>nothing was imported</strong>. Fix the rows (or choose “Import only the valid rows”) and import again.</p>}
      {result.replayed && <p className="mt-3 text-sm text-gray-700">This was a repeat of an earlier request; nothing was imported twice.</p>}
      <div className="mt-4 flex flex-wrap gap-2 text-sm">
        <Link className="rounded bg-blue-800 px-3 py-1.5 text-white" href={`/orders/import/${result.batch_id}`}>View batch details</Link>
        {(result.failed ?? 0) + (result.skipped ?? 0) > 0 && <><a className="rounded border border-gray-400 px-3 py-1.5" href={`/api/import/${result.batch_id}/errors?format=xlsx`} download>Error report (.xlsx)</a><a className="rounded border border-gray-400 px-3 py-1.5" href={`/api/import/${result.batch_id}/errors?format=csv`} download>Error report (.csv)</a></>}
        <button type="button" onClick={onAgain} className="rounded border border-gray-400 px-3 py-1.5">Import another file</button>
      </div>
    </div>
  );
}
