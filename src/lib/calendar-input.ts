import { z } from 'zod';

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const time = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const pad = (t: string) => (t.length === 4 ? '0' + t : t);

/** "Sun 09:00-17:00" per line (several lines for a day = split shift). */
export function parseHours(text: string): { ok: true; value: { weekday: number; start: string; end: string }[] } | { ok: false; error: string } {
  const out: { weekday: number; start: string; end: string }[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim(); if (!line) continue;
    const m = /^([A-Za-z]+)\s+(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/.exec(line);
    const wd = m ? DAYS.indexOf(m[1].slice(0, 3).toLowerCase()) : -1;
    if (!m || wd < 0 || !time.test(m[2]) || !time.test(m[3])) return { ok: false, error: `Use "Sun 09:00-17:00" on each line (problem: "${line.slice(0, 40)}")` };
    const start = pad(m[2]), end = pad(m[3]);
    if (end <= start) return { ok: false, error: `The end must be after the start (“${line}”).` };
    out.push({ weekday: wd, start, end });
  }
  return { ok: true, value: out };
}

/** "2026-06-07 Name of holiday" per line. */
export function parseHolidays(text: string): { ok: true; value: { date: string; name: string }[] } | { ok: false; error: string } {
  const out: { date: string; name: string }[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim(); if (!line) continue;
    const m = /^(\d{4})-(\d{2})-(\d{2})\s+(.+)$/.exec(line);
    if (!m) return { ok: false, error: `Use "YYYY-MM-DD Holiday name" on each line (problem: "${line.slice(0, 40)}")` };
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return { ok: false, error: `“${m[1]}-${m[2]}-${m[3]}” is not a real date.` };
    out.push({ date: `${m[1]}-${m[2]}-${m[3]}`, name: m[4].trim().slice(0, 100) });
  }
  return { ok: true, value: out };
}

const optionalNumber = (label: string, max: number) => z.preprocess((v) => (v === '' || v == null ? undefined : v), z.coerce.number({ message: `${label} must be a number` }).positive(`${label} must be greater than zero`).max(max).optional());

export const ruleSchema = z.object({
  stage: z.enum(['registration', 'preparation_start', 'preparation_completion', 'ready_to_delivery', 'delivery_to_verification', 'delivery_to_payment']),
  departmentId: z.string().uuid('Choose a department'), responsibleId: z.string().uuid('Choose the responsible department'),
  orderType: z.string().trim().max(100).optional(), value: z.coerce.number({ message: 'Target must be a number' }).positive('Target must be greater than zero').max(99999999),
  unit: z.enum(['minutes', 'hours', 'days']), warningPct: z.preprocess((v) => (v === '' || v == null ? undefined : v), z.coerce.number().gt(0, 'Warning must be above 0 %').lt(100, 'Warning must be below 100 %').optional()),
  effectiveFrom: z.string().min(1, 'Choose an effective date'), calendarId: z.preprocess((v) => (v === '' ? undefined : v), z.string().uuid().optional()), active: z.boolean().default(true), reason: z.string().trim().max(500).optional(),
});
export const calendarSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100), timezone: z.string().trim().min(1, 'Time zone is required').max(60), weekStart: z.coerce.number().int().min(0).max(6),
  mode: z.enum(['working', 'elapsed']), effectiveFrom: z.string().min(1, 'Choose an effective date'), hours: z.string().max(4000).default(''), holidays: z.string().max(8000).default(''),
});
export const warningSchema = z.object({ approaching: optionalNumber('Approaching window', 8760), longWait: optionalNumber('Long-wait threshold', 8760), reason: z.string().trim().min(1, 'A reason is required').max(500) });
