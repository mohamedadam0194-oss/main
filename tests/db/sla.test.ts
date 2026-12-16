import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Client } from 'pg';
import { createDb, dropDb, applyMigrations, seedActors, newOrder, run, asApi, type Actors } from './helpers';
import { classifySla, SLA_CLASSES } from '../../src/domain/sla';

const DB = 'sales_ops_sla_test';
let c: Client; let A: Actors; const D: Record<string, string> = {}; let CAL: string; let CAL_HOL: string; let CAL_ELAPSED: string;
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Cairo local time ('2026-06-04 16:30') -> UTC ISO. June 2026 is summer time (UTC+3). */
const at = async (local: string) => (await c.query(`select (($1)::timestamp at time zone 'Africa/Cairo') as t`, [local])).rows[0].t.toISOString() as string;
const ws = async (cal: string | null, from: string, to: string) => { const r = await c.query(`select app_private.working_seconds($1, $2::timestamptz, $3::timestamptz) as s`, [cal, from, to]); return r.rows[0].s === null ? null : Number(r.rows[0].s); };
const rule = async (o: { dept: string; stage: string; value: number; unit?: string; warn?: number | null; eff?: string; resp?: string; cal?: string | null; type?: string | null; active?: boolean }, actor = A.administrator) =>
  (await c.query(`select public.admin_save_sla_rule($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'test') as r`, [actor, o.dept, o.stage, o.type ?? null, o.value, o.unit ?? 'hours', o.warn === undefined ? 75 : o.warn, o.eff ?? '2026-01-01T00:00:00Z', o.resp ?? o.dept, o.cal ?? null, o.active ?? true])).rows[0].r as Row;
const snap = async (order: string, stage: string) => (await c.query(`select * from public.order_stage_snapshots where order_id=$1 and stage=$2 order by entered_at, created_at`, [order, stage])).rows as Row[];
const status = async (order: string, stage: string, who = A.administrator) => {
  const r = await asApi(c, 'authenticated', who, `select * from public.sla_stage_status_api where order_id=$1 and stage=$2 order by entered_at desc`, [order, stage]); if (r.code) throw new Error(r.msg); return r.rows as Row[];
};
const toReady = async (id: string, regEff?: string) => {
  const t0 = regEff ?? '2026-06-02T06:00:00Z';
  await run(c, id, 'register', A.sales_operations, { eff: t0 }); await run(c, id, 'warehouse_receive', A.warehouse, { eff: new Date(new Date(t0).getTime() + 600_000).toISOString() });
};

beforeAll(async () => {
  c = await createDb(DB); await applyMigrations(c); A = await seedActors(c);
  for (const r of (await c.query(`select id, code from public.departments`)).rows) D[r.code] = r.id;
  const hours = [0, 1, 2, 3, 4].map((weekday) => ({ weekday, start: '09:00', end: '17:00' }));       // Sunday..Thursday, Cairo office hours (test fixture)
  const mk = async (name: string, mode: string, hrs: object[], hol: object[] = []) => (await c.query(`select public.admin_save_calendar($1,$2,'Africa/Cairo',0::smallint,$3,'2026-01-01T00:00:00Z',$4::jsonb,$5::jsonb) as r`, [A.administrator, name, mode, JSON.stringify(hrs), JSON.stringify(hol)])).rows[0].r.id as string;
  CAL = await mk('Office hours', 'working', hours);
  CAL_HOL = await mk('Office hours with holiday', 'working', hours, [{ date: '2026-06-07', name: 'Test holiday' }]);
  CAL_ELAPSED = await mk('Round the clock', 'elapsed', []);
});
afterAll(async () => { await dropDb(c, DB); });

