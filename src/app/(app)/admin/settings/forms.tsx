'use client';
import { useActionState, useId, useRef } from 'react';
import { SLA_STAGES } from '@/domain/sla';
import type { SettingsState } from './actions';

type Act = (p: SettingsState | undefined, f: FormData) => Promise<SettingsState>;
interface Opt { id: string; name: string }
const field = 'mt-1 w-full rounded-control border border-control bg-surface px-2 h-10 text-body font-normal focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand';
const btn = 'rounded-control bg-brand px-4 py-2 text-body font-medium text-on-fill disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand';
function Msg({ s }: { s?: SettingsState }) { return s?.message ? <p role={s.ok ? 'status' : 'alert'} className={`text-body ${s.ok ? 'text-done-text' : 'text-late-text'}`}>{s.message}</p> : null; }

export function RuleForm({ action, departments, calendars }: { action: Act; departments: Opt[]; calendars: { id: string; name: string; mode: string }[] }) {
  const [s, a, pending] = useActionState(action, undefined);
  return (
    <form action={a} className="grid gap-3 md:grid-cols-3">
      <label className="text-body font-medium">Stage<select name="stage" required className={field}>{SLA_STAGES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select></label>
      <label className="text-body font-medium">Department<select name="departmentId" required defaultValue="" className={field}><option value="" disabled>Choose…</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      <label className="text-body font-medium">Responsible department<select name="responsibleId" required defaultValue="" className={field}><option value="" disabled>Choose…</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      <label className="text-body font-medium">Order type <span className="font-normal text-muted">(empty = all types)</span><input name="orderType" maxLength={100} className={field} /></label>
      <label className="text-body font-medium">Target<input name="value" inputMode="decimal" required className={field} /></label>
      <label className="text-body font-medium">Unit<select name="unit" className={field}><option value="hours">hours</option><option value="minutes">minutes</option><option value="days">days (elapsed time only)</option></select></label>
      <label className="text-body font-medium">Warning threshold % <span className="font-normal text-muted">(optional)</span><input name="warningPct" inputMode="decimal" className={field} /></label>
      <label className="text-body font-medium">Effective from (Cairo time)<input name="effectiveFrom" type="datetime-local" required className={field} /></label>
      <label className="text-body font-medium">Calendar <span className="font-normal text-muted">(empty = elapsed time)</span>
        <select name="calendarId" defaultValue="" className={field}><option value="">None — elapsed calendar time</option>{calendars.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.mode === 'working' ? 'working hours' : 'elapsed'})</option>)}</select></label>
      <label className="text-body font-medium md:col-span-2">Reason / note<input name="reason" maxLength={500} className={field} /></label>
      <label className="flex items-center gap-2 text-body"><input type="checkbox" name="active" defaultChecked />Active</label>
      <div className="md:col-span-3 space-y-2"><button className={btn} disabled={pending}>{pending ? 'Saving…' : 'Save as a new version'}</button><Msg s={s} /></div>
    </form>
  );
}

