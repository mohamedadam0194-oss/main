'use client';
import { useActionState, useId, useRef } from 'react';
import { SLA_STAGES } from '@/domain/sla';
import type { SettingsState } from './actions';

type Act = (p: SettingsState | undefined, f: FormData) => Promise<SettingsState>;
interface Opt { id: string; name: string }
const field = 'mt-1 w-full rounded border border-gray-400 bg-white px-2 py-1.5 text-sm font-normal focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700';
const btn = 'rounded bg-blue-800 px-4 py-2 text-sm font-medium text-white disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';
function Msg({ s }: { s?: SettingsState }) { return s?.message ? <p role={s.ok ? 'status' : 'alert'} className={`text-sm ${s.ok ? 'text-green-800' : 'text-red-800'}`}>{s.message}</p> : null; }

export function RuleForm({ action, departments, calendars }: { action: Act; departments: Opt[]; calendars: { id: string; name: string; mode: string }[] }) {
  const [s, a, pending] = useActionState(action, undefined);
  return (
    <form action={a} className="grid gap-3 md:grid-cols-3">
      <label className="text-sm font-medium">Stage<select name="stage" required className={field}>{SLA_STAGES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select></label>
      <label className="text-sm font-medium">Department<select name="departmentId" required defaultValue="" className={field}><option value="" disabled>Choose…</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      <label className="text-sm font-medium">Responsible department<select name="responsibleId" required defaultValue="" className={field}><option value="" disabled>Choose…</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      <label className="text-sm font-medium">Order type <span className="font-normal text-gray-600">(empty = all types)</span><input name="orderType" maxLength={100} className={field} /></label>
      <label className="text-sm font-medium">Target<input name="value" inputMode="decimal" required className={field} /></label>
      <label className="text-sm font-medium">Unit<select name="unit" className={field}><option value="hours">hours</option><option value="minutes">minutes</option><option value="days">days (elapsed time only)</option></select></label>
      <label className="text-sm font-medium">Warning threshold % <span className="font-normal text-gray-600">(optional)</span><input name="warningPct" inputMode="decimal" className={field} /></label>
      <label className="text-sm font-medium">Effective from (Cairo time)<input name="effectiveFrom" type="datetime-local" required className={field} /></label>
      <label className="text-sm font-medium">Calendar <span className="font-normal text-gray-600">(empty = elapsed time)</span>
        <select name="calendarId" defaultValue="" className={field}><option value="">None — elapsed calendar time</option>{calendars.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.mode === 'working' ? 'working hours' : 'elapsed'})</option>)}</select></label>
      <label className="text-sm font-medium md:col-span-2">Reason / note<input name="reason" maxLength={500} className={field} /></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked />Active</label>
      <div className="md:col-span-3 space-y-2"><button className={btn} disabled={pending}>{pending ? 'Saving…' : 'Save as a new version'}</button><Msg s={s} /></div>
    </form>
  );
}

export function CalendarForm({ action }: { action: Act }) {
  const [s, a, pending] = useActionState(action, undefined);
  return (
    <form action={a} className="grid gap-3 md:grid-cols-3">
      <label className="text-sm font-medium">Name<input name="name" required maxLength={100} className={field} /></label>
      <label className="text-sm font-medium">Time zone<input name="timezone" required defaultValue="Africa/Cairo" className={field} /></label>
      <label className="text-sm font-medium">Week starts on<select name="weekStart" defaultValue="0" className={field}>{['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => <option key={d} value={i}>{d}</option>)}</select></label>
      <label className="text-sm font-medium">Kind<select name="mode" className={field}><option value="working">Working hours</option><option value="elapsed">Round the clock (elapsed)</option></select></label>
      <label className="text-sm font-medium">Effective from (Cairo time)<input name="effectiveFrom" type="datetime-local" required className={field} /></label>
      <span />
      <label className="text-sm font-medium md:col-span-2">Working hours <span className="font-normal text-gray-600">(one period per line, e.g. “Sun 09:00-17:00”; leave empty for round the clock)</span><textarea name="hours" rows={5} className={field} /></label>
      <label className="text-sm font-medium">Holidays <span className="font-normal text-gray-600">(“2026-06-07 Name”)</span><textarea name="holidays" rows={5} className={field} /></label>
      <div className="md:col-span-3 space-y-2"><button className={btn} disabled={pending}>{pending ? 'Saving…' : 'Save calendar'}</button><Msg s={s} /></div>
    </form>
  );
}

export function WarningForm({ action, approaching, longWait }: { action: Act; approaching: number | null; longWait: number | null }) {
  const [s, a, pending] = useActionState(action, undefined);
  return (
    <form action={a} className="grid gap-3 md:grid-cols-2">
      <fieldset className="space-y-1"><legend className="text-sm font-medium">“Collection due soon” window (hours before the expected collection)</legend>
        <p className="text-xs text-gray-700">Now: {approaching === null ? 'not set — warning is off' : `${approaching} h`}</p>
        <input name="approaching" inputMode="decimal" aria-label="Collection due soon window in hours" className={field} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="clearApproaching" />Switch this warning off</label></fieldset>
      <fieldset className="space-y-1"><legend className="text-sm font-medium">“Long wait” threshold (hours in one stage)</legend>
        <p className="text-xs text-gray-700">Now: {longWait === null ? 'not set — warning is off' : `${longWait} h`}</p>
        <input name="longWait" inputMode="decimal" aria-label="Long wait threshold in hours" className={field} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="clearLongWait" />Switch this warning off</label></fieldset>
      <label className="text-sm font-medium md:col-span-2">Reason (required)<input name="reason" required maxLength={500} className={field} /></label>
      <div className="md:col-span-2 space-y-2"><button className={btn} disabled={pending}>{pending ? 'Saving…' : 'Save warning windows'}</button><Msg s={s} /></div>
    </form>
  );
}

export function ActiveToggle({ action, id, active, label }: { action: Act; id: string; active: boolean; label: string }) {
  const ref = useRef<HTMLDialogElement>(null); const t = useId();
  const [s, a, pending] = useActionState(async (p: SettingsState | undefined, f: FormData) => { const r = await action(p, f); if (r.ok) ref.current?.close(); return r; }, undefined);
  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()} className="rounded border border-gray-400 px-2 py-1 text-xs focus-visible:outline-2 focus-visible:outline-blue-700">{active ? 'Deactivate' : 'Activate'}</button>
      <dialog ref={ref} aria-labelledby={t} className="m-auto w-full max-w-md rounded-lg p-0 backdrop:bg-black/40">
        <form action={a} className="space-y-3 p-5">
          <h3 id={t} className="text-lg font-semibold">{active ? 'Deactivate' : 'Activate'} this target?</h3>
          <p className="text-sm text-gray-700">{label}. Stages already running keep the target they started with; stages that start afterwards {active ? 'will have no target from this key (or fall back to a less specific rule)' : 'will use it again'}.</p>
          <input type="hidden" name="id" value={id} /><input type="hidden" name="active" value={String(!active)} />
          <label className="block text-sm font-medium">Reason (required)<textarea name="reason" required maxLength={500} rows={2} className={field} /></label>
          <Msg s={s} />
          <div className="flex justify-end gap-2"><button type="button" onClick={() => ref.current?.close()} className="rounded border border-gray-400 px-3 py-1.5 text-sm">Cancel</button><button className={btn} disabled={pending}>{pending ? 'Saving…' : 'Confirm'}</button></div>
        </form>
      </dialog>
    </>
  );
}
