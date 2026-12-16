import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }), usePathname: () => '/admin/settings' }));
import { parseHours, parseHolidays, ruleSchema, calendarSchema, warningSchema } from '@/lib/calendar-input';
import { SLA_LABELS, SLA_TONES, SLA_CLASSES, SLA_STAGES, stageLabel, classifySla } from '@/domain/sla';
import { AutoRefresh } from '@/components/ui/auto-refresh';
import { RuleForm, CalendarForm, WarningForm, ActiveToggle } from '@/app/(app)/admin/settings/forms';

describe('working hours and holiday text', () => {
  it('parses periods, split shifts and any weekday spelling', () => {
    expect(parseHours('Sun 09:00-17:00\nMonday 9:00 - 13:00\nmon 14:00-17:30\n\n')).toEqual({ ok: true, value: [
      { weekday: 0, start: '09:00', end: '17:00' }, { weekday: 1, start: '09:00', end: '13:00' }, { weekday: 1, start: '14:00', end: '17:30' }] });
    expect(parseHours('')).toEqual({ ok: true, value: [] });
  });
  it.each(['Sun 9-17', 'Funday 09:00-17:00', 'Sun 17:00-09:00', 'Sun 09:00-09:00', 'Sun 24:00-25:00', 'nonsense'])('rejects hours %j', (t) => { expect(parseHours(t).ok).toBe(false); });
  it('parses holidays and rejects impossible dates', () => {
    expect(parseHolidays('2026-06-07 Eid\n2026-10-06  Armed Forces Day ')).toEqual({ ok: true, value: [{ date: '2026-06-07', name: 'Eid' }, { date: '2026-10-06', name: 'Armed Forces Day' }] });
    for (const t of ['2026-02-30 x', '2026-6-7 x', '2026-06-07', 'Eid 2026-06-07']) expect(parseHolidays(t).ok, t).toBe(false);
  });
});

describe('settings schemas', () => {
  const base = { stage: 'preparation_start', departmentId: '3f1d7f9e-8b6a-4a3b-9c55-0a1b2c3d4e5f', responsibleId: '3f1d7f9e-8b6a-4a3b-9c55-0a1b2c3d4e5f', value: '4', unit: 'hours', effectiveFrom: '2026-06-01T00:00' };
  it('accepts a rule with optional parts empty', () => { const r = ruleSchema.parse({ ...base, warningPct: '', calendarId: '', orderType: '' }); expect(r.warningPct).toBeUndefined(); expect(r.calendarId).toBeUndefined(); expect(r.active).toBe(true); });
  it.each([{ stage: 'teleport' }, { value: '0' }, { value: '-2' }, { value: 'x' }, { unit: 'weeks' }, { warningPct: '0' }, { warningPct: '100' }, { departmentId: '' }, { effectiveFrom: '' }])('rejects rule %j', (o) => { expect(ruleSchema.safeParse({ ...base, ...o }).success).toBe(false); });
  it('calendar and warnings', () => {
    expect(calendarSchema.safeParse({ name: 'Office', timezone: 'Africa/Cairo', weekStart: '0', mode: 'working', effectiveFrom: '2026-06-01T00:00' }).success).toBe(true);
    expect(calendarSchema.safeParse({ name: '', timezone: 'Africa/Cairo', weekStart: '0', mode: 'working', effectiveFrom: 'x' }).success).toBe(false);
    expect(calendarSchema.safeParse({ name: 'x', timezone: 'Africa/Cairo', weekStart: '9', mode: 'working', effectiveFrom: 'x' }).success).toBe(false);
    expect(warningSchema.parse({ approaching: '', longWait: '72', reason: 'review' })).toMatchObject({ approaching: undefined, longWait: 72 });
    expect(warningSchema.safeParse({ approaching: '5', longWait: '', reason: '' }).success).toBe(false);
    expect(warningSchema.safeParse({ approaching: '99999', longWait: '', reason: 'x' }).success).toBe(false);
  });
});

describe('SLA vocabulary', () => {
  it('six classes with distinct labels; unavailable is never labelled as within', () => {
    expect(SLA_CLASSES).toHaveLength(6); expect(new Set(Object.values(SLA_LABELS)).size).toBe(6);
    expect(SLA_LABELS.unavailable).toMatch(/not configured/i); expect(SLA_LABELS.unavailable).not.toMatch(/within/i);
    expect([SLA_TONES.within, SLA_TONES.approaching, SLA_TONES.breached, SLA_TONES.completed_within, SLA_TONES.unavailable]).toEqual(['blue', 'yellow', 'red', 'green', 'gray']);
  });
  it('six stages in workflow order', () => { expect(SLA_STAGES.map((s) => s.key)).toEqual(['registration', 'preparation_start', 'preparation_completion', 'ready_to_delivery', 'delivery_to_verification', 'delivery_to_payment']); expect(stageLabel('nope')).toBe('nope'); });
  it('TS classification: exact boundaries', () => {
    expect([classifySla(100, 80, 79, false), classifySla(100, 80, 80, false), classifySla(100, 80, 100, false), classifySla(100, 80, 101, false)]).toEqual(['within', 'approaching', 'approaching', 'breached']);
    expect([classifySla(100, 80, 100, true), classifySla(100, 80, 101, true), classifySla(null, null, 5, false), classifySla(100, null, null, true)]).toEqual(['completed_within', 'completed_outside', 'unavailable', 'unavailable']);
  });
});

describe('settings and refresh components', () => {
  const html = (e: React.ReactElement) => renderToStaticMarkup(e);
  const act = async () => ({});
  it('auto refresh announces itself to assistive tech without announcing every refresh', () => { const h = html(<AutoRefresh seconds={60} />); expect(h).toContain('refreshes automatically every 60 seconds'); expect(h).toContain('aria-live="off"'); });
  it('rule form: all six stages, required fields, days is flagged as elapsed-only, calendar optional', () => {
    const h = html(<RuleForm action={act} departments={[{ id: 'd1', name: 'Warehouse' }]} calendars={[{ id: 'c1', name: 'Office', mode: 'working' }]} />);
    for (const s of SLA_STAGES) expect(h).toContain(s.label); for (const n of ['stage', 'departmentId', 'responsibleId', 'value', 'effectiveFrom']) expect(h).toMatch(new RegExp(`name="${n}"[^>]*required|required[^>]*name="${n}"`));
    expect(h).toContain('days (elapsed time only)'); expect(h).toContain('None — elapsed calendar time'); expect(h).toContain('Office (working hours)');
  });
  it('calendar form defaults to the Cairo zone and Sunday week start; warning form says when a warning is off', () => {
    const c = html(<CalendarForm action={act} />); expect(c).toContain('value="Africa/Cairo"'); expect(c).toMatch(/<option value="0" selected/);
    const w = html(<WarningForm action={act} approaching={null} longWait={48} />); expect(w).toContain('not set — warning is off'); expect(w).toContain('48 h'); expect(w).toMatch(/name="reason"[^>]*required|required[^>]*name="reason"/);
  });
  it('activate/deactivate is a confirmed dialog with a required reason', () => {
    const h = html(<ActiveToggle action={act} id="r1" active label="Preparation start" />); expect(h).toContain('<dialog'); expect(h).toContain('Deactivate this target?'); expect(h).toMatch(/name="reason"[^>]*required|required[^>]*name="reason"/); expect(h).toContain('name="active" value="false"');
  });
});
