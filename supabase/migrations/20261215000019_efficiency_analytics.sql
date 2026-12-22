-- Part 17 / migration 19: end-to-end operational efficiency. Same engine rules as migrations 14-18: sets of orders per (metric, segment), scoped to the ACTOR, service-role only.
-- The five stages (completed durations reuse the Part 12/15 sets; this migration adds what they lack):
--   s1 warehouse receipt -> preparation start        wh_wait            (waiting)
--   s2 preparation start -> ready for collection     avg_preparation    (active; split into start -> prep completed = active and completed -> ready = hand-off wait ONLY when preparation_completed exists)
--   s3 ready -> delivered                            avg_delivery       (waiting for the customer; ready -> handover and handover -> delivery recorded shown only when a handover exists)
--   s4 delivered -> internal verification            avg_verification   (waiting)      s5 delivered -> payment confirmation   avg_payment   (waiting)      s4 and s5 OVERLAP.
-- New sets:
--   ee_open/s1..s5      position at the cutoff, value = age in the stage (a reopened verification/payment stage restarts its clock at the reversal)
--   ee_target/s*, ee_delayed/s*   open stages that have an SLA target (snapshot taken at entry) / are past it   -> unavailable (not zero) when there is no target
--   ee_within/s*, ee_outside/s*   stages completed in the period against the target that applied at entry (value = elapsed)
--   ee_prep_active, ee_prep_lag, ee_ready_handover, ee_handover_delivery   sub-intervals, valid/invalid/missing like every pair
--   ee_cohort   MATCHED cohort: orders that completed in the period with receipt, start, ready, delivery, verification and payment all present and in order.
--               segments s1..s5, cycle (receipt -> completion), post (delivery -> completion = elapsed time of the overlapping s4/s5), post_ver / post_pay / post_tie
--               (post time attributed to whichever confirmation finished LAST: the overlap-safe, additive attribution), orders, excluded (completed but not matchable)
--   identity per matched order: cycle = s1 + s2 + s3 + post.  s4 + s5 is NEVER added: it double counts the overlap.

