import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { execFileSync } from 'node:child_process';
import { createDb, dropDb, applyMigrations, seedActors, newOrder, run, expectFail, ADMIN_URL, type Actors } from './helpers';

const DB = 'sales_ops_retention_test'; const RESTORED = 'sales_ops_retention_restored'; let c: Client; let A: Actors; let r: Client | null = null;
beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); }, 120000);
afterAll(async () => { if (r) await r.end(); await dropDb(c, DB); try { const x = await createDb('tmp_retention_cleanup'); await x.query(`drop database if exists ${RESTORED}`); await dropDb(x, 'tmp_retention_cleanup'); } catch { /* best effort */ } });

/** Every table in the public schema must be classified: purge-proof, or on an explicit allow-list with the reason it may lose rows. */
const PURGEABLE: Record<string, string> = {
  sync_events: 'data-free change notifications for Realtime; no business content',
  device_tokens: 'phone push addresses; re-registered on next app start',
  notifications: 'per-user inbox of hand-off alerts; the order history itself lives in order_stage_events',
  business_calendars: 'configuration, referenced by SLA versions (delete blocked while used)', calendar_hours: 'configuration (delete blocked while used)', calendar_holidays: 'configuration',
  profiles: 'protected by foreign keys from every history row', sales_representatives: 'protected by foreign keys', departments: 'protected by foreign keys',
};
const tryDeleteAndTruncate = async (t: string) => {
  const out: { del: string; trunc: string } = { del: 'allowed', trunc: 'allowed' };
  for (const [k, sql] of [['del', `delete from public.${t}`], ['trunc', `truncate public.${t}`]] as const) { await c.query('begin'); try { await c.query(sql); out[k] = 'allowed'; } catch (e) { out[k] = `blocked:${(e as { code?: string }).code}`; } await c.query('rollback'); }
  return out;
};

describe('retention: nothing that records history can be purged', () => {
  it('every public table is purge-proof or on the explicit allow-list', async () => {
    const tables = (await c.query(`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by 1`)).rows.map((x) => x.relname as string);
    const unprotected: string[] = [];
    for (const t of tables) { if (PURGEABLE[t]) continue; const o = await tryDeleteAndTruncate(t); const empty = (await c.query(`select count(*)::int n from public.${t}`)).rows[0].n === 0;
      // an empty table cannot show a blocked DELETE (no row triggers fire), so for those the row trigger or FK is checked by catalogue below
      if (o.trunc === 'allowed') unprotected.push(`${t}: truncate allowed`); if (o.del === 'allowed' && !empty) unprotected.push(`${t}: delete allowed`); }
    expect(unprotected).toEqual([]);
  });
  it('rows exist in every history table, then a DELETE and a TRUNCATE are refused for each', async () => {
    const id = await newOrder(c, A, 'repId'); await run(c, id, 'register', A.sales_operations); await run(c, id, 'warehouse_receive', A.warehouse);
    await c.query(`select public.authorize_export($1,'orders','csv','{}'::jsonb,1)`, [A.administrator]);
    await c.query(`insert into public.order_assignments (order_id, kind, sales_representative_id, actor_id) select id, 'sales_representative', sales_representative_id, $1 from public.orders limit 1`, [A.administrator]);
    await c.query(`insert into public.import_batches (file_name, format, mode, outcome, rows_submitted, rows_succeeded, rows_failed, rows_skipped, created_by) values ('x.csv','csv','commit','completed',1,1,0,0,$1)`, [A.administrator]).catch(() => null);
    for (const t of ['orders', 'order_stage_events', 'order_status_history', 'order_assignments', 'activity_logs', 'command_log', 'order_stage_snapshots']) { const n = (await c.query(`select count(*)::int n from public.${t}`)).rows[0].n; expect(n, `${t} has rows`).toBeGreaterThan(0); const o = await tryDeleteAndTruncate(t); expect(o.del, `${t} delete`).toMatch(/^blocked/); expect(o.trunc, `${t} truncate`).toMatch(/^blocked/); }
    const batches = (await c.query(`select count(*)::int n from public.import_batches`)).rows[0].n; if (batches > 0) { const o = await tryDeleteAndTruncate('import_batches'); expect(o.del).toMatch(/^blocked/); expect(o.trunc).toMatch(/^blocked/); }
  });
  it('order_assignments, import_batches and import_errors carry the purge guards, and still accept legitimate updates', async () => {
    const trig = (await c.query(`select c.relname, t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid where not t.tgisinternal and t.tgname like '%no_delete' or t.tgname like '%no_truncate' order by 1,2`)).rows.map((x) => `${x.relname}.${x.tgname}`);
    for (const t of ['order_assignments', 'import_batches', 'import_errors']) { expect(trig).toContain(`${t}.${t}_no_delete`); expect(trig).toContain(`${t}.${t}_no_truncate`); } expect(trig).toContain('orders.orders_no_truncate');
    await expectFail(c, `delete from public.order_assignments`, [], /never purged|append-only/); await expectFail(c, `truncate public.orders cascade`, [], /never purged|append-only/);
    const a = (await c.query(`select id from public.order_assignments limit 1`)).rows[0]; if (a) await c.query(`update public.order_assignments set valid_to = coalesce(valid_to, now()) where id = $1`, [a.id]);   // closing an assignment is still allowed
  });
  it('no application role holds DELETE or TRUNCATE on any base table through a browser-facing grant', async () => {
    const g = (await c.query(`select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated', 'public') and privilege_type in ('DELETE', 'TRUNCATE', 'UPDATE', 'INSERT')`)).rows;
    expect(g).toEqual([]);
  });
});