export function CalendarForm({ action }: { action: Act }) {
  const [s, a, pending] = useActionState(action, undefined);
  return (
    <form action={a} className="grid gap-3 md:grid-cols-3">
      <label className="text-body font-medium">Name<input name="name" required maxLength={100} className={field} /></label>
      <label className="text-body font-medium">Time zone<input name="timezone" required defaultValue="Africa/Cairo" className={field} /></label>
      <label className="text-body font-medium">Week starts on<select name="weekStart" defaultValue="0" className={field}>{['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => <option key={d} value={i}>{d}</option>)}</select></label>
      <label className="text-body font-medium">Kind<select name="mode" className={field}><option value="working">Working hours</option><option value="elapsed">Round the clock (elapsed)</option></select></label>
      <label className="text-body font-medium">Effective from (Cairo time)<input name="effectiveFrom" type="datetime-local" required className={field} /></label>
      <span />
      <label className="text-body font-medium md:col-span-2">Working hours <span className="font-normal text-muted">(one period per line, e.g. “Sun 09:00-17:00”; leave empty for round the clock)</span><textarea name="hours" rows={5} className={field} /></label>
      <label className="text-body font-medium">Holidays <span className="font-normal text-muted">(“2026-06-07 Name”)</span><textarea name="holidays" rows={5} className={field} /></label>
      <div className="md:col-span-3 space-y-2"><button className={btn} disabled={pending}>{pending ? 'Saving…' : 'Save calendar'}</button><Msg s={s} /></div>
    </form>
  );
}

export function WarningForm({ action, approaching, longWait }: { action: Act; approaching: number | null; longWait: number | null }) {
  const [s, a, pending] = useActionState(action, undefined);
  return (
    <form action={a} className="grid gap-3 md:grid-cols-2">
      <fieldset className="space-y-1"><legend className="text-body font-medium">“Collection due soon” window (hours before the expected collection)</legend>
        <p className="text-note text-ink">Now: {approaching === null ? 'not set — warning is off' : `${approaching} h`}</p>
        <input name="approaching" inputMode="decimal" aria-label="Collection due soon window in hours" className={field} />
        <label className="flex items-center gap-2 text-body"><input type="checkbox" name="clearApproaching" />Switch this warning off</label></fieldset>
      <fieldset className="space-y-1"><legend className="text-body font-medium">“Long wait” threshold (hours in one stage)</legend>
        <p className="text-note text-ink">Now: {longWait === null ? 'not set — warning is off' : `${longWait} h`}</p>
        <input name="longWait" inputMode="decimal" aria-label="Long wait threshold in hours" className={field} />
        <label className="flex items-center gap-2 text-body"><input type="checkbox" name="clearLongWait" />Switch this warning off</label></fieldset>
      <label className="text-body font-medium md:col-span-2">Reason (required)<input name="reason" required maxLength={500} className={field} /></label>
      <div className="md:col-span-2 space-y-2"><button className={btn} disabled={pending}>{pending ? 'Saving…' : 'Save warning windows'}</button><Msg s={s} /></div>
    </form>
  );
}

export function ActiveToggle({ action, id, active, label }: { action: Act; id: string; active: boolean; label: string }) {
  const ref = useRef<HTMLDialogElement>(null); const t = useId();
  const [s, a, pending] = useActionState(async (p: SettingsState | undefined, f: FormData) => { const r = await action(p, f); if (r.ok) ref.current?.close(); return r; }, undefined);
  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()} className="rounded-control border border-control px-2 py-1 text-note focus-visible:outline-2 focus-visible:outline-brand">{active ? 'Deactivate' : 'Activate'}</button>
      <dialog ref={ref} aria-labelledby={t} className="m-auto w-full max-w-md rounded-group p-0 backdrop:bg-ink/40">
        <form action={a} className="space-y-3 p-5">
          <h3 id={t} className="text-section">{active ? 'Deactivate' : 'Activate'} this target?</h3>
          <p className="text-body text-ink">{label}. Stages already running keep the target they started with; stages that start afterwards {active ? 'will have no target from this key (or fall back to a less specific rule)' : 'will use it again'}.</p>
          <input type="hidden" name="id" value={id} /><input type="hidden" name="active" value={String(!active)} />
          <label className="block text-body font-medium">Reason (required)<textarea name="reason" required maxLength={500} rows={2} className={field} /></label>
          <Msg s={s} />
          <div className="flex justify-end gap-2"><button type="button" onClick={() => ref.current?.close()} className="rounded-control border border-control px-3 py-1.5 text-body">Cancel</button><button className={btn} disabled={pending}>{pending ? 'Saving…' : 'Confirm'}</button></div>
        </form>
      </dialog>
    </>
  );
}

export function SalesRepForm({ action }: { action: Act }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [s, a, pending] = useActionState(async (p: SettingsState | undefined, f: FormData) => { const r = await action(p, f); if (r.ok) formRef.current?.reset(); return r; }, undefined);
  return (
    <form ref={formRef} action={a} className="flex flex-wrap items-end gap-3">
      <label className="min-w-64 flex-1 text-body font-medium">Name<input name="name" required maxLength={100} autoComplete="off" className={field} /></label>
      <button className={btn} disabled={pending}>{pending ? 'Adding…' : 'Add sales representative'}</button>
      <div className="basis-full"><Msg s={s} /></div>
    </form>
  );
}

export function SalesRepToggle({ action, id, active, name }: { action: Act; id: string; active: boolean; name: string }) {
  const [s, a, pending] = useActionState(action, undefined);
  return (
    <form action={a} className="inline-flex flex-col items-start gap-1">
      <input type="hidden" name="id" value={id} /><input type="hidden" name="active" value={String(!active)} />
      <button disabled={pending} aria-label={`${active ? 'Deactivate' : 'Activate'} ${name}`} className="rounded-control border border-control px-2 py-1 text-note focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-60">{active ? 'Deactivate' : 'Activate'}</button>
      <Msg s={s} />
    </form>
  );
}