create or replace function app_private.kpi_members_ee(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
  v_clock timestamptz := case when p_mode = 'current' then now() else p_to end;
begin
  if p_mode not in ('asof','current') then raise exception 'validation: mode must be asof or current' using errcode = 'SO004'; end if;
  if p_from is null or p_to is null or p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  return query
  with a as (
    select x.* from app_private.kpi_facts(p_actor, c) x
    where (p_filters ->> 'rep' is null or x.rep_id = (p_filters ->> 'rep')::uuid)
      and (p_filters ->> 'dept' is null or x.dept_id = (p_filters ->> 'dept')::uuid)
      and (p_filters ->> 'warehouse' is null or x.warehouse_status = p_filters ->> 'warehouse')
      and (p_filters ->> 'delivery' is null or (p_filters ->> 'delivery' = 'delivered') = (x.delivered_at is not null))
      and (p_filters ->> 'verification' is null or (p_filters ->> 'verification' = 'confirmed') = (x.verified_at is not null))
      and (p_filters ->> 'payment' is null or (p_filters ->> 'payment' = 'confirmed') = (x.paid_at is not null))
      and (p_filters ->> 'sla' is null or x.sla_class = p_filters ->> 'sla')
  ),
  f as (
    select a.*,
      greatest(a.delivered_at, (select max(e.recorded_at) from public.order_stage_events e where e.order_id = a.order_id and e.event_type = 'delivery_verification_reversed' and e.recorded_at < c)) as ver_entry,
      greatest(a.delivered_at, (select max(e.recorded_at) from public.order_stage_events e where e.order_id = a.order_id and e.event_type = 'payment_reversed' and e.recorded_at < c)) as pay_entry
    from a where a.cancelled_at is null),
  s as (   -- stage snapshots: the interval that is open at the cutoff, and the ones completed in the period, mapped to s1..s5
    select f.order_id, f.order_number, m.k, n.entered_at, n.exited_at, n.outcome, n.target_seconds, n.warning_seconds, n.calendar_id, n.calendar_mode
    from f join public.order_stage_snapshots n on n.order_id = f.order_id
    join (values ('preparation_start','s1'),('preparation_completion','s2'),('ready_to_delivery','s3'),('delivery_to_verification','s4'),('delivery_to_payment','s5')) m(stage, k) on m.stage = n.stage),
  so as (select distinct on (s.order_id, s.k) s.*, app_private.sla_elapsed(s.calendar_id, s.calendar_mode, s.entered_at, least(c, now())) as el from s
         where s.entered_at < c and (s.exited_at is null or s.exited_at >= c) order by s.order_id, s.k, s.entered_at desc),
  sc as (select s.*, app_private.sla_elapsed(s.calendar_id, s.calendar_mode, s.entered_at, s.exited_at) as el from s where s.outcome = 'completed' and s.exited_at >= p_from and s.exited_at < p_to and s.exited_at < c and s.target_seconds is not null),
  op as (   -- open at the cutoff, one stage per order and chain position
    select f.order_id, f.order_number, 's1' as k, f.wh_received_at as entered from f where f.wh_received_at is not null and f.prep_start_at is null and f.ready_at is null and f.delivered_at is null
    union all select f.order_id, f.order_number, 's2', f.prep_start_at from f where f.prep_start_at is not null and f.ready_at is null and f.delivered_at is null
    union all select f.order_id, f.order_number, 's3', f.ready_at from f where f.ready_at is not null and f.delivered_at is null
    union all select f.order_id, f.order_number, 's4', f.ver_entry from f where f.delivered_at is not null and f.verified_at is null
    union all select f.order_id, f.order_number, 's5', f.pay_entry from f where f.delivered_at is not null and f.paid_at is null),
  co as (   -- completed in the period
    select f.*, (f.wh_received_at is not null and f.prep_start_at is not null and f.ready_at is not null and f.wh_received_at <= f.prep_start_at and f.prep_start_at <= f.ready_at and f.ready_at <= f.delivered_at
                 and f.delivered_at <= f.verified_at and f.delivered_at <= f.paid_at) as matched
    from f where f.completed_at >= p_from and f.completed_at < p_to)
  select 'ee_open', op.k, op.order_id, op.order_number, case when v_clock >= op.entered then extract(epoch from v_clock - op.entered) end, op.entered from op where op.entered < p_to
  union all select 'ee_target', so.k, so.order_id, so.order_number, null::numeric, so.entered_at from so where so.exited_at is null and so.target_seconds is not null
  union all select 'ee_delayed', so.k, so.order_id, so.order_number, extract(epoch from v_clock - so.entered_at), so.entered_at from so where so.exited_at is null and app_private.sla_classify(so.target_seconds, so.warning_seconds, so.el, false) = 'breached'
  union all select 'ee_within', sc.k, sc.order_id, sc.order_number, sc.el, sc.exited_at from sc where sc.el <= sc.target_seconds
  union all select 'ee_outside', sc.k, sc.order_id, sc.order_number, sc.el, sc.exited_at from sc where sc.el > sc.target_seconds
  union all select 'ee_prep_active', case when f.prep_start_at is null then 'missing' when f.prep_done_at < f.prep_start_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
      case when f.prep_start_at is not null and f.prep_done_at >= f.prep_start_at then extract(epoch from f.prep_done_at - f.prep_start_at) end, f.prep_done_at from f where f.prep_done_at >= p_from and f.prep_done_at < p_to
  union all select 'ee_prep_lag', case when f.prep_done_at is null then 'missing' when f.ready_at < f.prep_done_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
      case when f.prep_done_at is not null and f.ready_at >= f.prep_done_at then extract(epoch from f.ready_at - f.prep_done_at) end, f.ready_at from f where f.ready_at >= p_from and f.ready_at < p_to
  union all select 'ee_ready_handover', case when f.ready_at is null then 'missing' when f.handover_at < f.ready_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
      case when f.ready_at is not null and f.handover_at >= f.ready_at then extract(epoch from f.handover_at - f.ready_at) end, f.handover_at from f where f.handover_at >= p_from and f.handover_at < p_to
  union all select 'ee_handover_delivery', case when f.handover_at is null then 'missing' when f.delivered_at < f.handover_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
      case when f.handover_at is not null and f.delivered_at >= f.handover_at then extract(epoch from f.delivered_at - f.handover_at) end, f.delivered_at from f where f.delivered_at >= p_from and f.delivered_at < p_to and f.handover_at is not null
  union all select 'ee_cohort', 'orders', co.order_id, co.order_number, extract(epoch from co.completed_at - co.wh_received_at), co.completed_at from co where co.matched
  union all select 'ee_cohort', 'excluded', co.order_id, co.order_number, null, co.completed_at from co where not co.matched
  union all select 'ee_cohort', 's1', co.order_id, co.order_number, extract(epoch from co.prep_start_at - co.wh_received_at), co.completed_at from co where co.matched
  union all select 'ee_cohort', 's2', co.order_id, co.order_number, extract(epoch from co.ready_at - co.prep_start_at), co.completed_at from co where co.matched
  union all select 'ee_cohort', 's3', co.order_id, co.order_number, extract(epoch from co.delivered_at - co.ready_at), co.completed_at from co where co.matched
  union all select 'ee_cohort', 's4', co.order_id, co.order_number, extract(epoch from co.verified_at - co.delivered_at), co.completed_at from co where co.matched
  union all select 'ee_cohort', 's5', co.order_id, co.order_number, extract(epoch from co.paid_at - co.delivered_at), co.completed_at from co where co.matched
  union all select 'ee_cohort', 'cycle', co.order_id, co.order_number, extract(epoch from co.completed_at - co.wh_received_at), co.completed_at from co where co.matched
  union all select 'ee_cohort', 'post', co.order_id, co.order_number, extract(epoch from co.completed_at - co.delivered_at), co.completed_at from co where co.matched
  union all select 'ee_cohort', case when co.verified_at > co.paid_at then 'post_ver' when co.paid_at > co.verified_at then 'post_pay' else 'post_tie' end, co.order_id, co.order_number, extract(epoch from co.completed_at - co.delivered_at), co.completed_at from co where co.matched;
end $$;

-- Which family computes a metric. Calls that need one metric compute only its family (a drill-down used to recompute every family).
create or replace function app_private.kpi_metric_group(p_metric text) returns text language sql immutable as $$
  select case
    when p_metric in ('received','delivered','pending','delivery_completion','delivery_confirmation','payment_confirmation','completed','on_time_delivery','avg_preparation','avg_delivery','avg_verification','avg_payment','avg_cycle','avg_processing','avg_waiting','delayed','completed_late') then 'base'
    when p_metric in ('cancelled','verification_events','payment_events','trend_delivery_rate','trend_payment_rate','ops') then 'ext'
    when p_metric in ('submitted','order_value','sub_to_wh') then 'sales'
    when p_metric like 'wh\_%' then 'wh' when p_metric like 'fin\_%' then 'fin' when p_metric like 'ee\_%' then 'ee'
    else 'all' end
$$;

-- p_metrics NULL = every family. Money-valued sets are released only to roles allowed to see them, whichever family or function asks.
create or replace function app_private.kpi_members_for(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text, p_metrics text[])
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_role text := coalesce(app_private.role_of(p_actor), '');
  g text[] := case when p_metrics is null then array['base','ext','sales','wh','fin','ee'] else (select array_agg(distinct app_private.kpi_metric_group(x)) from unnest(p_metrics) x) end;
  v_all boolean := p_metrics is null or 'all' = any (case when p_metrics is null then array['base'] else (select array_agg(app_private.kpi_metric_group(x)) from unnest(p_metrics) x) end);
  v_amt boolean := app_private.can_see_amount(v_role); v_rec boolean := v_role in ('administrator', 'finance');
begin
  if v_all then g := array['base','ext','sales','wh','fin','ee']; end if;
  if 'base' = any (g) then return query select u.* from app_private.kpi_members(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'ext' = any (g) then return query select u.* from app_private.kpi_members_ext(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'sales' = any (g) then return query select u.* from app_private.kpi_members_sales(p_actor, p_from, p_to, p_filters, p_mode) u where (p_metrics is null or u.metric = any (p_metrics)) and (u.metric <> 'order_value' or v_amt); end if;
  if 'wh' = any (g) then return query select u.* from app_private.kpi_members_wh(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'fin' = any (g) then return query select u.* from app_private.kpi_members_fin(p_actor, p_from, p_to, p_filters, p_mode) u where (p_metrics is null or u.metric = any (p_metrics))
      and case when u.metric = 'fin_value' then v_amt when u.metric in ('fin_receipt', 'fin_balance', 'fin_ledger') then v_rec else true end; end if;
  if 'ee' = any (g) then return query select u.* from app_private.kpi_members_ee(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
end $$;

create or replace function app_private.kpi_members_all(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$ select * from app_private.kpi_members_for(p_actor, p_from, p_to, p_filters, p_mode, null) $$;

revoke all on function app_private.kpi_members_ee(uuid,timestamptz,timestamptz,jsonb,text) from public, anon, authenticated;
grant execute on function app_private.kpi_members_ee(uuid,timestamptz,timestamptz,jsonb,text) to service_role;

-- Calls that need particular metrics compute only those families (same results; see kpi_members_for).
create or replace function public.kpi_drilldown(p_actor uuid, p_metric text, p_segment text, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof',
  p_limit integer default 50, p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_total int; v_rows jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 500 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  with s as (
    select distinct on (k.order_id) k.order_id, k.order_number, k.value_seconds, k.at
    from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, array[p_metric]) k where k.metric = p_metric and k.segment = p_segment order by k.order_id)
  select (select count(*) from s)::int,
         coalesce((select jsonb_agg(jsonb_build_object('order_id', t.order_id, 'order_number', t.order_number, 'value_seconds', t.value_seconds, 'at', t.at) order by t.at nulls last, t.order_number)
                   from (select * from s order by at nulls last, order_number limit p_limit offset p_offset) t), '[]'::jsonb)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

create or replace function public.kpi_drilldown_window(p_actor uuid, p_metric text, p_segment text, p_from timestamptz, p_to timestamptz, p_at_from timestamptz, p_at_to timestamptz,
  p_filters jsonb default '{}'::jsonb, p_mode text default 'asof', p_limit integer default 50, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_total int; v_rows jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 500 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  if p_at_from is null or p_at_to is null or p_at_to <= p_at_from then raise exception 'validation: bucket must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  with s as (
    select distinct on (k.order_id) k.order_id, k.order_number, k.value_seconds, k.at
    from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, array[p_metric]) k
    where k.metric = p_metric and k.segment = p_segment and k.at >= p_at_from and k.at < p_at_to order by k.order_id)
  select (select count(*) from s)::int,
         coalesce((select jsonb_agg(jsonb_build_object('order_id', t.order_id, 'order_number', t.order_number, 'value_seconds', t.value_seconds, 'at', t.at) order by t.at nulls last, t.order_number)
                   from (select * from s order by at nulls last, order_number limit p_limit offset p_offset) t), '[]'::jsonb)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

create or replace function public.kpi_drilldown_value(p_actor uuid, p_metric text, p_segment text, p_from timestamptz, p_to timestamptz, p_v_from numeric, p_v_to numeric,
  p_filters jsonb default '{}'::jsonb, p_mode text default 'asof', p_limit integer default 50, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_total int; v_rows jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 500 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  if p_v_from is null or (p_v_to is not null and p_v_to <= p_v_from) then raise exception 'validation: value window must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  with s as (
    select distinct on (k.order_id) k.order_id, k.order_number, k.value_seconds, k.at
    from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, array[p_metric]) k
    where k.metric = p_metric and k.segment = p_segment and k.value_seconds >= p_v_from and (p_v_to is null or k.value_seconds < p_v_to) order by k.order_id)
  select (select count(*) from s)::int,
         coalesce((select jsonb_agg(jsonb_build_object('order_id', t.order_id, 'order_number', t.order_number, 'value_seconds', t.value_seconds, 'at', t.at) order by t.value_seconds desc nulls last, t.order_number)
                   from (select * from s order by value_seconds desc nulls last, order_number limit p_limit offset p_offset) t), '[]'::jsonb)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

create or replace function public.kpi_stats(p_actor uuid, p_specs jsonb, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 30 then raise exception 'validation: specs must be a non-empty array (max 30)' using errcode = 'SO004'; end if;
  with m as materialized (select * from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, (select array_agg(distinct x ->> 'metric') from jsonb_array_elements(p_specs) x))),
       sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segment text)),
       d as (select distinct on (sp.key, m.order_id) sp.key, m.order_id, m.value_seconds from sp join m on m.metric = sp.metric and m.segment = sp.segment order by sp.key, m.order_id),
       s as (select key, count(*)::int as n, count(value_seconds)::int as measured, min(value_seconds) as mn, avg(value_seconds) as av, max(value_seconds) as mx,
                    percentile_cont(0.5) within group (order by value_seconds) as p50, sum(value_seconds) as sm from d group by key)
  select jsonb_object_agg(sp.key, jsonb_build_object('n', coalesce(s.n, 0), 'measured', coalesce(s.measured, 0), 'min', s.mn, 'avg', s.av, 'median', s.p50, 'max', s.mx, 'sum', s.sm)) into r
  from sp left join s on s.key = sp.key;
  return coalesce(r, '{}'::jsonb);
end $$;

create or replace function public.kpi_histogram(p_actor uuid, p_specs jsonb, p_edges numeric[], p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb; i int;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_edges is null or cardinality(p_edges) not between 2 and 20 then raise exception 'validation: 2 to 20 bin edges are required' using errcode = 'SO004'; end if;
  for i in 2..cardinality(p_edges) loop if p_edges[i] <= p_edges[i - 1] then raise exception 'validation: bin edges must be strictly increasing' using errcode = 'SO004'; end if; end loop;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 10 then raise exception 'validation: specs must be a non-empty array (max 10)' using errcode = 'SO004'; end if;
  with m as materialized (select * from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, (select array_agg(distinct x ->> 'metric') from jsonb_array_elements(p_specs) x))),
       sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segment text)),
       d as (select distinct on (sp.key, m.order_id) sp.key, m.order_id, m.value_seconds as v from sp join m on m.metric = sp.metric and m.segment = sp.segment order by sp.key, m.order_id),
       bins as (select sp.key, g.i, p_edges[g.i] as lo, case when g.i < cardinality(p_edges) then p_edges[g.i + 1] end as hi from sp cross join generate_series(1, cardinality(p_edges)) g(i)),
       cnt as (select b.key, b.i, b.lo, b.hi, (select count(*) from d where d.key = b.key and d.v >= b.lo and (b.hi is null or d.v < b.hi))::int as n from bins b)
  select jsonb_object_agg(k.key, jsonb_build_object(
      'bins', (select jsonb_agg(jsonb_build_object('from', c.lo, 'to', c.hi, 'n', c.n) order by c.i) from cnt c where c.key = k.key),
      'below', (select count(*) from d where d.key = k.key and d.v < p_edges[1])::int,
      'without_value', (select count(*) from d where d.key = k.key and d.v is null)::int,
      'total', (select count(*) from d where d.key = k.key)::int)) into r
  from (select distinct key from sp) k;
  return coalesce(r, '{}'::jsonb);
