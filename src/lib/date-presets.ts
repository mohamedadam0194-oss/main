import { BUSINESS_TZ } from './format';

export const DATE_PRESETS = ['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'this_year', 'custom'] as const;
export type DatePreset = (typeof DATE_PRESETS)[number];
export const PRESET_LABELS: Record<DatePreset, string> = {
  today: 'Today', yesterday: 'Yesterday', this_week: 'This Week', last_week: 'Last Week',
  this_month: 'This Month', last_month: 'Last Month', this_year: 'This Year', custom: 'Custom Date Range',
};

/** Offset (ms) of `tz` from UTC at instant `t`. */
export function offsetAt(t: number, tz: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(t)).filter((x) => x.type !== 'literal').map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
}
/** UTC instant of local midnight for y-m-d in tz (month is 1-based; day may overflow, e.g. 32). */
export function zonedMidnight(y: number, m: number, day: number, tz = BUSINESS_TZ): Date {
  const guess = Date.UTC(y, m - 1, day);
  let t = guess - offsetAt(guess, tz);
  t = guess - offsetAt(t, tz); // second pass handles DST boundaries
  return new Date(t);
}
function localParts(now: Date, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' })
    .formatToParts(now).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}

export interface DateRange { from: Date; to: Date } // half-open: from <= t < to

/** Week starts on Sunday (decision ST-01). Returns null for 'custom' (caller supplies dates). */
export function presetRange(preset: DatePreset, now = new Date(), tz = BUSINESS_TZ): DateRange | null {
  const { y, m, d, dow } = localParts(now, tz);
  const z = (yy: number, mm: number, dd: number) => zonedMidnight(yy, mm, dd, tz);
  switch (preset) {
    case 'today': return { from: z(y, m, d), to: z(y, m, d + 1) };
    case 'yesterday': return { from: z(y, m, d - 1), to: z(y, m, d) };
    case 'this_week': return { from: z(y, m, d - dow), to: z(y, m, d - dow + 7) };
    case 'last_week': return { from: z(y, m, d - dow - 7), to: z(y, m, d - dow) };
    case 'this_month': return { from: z(y, m, 1), to: z(y, m + 1, 1) };
    case 'last_month': return { from: z(y, m - 1, 1), to: z(y, m, 1) };
    case 'this_year': return { from: z(y, 1, 1), to: z(y + 1, 1, 1) };
    case 'custom': return null;
  }
}

/** Custom range from inclusive local dates 'YYYY-MM-DD'. Rejects malformed, impossible or reversed ranges. */
export function customRange(from: string, to: string, tz = BUSINESS_TZ): DateRange | null {
  const re = /^(\d{4})-(\d{2})-(\d{2})$/; const a = re.exec(from), b = re.exec(to);
  if (!a || !b) return null;
  const valid = (m: RegExpExecArray) => { const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return dt.getUTCFullYear() === +m[1] && dt.getUTCMonth() === +m[2] - 1 && dt.getUTCDate() === +m[3]; };
  if (!valid(a) || !valid(b)) return null;
  const r = { from: zonedMidnight(+a[1], +a[2], +a[3], tz), to: zonedMidnight(+b[1], +b[2], +b[3] + 1, tz) };
  return r.from < r.to ? r : null;
}

/** Value of an <input type="datetime-local"> ('YYYY-MM-DDTHH:mm', business timezone) -> UTC ISO string. Null if malformed or not a real time. */
export function localInputToIso(v: string, tz = BUSINESS_TZ): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const probe = new Date(guess);
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d || h > 23 || mi > 59) return null;
  let t = guess - offsetAt(guess, tz);
  t = guess - offsetAt(t, tz);
  return new Date(t).toISOString();
}
/** UTC ISO -> value for <input type="datetime-local"> in the business timezone ('' when empty). */
export function isoToLocalInput(iso: string | null | undefined, tz = BUSINESS_TZ): string {
  if (!iso) return '';
  const x = new Date(iso); if (Number.isNaN(x.getTime())) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(x).filter((q) => q.type !== 'literal').map((q) => [q.type, q.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
