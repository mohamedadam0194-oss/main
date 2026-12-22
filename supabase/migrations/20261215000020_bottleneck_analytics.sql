-- Part 18 / migration 20: bottlenecks and delay analysis. Same engine rules as migrations 14-19: sets of orders per (metric, segment), scoped to the ACTOR, service-role only.
-- DEFINITIONS (OD-67..75, defaults pending owner confirmation)
--   delayed order        exactly Part 12's: open at the cutoff and (past its expected collection date with nothing delivered, OR an open SLA stage past its target). bn_delayed/orders = delayed/orders.
--   stage of a delay     registration (before warehouse receipt) | s1 receipt->start | s2 start->ready | s3 ready->delivered | s4 waiting for verification | s5 waiting for payment.
--                        Past-the-date delays sit in the stage the order is in; SLA delays sit in the stage whose target was exceeded. An order can sit in more than one stage/department (s4 and s5 overlap):
--                        rows are NOT additive across stages or departments; the order total is separate.
--   department           the order's responsible department AT THE TIME the stage began (department_id of the stage-entering event), 'unassigned' when none was recorded. Never today's department.
--   delay                time past the limit: now - expected date, or elapsed - SLA target (the larger when both apply).
--   delay onset          an order whose expected date fell in the period and which was not delivered at that moment (bn_onset; department/stage as of that moment). Basis of trends and comparisons.
--   repeat delay         an order with two or more DELAY EPISODES. An episode is an undelivered interval that overlaps the time past the expected date: it ends at a delivery, and a reversed delivery
--                        starts a new one (bn_repeat).
--   unusually long wait  an OPEN stage whose age exceeds Q3 + 1.5 x IQR (Tukey fence) of the completed durations of that stage over the 90 days ending at the period end, only when that
--                        baseline has at least 10 completed durations (bo_outlier). Fewer: reported as insufficient evidence, never guessed.
--   stage durations by department  completed stage durations attributed to the department at stage entry (bn_dur: dur:<stage>:<dept>).

create or replace function app_private.kpi_event_dept(p_order uuid, p_type text, p_cutoff timestamptz) returns uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select e.department_id from public.order_stage_events e where e.order_id = p_order and e.event_type = p_type and e.effective_at < p_cutoff
    and not exists (select 1 from public.order_stage_events c where c.corrects_event_id = e.id) order by e.seq desc limit 1
$$;

create or replace function app_private.kpi_delay_episodes(p_order uuid, p_expected timestamptz, p_cutoff timestamptz) returns int
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare n int := 0; delivered boolean := false; s timestamptz := '-infinity'; e record;
begin
  if p_expected is null then return 0; end if;
  for e in select x.event_type, x.effective_at, x.recorded_at from public.order_stage_events x where x.order_id = p_order and x.event_type in ('delivery_recorded', 'delivery_reversed') and x.recorded_at < p_cutoff
           and not exists (select 1 from public.order_stage_events c where c.corrects_event_id = x.id) order by x.seq loop
    if e.event_type = 'delivery_recorded' then
      if not delivered then if greatest(s, p_expected) < least(e.effective_at, p_cutoff) then n := n + 1; end if; delivered := true; end if;
    elsif delivered then delivered := false; s := e.recorded_at;
    end if;
  end loop;
  if not delivered and greatest(s, p_expected) < p_cutoff then n := n + 1; end if;
  return n;
end $$;

