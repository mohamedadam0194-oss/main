import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, newOrder, run, errCode, asApi, type Actors } from './helpers';

const DB = 'sales_ops_sla_admin_test';
let c: Client; let A: Actors; const D: Record<string, string> = {};
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const rule = (actor: string, o: Record<string, unknown> = {}) => {
  const v = { dept: D.warehouse, stage: 'preparation_start', type: null, value: 4, unit: 'hours', warn: 75, eff: '2026-01-01T00:00:00Z', resp: D.warehouse, cal: null, active: true, ...o };
  return c.query(`select public.admin_save_sla_rule($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'test') as r`, [actor, v.dept, v.stage, v.type, v.value, v.unit, v.warn, v.eff, v.resp, v.cal, v.active]).then((r) => r.rows[0].r as Row);
};
const cal = (actor: string, o: Record<string, unknown> = {}) => {
  const v = { name: 'Cal ' + Math.random(), tz: 'Africa/Cairo', ws: 0, mode: 'working', eff: '2026-01-01T00:00:00Z', hours: [{ weekday: 0, start: '09:00', end: '17:00' }], hol: [], ...o };
  return c.query(`select public.admin_save_calendar($1,$2,$3,$4::smallint,$5,$6,$7::jsonb,$8::jsonb) as r`, [actor, v.name, v.tz, v.ws, v.mode, v.eff, JSON.stringify(v.hours), JSON.stringify(v.hol)]).then((r) => r.rows[0].r as Row);
};
const setting = (actor: string, key: string, value: number | null, reason = 'test') => c.query(`select public.admin_set_setting($1,$2,$3,$4)`, [actor, key, value, reason]);

beforeAll(async () => { c = await createDb(DB); await applyMigrations(c); A = await seedActors(c); for (const r of (await c.query(`select id, code from public.departments`)).rows) D[r.code] = r.id; });
afterAll(async () => { await dropDb(c, DB); });

