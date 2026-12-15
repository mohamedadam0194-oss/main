'use client';
import { useActionState, useRef, useState } from 'react';
import type { ActionState } from '@/app/(app)/orders/[id]/actions';

export function NoteForm({ action, orderId, visibilities }: { action: (p: ActionState | undefined, f: FormData) => Promise<ActionState>; orderId: string; visibilities: string[] }) {
  const [key, setKey] = useState(() => crypto.randomUUID());
  const form = useRef<HTMLFormElement>(null);
  const [state, formAction, pending] = useActionState(async (prev: ActionState | undefined, f: FormData) => {
    const r = await action(prev, f);
    if (r.ok) { form.current?.reset(); setKey(crypto.randomUUID()); }   // new idempotency key only after success; a retry after failure reuses the same key
    return r;
  }, undefined);
  return (
    <form ref={form} action={formAction} className="space-y-2">
      <input type="hidden" name="orderId" value={orderId} /><input type="hidden" name="key" value={key} />
      <label className="block text-sm font-medium">Add a note<textarea name="body" required maxLength={4000} rows={3} className="mt-1 w-full rounded border border-gray-400 p-2 font-normal" /></label>
      <div className="flex items-end gap-2">
        <label className="text-sm font-medium">Visible to<select name="visibility" className="ml-2 rounded border border-gray-400 p-1.5 font-normal">{visibilities.map((v) => <option key={v} value={v}>{v}</option>)}</select></label>
        <button type="submit" disabled={pending} className="rounded bg-blue-800 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60">{pending ? 'Saving…' : 'Save note'}</button>
      </div>
      {state?.message && <p role={state.ok ? 'status' : 'alert'} className={`text-sm ${state.ok ? 'text-green-800' : 'text-red-800'}`}>{state.message}</p>}
    </form>
  );
}
