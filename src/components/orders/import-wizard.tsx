'use client';
import Link from 'next/link';
import { useId, useRef, useState } from 'react';
import { TARGET_FIELDS, fieldLabel, type FieldKey } from '@/lib/import/fields';
import type { Issue, RawTable, ValidatedRow } from '@/lib/import/types';
import { StatusBadge } from '@/components/ui/status-badge';
import { BTN_PRIMARY, INPUT } from '@/components/ui/styles';
import { Check } from 'lucide-react';

interface Preview { file: { name: string; format: 'xlsx' | 'csv'; sha256: string; sheetName: string | null; warnings: string[] }; table: RawTable; mapping: Record<string, number | null>; mappingIssues: string[]; rows: ValidatedRow[]; summary: Summary }
interface Summary { submitted: number; valid: number; invalid: number; duplicate: number }
interface Result { batch_id?: string; outcome?: string; mode?: string; submitted?: number; succeeded?: number; failed?: number; skipped?: number; rejected?: boolean; replayed?: boolean; blocked?: string; imported?: boolean }
type Edits = Record<string, Partial<Record<FieldKey, string>>>;

const input = `${INPUT} h-9 px-2`;
const btn = BTN_PRIMARY;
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

  const step = result ? 5 : !preview ? 1 : mapIssues.length > 0 ? 2 : confirming || busy === 'commit' ? 4 : 3;
  if (result) return <ResultPanel result={result} onAgain={reset} onForce={result.blocked ? () => commit(true) : undefined} />;

  return (
    <div className="space-y-6">
      <Stepper step={step} />
      <section aria-labelledby={`${uid}-up`} className="rounded-group border border-line bg-surface p-4">
        <h2 id={`${uid}-up`} className="mb-2 text-section">1. Choose a file</h2>
        <p className="mb-3 text-body text-ink">Excel (.xlsx) or CSV (UTF-8), up to 2 MB and 2000 rows. Download a template to see the columns: <a className="underline" href="/api/import/template?format=xlsx" download>Excel template</a> · <a className="underline" href="/api/import/template?format=csv" download>CSV template</a>. Nothing is saved until you confirm in step 4.</p>
        <form onSubmit={onUpload} className="flex flex-wrap items-end gap-3">
          <label className="text-body font-medium">File<input ref={fileRef} type="file" accept=".xlsx,.csv" required className="mt-1 block text-body font-normal" /></label>
          <label className="text-body font-medium">Default external source <span className="font-normal text-muted">(optional)</span><input value={defaultSource} onChange={(e) => setDefaultSource(e.target.value)} maxLength={100} className={`${input} mt-1 w-48`} /></label>
          <button className={btn} disabled={busy !== null}>{busy === 'preview' ? 'Reading…' : preview ? 'Read a different file' : 'Read file'}</button>
        </form>
      </section>
      {error && <p role="alert" className="rounded-control border border-late-fill bg-late-bg p-3 text-body text-late-text">{error}</p>}

      {preview && summary && (
        <>
          <section aria-labelledby={`${uid}-map`} className="rounded-group border border-line bg-surface p-4">
            <h2 id={`${uid}-map`} className="mb-1 text-section">2. Check the columns</h2>
            <p className="mb-3 text-body text-ink">{preview.file.name} · {preview.file.format.toUpperCase()}{preview.file.sheetName ? ` · sheet “${preview.file.sheetName}”` : ''} · {preview.table.rows.length} data rows. Match each field to a column of your file.</p>
            {preview.file.warnings.map((w) => <p key={w} className="mb-1 text-body text-wait-text">⚠ {w}</p>)}
            <div className="grid gap-3 md:grid-cols-3">
              {TARGET_FIELDS.map((f) => (
                <label key={f.key} className="text-body font-medium">{f.label}{f.required ? ' *' : ''}
                  <select value={mapping[f.key] ?? ''} onChange={(e) => { const m = { ...mapping, [f.key]: e.target.value === '' ? null : Number(e.target.value) }; setMapping(m); void revalidate({ mapping: m }); }} className={`${input} mt-1`}>
                    <option value="">— not mapped —</option>{preview.table.headers.map((h, i) => <option key={i} value={i}>{h || `(column ${i + 1})`}</option>)}
                  </select></label>))}
            </div>
            {mapIssues.map((m) => <p key={m} role="alert" className="mt-2 text-body text-late-text">{m}</p>)}
          </section>

          <section aria-labelledby={`${uid}-rows`} className="rounded-group border border-line bg-surface p-4">
            <h2 id={`${uid}-rows`} className="mb-2 text-section">3. Review and correct</h2>
            <p className="mb-2 text-body" aria-live="polite"><strong>{summary.submitted}</strong> rows: <span className="text-done-text"><strong>{summary.valid}</strong> ready</span> · <span className="text-late-text"><strong>{summary.invalid}</strong> need correction</span> · <span className="text-wait-text"><strong>{summary.duplicate}</strong> duplicates</span></p>
            <div className="mb-2 flex flex-wrap items-center gap-3 text-body">
              <label className="flex items-center gap-1"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />Show rows that are ready too</label>
              <button type="button" className="inline-flex min-h-10 items-center rounded-control border border-control px-3" disabled={busy !== null} onClick={() => revalidate()}>{busy === 'validate' ? 'Checking…' : 'Re-check all rows'}</button>
              {needs.length > shown.length && <span className="text-ink">Showing the first {shown.length} of {showAll ? rows.length : needs.length}.</span>}
            </div>
            {shown.length === 0 ? <p className="rounded-control bg-done-bg p-3 text-body text-done-text">{needs.length === 0 ? 'Every row is ready to import.' : 'No rows to show.'}</p> : (
              <div className="overflow-x-auto"><table className="min-w-full text-start text-body">
                <caption className="sr-only">Typed preview of the import rows</caption>
                <thead className="bg-sunken text-note text-muted"><tr><th scope="col" className="px-2 py-1">Row</th><th scope="col" className="px-2 py-1">Status</th><th scope="col" className="px-2 py-1">Customer</th><th scope="col" className="px-2 py-1">Phone</th><th scope="col" className="px-2 py-1">Received</th><th scope="col" className="px-2 py-1">What to fix</th></tr></thead>
                <tbody className="divide-y divide-line">{shown.map((r) => <RowView key={r.row} r={r} edit={(c, v) => tableEdit(r.row, c, v)} edited={edits[String(r.row)] ?? {}} override={Boolean(overrides[String(r.row)])} setOverride={(b) => { const o = { ...overrides, [String(r.row)]: b }; setOverrides(o); }} />)}</tbody>
              </table></div>)}
            {Object.keys(edits).length + Object.values(overrides).filter(Boolean).length > 0 && <button type="button" className={`${btn} mt-3`} disabled={busy !== null} onClick={() => revalidate()}>{busy === 'validate' ? 'Checking…' : 'Apply corrections and re-check'}</button>}
            {Object.values(overrides).some(Boolean) && <label className="mt-3 block text-body font-medium">Reason for importing possible duplicates (required)<input value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} maxLength={500} className={`${input} mt-1`} /></label>}
          </section>

          <section aria-labelledby={`${uid}-go`} className="rounded-group border border-line bg-surface p-4">
            <h2 id={`${uid}-go`} className="mb-2 text-section">4. Import</h2>
            <fieldset className="space-y-2 text-body"><legend className="font-medium">If some rows have problems</legend>
              <label className="flex items-start gap-2"><input type="radio" name={`${uid}-mode`} checked={mode === 'all_or_nothing'} onChange={() => setMode('all_or_nothing')} className="mt-1" /><span><strong>Import nothing</strong> unless every row is valid (recommended). The problems are listed so you can fix the file.</span></label>
              <label className="flex items-start gap-2"><input type="radio" name={`${uid}-mode`} checked={mode === 'valid_rows_only'} onChange={() => setMode('valid_rows_only')} className="mt-1" /><span><strong>Import only the valid rows</strong> and skip the rest. The skipped rows, with reasons, are recorded and can be downloaded.</span></label>
            </fieldset>
            <label className="mt-3 flex items-center gap-2 text-body"><input type="checkbox" checked={register} onChange={(e) => setRegister(e.target.checked)} />Register the imported orders now (otherwise they stay as New submissions)</label>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" className={btn} disabled={!canCommit} onClick={() => { setConfirming(true); dlg.current?.showModal(); }}>{busy === 'commit' ? 'Importing…' : `Import ${summary.valid} order${summary.valid === 1 ? '' : 's'}…`}</button>
              {!canCommit && busy === null && <span className="text-body text-ink">{blockedByMapping ? 'Fix the column mapping first.' : summary.valid === 0 ? 'No row is valid yet.' : 'Some rows still have problems: correct them, or choose “Import only the valid rows”.'}</span>}
            </div>
          </section>
          <dialog ref={dlg} aria-labelledby={`${uid}-cd`} className="m-auto w-full max-w-md p-0" onClose={() => setConfirming(false)}>
            <div className="space-y-3 p-5"><h2 id={`${uid}-cd`} className="text-section">Import now?</h2>
              <p className="text-body">{mode === 'all_or_nothing' ? <>All <strong>{summary.valid}</strong> orders will be created together or not at all.</> : <><strong>{summary.valid}</strong> orders will be created; <strong>{willSkip}</strong> row{willSkip === 1 ? '' : 's'} will be skipped and listed in the report.</>}{register ? ' They will be registered.' : ''} The server checks every row again first.</p>
              <div className="flex justify-end gap-2"><button type="button" className="inline-flex min-h-10 items-center rounded-control border border-control px-3 text-body" onClick={() => dlg.current?.close()}>Cancel</button><button type="button" className={btn} disabled={!confirming} onClick={() => commit(false)}>Import</button></div></div>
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
        {r.issues.map((i: Issue, k) => <p key={k} className="text-late-text">{i.column ? `${fieldLabel(i.column)}: ` : ''}{i.message}</p>)}
        {cols.length > 0 && <div className="mt-1 grid gap-1 md:grid-cols-2">{cols.map((c) => <label key={c} className="text-note">{fieldLabel(c)}<input className={input} aria-label={`Row ${r.row} ${fieldLabel(c)}`} value={edited[c] ?? r.values[c] ?? ''} onChange={(e) => edit(c, e.target.value)} /></label>)}</div>}
        {suspected && <label className="mt-1 flex items-center gap-2 text-note"><input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} />Import anyway (this is a different order)</label>}
      </td>
    </tr>
  );
}