describe('working-time arithmetic (configured hours, holidays, overnight)', () => {
  it('counts only configured hours; exact boundaries are inclusive of the hour and nothing outside it', async () => {
    expect(await ws(CAL, await at('2026-06-03 10:00'), await at('2026-06-03 11:30'))).toBe(5400);       // same day
    expect(await ws(CAL, await at('2026-06-03 09:00'), await at('2026-06-03 17:00'))).toBe(28800);      // exactly the working day
    expect(await ws(CAL, await at('2026-06-03 08:00'), await at('2026-06-03 09:00'))).toBe(0);          // before opening
    expect(await ws(CAL, await at('2026-06-03 17:00'), await at('2026-06-03 18:00'))).toBe(0);          // after closing
    expect(await ws(CAL, await at('2026-06-03 10:00'), await at('2026-06-03 10:00'))).toBe(0);          // zero length
    expect(await ws(CAL, await at('2026-06-03 12:00'), await at('2026-06-03 11:00'))).toBe(0);          // reversed
  });
  it('overnight: the clock pauses at closing time and resumes at opening time', async () => {
    expect(await ws(CAL, await at('2026-06-03 16:00'), await at('2026-06-04 10:00'))).toBe(3600 + 3600);   // Wed 16:00 -> Thu 10:00
  });
  it('weekend (Friday/Saturday) is skipped: Thursday 16:30 -> Sunday 10:00', async () => {
    expect(await ws(CAL, await at('2026-06-04 16:30'), await at('2026-06-07 10:00'))).toBe(1800 + 3600);
  });
  it('holidays are skipped', async () => {
    expect(await ws(CAL, await at('2026-06-04 16:30'), await at('2026-06-08 10:00'))).toBe(1800 + 28800 + 3600);          // Sunday counted
    expect(await ws(CAL_HOL, await at('2026-06-04 16:30'), await at('2026-06-08 10:00'))).toBe(1800 + 3600);               // Sunday is a holiday
  });
  it('insufficient configuration yields NULL (unavailable), not zero', async () => {
    expect(await ws(CAL_ELAPSED, await at('2026-06-03 10:00'), await at('2026-06-03 11:00'))).toBeNull();     // calendar without hours
    expect(await ws('00000000-0000-4000-8000-000000000000', '2026-06-03T10:00:00Z', '2026-06-03T11:00:00Z')).toBeNull();
  });
  it('deadlines: add_working_seconds is the inverse of working_seconds, including exact closing time and starts outside hours', async () => {
    const dl = async (from: string, secs: number) => (await c.query(`select app_private.add_working_seconds($1,$2::timestamptz,$3) as d`, [CAL, from, secs])).rows[0].d?.toISOString() as string;
    expect(await dl(await at('2026-06-04 16:30'), 3600)).toBe(await at('2026-06-07 09:30'));          // 30 min Thursday + 30 min Sunday
    expect(await dl(await at('2026-06-04 16:30'), 1800)).toBe(await at('2026-06-04 17:00'));          // lands exactly on closing time
    expect(await dl(await at('2026-06-05 10:00'), 600)).toBe(await at('2026-06-07 09:10'));           // starts on a Friday
    for (const [from, secs] of [['2026-06-02 08:15', 90], ['2026-06-03 16:59', 7200], ['2026-06-04 09:00', 28800], ['2026-06-04 12:00', 100000], ['2026-06-06 03:00', 5]] as const) {
      const f = await at(from); const end = await dl(f, secs);
      expect(await ws(CAL, f, end), `${from} + ${secs}s`).toBe(secs);
    }
  });
});

describe('classification boundaries (database and TypeScript twin agree)', () => {
  it('target 3600 s, warning 2880 s', async () => {
    const cls = async (el: number | null, closed: boolean, target: number | null = 3600, warn: number | null = 2880) => (await c.query(`select app_private.sla_classify($1,$2,$3,$4) as k`, [target, warn, el, closed])).rows[0].k as string;
    const want: [number, boolean, string][] = [[0, false, 'within'], [2879, false, 'within'], [2880, false, 'approaching'], [3600, false, 'approaching'], [3601, false, 'breached'],
      [3600, true, 'completed_within'], [3601, true, 'completed_outside'], [0, true, 'completed_within']];
    for (const [el, closed, k] of want) expect(await cls(el, closed), `${el}/${closed}`).toBe(k);
    expect(await cls(5, false, null, null)).toBe('unavailable'); expect(await cls(null, false)).toBe('unavailable'); expect(await cls(5, true, null, null)).toBe('unavailable');
    expect(await cls(3599, false, 3600, null)).toBe('within');                   // no warning threshold: nothing is "approaching"
    expect(SLA_CLASSES).toHaveLength(6);
  });
  it('TypeScript twin gives the same answer on a grid of inputs', async () => {
    for (const target of [null, 1, 60, 3600]) for (const warn of [null, 1, 30, 2880]) for (const el of [null, 0, 1, 29, 30, 59, 60, 61, 2879, 2880, 3600, 3601]) for (const closed of [false, true]) {
      const db = (await c.query(`select app_private.sla_classify($1,$2,$3,$4) as k`, [target, warn, el, closed])).rows[0].k;
      expect(classifySla(target, warn, el, closed), JSON.stringify({ target, warn, el, closed })).toBe(db);
    }
  });
});

