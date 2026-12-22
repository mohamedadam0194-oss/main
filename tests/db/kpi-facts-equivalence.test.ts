import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, type Actors } from './helpers';

/** Migration 23 rewrote app_private.kpi_facts set-based. The pre-rewrite definition (migration 14) is loaded here as an ORACLE and both are compared row for row
 *  on random event logs full of reversals, corrections, cancellations and out-of-order times, for several cutoffs and actors. */
const DB = 'sales_ops_facts_equiv'; let c: Client; let A: Actors;
const TYPES = ['order_registered', 'warehouse_received', 'preparation_started', 'preparation_completed', 'ready_for_collection', 'customer_handover', 'delivery_recorded', 'delivery_verified', 'payment_confirmed', 'order_cancelled', 'delivery_reversed', 'delivery_verification_reversed', 'payment_reversed', 'order_uncancelled'];
let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };

beforeAll(async () => {
  c = await createDb(DB); await applyMigrations(c); A = await seedActors(c);
  const old = readFileSync(join(__dirname, '../../supabase/migrations/20261215000014_kpi_engine.sql'), 'utf8').split('\n').slice(23, 58).join('\n').replace('app_private.kpi_facts(', 'app_private.kpi_facts_old(');
  await c.query(old);
  const base = Date.parse('2026-03-01T00:00:00Z');
  for (let i = 0; i < 60; i++) {
    const rep = i % 2 ? A.repId : A.rep2Id;
    const o = (await c.query(`insert into public.orders (customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, submitted_at) values ('C','0100',$1,$2,'x',$3,$2) returning id`, [rep, new Date(base + i * 3600e3).toISOString(), A.administrator])).rows[0].id as string;
    const ids: string[] = [];
    const n = 3 + Math.floor(rnd() * 9);
    for (let k = 0; k < n; k++) {
      const type = TYPES[Math.floor(rnd() * TYPES.length)]; const eff = new Date(base + (i * 3 + rnd() * 400) * 3600e3).toISOString(); const rec = new Date(Date.parse(eff) + rnd() * 50 * 3600e3).toISOString();
      const corrects = rnd() < 0.12 && ids.length ? ids[Math.floor(rnd() * ids.length)] : null;
      const r = await c.query(`insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, reason, corrects_event_id) values ($1,$2,$3,$4,$5,'administrator','t',$6) returning id`, [o, type, eff, rec, A.administrator, corrects]).catch(() => null);
      if (r) ids.push(r.rows[0].id);
    }
  }
}, 180000);
afterAll(async () => { await dropDb(c, DB); });

describe('kpi_facts set-based rewrite equals the original definition', () => {
  it('returns identical rows for every cutoff and actor on random event logs', async () => {
    const total = (await c.query(`select count(*)::int n from public.order_stage_events`)).rows[0].n; expect(total).toBeGreaterThan(150);
    for (const actor of [A.administrator, A.sales, A.sales2, A.warehouse, A.finance]) for (const cut of ['2026-03-02', '2026-03-05T12:00:00Z', '2026-03-12', '2026-04-01', '2030-01-01', 'infinity']) {
      const d = await c.query(`select (select count(*)::int from ((select * from app_private.kpi_facts_old($1,$2::timestamptz) except select * from app_private.kpi_facts($1,$2::timestamptz)) union all (select * from app_private.kpi_facts($1,$2::timestamptz) except select * from app_private.kpi_facts_old($1,$2::timestamptz))) x) as diff, (select count(*)::int from app_private.kpi_facts($1,$2::timestamptz)) as n`, [actor, cut]);
      expect(d.rows[0].diff, `actor ${actor} cutoff ${cut}`).toBe(0);
    }
  });
  it('the random data really exercises the rules: some orders are cancelled, some delivered-but-reopened, some paid', async () => {
    const r = (await c.query(`select count(*) filter (where cancelled_at is not null)::int cancelled, count(*) filter (where delivered_at is not null)::int delivered, count(*) filter (where paid_at is not null)::int paid, count(*) filter (where verified_at is not null)::int verified, count(*)::int n from app_private.kpi_facts($1,'infinity')`, [A.administrator])).rows[0];
    expect(r.n).toBe(60); expect(r.cancelled).toBeGreaterThan(0); expect(r.delivered).toBeGreaterThan(0); expect(r.paid).toBeGreaterThan(0); expect(r.verified).toBeGreaterThan(0);
  });
});