create or replace function app_private.kpi_members_bn(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
  v_clock timestamptz := case when p_mode = 'current' then now() else p_to end;
  basis text := coalesce(p_filters ->> 'basis', 'received_at');
begin
  if p_mode not in ('asof','current') then raise exception 'validation: mode must be asof or current' using errcode = 'SO004'; end if;
  if p_from is null or p_to is null or p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  if basis not in ('received_at','created_at') then raise exception 'validation: basis must be received_at or created_at' using errcode = 'SO004'; end if;
  return query
  with a as (
    select x.*, case when basis = 'created_at' then x.created_at else x.received_at end as b
    from app_private.kpi_facts(p_actor, c) x
    where (p_filters ->> 'rep' is null or x.rep_id = (p_filters ->> 'rep')::uuid)
      and (p_filters ->> 'dept' is null or x.dept_id = (p_filters ->> 'dept')::uuid)
      and (p_filters ->> 'warehouse' is null or x.warehouse_status = p_filters ->> 'warehouse')
      and (p_filters ->> 'delivery' is null or (p_filters ->> 'delivery' = 'delivered') = (x.delivered_at is not null))
      and (p_filters ->> 'verification' is null or (p_filters ->> 'verification' = 'confirmed') = (x.verified_at is not null))
      and (p_filters ->> 'payment' is null or (p_filters ->> 'payment' = 'confirmed') = (x.paid_at is not null))
      and (p_filters ->> 'sla' is null or x.sla_class = p_filters ->> 'sla')
  ),
  f as (select * from a where a.cancelled_at is null),
  stg(k, entering, snap) as (values ('registration', 'order_registered', 'registration'), ('s1', 'warehouse_received', 'preparation_start'), ('s2', 'preparation_started', 'preparation_completion'),
                                    ('s3', 'ready_for_collection', 'ready_to_delivery'), ('s4', 'delivery_recorded', 'delivery_to_verification'), ('s5', 'delivery_recorded', 'delivery_to_payment')),
  dl as (select f.* from f where f.b < p_to and f.completed_at is null and ((f.expected_at is not null and f.expected_at < v_clock and f.delivered_at is null) or f.sla_breach)),
  rw as (
    select dl.order_id, dl.order_number, case when dl.ready_at is not null then 's3' when dl.prep_start_at is not null then 's2' when dl.wh_received_at is not null then 's1' else 'registration' end as k,
           extract(epoch from v_clock - dl.expected_at) as delay, dl.expected_at as at from dl where dl.expected_at is not null and dl.expected_at < v_clock and dl.delivered_at is null
    union all
    select dl.order_id, dl.order_number, m.k, greatest(x.el - n.target_seconds, 0)::numeric, n.entered_at
    from dl join public.order_stage_snapshots n on n.order_id = dl.order_id and n.entered_at < c and (n.exited_at is null or n.exited_at >= c) and n.outcome in ('open', 'completed') and n.target_seconds is not null
    join stg m on m.snap = n.stage cross join lateral (select app_private.sla_elapsed(n.calendar_id, n.calendar_mode, n.entered_at, least(c, now())) as el) x where x.el > n.target_seconds),
  ds as (select r.order_id, r.order_number, r.k, max(r.delay) as delay, min(r.at) as at from rw r group by 1, 2, 3),
  dd as (select ds.*, coalesce((select dp.code from public.departments dp where dp.id = app_private.kpi_event_dept(ds.order_id, g.entering, c)), 'unassigned') as dept from ds join stg g on g.k = ds.k),
  oo as (select dd.order_id, dd.order_number, max(dd.delay) as delay, min(dd.at) as at from dd group by 1, 2),
  od as (select dd.order_id, dd.order_number, dd.dept, max(dd.delay) as delay, min(dd.at) as at from dd group by 1, 2, 3),
  dur as (
    select 's1' as k, f.order_id, f.order_number, extract(epoch from f.prep_start_at - f.wh_received_at) as v, f.prep_start_at as at, 'warehouse_received' as entering from f where f.prep_start_at >= p_from and f.prep_start_at < p_to and f.wh_received_at is not null and f.prep_start_at >= f.wh_received_at
    union all select 's2', f.order_id, f.order_number, extract(epoch from f.ready_at - f.prep_start_at), f.ready_at, 'preparation_started' from f where f.ready_at >= p_from and f.ready_at < p_to and f.prep_start_at is not null and f.ready_at >= f.prep_start_at
    union all select 's3', f.order_id, f.order_number, extract(epoch from f.delivered_at - f.ready_at), f.delivered_at, 'ready_for_collection' from f where f.delivered_at >= p_from and f.delivered_at < p_to and f.ready_at is not null and f.delivered_at >= f.ready_at
    union all select 's4', f.order_id, f.order_number, extract(epoch from f.verified_at - f.delivered_at), f.verified_at, 'delivery_recorded' from f where f.verified_at >= p_from and f.verified_at < p_to and f.delivered_at is not null and f.verified_at >= f.delivered_at
    union all select 's5', f.order_id, f.order_number, extract(epoch from f.paid_at - f.delivered_at), f.paid_at, 'delivery_recorded' from f where f.paid_at >= p_from and f.paid_at < p_to and f.delivered_at is not null and f.paid_at >= f.delivered_at),
  ons as (
    select f.order_id, f.order_number, f.expected_at,
      coalesce((select dp.code from public.departments dp where dp.id = (select e.department_id from public.order_stage_events e where e.order_id = f.order_id and e.department_id is not null and e.effective_at <= f.expected_at and e.recorded_at < c
                                                                         and not exists (select 1 from public.order_stage_events k where k.corrects_event_id = e.id) order by e.effective_at desc, e.seq desc limit 1)), 'unassigned') as dept,
      coalesce((select case e.event_type when 'warehouse_received' then 's1' when 'preparation_started' then 's2' when 'preparation_completed' then 's2' when 'ready_for_collection' then 's3' when 'customer_handover' then 's3' else 'registration' end
                from public.order_stage_events e where e.order_id = f.order_id and e.event_type in ('order_registered','warehouse_received','preparation_started','preparation_completed','ready_for_collection','customer_handover') and e.effective_at <= f.expected_at and e.recorded_at < c
                  and not exists (select 1 from public.order_stage_events k where k.corrects_event_id = e.id) order by e.effective_at desc, e.seq desc limit 1), 'registration') as stage
    from f where f.expected_at >= p_from and f.expected_at < p_to and f.expected_at < v_clock and (f.delivered_at is null or f.delivered_at > f.expected_at)),
  rep as (select f.order_id, f.order_number, f.expected_at, app_private.kpi_delay_episodes(f.order_id, f.expected_at, c) as eps from f where f.expected_at >= p_from and f.expected_at < p_to and f.expected_at < v_clock)
  select 'bn_delayed', 'orders', oo.order_id, oo.order_number, oo.delay, coalesce(oo.at, p_to) from oo
  union all select 'bn_delayed', 'stage:' || dd.k, dd.order_id, dd.order_number, dd.delay, coalesce(dd.at, p_to) from dd
  union all select 'bn_delayed', 'dept:' || od.dept, od.order_id, od.order_number, od.delay, coalesce(od.at, p_to) from od
  union all select 'bn_delayed', 'cell:' || dd.dept || ':' || dd.k, dd.order_id, dd.order_number, dd.delay, coalesce(dd.at, p_to) from dd
  union all select 'bn_dur', 'dur:' || d.k || ':' || coalesce((select dp.code from public.departments dp where dp.id = app_private.kpi_event_dept(d.order_id, d.entering, c)), 'unassigned'), d.order_id, d.order_number, d.v, d.at from dur d
  union all select 'bn_onset', 'orders', o.order_id, o.order_number, null::numeric, o.expected_at from ons o
  union all select 'bn_onset', 'dept:' || o.dept, o.order_id, o.order_number, null, o.expected_at from ons o
  union all select 'bn_onset', 'stage:' || o.stage, o.order_id, o.order_number, null, o.expected_at from ons o
  union all select 'bn_repeat', 'repeat', r.order_id, r.order_number, null, r.expected_at from rep r where r.eps >= 2
  union all select 'bn_repeat', case when r.eps = 2 then 'episodes_2' else 'episodes_3plus' end, r.order_id, r.order_number, null, r.expected_at from rep r where r.eps >= 2;
end $$;

-- Baseline for "unusually long wait": quartiles of the completed durations of each stage over the p_days days ending at p_to.
create or replace function app_private.kpi_stage_baseline(p_actor uuid, p_to timestamptz, p_filters jsonb, p_mode text, p_days int default 90)
returns table (stage text, n int, q1 numeric, med numeric, q3 numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  select m.k, count(*)::int, percentile_cont(0.25) within group (order by x.value_seconds), percentile_cont(0.5) within group (order by x.value_seconds), percentile_cont(0.75) within group (order by x.value_seconds)
  from (select distinct on (u.metric, u.order_id) u.metric, u.order_id, u.value_seconds from app_private.kpi_members_for(p_actor, p_to - make_interval(days => p_days), p_to, p_filters, p_mode, array['wh_wait','avg_preparation','avg_delivery','avg_verification','avg_payment']) u
        where u.segment = 'valid_pairs' and u.value_seconds is not null order by u.metric, u.order_id) x
  join (values ('wh_wait','s1'),('avg_preparation','s2'),('avg_delivery','s3'),('avg_verification','s4'),('avg_payment','s5')) m(metric, k) on m.metric = x.metric group by m.k
$$;

create or replace function app_private.kpi_members_bo(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  return query
  with b as (select * from app_private.kpi_stage_baseline(p_actor, p_to, p_filters, p_mode) where n >= 10 and q3 + 1.5 * (q3 - q1) > 0)
  select 'bo_outlier', o.segment, o.order_id, o.order_number, o.value_seconds, o.at
  from app_private.kpi_members_ee(p_actor, p_from, p_to, p_filters, p_mode) o join b on b.stage = o.segment
  where o.metric = 'ee_open' and o.value_seconds > b.q3 + 1.5 * (b.q3 - b.q1);
end $$;

create or replace function public.kpi_stage_baseline(p_actor uuid, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('stage', b.stage, 'n', b.n, 'q1', b.q1, 'median', b.med, 'q3', b.q3, 'fence', b.q3 + 1.5 * (b.q3 - b.q1), 'enough', b.n >= 10) order by b.stage)
                   from app_private.kpi_stage_baseline(p_actor, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) b), '[]'::jsonb);
end $$;

create or replace function app_private.kpi_metric_group(p_metric text) returns text language sql immutable as $$
  select case
    when p_metric in ('received','delivered','pending','delivery_completion','delivery_confirmation','payment_confirmation','completed','on_time_delivery','avg_preparation','avg_delivery','avg_verification','avg_payment','avg_cycle','avg_processing','avg_waiting','delayed','completed_late') then 'base'
    when p_metric in ('cancelled','verification_events','payment_events','trend_delivery_rate','trend_payment_rate','ops') then 'ext'
    when p_metric in ('submitted','order_value','sub_to_wh') then 'sales'
    when p_metric like 'wh\_%' then 'wh' when p_metric like 'fin\_%' then 'fin' when p_metric like 'ee\_%' then 'ee' when p_metric like 'bn\_%' then 'bn' when p_metric like 'bo\_%' then 'bo'
    else 'all' end
$$;

create or replace function app_private.kpi_members_for(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text, p_metrics text[])
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_role text := coalesce(app_private.role_of(p_actor), '');
  g text[] := case when p_metrics is null then array['base','ext','sales','wh','fin','ee','bn','bo'] else (select array_agg(distinct app_private.kpi_metric_group(x)) from unnest(p_metrics) x) end;
  v_amt boolean := app_private.can_see_amount(v_role); v_rec boolean := v_role in ('administrator', 'finance');
begin
  if 'all' = any (g) then g := array['base','ext','sales','wh','fin','ee','bn','bo']; end if;
  if 'base' = any (g) then return query select u.* from app_private.kpi_members(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'ext' = any (g) then return query select u.* from app_private.kpi_members_ext(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'sales' = any (g) then return query select u.* from app_private.kpi_members_sales(p_actor, p_from, p_to, p_filters, p_mode) u where (p_metrics is null or u.metric = any (p_metrics)) and (u.metric <> 'order_value' or v_amt); end if;
  if 'wh' = any (g) then return query select u.* from app_private.kpi_members_wh(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'fin' = any (g) then return query select u.* from app_private.kpi_members_fin(p_actor, p_from, p_to, p_filters, p_mode) u where (p_metrics is null or u.metric = any (p_metrics))
      and case when u.metric = 'fin_value' then v_amt when u.metric in ('fin_receipt', 'fin_balance', 'fin_ledger') then v_rec else true end; end if;
  if 'ee' = any (g) then return query select u.* from app_private.kpi_members_ee(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'bn' = any (g) then return query select u.* from app_private.kpi_members_bn(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'bo' = any (g) then return query select u.* from app_private.kpi_members_bo(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
end $$;

revoke all on function app_private.kpi_event_dept(uuid,text,timestamptz), app_private.kpi_delay_episodes(uuid,timestamptz,timestamptz), app_private.kpi_members_bn(uuid,timestamptz,timestamptz,jsonb,text),
  app_private.kpi_stage_baseline(uuid,timestamptz,jsonb,text,int), app_private.kpi_members_bo(uuid,timestamptz,timestamptz,jsonb,text) from public, anon, authenticated;
grant execute on function app_private.kpi_event_dept(uuid,text,timestamptz), app_private.kpi_delay_episodes(uuid,timestamptz,timestamptz), app_private.kpi_members_bn(uuid,timestamptz,timestamptz,jsonb,text),
  app_private.kpi_stage_baseline(uuid,timestamptz,jsonb,text,int), app_private.kpi_members_bo(uuid,timestamptz,timestamptz,jsonb,text) to service_role;
revoke all on function public.kpi_stage_baseline(uuid,timestamptz,jsonb,text) from public, anon, authenticated;
grant execute on function public.kpi_stage_baseline(uuid,timestamptz,jsonb,text) to service_role;
