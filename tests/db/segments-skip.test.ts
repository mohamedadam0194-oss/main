import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, newOrder, driveTo, run, type Actors } from './helpers';

/** kpi_segments(p_skip) leaves out whole metric families (migration 25). Everything else must be IDENTICAL to the full call, and only pages that never read the skipped families may pass it. */
const DB = 'sales_ops_segments_skip'; let c: Client; let A: Actors;
beforeAll(async () => {
  c = await createDb(DB); await applyMigrations(c); A = await seedActors(c);
  for (let i = 0; i < 8; i++) { const id = await newOrder(c, A, i % 2 ? 'rep2Id' : 'repId'); await driveTo(c, A, id, i < 3 ? 'registered' : i < 6 ? 'ready' : 'delivered'); if (i >= 6) { await run(c, id, 'verify_delivery', A.sales_operations); } }
}, 120000);
afterAll(async () => { await dropDb(c, DB); });
const seg = async (actor: string, skip: string[] | null) => ((await c.query(`select public.kpi_segments($1,'2026-01-01','2030-01-01','{}'::jsonb,'asof',$2) as r`, [actor, skip])).rows[0].r.segments as { metric: string }[]);
const isBn = (m: string) => m.startsWith('bn_') || m.startsWith('bo_');

describe('kpi_segments p_skip', () => {
  for (const role of ['administrator', 'sales_operations', 'sales', 'warehouse', 'finance'] as const) {
    it(`${role}: skipping bn/bo returns exactly the full result minus the bottleneck metrics`, async () => {
      const full = await seg(A[role], null); const part = await seg(A[role], ['bn', 'bo']);
      expect(part).toEqual(full.filter((s) => !isBn(s.metric))); expect(part.length).toBeGreaterThan(20);
    });
  }
  it('null and empty skip lists change nothing', async () => { expect(await seg(A.administrator, [])).toEqual(await seg(A.administrator, null)); });
  it('the full call still contains the bottleneck metrics (so the skip is the only reason they vanish)', async () => { expect((await seg(A.administrator, null)).some((s) => isBn(s.metric))).toBe(true); expect((await seg(A.administrator, ['bn', 'bo'])).some((s) => isBn(s.metric))).toBe(false); });
  it('only service_role can execute it', async () => {
    const r = await c.query(`select has_function_privilege('anon','public.kpi_segments(uuid,timestamptz,timestamptz,jsonb,text,text[])','execute') a, has_function_privilege('authenticated','public.kpi_segments(uuid,timestamptz,timestamptz,jsonb,text,text[])','execute') u, has_function_privilege('service_role','public.kpi_segments(uuid,timestamptz,timestamptz,jsonb,text,text[])','execute') s`);
    expect(r.rows[0]).toEqual({ a: false, u: false, s: true });
  });
  it('an unknown actor is still refused', async () => { await expect(c.query(`select public.kpi_segments('00000000-0000-0000-0000-000000000099','2026-01-01','2030-01-01','{}'::jsonb,'asof',array['bn'])`)).rejects.toThrow(/forbidden/); });
});

describe('only pages that never read the skipped families skip them', () => {
  const root = join(__dirname, '../..'); const read = (f: string) => readFileSync(join(root, f), 'utf8');
  it('Warehouse, Delivery, Finance and Efficiency code never mentions a bn_/bo_ metric', () => {
    for (const f of ['src/lib/analytics/warehouse.ts', 'src/lib/analytics/delivery.ts', 'src/lib/analytics/finance.ts', 'src/lib/analytics/efficiency.ts', 'src/components/analytics/warehouse-analytics.tsx', 'src/components/analytics/delivery-analytics.tsx', 'src/components/analytics/finance-analytics.tsx', 'src/components/analytics/efficiency-analytics.tsx'])
      expect(read(f), f).not.toMatch(/['"](bn|bo)_/);
  });
  it('the loaders that skip are exactly loadWd, loadFinance and loadEfficiency; Bottlenecks, the overview and the dashboard still compute everything', () => {
    const s = read('src/server/analytics.ts'); expect((s.match(/p_skip: SKIP_BOTTLENECKS/g) ?? []).length).toBe(3);
    const bn = s.slice(s.indexOf('export const loadBottlenecks')); expect(bn.slice(0, bn.indexOf('\n});'))).not.toContain('p_skip');
    expect(s.slice(s.indexOf('export async function loadAdvanced'), s.indexOf('export interface RepSeriesRow'))).not.toContain('p_skip');
    expect(read('src/server/dashboard.ts')).not.toContain('p_skip'); expect(read('src/server/kpi.ts')).not.toContain('p_skip');
  });
});