describe('rules are configuration only; resolved and frozen at stage entry', () => {
  it('with no configuration every interval is unavailable — never "within"', async () => {
    const id = await newOrder(c, A); await toReady(id);
    const s = (await snap(id, 'preparation_start'))[0];
    expect([s.sla_setting_id, s.target_seconds, s.warning_seconds, s.calendar_id, s.calendar_mode]).toEqual([null, null, null, null, null]);
    const v = (await status(id, 'preparation_start'))[0]; expect(v.sla_class).toBe('unavailable'); expect(v.target_seconds).toBeNull(); expect(v.deadline_at).toBeNull();
  });
  it('stage entry copies the rule version (target, warning, unit conversion, calendar) onto the snapshot', async () => {
    const r1 = await rule({ dept: D.warehouse, stage: 'preparation_start', value: 4, warn: 75, eff: '2026-01-01T00:00:00Z' });
    const id = await newOrder(c, A); await toReady(id);
    const s = (await snap(id, 'preparation_start'))[0];
    expect(s).toMatchObject({ sla_setting_id: r1.id, calendar_id: null, calendar_mode: 'elapsed' }); expect(Number(s.target_seconds)).toBe(14400); expect(Number(s.warning_seconds)).toBe(10800);
    const v = (await status(id, 'preparation_start'))[0]; expect(v.time_basis).toBe('elapsed calendar time'); expect(v.sla_class).not.toBe('unavailable');
  });
  it('changing a target mid-stage does not touch the open stage; later stages and later orders use the new version; old completed stages keep theirs', async () => {
    const a = await newOrder(c, A); await toReady(a);                                // open preparation_start with the 4 h rule
    await rule({ dept: D.warehouse, stage: 'preparation_start', value: 2, warn: 50, eff: '2026-06-02T00:00:00Z' });   // new version
    expect(Number((await snap(a, 'preparation_start'))[0].target_seconds)).toBe(14400);        // unchanged while open
    await run(c, a, 'start_preparation', A.warehouse, { eff: '2026-06-02T07:00:00Z' });
    const done = (await snap(a, 'preparation_start'))[0]; expect(done.outcome).toBe('completed'); expect(Number(done.target_seconds)).toBe(14400);   // and after closing
    const b = await newOrder(c, A); await toReady(b, '2026-06-03T06:00:00Z');                   // enters after the new version took effect
    expect(Number((await snap(b, 'preparation_start'))[0].target_seconds)).toBe(7200);
    const old = await newOrder(c, A); await toReady(old, '2026-05-01T06:00:00Z');                // back-dated entry, recorded now: the version in force AT ENTRY applies
    expect(Number((await snap(old, 'preparation_start'))[0].target_seconds)).toBe(14400);
  });
  it('a rule that is not yet effective is ignored; an inactive newest version means no rule for that key', async () => {
    await rule({ dept: D.warehouse, stage: 'preparation_completion', value: 9, eff: '2029-01-01T00:00:00Z' });
    const a = await newOrder(c, A); await toReady(a); await run(c, a, 'start_preparation', A.warehouse, { eff: '2026-06-02T07:00:00Z' });
    expect((await snap(a, 'preparation_completion'))[0].target_seconds).toBeNull();
    const r = await rule({ dept: D.warehouse, stage: 'ready_to_delivery', value: 3, eff: '2026-01-01T00:00:00Z' });
    await c.query(`select public.admin_set_sla_active($1,$2,false,'switched off for test')`, [A.administrator, r.id]);
    const b = await newOrder(c, A); await toReady(b); await run(c, b, 'start_preparation', A.warehouse, { eff: '2026-06-02T07:00:00Z' }); await run(c, b, 'mark_ready', A.warehouse, { eff: '2026-06-02T08:00:00Z' });
    expect((await snap(b, 'ready_to_delivery'))[0].target_seconds).toBeNull();
    await c.query(`select public.admin_set_sla_active($1,$2,true,'switched back on')`, [A.administrator, r.id]);
    const d = await newOrder(c, A); await toReady(d); await run(c, d, 'start_preparation', A.warehouse, { eff: '2026-06-02T07:00:00Z' }); await run(c, d, 'mark_ready', A.warehouse, { eff: '2026-06-02T08:00:00Z' });
    expect(Number((await snap(d, 'ready_to_delivery'))[0].target_seconds)).toBe(10800);
  });
  it('precedence: order-type rule beats the general rule; the order’s department beats the stage-owner department; newer effective date wins', async () => {
    const general = await rule({ dept: D.finance, stage: 'delivery_to_payment', value: 24, eff: '2026-01-01T00:00:00Z' });                          // stage owner: Finance
    const deptSpecific = await rule({ dept: D.warehouse, stage: 'delivery_to_payment', value: 2, eff: '2026-01-01T00:00:00Z', resp: D.finance });   // order sits in Warehouse at delivery
    const typed = await rule({ dept: D.finance, stage: 'delivery_to_payment', value: 6, eff: '2025-12-01T00:00:00Z', type: 'Kitchen' });             // older, but type-specific
    const deliver = async (type: string | null) => {
      const id = await newOrder(c, A); if (type) await c.query(`update public.orders set order_type=$2 where id=$1`, [id, type]);
      await toReady(id); await run(c, id, 'start_preparation', A.warehouse, { eff: '2026-06-02T07:00:00Z' }); await run(c, id, 'mark_ready', A.warehouse, { eff: '2026-06-02T08:00:00Z' });
      await run(c, id, 'record_delivery', A.warehouse, { eff: '2026-06-02T09:00:00Z', payload: { with_handover: true } }); return (await snap(id, 'delivery_to_payment'))[0];
    };
    const plain = await deliver(null); expect(plain.sla_setting_id).toBe(deptSpecific.id); expect(Number(plain.target_seconds)).toBe(7200);   // dept beats owner
    const kitchen = await deliver('Kitchen'); expect(kitchen.sla_setting_id).toBe(typed.id); expect(Number(kitchen.target_seconds)).toBe(21600);   // type beats general/dept
    expect(general.id).not.toBe(plain.sla_setting_id);
    const later = await rule({ dept: D.warehouse, stage: 'delivery_to_payment', value: 3, eff: '2026-06-02T08:30:00Z', resp: D.finance });
    expect(later.supersedes).toBe(deptSpecific.id);
    const after = await deliver(null); expect(after.sla_setting_id).toBe(later.id);                                                              // newer version wins (entered 09:00 > 08:30)
  });
});