function ResultPanel({ result, onAgain, onForce }: { result: Result; onAgain: () => void; onForce?: () => void }) {
  if (result.blocked) return (
    <div role="alert" className="rounded-group border border-wait-fill bg-wait-bg p-4 text-body text-wait-text">
      <p className="font-medium">This exact file was already imported.</p>
      <p className="mt-1">Importing it again would find every row as a duplicate. <Link className="underline" href={`/orders/import/${result.batch_id}`}>See the earlier import</Link>.</p>
      <div className="mt-3 flex gap-2">{onForce && <button type="button" onClick={onForce} className="rounded-control border border-wait-fill px-3 py-1.5">Import it again anyway</button>}<button type="button" onClick={onAgain} className="inline-flex min-h-10 items-center rounded-control border border-control px-3">Choose another file</button></div>
    </div>
  );
  const o = result.outcome ?? '';
  return (
    <div className="rounded-group border border-line bg-surface p-4" role="status">
      <h2 className="mb-2 text-section">Import result <StatusBadge status={OUTCOME_LABEL[o] ?? o} tone={outcomeTone(o)} /></h2>
      <dl className="grid grid-cols-2 gap-3 text-body md:grid-cols-5">
        {[['Submitted', result.submitted], ['Imported', result.succeeded], ['Failed', result.failed], ['Skipped (duplicates)', result.skipped]].map(([k, v]) => <div key={String(k)}><dt className="text-note text-muted">{k}</dt><dd className="text-2xl font-semibold">{v ?? 0}</dd></div>)}
        <div><dt className="text-note text-muted">Batch</dt><dd className="break-all text-note">{result.batch_id}</dd></div>
      </dl>
      {result.rejected && <p className="mt-3 text-body text-late-text">The batch was rejected as a whole because some rows have problems, so <strong>nothing was imported</strong>. Fix the rows (or choose “Import only the valid rows”) and import again.</p>}
      {result.replayed && <p className="mt-3 text-body text-ink">This was a repeat of an earlier request; nothing was imported twice.</p>}
      <div className="mt-4 flex flex-wrap gap-2 text-body">
        <Link className="inline-flex min-h-10 items-center rounded-control bg-brand px-3 text-on-fill" href={`/orders/import/${result.batch_id}`}>View batch details</Link>
        {(result.failed ?? 0) + (result.skipped ?? 0) > 0 && <><a className="inline-flex min-h-10 items-center rounded-control border border-control px-3" href={`/api/import/${result.batch_id}/errors?format=xlsx`} download>Error report (.xlsx)</a><a className="inline-flex min-h-10 items-center rounded-control border border-control px-3" href={`/api/import/${result.batch_id}/errors?format=csv`} download>Error report (.csv)</a></>}
        <button type="button" onClick={onAgain} className="inline-flex min-h-10 items-center rounded-control border border-control px-3">Import another file</button>
      </div>
    </div>
  );
}

