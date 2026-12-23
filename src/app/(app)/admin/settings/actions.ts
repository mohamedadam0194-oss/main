'use server';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireSession } from '@/server/session';
import { adminRpc } from '@/lib/supabase/admin';
import { friendlyError } from '@/server/order-service';
import { localInputToIso } from '@/lib/date-presets';
import { ruleSchema, calendarSchema, warningSchema, parseHours, parseHolidays } from '@/lib/calendar-input';

export type SettingsState = { ok?: boolean; message?: string };
const first = (e: z.ZodError) => e.issues[0]?.message ?? 'Please check the form.';
const str = (f: FormData, k: string) => { const v = f.get(k); return typeof v === 'string' ? v : undefined; };

export async function createRuleAction(_p: SettingsState | undefined, f: FormData): Promise<SettingsState> {
  const me = await requireSession('/admin/settings');                      // administrator only, re-verified on every call
  const p = ruleSchema.safeParse({ stage: str(f, 'stage'), departmentId: str(f, 'departmentId'), responsibleId: str(f, 'responsibleId'), orderType: str(f, 'orderType'), value: str(f, 'value'),
    unit: str(f, 'unit'), warningPct: str(f, 'warningPct'), effectiveFrom: str(f, 'effectiveFrom'), calendarId: str(f, 'calendarId'), active: f.get('active') === 'on', reason: str(f, 'reason') });
  if (!p.success) return { message: first(p.error) };
  const eff = localInputToIso(p.data.effectiveFrom); if (!eff) return { message: 'The effective date is not a valid date and time.' };
  const { error } = await adminRpc().rpc('admin_save_sla_rule', { p_actor: me.id, p_department: p.data.departmentId, p_stage: p.data.stage, p_order_type: p.data.orderType || null, p_value: p.data.value,
    p_unit: p.data.unit, p_warning_pct: p.data.warningPct ?? null, p_effective_from: eff, p_responsible: p.data.responsibleId, p_calendar: p.data.calendarId ?? null, p_active: p.data.active, p_reason: p.data.reason || null });
  if (error) return { message: friendlyError(error) };
  revalidatePath('/admin/settings'); return { ok: true, message: 'SLA target saved as a new version. Stages that start from now on use it; stages already running keep theirs.' };
}

export async function setRuleActiveAction(_p: SettingsState | undefined, f: FormData): Promise<SettingsState> {
  const me = await requireSession('/admin/settings');
  const p = z.object({ id: z.string().uuid(), active: z.enum(['true', 'false']), reason: z.string().trim().min(1, 'A reason is required').max(500) }).safeParse({ id: str(f, 'id'), active: str(f, 'active'), reason: str(f, 'reason') });
  if (!p.success) return { message: first(p.error) };
  const { error } = await adminRpc().rpc('admin_set_sla_active', { p_actor: me.id, p_rule: p.data.id, p_active: p.data.active === 'true', p_reason: p.data.reason });
  if (error) return { message: friendlyError(error) };
  revalidatePath('/admin/settings'); return { ok: true, message: 'Saved.' };
}

export async function createCalendarAction(_p: SettingsState | undefined, f: FormData): Promise<SettingsState> {
  const me = await requireSession('/admin/settings');
  const p = calendarSchema.safeParse({ name: str(f, 'name'), timezone: str(f, 'timezone'), weekStart: str(f, 'weekStart'), mode: str(f, 'mode'), effectiveFrom: str(f, 'effectiveFrom'), hours: str(f, 'hours') ?? '', holidays: str(f, 'holidays') ?? '' });
  if (!p.success) return { message: first(p.error) };
  const hours = parseHours(p.data.hours); if (!hours.ok) return { message: hours.error };
  const hol = parseHolidays(p.data.holidays); if (!hol.ok) return { message: hol.error };
  const eff = localInputToIso(p.data.effectiveFrom); if (!eff) return { message: 'The effective date is not a valid date and time.' };
  const { error } = await adminRpc().rpc('admin_save_calendar', { p_actor: me.id, p_name: p.data.name, p_timezone: p.data.timezone, p_week_start: p.data.weekStart, p_mode: p.data.mode, p_effective_from: eff, p_hours: hours.value, p_holidays: hol.value });
  if (error) return { message: friendlyError(error) };
  revalidatePath('/admin/settings'); return { ok: true, message: 'Calendar saved. It can now be chosen on SLA targets; once used it can no longer be edited.' };
}

export async function saveWarningsAction(_p: SettingsState | undefined, f: FormData): Promise<SettingsState> {
  const me = await requireSession('/admin/settings');
  const p = warningSchema.safeParse({ approaching: str(f, 'approaching'), longWait: str(f, 'longWait'), reason: str(f, 'reason') });
  if (!p.success) return { message: first(p.error) };
  const jobs: [string, number | null][] = [];
  if (f.get('clearApproaching') === 'on') jobs.push(['collection_approaching_hours', null]); else if (p.data.approaching !== undefined) jobs.push(['collection_approaching_hours', p.data.approaching]);
  if (f.get('clearLongWait') === 'on') jobs.push(['long_wait_hours', null]); else if (p.data.longWait !== undefined) jobs.push(['long_wait_hours', p.data.longWait]);
  if (jobs.length === 0) return { message: 'Enter a value or tick “switch off” for at least one warning.' };
  for (const [k, v] of jobs) { const { error } = await adminRpc().rpc('admin_set_setting', { p_actor: me.id, p_key: k, p_value: v, p_reason: p.data.reason }); if (error) return { message: friendlyError(error) }; }
  revalidatePath('/admin/settings'); revalidatePath('/pending'); return { ok: true, message: 'Saved.' };
}

export async function addSalesRepAction(_p: SettingsState | undefined, f: FormData): Promise<SettingsState> {
  const me = await requireSession('/admin/settings');                      // administrator only, re-verified on every call
  const p = z.object({ name: z.string().trim().min(1, 'Enter the sales representative’s name.').max(100, 'The name is too long (100 characters at most).') }).safeParse({ name: str(f, 'name') });
  if (!p.success) return { message: first(p.error) };
  const { error } = await adminRpc().rpc('admin_add_sales_rep', { p_actor: me.id, p_name: p.data.name });
  if (error) return { message: friendlyError(error) };
  revalidatePath('/admin/settings'); revalidatePath('/orders/new');
  return { ok: true, message: `${p.data.name} was added. They can now be chosen on orders.` };
}

export async function setSalesRepActiveAction(_p: SettingsState | undefined, f: FormData): Promise<SettingsState> {
  const me = await requireSession('/admin/settings');
  const p = z.object({ id: z.string().uuid(), active: z.enum(['true', 'false']) }).safeParse({ id: str(f, 'id'), active: str(f, 'active') });
  if (!p.success) return { message: first(p.error) };
  const { error } = await adminRpc().rpc('admin_set_sales_rep_active', { p_actor: me.id, p_rep: p.data.id, p_active: p.data.active === 'true' });
  if (error) return { message: friendlyError(error) };
  revalidatePath('/admin/settings'); revalidatePath('/orders/new');
  return { ok: true, message: 'Saved.' };
}
