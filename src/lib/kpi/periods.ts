import { BUSINESS_TZ, formatDate } from '../format';
import { presetRange, customRange, zonedMidnight, DATE_PRESETS, PRESET_LABELS, type DatePreset } from '../date-presets';

export interface Period { from: Date; to: Date; preset: DatePreset | null; label: string }   // half-open [from, to)

const unitOf = (p: DatePreset | null): 'day' | 'week' | 'month' | 'year' | 'custom' => (p === 'today' || p === 'yesterday' ? 'day' : p === 'this_week' || p === 'last_week' ? 'week' : p === 'this_month' || p === 'last_month' ? 'month' : p === 'this_year' ? 'year' : 'custom');
function localYmd(d: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: BUSINESS_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d).filter((x) => x.type !== 'literal').map((x) => [x.type, Number(x.value)]));
  return { y: p.year, m: p.month, d: p.day };
}
/** The end shown to people is the last included day; the stored end is exclusive. */
export function describePeriod(from: Date, to: Date) {
  const last = new Date(to.getTime() - 1); const a = formatDate(from), b = formatDate(last);
  return a === b ? a : `${a} – ${b}`;
}
export type PeriodInput = { range?: string; from?: string; to?: string };

export function resolvePeriod(input: PeriodInput, now = new Date()): { period: Period; error?: undefined } | { period: null; error: string } {
  const r = input.range as DatePreset | undefined;
  if (r && (DATE_PRESETS as readonly string[]).includes(r) && r !== 'custom') { const x = presetRange(r, now)!; return { period: { from: x.from, to: x.to, preset: r, label: `${PRESET_LABELS[r]}: ${describePeriod(x.from, x.to)}` } }; }
  if (r === 'custom' || (input.from && input.to)) {
    const x = customRange(input.from ?? '', input.to ?? '');
    if (!x) return { period: null, error: 'Enter a valid start and end date (the start must not be after the end).' };
    return { period: { from: x.from, to: x.to, preset: 'custom', label: `Custom: ${describePeriod(x.from, x.to)}` } };
  }
  return { period: null, error: 'Choose a date range.' };
}

/** Previous equivalent period: the same calendar unit immediately before (day, week, month, year), or the same length immediately before for a custom range. Contiguous with the current one. */
export function previousPeriod(p: Period): Period {
  const u = unitOf(p.preset); const { y, m, d } = localYmd(p.from); let from: Date;
  if (u === 'day') from = zonedMidnight(y, m, d - 1); else if (u === 'week') from = zonedMidnight(y, m, d - 7); else if (u === 'month') from = zonedMidnight(y, m - 1, 1); else if (u === 'year') from = zonedMidnight(y - 1, 1, 1);
  else from = new Date(p.from.getTime() - (p.to.getTime() - p.from.getTime()));
  return { from, to: p.from, preset: null, label: `Previous period: ${describePeriod(from, p.from)}` };
}
