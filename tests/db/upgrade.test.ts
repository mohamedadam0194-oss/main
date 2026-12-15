import { describe, it, expect, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seed, insertOrder, migrationFiles } from './helpers';

const DB = 'sales_ops_upgrade_test';
let c: Client;
afterAll(async () => { if (c) await dropDb(c, DB); });

describe('upgrade path', () => {
  it('applies migrations 1-3, keeps data and timestamps through migrations 4-5', async () => {
    c = await createDb(DB);
    const files = migrationFiles();
    await applyMigrations(c, files.slice(0, 3));
    const f = await seed(c);
    const o = (await insertOrder(c, f)).rows[0];
    const ev = (await c.query(`insert into public.order_stage_events (order_id, event_type, effective_at, actor_id, actor_role) values ($1,'order_submitted','2026-02-01T10:00:00Z',$2,'administrator') returning id, recorded_at`, [o.id, f.uid])).rows[0];
    await applyMigrations(c, files.slice(3));
    const after = (await c.query(`select effective_at, recorded_at from public.order_stage_events where id=$1`, [ev.id])).rows[0];
    expect(new Date(after.effective_at).toISOString()).toBe('2026-02-01T10:00:00.000Z');
    expect(new Date(after.recorded_at).getTime()).toBe(new Date(ev.recorded_at).getTime());
    const n = (await c.query(`select count(*)::int n from public.orders where order_number=$1`, [o.order_number])).rows[0].n;
    expect(n).toBe(1);
    const v = (await c.query(`select order_number from public.v_orders_current where id=$1`, [o.id])).rows[0];
    expect(v.order_number).toBe(o.order_number);
  });
  it('re-running a migration is rejected (versioned, not idempotent by design)', async () => {
    await expect(applyMigrations(c, [migrationFiles()[0] === undefined ? '' : migrationFiles()[1]])).rejects.toThrow();
  });
});
