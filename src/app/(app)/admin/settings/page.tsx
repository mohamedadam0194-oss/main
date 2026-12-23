import { Suspense } from 'react';
import { requireSession } from '@/server/session';
import { createClient } from '@/lib/supabase/server';
import { EmptyState, ErrorState, PageHeader, TableSkeleton } from '@/components/ui/states';
import { formatDateTime } from '@/lib/format';
import { stageLabel } from '@/domain/sla';
import { RuleForm, CalendarForm, WarningForm, ActiveToggle, SalesRepForm, SalesRepToggle } from './forms';
import { createRuleAction, createCalendarAction, saveWarningsAction, setRuleActiveAction, addSalesRepAction, setSalesRepActiveAction } from './actions';

export const metadata = { title: 'System settings' };
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Request-time clock (this page is rendered per request, behind Suspense). */
const clock = () => Date.now();

async function Settings() {
  await requireSession('/admin/settings');      // authoritative, administrator-only
  const db = await createClient();
  const [rules, depts, cals, hours, hols, settings, reps] = await Promise.all([
    db.from('sla_settings').select('*').order('stage').order('effective_from', { ascending: false }),
    db.from('departments').select('id, name, code').eq('active', true).order('name'),
    db.from('business_calendars').select('*').order('name').order('effective_from', { ascending: false }),
    db.from('calendar_hours').select('*').order('weekday').order('start_time'),
    db.from('calendar_holidays').select('*').order('holiday_date'),
    db.from('app_settings').select('key, value, effective_from').in('key', ['collection_approaching_hours', 'long_wait_hours']).order('effective_from', { ascending: false }),
    db.from('sales_representatives').select('id, name, profile_id, active').order('name'),
  ]);
  if (rules.error || depts.error || cals.error || hours.error || hols.error || settings.error || reps.error) return <ErrorState title="Settings could not be loaded" retryHref="/admin/settings" />;
  const dn = new Map((depts.data ?? []).map((d) => [d.id, d.name])); const cn = new Map((cals.data ?? []).map((c) => [c.id, c]));
  const latest = (k: string) => { const r = (settings.data ?? []).find((x) => x.key === k && new Date(x.effective_from).getTime() <= clock()); const v = r?.value; return typeof v === 'number' ? v : null; };
  const now = clock();
  const keyOf = (r: { department_id: string; stage: string; order_type: string | null }) => `${r.department_id}|${r.stage}|${r.order_type ?? ''}`;
  const newestEffective = new Map<string, string>();
  for (const r of rules.data ?? []) { if (new Date(r.effective_from).getTime() <= now && !newestEffective.has(keyOf(r))) newestEffective.set(keyOf(r), r.id); }
  const state = (r: (typeof rules.data)[number]) => new Date(r.effective_from).getTime() > now ? 'Scheduled' : newestEffective.get(keyOf(r)) !== r.id ? 'Superseded' : r.active ? 'In force' : 'Inactive (no target)';
  const usedCal = new Set((rules.data ?? []).map((r) => r.calendar_id).filter(Boolean));
  const calOpts = (cals.data ?? []).filter((c) => c.active).map((c) => ({ id: c.id, name: c.name, mode: c.mode }));
  const sec = 'mb-8 rounded-group border border-line bg-surface p-4';
  return (
    <>
      <section aria-labelledby="sr" className={sec}><h2 id="sr" className="mb-1 text-section">Sales representatives</h2>
        <p className="mb-3 text-body text-ink">Add a representative by name only. No login is needed: Sales Operations and administrators choose them on the order form, and the name shows on orders, lists, reports and exports.</p>
        {(reps.data ?? []).length === 0 ? <EmptyState title="No sales representatives yet">Add the first one below.</EmptyState> : (
          <div className="mb-4 overflow-x-auto"><table className="min-w-full text-start text-body">
            <caption className="sr-only">Sales representatives</caption>
            <thead className="text-note text-muted"><tr>{['Name', 'Login', 'Status', ''].map((h) => <th key={h} scope="col" className="px-2 py-1 text-start font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">{(reps.data ?? []).map((r) => (
              <tr key={r.id}><td className="px-2 py-1"><bdi>{r.name}</bdi></td><td className="px-2 py-1">{r.profile_id ? 'Has a sales account' : 'No login'}</td><td className="px-2 py-1 font-medium">{r.active ? 'Active' : 'Inactive'}</td>
                <td className="px-2 py-1"><SalesRepToggle action={setSalesRepActiveAction} id={r.id} active={r.active} name={r.name} /></td></tr>))}</tbody>
          </table></div>)}
        <h3 className="mb-2 font-medium">Add a sales representative</h3>
        <SalesRepForm action={addSalesRepAction} /></section>

      <section aria-labelledby="wn" className={sec}><h2 id="wn" className="mb-1 text-section">Warning windows</h2>
        <p className="mb-3 text-body text-ink">Used on Pending Orders. Nothing is assumed: until a window is set, that warning is off.</p>
        <WarningForm action={saveWarningsAction} approaching={latest('collection_approaching_hours')} longWait={latest('long_wait_hours')} /></section>

      <section aria-labelledby="sl" className={sec}><h2 id="sl" className="mb-1 text-section">SLA targets</h2>
        <p className="mb-3 text-body text-ink">Each save creates a new version; old versions are kept. A stage uses the version in force when it <em>starts</em> and keeps it for its whole life. Where no target applies, the SLA status is shown as “not configured”.
          Precedence: order-type rule over all-types rule, then the order’s department over the stage owner, then the newest effective date. The registration and verification stages belong to Sales Operations, preparation and ready-to-delivery to Warehouse, payment to Finance. The expected collection date is separate and is never an SLA target.</p>
        {(rules.data ?? []).length === 0 ? <EmptyState title="No SLA targets are configured">Add one below. Until then every SLA status reads “not configured”.</EmptyState> : (
          <div className="mb-4 overflow-x-auto"><table className="min-w-full text-start text-body">
            <caption className="sr-only">SLA target versions</caption>
            <thead className="text-note text-muted"><tr>{['Stage', 'Department', 'Order type', 'Target', 'Warning', 'Effective from', 'Responsible', 'Time basis', 'State', ''].map((h) => <th key={h} scope="col" className="px-2 py-1">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">{(rules.data ?? []).map((r) => (
              <tr key={r.id}><td className="px-2 py-1">{stageLabel(r.stage)}</td><td className="px-2 py-1">{dn.get(r.department_id) ?? '—'}</td><td className="px-2 py-1">{r.order_type ?? 'All'}</td>
                <td className="px-2 py-1">{r.target_value} {r.unit}</td><td className="px-2 py-1">{r.warning_threshold_pct ? `${r.warning_threshold_pct} %` : '—'}</td><td className="px-2 py-1">{formatDateTime(r.effective_from)}</td>
                <td className="px-2 py-1">{dn.get(r.responsible_department_id) ?? '—'}</td><td className="px-2 py-1">{r.calendar_id ? `${cn.get(r.calendar_id)?.name ?? 'Calendar'} (${cn.get(r.calendar_id)?.mode === 'working' ? 'working hours' : 'elapsed'})` : 'Elapsed calendar time'}</td>
                <td className="px-2 py-1 font-medium">{state(r)}</td><td className="px-2 py-1"><ActiveToggle action={setRuleActiveAction} id={r.id} active={r.active} label={`${stageLabel(r.stage)} · ${dn.get(r.department_id) ?? ''} · ${r.target_value} ${r.unit}`} /></td></tr>))}</tbody>
          </table></div>)}
        <h3 className="mb-2 font-medium">Add a target version</h3>
        <RuleForm action={createRuleAction} departments={(depts.data ?? []).map((d) => ({ id: d.id, name: d.name }))} calendars={calOpts} /></section>

      <section aria-labelledby="cl" className={sec}><h2 id="cl" className="mb-1 text-section">Calendars</h2>
        <p className="mb-3 text-body text-ink">Working hours and holidays are only used where you configure them; otherwise durations are elapsed calendar time and labelled so. A calendar that a target uses is locked — create a new calendar version instead.</p>
        {(cals.data ?? []).length === 0 ? <EmptyState title="No calendars yet">Without a calendar all SLA time is elapsed calendar time.</EmptyState> : (
          <ul className="mb-4 space-y-2 text-body">{(cals.data ?? []).map((c) => (
            <li key={c.id} className="rounded-control border border-line p-2"><strong>{c.name}</strong> — {c.mode === 'working' ? 'working hours' : 'round the clock'}, {c.timezone}, effective {formatDateTime(c.effective_from)}{c.active ? '' : ' (inactive)'}{usedCal.has(c.id) ? ' · in use (locked)' : ''}
              {c.mode === 'working' && <div className="text-ink">{(hours.data ?? []).filter((h) => h.calendar_id === c.id).map((h) => `${WD[h.weekday]} ${String(h.start_time).slice(0, 5)}–${String(h.end_time).slice(0, 5)}`).join(' · ') || 'No hours'}
                {(hols.data ?? []).filter((h) => h.calendar_id === c.id).length > 0 && <> · holidays: {(hols.data ?? []).filter((h) => h.calendar_id === c.id).map((h) => `${h.holiday_date} ${h.name}`).join(', ')}</>}</div>}</li>))}</ul>)}
        <h3 className="mb-2 font-medium">Add a calendar</h3><CalendarForm action={createCalendarAction} /></section>
    </>
  );
}
export default function Page() {
  return <><PageHeader title="System settings" /><Suspense fallback={<TableSkeleton rows={3} />}><Settings /></Suspense></>;
}