describe('SLA administration is administrator-only, validated and audited', () => {
  it('every other role is refused', async () => {
    const calId = (await cal(A.administrator)).id;
    for (const who of [A.sales_operations, A.sales, A.warehouse, A.finance]) {
      expect(await errCode(rule(who))).toBe('SO003'); expect(await errCode(cal(who))).toBe('SO003'); expect(await errCode(setting(who, 'long_wait_hours', 5))).toBe('SO003');
      expect(await errCode(c.query(`select public.admin_set_sla_active($1,$2,false,'x')`, [who, '00000000-0000-4000-8000-000000000000']))).toBe('SO003');
    }
    expect(calId).toBeTruthy();
  });
  it('API roles cannot call the functions at all; configuration is readable but never writable by them', async () => {
    const r = await asApi(c, 'authenticated', A.administrator, `select public.admin_set_setting($1,'long_wait_hours',5,'x')`, [A.administrator]); expect(r.code).toBe('42501');
    expect((await asApi(c, 'authenticated', A.sales, `select count(*)::int n from public.sla_settings`)).code).toBeNull();
    expect((await asApi(c, 'authenticated', A.administrator, `insert into public.sla_settings (department_id, stage, target_value, unit, effective_from, responsible_department_id) values ($1,'registration',1,'hours',now(),$1)`, [D.warehouse])).code).toBe('42501');
    expect((await asApi(c, 'anon', null, `select * from public.sla_settings`)).code).toBe('42501');
  });
  const bad: [string, () => Promise<unknown>][] = [
    ['unknown stage', () => rule(A.administrator, { stage: 'teleport' })], ['unknown department', () => rule(A.administrator, { dept: '00000000-0000-4000-8000-000000000000' })],
    ['zero target', () => rule(A.administrator, { value: 0 })], ['negative target', () => rule(A.administrator, { value: -1 })], ['bad unit', () => rule(A.administrator, { unit: 'weeks' })],
    ['warning 0 %', () => rule(A.administrator, { warn: 0 })], ['warning 100 %', () => rule(A.administrator, { warn: 100 })], ['warning 150 %', () => rule(A.administrator, { warn: 150 })],
    ['no effective date', () => rule(A.administrator, { eff: null })], ['unknown calendar', () => rule(A.administrator, { cal: '00000000-0000-4000-8000-000000000000' })],
    ['unknown responsible department', () => rule(A.administrator, { resp: '00000000-0000-4000-8000-000000000000' })],
  ];
  it.each(bad)('rule: %s is refused (SO004) and writes nothing', async (_n, fn) => {
    const before = (await c.query(`select count(*)::int n from public.sla_settings`)).rows[0].n;
    expect(await errCode(fn())).toBe('SO004'); expect((await c.query(`select count(*)::int n from public.sla_settings`)).rows[0].n).toBe(before);
  });
  it('"days" with a working-hours calendar is refused (a working day is ambiguous); with elapsed time it is allowed', async () => {
    const w = await cal(A.administrator, { name: 'Days test' });
    expect(await errCode(rule(A.administrator, { stage: 'registration', dept: D.sales_operations, resp: D.sales_operations, unit: 'days', value: 1, cal: w.id }))).toBe('SO004');
    expect((await rule(A.administrator, { stage: 'registration', dept: D.sales_operations, resp: D.sales_operations, unit: 'days', value: 1 })).id).toBeTruthy();
  });
  it('a calendar must be in force on the rule’s effective date', async () => {
    const future = await cal(A.administrator, { name: 'Future cal', eff: '2027-06-01T00:00:00Z' });
    expect(await errCode(rule(A.administrator, { stage: 'preparation_completion', cal: future.id, eff: '2027-01-01T00:00:00Z' }))).toBe('SO004');
  });
  it('versions: a new version supersedes the old; same key and date is refused; versions are immutable and never deleted; only "active" may change, with a reason', async () => {
    const v1 = await rule(A.administrator, { stage: 'ready_to_delivery', value: 3, eff: '2026-01-01T00:00:00Z' });
    const v2 = await rule(A.administrator, { stage: 'ready_to_delivery', value: 2, eff: '2026-03-01T00:00:00Z' });
    expect(v1.supersedes).toBeNull(); expect(v2.supersedes).toBe(v1.id);
    expect(await errCode(rule(A.administrator, { stage: 'ready_to_delivery', value: 9, eff: '2026-03-01T00:00:00Z' }))).toBe('SO004');
    expect(await errCode(c.query(`update public.sla_settings set target_value=99 where id=$1`, [v1.id]))).toBe('23001');
    expect(await errCode(c.query(`delete from public.sla_settings where id=$1`, [v1.id]))).toBe('23001');
    expect(await errCode(c.query(`select public.admin_set_sla_active($1,$2,false,'')`, [A.administrator, v2.id]))).toBe('SO004');
    await c.query(`select public.admin_set_sla_active($1,$2,false,'retire')`, [A.administrator, v2.id]);
    expect((await c.query(`select active from public.sla_settings where id=$1`, [v2.id])).rows[0].active).toBe(false);
  });
  it('every change is audited with the actor and the reason', async () => {
    const a = (await c.query(`select action, actor_id, detail from public.activity_logs where action in ('sla_rule_saved','sla_rule_active_changed','calendar_saved','setting_changed') order by at`)).rows;
    expect(a.length).toBeGreaterThan(4); expect(a.every((r) => r.actor_id === A.administrator)).toBe(true);
    expect(a.some((r) => r.action === 'sla_rule_active_changed' && r.detail.reason === 'retire')).toBe(true);
    expect(new Set(a.map((r) => r.action))).toEqual(new Set(['sla_rule_saved', 'sla_rule_active_changed', 'calendar_saved']));
  });
});

