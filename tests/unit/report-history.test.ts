import { describe, it, expect } from 'vitest';
import { parseHistory, parseSnapshot } from '@/lib/reports/history';
import { FAMILIES, FAMILY_IDS, summaryRows, statSpecsFor, orderSpecsFor } from '@/lib/reports/families';

describe('history filter parsing', () => {
  it('turns Cairo dates into a half-open UTC window and keeps every valid filter', () => {
    const h = parseHistory({ h_from: '2026-03-01', h_to: '2026-03-31', h_order: ' SO-12 ', h_customer: 'Acme', h_status: 'Delivered', h_payment: 'Pending', h_verification: 'Confirmed', h_kind: 'payment', h_user: 'Sara', h_dept: 'warehouse', h_rep: '123e4567-e89b-42d3-a456-426614174000', h_page: '3' });
    expect(h.errors).toEqual([]); expect(h.page).toBe(3); expect(h.filters).toMatchObject({ order: 'SO-12', customer: 'Acme', status: 'Delivered', payment: 'Pending', verification: 'Confirmed', kind: 'payment', user: 'Sara', dept: 'warehouse', rep: '123e4567-e89b-42d3-a456-426614174000' });
    expect(Date.parse(h.filters.to) - Date.parse(h.filters.from)).toBe(31 * 86400000);   // 1–31 March inclusive, no DST shift in March 2026 in Cairo
  });
  it('reports and drops invalid values instead of guessing', () => {
    const h = parseHistory({ h_from: '2026-04-05', h_to: '2026-04-01', h_status: 'Bogus', h_rep: 'not-a-uuid', h_dept: 'x; drop table', h_kind: 'nope', h_payment: 'Maybe', h_verification: 'Maybe', h_page: '-4' });
    expect(h.errors.length).toBeGreaterThanOrEqual(6); expect(h.filters).toEqual({}); expect(h.page).toBe(1);
  });
  it('snapshot dates mean the END of the chosen day; a comparison date must be later', () => {
    const s = parseSnapshot({ s_at: '2026-03-02', s_cmp: '2026-03-05', s_basis: 'corrected' }); expect(s.errors).toEqual([]); expect(s.basis).toBe('corrected'); expect(s.compareTo!.getTime() - s.asOf!.getTime()).toBe(3 * 86400000);
    const bad = parseSnapshot({ s_at: '2026-03-05', s_cmp: '2026-03-02' }); expect(bad.errors).toHaveLength(1); expect(bad.compareTo).toBeNull(); expect(parseSnapshot({ s_at: '2026-02-31' }).asOf).toBeNull(); expect(parseSnapshot({}).basis).toBe('recorded');
  });
});
describe('report summary rows', () => {
  const period = { from: new Date('2026-03-01T00:00:00Z'), to: new Date('2026-04-01T00:00:00Z') };
  it('a failed calculation is unavailable, never zero; an empty denominator is N/A, never 0 %', () => {
    const def = FAMILIES.kpi; const none = summaryRows(def, null, null, period); expect(none.every((r) => r.state === 'unavailable' && r.value === null)).toBe(true);
    const empty = summaryRows(def, { segments: [], sla_configured: false, mode: 'asof', from: '', to: '' } as never, Object.fromEntries(statSpecsFor(def).map((s) => [s.key, { n: 0, measured: 0, min: null, avg: null, median: null, max: null, sum: null }])) as never, period);
    expect(empty.filter((r) => r.unit === 'percent').every((r) => r.state === 'na' && r.value === null)).toBe(true); expect(empty.filter((r) => r.unit === 'seconds').every((r) => r.state === 'na' && r.value === null)).toBe(true); expect(empty.filter((r) => r.unit === 'orders').every((r) => r.value === 0)).toBe(true);
  });
  it('every family has unique measure labels per section and unique order sections', () => {
    for (const id of FAMILY_IDS) { const d = FAMILIES[id]; const labels = d.measures.filter((m) => m.kind !== 'expand').map((m) => `${m.section}|${m.label}`); expect(new Set(labels).size, id).toBe(labels.length); const secs = orderSpecsFor(d).map((o) => o.section); expect(new Set(secs).size, id).toBe(secs.length); }
  });
});
