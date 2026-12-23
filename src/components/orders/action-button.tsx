'use client';
import { useActionState, useEffect, useId, useRef, useState } from 'react';
import { BTN, BTN_SECONDARY, INPUT } from '@/components/ui/styles';
import type { ActionState } from '@/app/(app)/orders/[id]/actions';

/** Critical actions open an accessible modal dialog first (native <dialog>: focus trap, Escape, focus return).
 *  A per-open idempotency key makes repeated clicks / retries safe. */
export function ActionButton({ action, label, fields, reasonRequired, destructive, compact, departments, allowActualTime, reasonLabel, payment, checkbox, subject, quiet }: {
  action: (prev: ActionState | undefined, form: FormData) => Promise<ActionState>;
  label: string; fields: Record<string, string>; reasonRequired: boolean; destructive: boolean;
  compact?: boolean; departments?: { id: string; name: string }[]; allowActualTime?: boolean; reasonLabel?: string;
  payment?: boolean; checkbox?: boolean; subject?: string; quiet?: boolean;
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
        <label className="inline-flex min-h-11 items-center gap-2 text-body">
          <input type="checkbox" checked={false} onChange={() => {}} onClick={(e) => { e.preventDefault(); setKey(crypto.randomUUID()); ref.current?.showModal(); }} aria-label={label} className="size-5" />
          <span>{label}</span>
        </label>
      ) : <button type="button" onClick={() => { setKey(crypto.randomUUID()); ref.current?.showModal(); }}
        className={`${BTN} ${compact ? 'h-9 px-3 text-note min-[720px]:h-8' : ''} ${destructive ? 'border border-late-fill bg-surface text-late-text hover:bg-late-bg' : quiet ? 'border border-control bg-surface text-ink hover:bg-sunken' : 'bg-brand text-on-fill hover:brightness-110'}`}>
        {label}
      </button>}
      {state?.ok && <span role="status" className="text-body text-done-text">{state.message}</span>}
      <dialog ref={ref} aria-labelledby={`${id}-t`} className="m-auto w-full max-w-md p-0">
        <form action={formAction} className="space-y-3 p-5">
          <h2 id={`${id}-t`} className="text-section">{label}{subject ? ` — ${subject}` : ""}?</h2>
          <p className="text-body text-muted">{destructive ? 'This is recorded in the order history and may reopen the order.' : 'This is recorded in the order history with your name and the time.'}</p>
          {Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <input type="hidden" name="key" value={key} />
          {departments && (
            <label className="block text-body font-medium">New department
              <select name="departmentId" required defaultValue="" className={`${INPUT} mt-1 h-auto py-2 font-normal`}><option value="" disabled>Choose…</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
            </label>
          )}
          {payment && (
            <fieldset className="space-y-2 rounded-control border border-line p-3 text-body">
              <legend className="px-1 font-medium">Payment details <span className="font-normal text-muted">(only what you actually have)</span></legend>
              <label className="block">Amount received (EGP)<input name="amount" inputMode="decimal" className={`${INPUT} mt-1`} /></label>
              <label className="block">Method<input name="method" maxLength={60} placeholder="e.g. cash, bank transfer" className={`${INPUT} mt-1`} /></label>
              <label className="block">Evidence reference<input name="evidenceRef" maxLength={200} placeholder="receipt or transfer number" className={`${INPUT} mt-1`} /></label>
            </fieldset>
          )}
          {allowActualTime && (
            <label className="block text-body font-medium">Actual time (Cairo) <span className="font-normal text-muted">— leave empty for now; set it only if this happened earlier</span>
              <input name="effectiveAt" type="datetime-local" className={`${INPUT} mt-1 h-auto py-2 font-normal`} />
            </label>
          )}
          {reasonRequired && (
            <label className="block text-body font-medium">{reasonLabel ?? 'Reason'} (required)
              <textarea name="reason" required maxLength={2000} rows={3} className={`${INPUT} mt-1 h-auto py-2 font-normal`} />
            </label>
          )}
          {state && !state.ok && <p role="alert" className="text-body text-late-text">{state.message}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => ref.current?.close()} className={BTN_SECONDARY}>Cancel</button>
            <button type="submit" disabled={pending || !key} className={`${BTN} text-on-fill ${destructive ? 'bg-late-fill' : 'bg-brand'}`}>{pending ? 'Saving…' : 'Confirm'}</button>
          </div>
        </form>
      </dialog>
    </>
  );
}