end $$;

create or replace function public.kpi_series(p_actor uuid, p_specs jsonb, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare tz constant text := 'Africa/Cairo'; v_axes jsonb := '{}'::jsonb; v_rows jsonb; b text; v_first date; v_last date; v_step interval; v_n int;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 30 then raise exception 'validation: specs must be a non-empty array (max 30)' using errcode = 'SO004'; end if;
  if exists (select 1 from jsonb_array_elements(p_specs) s where coalesce(s ->> 'bucket', '') not in ('day','week','month')) then raise exception 'validation: bucket must be day, week or month' using errcode = 'SO004'; end if;
  if p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  for b in select unnest(array['day','week','month']) loop
    if exists (select 1 from jsonb_array_elements(p_specs) s where s ->> 'bucket' = b) then
      v_first := app_private.kpi_bucket(p_from at time zone tz, b); v_last := app_private.kpi_bucket((p_to - interval '1 microsecond') at time zone tz, b);
      v_step := case b when 'day' then interval '1 day' when 'week' then interval '7 days' else interval '1 month' end;
      select count(*) into v_n from generate_series(v_first::timestamp, v_last::timestamp, v_step);
      if v_n > 400 then raise exception 'validation: % buckets is too many (max 400); choose a coarser grain', v_n using errcode = 'SO004'; end if;
      v_axes := v_axes || jsonb_build_object(b, (select jsonb_agg(to_char(g, 'YYYY-MM-DD') order by g) from generate_series(v_first::timestamp, v_last::timestamp, v_step) g));
    end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'bucket', to_char(r.bk, 'YYYY-MM-DD'), 'segment', r.segment, 'n', r.n)), '[]'::jsonb) into v_rows from (
    with m as materialized (select * from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, (select array_agg(distinct x ->> 'metric') from jsonb_array_elements(p_specs) x)) k where k.at >= p_from and k.at < p_to),
         sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segments text[], bucket text))
    select sp.key, app_private.kpi_bucket(m.at at time zone tz, sp.bucket) as bk, m.segment, count(distinct m.order_id)::int as n
    from sp join m on m.metric = sp.metric and m.segment = any (sp.segments) group by 1, 2, 3) r;
  return jsonb_build_object('axes', v_axes, 'rows', v_rows, 'mode', p_mode);
