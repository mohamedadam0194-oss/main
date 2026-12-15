'use client';
import Link from 'next/link';
import { useActionState, useId, useState } from 'react';
import { orderFormSchema, formToObject, fieldErrors, type FieldErrors } from '@/lib/order-input';
import { StatusBadge } from '@/components/ui/status-badge';
import type { FormState } from '@/app/(app)/orders/new/actions';

export interface RepOption { id: string; name: string }
export interface Protected { order: string; warehouse: string | null; delivery: string; confirmation: string; payment: string; department: string | null }

export function OrderForm({ mode, action, reps, canRegister, defaults, hidden, cancelHref, protectedStatuses }: {
  mode: 'create' | 'edit'; action: (p: FormState | undefined, f: FormData) => Promise<FormState>; reps: RepOption[]; canRegister: boolean;
  defaults: Record<string, string>; hidden: Record<string, string>; cancelHref: string; protectedStatuses: Protected;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const [key] = useState(() => crypto.randomUUID());
  const uid = useId();
  const v = (k: string) => state?.values?.[k] ?? defaults[k] ?? '';
  const errors: FieldErrors = { ...(state?.errors ?? {}), ...clientErrors };
  const field = 'mt-1 w-full rounded border border-gray-400 bg-white px-2 py-1.5 text-sm font-normal focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700';
  const err = (k: keyof FieldErrors) => errors[k] ? <span id={`${uid}-${k}-e`} role="alert" className="mt-1 block text-xs text-red-800">{errors[k]}</span> : null;
  const aria = (k: keyof FieldErrors) => ({ 'aria-invalid': errors[k] ? true : undefined, 'aria-describedby': errors[k] ? `${uid}-${k}-e` : undefined });
  const dup = state?.duplicate;

  return (
    <form action={formAction} noValidate
      onSubmit={(e) => {   // instant client-side validation with the same schema the server uses
        const r = orderFormSchema.safeParse(formToObject(new FormData(e.currentTarget)));
        if (!r.success) { e.preventDefault(); setClientErrors(fieldErrors(r.error.issues)); } else setClientErrors({});
      }}
      className="space-y-6">
      {Object.entries(hidden).map(([k, val]) => <input key={k} type="hidden" name={k} value={val} />)}
      <input type="hidden" name="key" value={key} />

      <fieldset className="grid gap-4 rounded-lg border border-gray-200 bg-white p-4 md:grid-cols-2">
        <legend className="px-1 text-sm font-semibold">Order details</legend>
        <label className="text-sm font-medium">Sales representative *
          <select name="repId" required defaultValue={v('repId')} className={field} {...aria('repId')}>
            {reps.length !== 1 && <option value="">Choose…</option>}{reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>{err('repId')}
        </label>
        <label className="text-sm font-medium">Customer name *
          <input name="customerName" required maxLength={200} defaultValue={v('customerName')} className={field} {...aria('customerName')} />{err('customerName')}
        </label>
        <label className="text-sm font-medium">Customer phone *
          <input name="customerPhone" required inputMode="tel" maxLength={30} defaultValue={v('customerPhone')} className={field} {...aria('customerPhone')} />{err('customerPhone')}
        </label>
        <label className="text-sm font-medium">Received date and time (Cairo) *
          <input name="receivedAt" type="datetime-local" required defaultValue={v('receivedAt')} className={field} {...aria('receivedAt')} />{err('receivedAt')}
        </label>
        <label className="text-sm font-medium">Expected collection date
          <input name="expectedCollectionAt" type="datetime-local" defaultValue={v('expectedCollectionAt')} className={field} {...aria('expectedCollectionAt')} />{err('expectedCollectionAt')}
        </label>
        <label className="text-sm font-medium">Amount (EGP, optional)
          <input name="amount" inputMode="decimal" defaultValue={v('amount')} className={field} {...aria('amount')} />{err('amount')}
        </label>
        <label className="text-sm font-medium md:col-span-2">Order details *
          <textarea name="description" required rows={3} maxLength={4000} defaultValue={v('description')} className={field} {...aria('description')} />{err('description')}
        </label>
        <label className="text-sm font-medium">Order type (optional)
          <input name="orderType" maxLength={100} defaultValue={v('orderType')} className={field} {...aria('orderType')} />
        </label>
        <label className="text-sm font-medium">Notes
          <textarea name="notes" rows={2} maxLength={4000} defaultValue={v('notes')} className={field} {...aria('notes')} />
        </label>
        <label className="text-sm font-medium md:col-span-2">Additional information <span className="font-normal text-gray-600">(one “name: value” per line)</span>
          <textarea name="additionalInfo" rows={3} defaultValue={v('additionalInfo')} className={field} {...aria('additionalInfo')} />{err('additionalInfo')}
        </label>
      </fieldset>

      <section aria-labelledby={`${uid}-ps`} className="rounded-lg border border-gray-200 bg-gray-50 p-4">
        <h2 id={`${uid}-ps`} className="text-sm font-semibold">Protected statuses <span className="font-normal text-gray-600">(controlled by the system — change them with actions on the order, not here)</span></h2>
        <dl className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3">
          <div><dt className="text-xs uppercase text-gray-600">Order</dt><dd><StatusBadge status={protectedStatuses.order} /></dd></div>
          <div><dt className="text-xs uppercase text-gray-600">Warehouse</dt><dd>{protectedStatuses.warehouse ? <StatusBadge status={protectedStatuses.warehouse} /> : <span className="text-sm text-gray-700">Not started</span>}</dd></div>
          <div><dt className="text-xs uppercase text-gray-600">Delivery</dt><dd><StatusBadge status={protectedStatuses.delivery} /></dd></div>
          <div><dt className="text-xs uppercase text-gray-600">Delivery confirmation</dt><dd><StatusBadge status={protectedStatuses.confirmation} /></dd></div>
          <div><dt className="text-xs uppercase text-gray-600">Payment</dt><dd><StatusBadge status={protectedStatuses.payment} /></dd></div>
          <div><dt className="text-xs uppercase text-gray-600">Responsible department</dt><dd className="text-sm">{protectedStatuses.department ?? 'Assigned when the warehouse receives the order'}</dd></div>
        </dl>
      </section>

      {mode === 'create' && canRegister && (
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="register" defaultChecked={v('register') === 'on'} className="mt-1" />
          <span><strong>Register now</strong> — record this order as registered by Sales Operations. Leave unticked to save it as a submission to be registered later.</span></label>
      )}
      {mode === 'edit' && (
        <label className="block text-sm font-medium">Reason for change <span className="font-normal text-gray-600">(required for reassigning the representative or changing a completed/cancelled order)</span>
          <input name="reason" maxLength={1000} defaultValue={v('reason')} className={field} />
        </label>
      )}

      {dup && (
        <div role="alert" className={`rounded-lg border p-4 text-sm ${dup.kind === 'confirmed' ? 'border-red-400 bg-red-50 text-red-900' : 'border-yellow-400 bg-yellow-50 text-yellow-900'}`}>
          {dup.kind === 'confirmed' ? (
            <p><strong>Duplicate — not saved.</strong> An order with the same external reference already exists{dup.matches[0] ? <>: <Link className="underline" href={`/orders/${dup.matches[0].order_id}`}>{dup.matches[0].order_number}</Link></> : ''}. This cannot be overridden.</p>
          ) : (
            <>
              <p><strong>Possible duplicate — not saved yet.</strong> {dup.total} existing order{dup.total === 1 ? ' has' : 's have'} the same customer phone, name, date and details.
                {dup.visible > 0 ? <> See: {dup.matches.map((m, i) => <span key={m.order_id}>{i > 0 && ', '}<Link className="underline" href={`/orders/${m.order_id}`}>{m.order_number}</Link></span>)}.</> : ' You do not have access to view them.'}</p>
              <label className="mt-3 flex items-start gap-2"><input type="checkbox" name="overrideDuplicate" className="mt-1" /><span>This is a different order — save it anyway</span></label>
              <label className="mt-2 block font-medium">Reason<input name="overrideReason" maxLength={1000} className={field} {...aria('overrideReason')} />{err('overrideReason')}</label>
            </>
          )}
        </div>
      )}
      {state?.message && !dup && <p role="alert" className="text-sm text-red-800">{state.message}</p>}
      {Object.keys(clientErrors).length > 0 && <p role="alert" className="text-sm text-red-800">Please fix the highlighted fields.</p>}

      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="rounded bg-blue-800 px-4 py-2 text-sm font-medium text-white disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">
          {pending ? 'Saving…' : mode === 'create' ? 'Save order' : 'Save changes'}
        </button>
        <Link href={cancelHref} prefetch={false} className="rounded border border-gray-400 px-4 py-2 text-sm">Cancel</Link>
      </div>
    </form>
  );
}