describe('calendars', () => {
  it('validation', async () => {
    const hrs = [{ weekday: 0, start: '09:00', end: '17:00' }];
    const cases: [string, Record<string, unknown>][] = [
      ['blank name', { name: '  ' }], ['unknown time zone', { tz: 'Mars/Olympus' }], ['week start 7', { ws: 7 }], ['bad mode', { mode: 'sometimes' }],
      ['working without hours', { hours: [] }], ['elapsed with hours', { mode: 'elapsed', hours: hrs }], ['end before start', { hours: [{ weekday: 0, start: '17:00', end: '09:00' }] }],
      ['bad weekday', { hours: [{ weekday: 9, start: '09:00', end: '17:00' }] }], ['overlapping periods', { hours: [{ weekday: 1, start: '09:00', end: '13:00' }, { weekday: 1, start: '12:00', end: '17:00' }] }],
      ['holiday without a name', { hol: [{ date: '2026-06-07', name: ' ' }] }],
    ];
    for (const [n, over] of cases) { const before = (await c.query(`select count(*)::int n from public.business_calendars`)).rows[0].n; expect(await errCode(cal(A.administrator, over)), n).toBe('SO004'); expect((await c.query(`select count(*)::int n from public.business_calendars`)).rows[0].n, n).toBe(before); }
  });
  it('two periods on one weekday (split shift) are allowed when they do not overlap', async () => {
    const r = await cal(A.administrator, { name: 'Split', hours: [{ weekday: 1, start: '09:00', end: '13:00' }, { weekday: 1, start: '14:00', end: '17:00' }] });
    expect(Number((await c.query(`select app_private.working_seconds($1,'2026-06-08T00:00:00Z','2026-06-09T00:00:00Z') s`, [r.id])).rows[0].s)).toBe(7 * 3600);
  });
  it('calendars are immutable (only active) and locked once a rule or stage record uses them', async () => {
    const free = await cal(A.administrator, { name: 'Unused' });
    await c.query(`insert into public.calendar_hours (calendar_id, weekday, start_time, end_time) values ($1,2,'09:00','12:00')`, [free.id]);       // unused: editable
    const used = await cal(A.administrator, { name: 'Used' });
    await rule(A.administrator, { stage: 'preparation_completion', unit: 'hours', value: 1, cal: used.id, eff: '2026-02-01T00:00:00Z' });
    expect(await errCode(c.query(`insert into public.calendar_hours (calendar_id, weekday, start_time, end_time) values ($1,2,'09:00','12:00')`, [used.id]))).toBe('23001');
    expect(await errCode(c.query(`update public.calendar_hours set end_time='18:00' where calendar_id=$1`, [used.id]))).toBe('23001');
    expect(await errCode(c.query(`delete from public.calendar_hours where calendar_id=$1`, [used.id]))).toBe('23001');
    expect(await errCode(c.query(`insert into public.calendar_holidays (calendar_id, holiday_date, name) values ($1,'2026-06-07','x')`, [used.id]))).toBe('23001');
    expect(await errCode(c.query(`update public.business_calendars set name='renamed' where id=$1`, [used.id]))).toBe('23001');
    expect(await errCode(c.query(`delete from public.business_calendars where id=$1`, [used.id]))).toBe('23001');
    expect(await errCode(c.query(`update public.business_calendars set active=false where id=$1`, [free.id]))).toBe('NO_ERROR');
  });
});

describe('warning windows are settings, never code', () => {
  const mk = async (expectedInHours: number, receivedHoursAgo: number) => {
    const id = await newOrder(c, A); const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
    await c.query(`update public.orders set expected_collection_at=$2 where id=$1`, [id, new Date(Date.now() + expectedInHours * 3600_000).toISOString()]);
    await run(c, id, 'register', A.sales_operations, { eff: ago(receivedHoursAgo + 1) }); await run(c, id, 'warehouse_receive', A.warehouse, { eff: ago(receivedHoursAgo) }); return id;
  };
  const q = async (id: string) => (await asApi(c, 'authenticated', A.administrator, `select collection_approaching, long_wait from public.pending_queue_api where id=$1`, [id])).rows[0];
  it('with no configuration neither warning exists, whatever the dates', async () => {
    const id = await mk(5, 100);
    expect(await q(id)).toEqual({ collection_approaching: false, long_wait: false });
    const cnt = (await asApi(c, 'authenticated', A.administrator, `select collection_approaching, long_wait from public.pending_queue_counts_api`)).rows[0]; expect(cnt).toEqual({ collection_approaching: 0, long_wait: 0 });
  });
  it('setting the windows switches the warnings on; clearing a setting switches it off; history is kept', async () => {
    const id = await mk(5, 100);
    await setting(A.administrator, 'collection_approaching_hours', 8); await setting(A.administrator, 'long_wait_hours', 72);
    expect(await q(id)).toEqual({ collection_approaching: true, long_wait: true });
    await setting(A.administrator, 'long_wait_hours', 200); expect((await q(id)).long_wait).toBe(false);                 // newest value wins
    await setting(A.administrator, 'collection_approaching_hours', null); expect((await q(id)).collection_approaching).toBe(false);   // cleared
    expect((await c.query(`select count(*)::int n from public.app_settings where key='long_wait_hours'`)).rows[0].n).toBe(2);       // append-only history
  });
  it('invalid settings are refused', async () => {
    for (const [k, v, r] of [['nope', 5, 'x'], ['long_wait_hours', 0, 'x'], ['long_wait_hours', 99999, 'x'], ['long_wait_hours', 5, '']] as const) expect(await errCode(setting(A.administrator, k, v, r))).toBe('SO004');
  });
});