end $$;

create or replace function public.kpi_series_stats(p_actor uuid, p_specs jsonb, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare tz constant text := 'Africa/Cairo'; v_axes jsonb := '{}'::jsonb; v_rows jsonb; b text; v_first date; v_last date; v_step interval; v_n int;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 20 then raise exception 'validation: specs must be a non-empty array (max 20)' using errcode = 'SO004'; end if;
  if exists (select 1 from jsonb_array_elements(p_specs) s where coalesce(s ->> 'bucket', '') not in ('day','week','month')) then raise exception 'validation: bucket must be day, week or month' using errcode = 'SO004'; end if;
  if p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  for b in select unnest(array['day','week','month']) loop
    if exists (select 1 from jsonb_array_elements(p_specs) s where s ->> 'bucket' = b) then
      v_first := app_private.kpi_bucket(p_from at time zone tz, b); v_last := app_private.kpi_bucket((p_to - interval '1 microsecond') at time zone tz, b);
      v_step := case b when 'day' then interval '1 day' when 'week' then interval '7 days' else interval '1 month' end;
      select count(*) into v_n from generate_series(v_first::timestamp, v_last::timestamp, v_step);
      if v_n > 400 then raise exception 'validation: % buckets is too many (max 400); choose a coarser grain', v_n using errcode = 'SO004'; end if;
      v_axes := v_axes || jsonb_build_object(b, (select jsonb_agg(to_char(g, 'YYYY-MM-DD') order by g) from generate_series(v_first::timestamp, v_last::timestamp, v_step) g));
    end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'bucket', to_char(r.bk, 'YYYY-MM-DD'), 'n', r.n, 'measured', r.measured, 'avg', r.av, 'max', r.mx)), '[]'::jsonb) into v_rows from (
    with m as materialized (select * from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, (select array_agg(distinct x ->> 'metric') from jsonb_array_elements(p_specs) x)) k where k.at >= p_from and k.at < p_to),
         sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segment text, bucket text)),
         d as (select distinct on (sp.key, m.order_id) sp.key, sp.bucket, m.order_id, m.value_seconds, m.at from sp join m on m.metric = sp.metric and m.segment = sp.segment order by sp.key, m.order_id, m.at desc)
    select d.key, app_private.kpi_bucket(d.at at time zone tz, d.bucket) as bk, count(*)::int as n, count(d.value_seconds)::int as measured, avg(d.value_seconds) as av, max(d.value_seconds) as mx from d group by 1, 2) r;
  return jsonb_build_object('axes', v_axes, 'rows', v_rows, 'mode', p_mode);