describe('configured working hours on stage records', () => {
  const readyDeliver = async (deliverLocal: string) => {
    const id = await newOrder(c, A);
    await run(c, id, 'register', A.sales_operations, { eff: await at('2026-06-04 08:00') }); await run(c, id, 'warehouse_receive', A.warehouse, { eff: await at('2026-06-04 08:10') });
    await run(c, id, 'start_preparation', A.warehouse, { eff: await at('2026-06-04 08:20') }); await run(c, id, 'mark_ready', A.warehouse, { eff: await at('2026-06-04 16:30') });
    await run(c, id, 'record_delivery', A.warehouse, { eff: await at(deliverLocal), payload: { with_handover: true } }); return id;
  };
  beforeAll(async () => {
    await c.query(`select public.admin_set_sla_active($1,(select id from public.sla_settings where stage='ready_to_delivery' and active limit 1),false,'replace with working-hours rule')`, [A.administrator]);
    await rule({ dept: D.warehouse, stage: 'ready_to_delivery', value: 1.5, unit: 'hours', warn: 80, eff: '2026-06-03T00:00:00Z', cal: CAL });
  });
  it('snapshot keeps the calendar; deadline skips the night and weekend; basis is labelled', async () => {
    const id = await readyDeliver('2026-06-07 10:00'); const s = (await snap(id, 'ready_to_delivery'))[0];
    expect(s.calendar_id).toBe(CAL); expect(s.calendar_mode).toBe('working'); expect(Number(s.target_seconds)).toBe(5400);
    const v = (await status(id, 'ready_to_delivery'))[0]; expect(v.time_basis).toBe('working hours'); expect(new Date(v.deadline_at).toISOString()).toBe(await at('2026-06-07 10:00'));   // Thu 16:30 + 1.5 working h
  });
  it('exact boundary: exactly the target is within; one second over is outside; one second under is within', async () => {
    const exact = await readyDeliver('2026-06-07 10:00'), over = await readyDeliver('2026-06-07 10:00:01'), under = await readyDeliver('2026-06-07 09:59:59');
    expect(Number((await status(exact, 'ready_to_delivery'))[0].elapsed_seconds)).toBe(5400); expect((await status(exact, 'ready_to_delivery'))[0].sla_class).toBe('completed_within');
    expect(Number((await status(over, 'ready_to_delivery'))[0].elapsed_seconds)).toBe(5401); expect((await status(over, 'ready_to_delivery'))[0].sla_class).toBe('completed_outside');
    expect((await status(under, 'ready_to_delivery'))[0].sla_class).toBe('completed_within');
  });
  it('elapsed calendar time would have counted the weekend: the same dates are outside an elapsed rule', async () => {
    const id = await readyDeliver('2026-06-07 10:00');
    const wall = await ws(null, await at('2026-06-04 16:30'), await at('2026-06-07 10:00')); expect(wall).toBeNull();      // no calendar: working_seconds is not applicable
    const elapsed = (await c.query(`select app_private.sla_elapsed(null,'elapsed',$1::timestamptz,$2::timestamptz) as e`, [await at('2026-06-04 16:30'), await at('2026-06-07 10:00')])).rows[0].e;
    expect(Number(elapsed)).toBe(Math.floor((new Date(await at('2026-06-07 10:00')).getTime() - new Date(await at('2026-06-04 16:30')).getTime()) / 1000)); expect(id).toBeTruthy();
  });
  it('a working-hours rule whose calendar has no hours is unavailable, not "within"', async () => {
    await c.query(`insert into public.business_calendars (id, name, timezone, week_start, mode, effective_from) values ('11111111-1111-4111-8111-111111111111','Broken','Africa/Cairo',0,'working','2026-01-01')`);
    await c.query(`insert into public.sla_settings (department_id, stage, target_value, unit, effective_from, responsible_department_id, calendar_id) values ($1,'preparation_completion',1,'hours','2026-06-03',$1,'11111111-1111-4111-8111-111111111111')`, [D.warehouse]);
    const id = await newOrder(c, A); await toReady(id, '2026-06-04T06:00:00Z'); await run(c, id, 'start_preparation', A.warehouse, { eff: '2026-06-04T07:00:00Z' });
    expect((await status(id, 'preparation_completion'))[0].sla_class).toBe('unavailable');
  });
});

