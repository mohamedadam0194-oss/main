import { describe, it, expect } from 'vitest';
import { presetRange, customRange, DATE_PRESETS, PRESET_LABELS } from '@/lib/date-presets';

const iso = (r: ReturnType<typeof presetRange>) => r && [r.from.toISOString(), r.to.toISOString()];
const winter = new Date('2026-12-15T10:00:00Z'); // Tuesday, Cairo UTC+2

describe('date presets (Africa/Cairo, week starts Sunday)', () => {
  it('has exactly the eight required presets with labels', () => {
    expect(DATE_PRESETS.map((p) => PRESET_LABELS[p])).toEqual(['Today', 'Yesterday', 'This Week', 'Last Week', 'This Month', 'Last Month', 'This Year', 'Custom Date Range']);
  });
  it.each([
    ['today', ['2026-12-14T22:00:00.000Z', '2026-12-15T22:00:00.000Z']],
    ['yesterday', ['2026-12-13T22:00:00.000Z', '2026-12-14T22:00:00.000Z']],
    ['this_week', ['2026-12-12T22:00:00.000Z', '2026-12-19T22:00:00.000Z']], // Sun 13 Dec .. Sat 19 Dec
    ['last_week', ['2026-12-05T22:00:00.000Z', '2026-12-12T22:00:00.000Z']],
    ['this_month', ['2026-11-30T22:00:00.000Z', '2026-12-31T22:00:00.000Z']],
    ['last_month', ['2026-10-31T22:00:00.000Z', '2026-11-30T22:00:00.000Z']],
    ['this_year', ['2025-12-31T22:00:00.000Z', '2026-12-31T22:00:00.000Z']],
  ] as const)('%s', (p, want) => { expect(iso(presetRange(p, winter))).toEqual(want); });
  it('custom has no preset range', () => { expect(presetRange('custom', winter)).toBeNull(); });
  it('uses Cairo local date, not UTC date, near midnight', () => {
    expect(iso(presetRange('today', new Date('2026-12-14T22:30:00Z')))).toEqual(['2026-12-14T22:00:00.000Z', '2026-12-15T22:00:00.000Z']);
    expect(iso(presetRange('today', new Date('2026-12-14T21:59:00Z')))).toEqual(['2026-12-13T22:00:00.000Z', '2026-12-14T22:00:00.000Z']);
  });
  it('handles summer time (UTC+3) and ranges spanning a DST change', () => {
    expect(iso(presetRange('today', new Date('2026-07-15T10:00:00Z')))).toEqual(['2026-07-14T21:00:00.000Z', '2026-07-15T21:00:00.000Z']);
    const oct = iso(presetRange('this_month', new Date('2026-10-15T10:00:00Z')))!;
    expect(oct).toEqual(['2026-09-30T21:00:00.000Z', '2026-10-31T22:00:00.000Z']);
  });
  it('year boundary: last_month in January is December of the previous year', () => {
    expect(iso(presetRange('last_month', new Date('2026-01-10T10:00:00Z')))).toEqual(['2025-11-30T22:00:00.000Z', '2025-12-31T22:00:00.000Z']);
  });
});

describe('custom range', () => {
  it('is inclusive of the end day', () => {
    const r = customRange('2026-12-01', '2026-12-02')!;
    expect([r.from.toISOString(), r.to.toISOString()]).toEqual(['2026-11-30T22:00:00.000Z', '2026-12-02T22:00:00.000Z']);
  });
  it('accepts a single day', () => { expect(customRange('2026-12-01', '2026-12-01')).not.toBeNull(); });
  it.each([['2026-12-02', '2026-12-01'], ['2026-02-30', '2026-03-01'], ['x', '2026-01-01'], ['', ''], ['2026-1-1', '2026-1-2']])('rejects %s..%s', (a, b) => { expect(customRange(a, b)).toBeNull(); });
});