end $$;

create or replace function public.kpi_rep_counts(p_actor uuid, p_specs jsonb, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 20 then raise exception 'validation: specs must be a non-empty array (max 20)' using errcode = 'SO004'; end if;
  with m as materialized (select k.metric, k.segment, k.order_id, o.sales_representative_id as rep from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, (select array_agg(distinct x ->> 'metric') from jsonb_array_elements(p_specs) x)) k join public.orders o on o.id = k.order_id),
       sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segment text)),
       g as (select m.rep, sp.key, count(distinct m.order_id)::int as n from sp join m on m.metric = sp.metric and m.segment = sp.segment group by m.rep, sp.key)
  select coalesce(jsonb_agg(jsonb_build_object('rep_id', g.rep, 'name', coalesce(sr.name, 'Unassigned'), 'key', g.key, 'n', g.n) order by sr.name, g.key), '[]'::jsonb) into r from g left join public.sales_representatives sr on sr.id = g.rep;
  return r;
end $$;

create or replace function public.kpi_rep_series(p_actor uuid, p_specs jsonb, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof', p_reps uuid[] default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare tz constant text := 'Africa/Cairo'; v_axes jsonb := '{}'::jsonb; v_rows jsonb; b text; v_first date; v_last date; v_step interval; v_n int;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 10 then raise exception 'validation: specs must be a non-empty array (max 10)' using errcode = 'SO004'; end if;
  if exists (select 1 from jsonb_array_elements(p_specs) s where coalesce(s ->> 'bucket', '') not in ('day','week','month')) then raise exception 'validation: bucket must be day, week or month' using errcode = 'SO004'; end if;
  if p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  if p_reps is not null and cardinality(p_reps) > 12 then raise exception 'validation: at most 12 representatives can be compared' using errcode = 'SO004'; end if;
  for b in select unnest(array['day','week','month']) loop
    if exists (select 1 from jsonb_array_elements(p_specs) s where s ->> 'bucket' = b) then
      v_first := app_private.kpi_bucket(p_from at time zone tz, b); v_last := app_private.kpi_bucket((p_to - interval '1 microsecond') at time zone tz, b);
      v_step := case b when 'day' then interval '1 day' when 'week' then interval '7 days' else interval '1 month' end;
      select count(*) into v_n from generate_series(v_first::timestamp, v_last::timestamp, v_step);
      if v_n > 400 then raise exception 'validation: % buckets is too many (max 400); choose a coarser grain', v_n using errcode = 'SO004'; end if;
      v_axes := v_axes || jsonb_build_object(b, (select jsonb_agg(to_char(g, 'YYYY-MM-DD') order by g) from generate_series(v_first::timestamp, v_last::timestamp, v_step) g));
    end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'rep_id', r.rep, 'bucket', to_char(r.bk, 'YYYY-MM-DD'), 'segment', r.segment, 'n', r.n)), '[]'::jsonb) into v_rows from (
    with m as materialized (select k.*, o.sales_representative_id as rep from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, (select array_agg(distinct x ->> 'metric') from jsonb_array_elements(p_specs) x)) k join public.orders o on o.id = k.order_id
                            where k.at >= p_from and k.at < p_to and (p_reps is null or o.sales_representative_id = any (p_reps))),
         sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segments text[], bucket text))
    select sp.key, m.rep, app_private.kpi_bucket(m.at at time zone tz, sp.bucket) as bk, m.segment, count(distinct m.order_id)::int as n
    from sp join m on m.metric = sp.metric and m.segment = any (sp.segments) group by 1, 2, 3, 4) r;
  return jsonb_build_object('axes', v_axes, 'rows', v_rows, 'mode', p_mode);