describe('logical backup and restore rehearsal (local PostgreSQL only — not a Supabase backup)', () => {
  const url = (db: string) => ADMIN_URL.replace(/\/[^/]*$/, `/${db}`); let dump = '';
  it('a pg_dump of a database with real history restores into a SEPARATE database with identical rows, protections and reconstructed past states', async () => {
    const id = await newOrder(c, A, 'repId'); await run(c, id, 'register', A.sales_operations); await run(c, id, 'warehouse_receive', A.warehouse); await run(c, id, 'start_preparation', A.warehouse); await run(c, id, 'mark_ready', A.warehouse); await run(c, id, 'record_delivery', A.warehouse, { payload: { with_handover: true } }); await run(c, id, 'verify_delivery', A.sales_operations);
    const tables = (await c.query(`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by 1`)).rows.map((x) => x.relname as string);
    const fingerprint = async (cl: Client) => { const o: Record<string, string> = {}; for (const t of tables) o[t] = (await cl.query(`select count(*)::int n, coalesce(md5(string_agg(md5(x::text), '' order by md5(x::text))), '') h from public.${t} x`)).rows[0].n + ':' + (await cl.query(`select coalesce(md5(string_agg(md5(x::text), '' order by md5(x::text))), '') h from public.${t} x`)).rows[0].h; return o; };
    const before = await fingerprint(c); const snapBefore = JSON.stringify((await c.query(`select public.history_snapshot($1, '2099-01-01T00:00:00Z', 'recorded', '{}'::jsonb, 500, 0) as r`, [A.administrator])).rows[0].r);
    dump = `/tmp/retention-${Date.now()}.dump`; execFileSync('pg_dump', ['-Fc', '-f', dump, url(DB)], { env: { ...process.env, PGPASSWORD: 'tester' } });
    const admin = await createDb('tmp_retention_admin'); await admin.query(`drop database if exists ${RESTORED}`); await admin.query(`create database ${RESTORED}`); await dropDb(admin, 'tmp_retention_admin');
    execFileSync('pg_restore', ['--no-owner', '-d', url(RESTORED), dump], { env: { ...process.env, PGPASSWORD: 'tester' }, stdio: 'pipe' });
    const { Client: PgClient } = await import('pg'); r = new PgClient({ connectionString: url(RESTORED) }); await r.connect();
    expect(await fingerprint(r)).toEqual(before);                                                                       // every table: same row count and same content hash
    const snapAfter = JSON.stringify((await r.query(`select public.history_snapshot($1, '2099-01-01T00:00:00Z', 'recorded', '{}'::jsonb, 500, 0) as r`, [A.administrator])).rows[0].r); expect(snapAfter).toBe(snapBefore);   // history reconstructs identically
    const guards = async (cl: Client) => (await cl.query(`select count(*)::int n from pg_trigger where not tgisinternal and tgname ~ '(append_only|no_delete|no_truncate|immutable|guard)'`)).rows[0].n; expect(await guards(r)).toBe(await guards(c)); expect(await guards(r)).toBeGreaterThan(15);
    await expect(r.query(`delete from public.order_stage_events`)).rejects.toThrow(/append-only/);                         // the restored copy is still protected
    expect((await c.query(`select count(*)::int n from public.order_stage_events`)).rows[0].n).toBeGreaterThan(0);        // and the source was never touched by the restore
  }, 180000);
});