describe('performance by department and stage', () => {
  it('aggregates every class per stage and responsible department; totals match the interval list; scoped by role; anon denied', async () => {
    await rule(A.administrator, { stage: 'preparation_start', value: 1, unit: 'hours', warn: 50, eff: '2026-01-01T00:00:00Z' });
    const mkRun = async (waitMin: number, rep: 'repId' | 'rep2Id') => {
      const id = await newOrder(c, A, rep); const t0 = Date.parse('2026-06-02T06:00:00Z');
      await run(c, id, 'register', A.sales_operations, { eff: new Date(t0).toISOString() }); await run(c, id, 'warehouse_receive', A.warehouse, { eff: new Date(t0 + 60_000).toISOString() });
      await run(c, id, 'start_preparation', A.warehouse, { eff: new Date(t0 + 60_000 + waitMin * 60_000).toISOString() }); return id;
    };
    await mkRun(30, 'repId'); await mkRun(60, 'repId'); await mkRun(61, 'rep2Id'); await mkRun(5, 'rep2Id');
    const perf = async (who: string) => (await asApi(c, 'authenticated', who, `select * from public.sla_performance_api where stage='preparation_start'`)).rows;
    const rows = await perf(A.administrator);
    const sum = (k: string) => rows.reduce((a, r) => a + Number(r[k]), 0);
    const completedWithin = sum('completed_within'), completedOutside = sum('completed_outside'), unavailable = sum('unavailable');
    expect(completedWithin).toBeGreaterThanOrEqual(3); expect(completedOutside).toBe(1);                                 // 30, 60 (boundary), 5 within; 61 outside
    const intervals = (await asApi(c, 'authenticated', A.administrator, `select sla_class from public.sla_stage_status_api where stage='preparation_start'`)).rows;
    expect(sum('intervals')).toBe(intervals.length);
    for (const [col, cls] of [['completed_within', 'completed_within'], ['completed_outside', 'completed_outside'], ['within_sla', 'within'], ['approaching', 'approaching'], ['breached', 'breached'], ['unavailable', 'unavailable']] as const) expect(sum(col), col).toBe(intervals.filter((x) => x.sla_class === cls).length);
    expect(rows.every((r) => r.responsible_department_code === 'warehouse' || r.responsible_department_code === null)).toBe(true); expect(unavailable).toBeGreaterThanOrEqual(0);
    expect(rows.every((r) => Number(r.closed_measured) <= Number(r.intervals))).toBe(true);
    const salesRows = await perf(A.sales); const salesIntervals = (await asApi(c, 'authenticated', A.sales, `select order_id from public.sla_stage_status_api where stage='preparation_start'`)).rows;
    expect(salesRows.reduce((a, r) => a + Number(r.intervals), 0)).toBe(salesIntervals.length); expect(salesIntervals.length).toBeLessThan(intervals.length);   // only own orders
    expect((await asApi(c, 'anon', null, `select * from public.sla_performance_api`)).code).toBe('42501');
    expect((await asApi(c, 'authenticated', '00000000-0000-4000-8000-000000000000', `select * from public.sla_performance_api`)).rows).toEqual([]);
  });
  it('the status view is scoped like orders and exposes no customer data', async () => {
    const cols = (await c.query(`select column_name from information_schema.columns where table_schema='public' and table_name in ('sla_stage_status_api','sla_performance_api')`)).rows.map((r) => r.column_name);
    for (const banned of ['customer_name', 'customer_phone', 'order_amount', 'notes']) expect(cols).not.toContain(banned);
  });
});