end $$;

create or replace function public.kpi_sales_by_rep(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_visible boolean; r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  v_visible := app_private.can_see_amount(app_private.role_of(p_actor));
  with m as materialized (
    select k.metric, k.segment, k.order_id, k.value_seconds, o.sales_representative_id as rep, o.currency
    from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, array['submitted','delivered','pending','completed','cancelled','delayed','delivery_completion','avg_processing','avg_cycle','sub_to_wh','order_value']) k join public.orders o on o.id = k.order_id
    where (k.metric, k.segment) in (('submitted','orders'),('delivered','orders'),('pending','orders'),('completed','orders'),('cancelled','orders'),('delayed','orders'),
      ('delivery_completion','denominator'),('delivery_completion','numerator'),('avg_processing','valid_pairs'),('avg_cycle','valid_pairs'),('sub_to_wh','valid_pairs'),('sub_to_wh','invalid_pairs'),
      ('order_value','recorded'),('order_value','missing'))),
  agg as (
    select m.rep,
      count(distinct order_id) filter (where metric = 'submitted')::int as submitted, count(distinct order_id) filter (where metric = 'delivered')::int as delivered,
      count(distinct order_id) filter (where metric = 'pending')::int as pending, count(distinct order_id) filter (where metric = 'completed')::int as completed,
      count(distinct order_id) filter (where metric = 'cancelled')::int as cancelled, count(distinct order_id) filter (where metric = 'delayed')::int as delayed,
      count(distinct order_id) filter (where metric = 'delivery_completion' and segment = 'denominator')::int as cohort,
      count(distinct order_id) filter (where metric = 'delivery_completion' and segment = 'numerator')::int as cohort_delivered,
      avg(value_seconds) filter (where metric = 'avg_processing') as processing_avg, count(value_seconds) filter (where metric = 'avg_processing')::int as processing_n,
      avg(value_seconds) filter (where metric = 'avg_cycle') as cycle_avg, count(value_seconds) filter (where metric = 'avg_cycle')::int as cycle_n,
      avg(value_seconds) filter (where metric = 'sub_to_wh' and segment = 'valid_pairs') as sub_wh_avg, count(value_seconds) filter (where metric = 'sub_to_wh' and segment = 'valid_pairs')::int as sub_wh_n,
      count(distinct order_id) filter (where metric = 'sub_to_wh' and segment = 'invalid_pairs')::int as sub_wh_invalid,
      count(distinct order_id) filter (where metric = 'order_value')::int as value_orders, count(distinct order_id) filter (where metric = 'order_value' and segment = 'recorded')::int as value_recorded
    from m group by m.rep),
  money as (
    select x.rep, jsonb_agg(jsonb_build_object('currency', x.currency, 'total', x.total, 'n', x.n) order by x.currency) as cur
    from (select rep, currency, sum(value_seconds) as total, count(distinct order_id)::int as n from m where metric = 'order_value' and segment = 'recorded' group by rep, currency) x group by x.rep)
  select jsonb_agg(jsonb_build_object('rep_id', a.rep, 'name', coalesce(sr.name, 'Unassigned'), 'submitted', a.submitted, 'delivered', a.delivered, 'pending', a.pending, 'completed', a.completed, 'cancelled', a.cancelled, 'delayed', a.delayed,
      'cohort', a.cohort, 'cohort_delivered', a.cohort_delivered, 'processing_avg', a.processing_avg, 'processing_n', a.processing_n, 'cycle_avg', a.cycle_avg, 'cycle_n', a.cycle_n,
      'sub_wh_avg', a.sub_wh_avg, 'sub_wh_n', a.sub_wh_n, 'sub_wh_invalid', a.sub_wh_invalid, 'value_orders', case when v_visible then a.value_orders end, 'value_recorded', case when v_visible then a.value_recorded end,
      'value', case when v_visible then coalesce(mo.cur, '[]'::jsonb) end) order by a.submitted desc, sr.name) into r
  from agg a left join public.sales_representatives sr on sr.id = a.rep left join money mo on mo.rep is not distinct from a.rep;
  return jsonb_build_object('rows', coalesce(r, '[]'::jsonb), 'money_visible', v_visible);
end $$;

revoke all on function app_private.kpi_metric_group(text), app_private.kpi_members_for(uuid,timestamptz,timestamptz,jsonb,text,text[]) from public, anon, authenticated;
grant execute on function app_private.kpi_metric_group(text), app_private.kpi_members_for(uuid,timestamptz,timestamptz,jsonb,text,text[]) to service_role;