const STEP_LABELS = ['Choose a file', 'Check the columns', 'Review and correct', 'Import'];
/** Four steps, always with words. The page below keeps every step open at once, so this shows where you are, not a gate. */
function Stepper({ step }: { step: number }) {
  return (
    <ol aria-label="Import steps" className="grid grid-cols-4 gap-2">
      {STEP_LABELS.map((l, i) => { const n = i + 1; const state = n < step ? 'done' : n === step ? 'current' : 'todo'; return (
        <li key={l} aria-current={state === 'current' ? 'step' : undefined} className="flex flex-col items-center gap-1 text-center min-[720px]:flex-row min-[720px]:text-start">
          <span aria-hidden className={`grid size-7 shrink-0 place-items-center rounded-full border-2 text-note font-semibold ${state === 'done' ? 'border-done-fill bg-done-fill text-on-fill' : state === 'current' ? 'border-brand text-brand ring-4 ring-brand-soft' : 'border-control text-muted'}`}>{state === 'done' ? <Check size={14} strokeWidth={3} /> : n}</span>
          <span className={`text-note min-[720px]:text-body ${state === 'todo' ? 'text-muted' : 'font-medium'}`}>{l}<span className="sr-only"> — {state === 'done' ? 'done' : state === 'current' ? 'current step' : 'not yet'}</span></span>
        </li>); })}
    </ol>
  );
}
