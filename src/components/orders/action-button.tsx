'use client';
import { useActionState, useEffect, useId, useRef, useState } from 'react';
import type { ActionState } from '@/app/(app)/orders/[id]/actions';

/** Critical actions open an accessible modal dialog first (native <dialog>: focus trap, Escape, focus return).
 *  A per-open idempotency key makes repeated clicks / retries safe. */
export function ActionButton({ action, label, fields, reasonRequired, destructive, compact, departments, allowActualTime, reasonLabel, payment, checkbox }: {
  action: (prev: ActionState | undefined, form: FormData) => Promise<ActionState>;
  label: string; fields: Record<string, string>; reasonRequired: boolean; destructive: boolean;
  compact?: boolean; departments?: { id: string; name: string }[]; allowActualTime?: boolean; reasonLabel?: string;
  payment?: boolean; checkbox?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [state, formAction, pending] = useActionState(action, undefined);
  const [key, setKey] = useState('');
  const id = useId();
  useEffect(() => { if (state?.ok) ref.current?.close(); }, [state]);
  return (
    <>
      {checkbox ? (
        // An unchecked box that asks for confirmation: it only becomes "checked" when the server has recorded the change and the row moves sections.
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={false} onChange={() => {}} onClick={(e) => { e.preventDefault(); setKey(crypto.randomUUID()); ref.current?.showModal(); }} aria-label={label} className="h-4 w-4" />
          <span>{label}</span>
        </label>
      ) : <button type="button" onClick={() => { setKey(crypto.randomUUID()); ref.current?.showModal(); }}
        className={`rounded ${compact ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-sm'} font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${destructive ? 'border border-red-700 text-red-800 hover:bg-red-50' : 'bg-blue-800 text-white hover:bg-blue-900'}`}>
        {label}
      </button>}
      {state?.ok && <span role="status" className="text-sm text-green-800">{state.message}</span>}
      <dialog ref={ref} aria-labelledby={`${id}-t`} className="m-auto w-full max-w-md rounded-lg p-0 backdrop:bg-black/40">
        <form action={formAction} className="space-y-3 p-5">
          <h2 id={`${id}-t`} className="text-lg font-semibold">{label}?</h2>
          <p className="text-sm text-gray-700">{destructive ? 'This is recorded in the order history and may reopen the order.' : 'This is recorded in the order history with your name and the time.'}</p>
          {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <input type="hidden" name="key" value={key} />
          {departments && (
            <label className="block text-sm font-medium">New department
              <select name="departmentId" required defaultValue="" className="mt-1 w-full rounded border border-gray-400 p-2 font-normal"><option value="" disabled>Choose…</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
            </label>
          )}
          {payment && (
            <fieldset className="space-y-2 rounded border border-gray-300 p-3 text-sm">
              <legend className="px-1 font-medium">Payment details <span className="font-normal text-gray-600">(only what you actually have)</span></legend>
              <label className="block">Amount received (EGP)<input name="amount" inputMode="decimal" className="mt-1 w-full rounded border border-gray-400 p-2" /></label>
              <label className="block">Method<input name="method" maxLength={60} placeholder="e.g. cash, bank transfer" className="mt-1 w-full rounded border border-gray-400 p-2" /></label>
              <label className="block">Evidence reference<input name="evidenceRef" maxLength={200} placeholder="receipt or transfer number" className="mt-1 w-full rounded border border-gray-400 p-2" /></label>
            </fieldset>
          )}
          {allowActualTime && (
            <label className="block text-sm font-medium">Actual time (Cairo) <span className="font-normal text-gray-600">— leave empty for now; set it only if this happened earlier</span>
              <input name="effectiveAt" type="datetime-local" className="mt-1 w-full rounded border border-gray-400 p-2 font-normal" />
            </label>
          )}
          {reasonRequired && (
            <label className="block text-sm font-medium">{reasonLabel ?? 'Reason'} (required)
              <textarea name="reason" required maxLength={2000} rows={3} className="mt-1 w-full rounded border border-gray-400 p-2 font-normal" />
            </label>
          )}
          {state && !state.ok && <p role="alert" className="text-sm text-red-800">{state.message}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => ref.current?.close()} className="rounded border border-gray-400 px-3 py-1.5 text-sm">Cancel</button>
            <button type="submit" disabled={pending || !key} className={`rounded px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60 ${destructive ? 'bg-red-700' : 'bg-blue-800'}`}>{pending ? 'Saving…' : 'Confirm'}</button>
          </div>
        </form>
      </dialog>
    </>
  );
}