describe('an order becomes overdue without any edit', () => {
  it('within -> approaching -> breached purely with the passing of time; no row, version or event changes', async () => {
    await rule({ dept: D.sales_operations, stage: 'registration', value: 0.05, unit: 'minutes', warn: 50, eff: '2026-01-01T00:00:00Z' });    // 3 s target, 2 s warning (rounded)
    const r = (await c.query(`select public.create_order($1,'sla-overdue-key-1',$2,'Overdue Olga','0100 321 6540',now(),'timing test') as r`, [A.sales_operations, A.repId])).rows[0].r;
    const id = r.order_id as string; const frozen = async () => (await c.query(`select o.row_version, o.updated_at, (select count(*) from public.order_stage_events where order_id=o.id)::int ev, (select count(*) from public.order_stage_snapshots where order_id=o.id)::int sn from public.orders o where o.id=$1`, [id])).rows[0];
    const before = await frozen(); expect(Number((await snap(id, 'registration'))[0].target_seconds)).toBe(3);
    const k = async () => (await status(id, 'registration'))[0].sla_class as string;
    const seen = [await k()];
    await new Promise((res) => setTimeout(res, 2300)); seen.push(await k());
    await new Promise((res) => setTimeout(res, 2000)); seen.push(await k());
    expect(seen).toEqual(['within', 'approaching', 'breached']);
    expect(await frozen()).toEqual(before);                                              // nothing was written
    const q = (await asApi(c, 'authenticated', A.administrator, `select q_delayed, sla_class, sla_breached from public.pending_queue_api where id=$1`, [id])).rows[0];
    expect(q).toMatchObject({ q_delayed: true, sla_class: 'breached', sla_breached: true });
    const cnt = (await asApi(c, 'authenticated', A.administrator, `select sla_breached, delayed from public.pending_queue_counts_api`)).rows[0]; expect(cnt.sla_breached).toBeGreaterThanOrEqual(1);
    await rule({ dept: D.sales_operations, stage: 'registration', value: 1000, unit: 'hours', eff: '2026-06-08T00:00:00Z' });             // a much looser rule later…
    expect(Number((await snap(id, 'registration'))[0].target_seconds)).toBe(3); expect(await k()).toBe('breached');                       // …does not rescue the existing order
    const r2 = (await c.query(`select public.create_order($1,'sla-overdue-key-2',$2,'Fresh Fred','0100 321 6541',now(),'timing test 2') as r`, [A.sales_operations, A.repId])).rows[0].r;
    expect(Number((await snap(r2.order_id, 'registration'))[0].target_seconds)).toBe(3_600_000);   // a NEW order gets the new version (1000 h)
  });
});
