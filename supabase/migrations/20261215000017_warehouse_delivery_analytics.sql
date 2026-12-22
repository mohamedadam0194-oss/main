-- Part 15 / migration 17: warehouse and delivery analytics on top of the Part 12-14 engine. Same rules: sets of orders per (metric, segment), scoped to the ACTOR, service-role only.
-- Warehouse sets (events replayed as of the cutoff, latest valid event per type; endpoints that are missing or in the wrong order are LISTED, never averaged or zero-filled):
--   wh_received/orders        warehouse receipt in the range            wh_ready/orders   ready for collection in the range
--   wh_completion             cohort received by the warehouse in the range: denominator, numerator = ready by the cutoff
--   wh_receipt                registration -> warehouse receipt         wh_wait           warehouse receipt -> preparation start (the wait BEFORE preparation)
--   wh_open/<stage>           position at the cutoff: awaiting_receipt | awaiting_start | preparing | awaiting_collection (the stage follows the latest event the order has, so an order
--                             ready without a registration record is still warehouse work); value = age in that stage
--   wh_delayed/orders|in:<stage>   open warehouse-stage orders past the expected date (value = how long overdue) or over an SLA target
-- Plus generic statistics (min/mean/median/max), per-bucket means, histograms by value, per-representative counts and a value-windowed drill-down.

create or replace function app_private.kpi_members_wh(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
  clock timestamptz := case when p_mode = 'current' then now() else p_to end;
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
  f as (select * from a where a.cancelled_at is null),
  o as (   -- open warehouse work at the cutoff, with its current stage and the time it entered it
    select f.*, case when f.ready_at is not null then 'awaiting_collection' when f.prep_start_at is not null then 'preparing' when f.wh_received_at is not null then 'awaiting_start' else 'awaiting_receipt' end as stage,
      case when f.ready_at is not null then f.ready_at when f.prep_start_at is not null then f.prep_start_at when f.wh_received_at is not null then f.wh_received_at else f.registered_at end as entered_at
    from f where f.delivered_at is null and (f.ready_at is not null or f.prep_start_at is not null or f.wh_received_at is not null or f.registered_at is not null)),
  od as (select o.*, ((o.expected_at is not null and o.expected_at < clock) or o.sla_breach) as is_delayed from o)
  select 'wh_received', 'orders', f.order_id, f.order_number, null::numeric, f.wh_received_at from f where f.wh_received_at >= p_from and f.wh_received_at < p_to
  union all select 'wh_ready', 'orders', f.order_id, f.order_number, null, f.ready_at from f where f.ready_at >= p_from and f.ready_at < p_to
  union all select 'wh_completion', 'denominator', f.order_id, f.order_number, null, f.wh_received_at from f where f.wh_received_at >= p_from and f.wh_received_at < p_to
  union all select 'wh_completion', 'numerator', f.order_id, f.order_number, null, f.wh_received_at from f where f.wh_received_at >= p_from and f.wh_received_at < p_to and f.ready_at is not null
  union all select 'wh_receipt', case when f.registered_at is null then 'missing' when f.wh_received_at < f.registered_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.registered_at is not null and f.wh_received_at >= f.registered_at then extract(epoch from f.wh_received_at - f.registered_at) end, f.wh_received_at from f where f.wh_received_at >= p_from and f.wh_received_at < p_to
  union all select 'wh_wait', case when f.wh_received_at is null then 'missing' when f.prep_start_at < f.wh_received_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.wh_received_at is not null and f.prep_start_at >= f.wh_received_at then extract(epoch from f.prep_start_at - f.wh_received_at) end, f.prep_start_at from f where f.prep_start_at >= p_from and f.prep_start_at < p_to
  union all select 'wh_open', o.stage, o.order_id, o.order_number, case when clock >= o.entered_at then extract(epoch from clock - o.entered_at) end, o.entered_at from o where o.entered_at < p_to
  union all select 'wh_delayed', 'orders', d.order_id, d.order_number, case when d.expected_at is not null and d.expected_at < clock then extract(epoch from clock - d.expected_at) end, coalesce(d.expected_at, d.entered_at) from od d where d.entered_at < p_to and d.is_delayed
  union all select 'wh_delayed', 'in:' || d.stage, d.order_id, d.order_number, case when d.expected_at is not null and d.expected_at < clock then extract(epoch from clock - d.expected_at) end, coalesce(d.expected_at, d.entered_at) from od d where d.entered_at < p_to and d.is_delayed;
end $$;

create or replace function app_private.kpi_members_all(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select * from app_private.kpi_members(p_actor, p_from, p_to, p_filters, p_mode)
  union all select * from app_private.kpi_members_ext(p_actor, p_from, p_to, p_filters, p_mode)
  union all select * from app_private.kpi_members_sales(p_actor, p_from, p_to, p_filters, p_mode)
  union all select * from app_private.kpi_members_wh(p_actor, p_from, p_to, p_filters, p_mode)
$$;

-- min / mean / median / max over the valid values of each requested set (one value per order). n counts orders in the set, measured those with a value.
create or replace function public.kpi_stats(p_actor uuid, p_specs jsonb, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 30 then raise exception 'validation: specs must be a non-empty array (max 30)' using errcode = 'SO004'; end if;
  with m as materialized (select * from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode)),
       sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segment text)),
       d as (select distinct on (sp.key, m.order_id) sp.key, m.order_id, m.value_seconds from sp join m on m.metric = sp.metric and m.segment = sp.segment order by sp.key, m.order_id),
       s as (select key, count(*)::int as n, count(value_seconds)::int as measured, min(value_seconds) as mn, avg(value_seconds) as av, max(value_seconds) as mx,
                    percentile_cont(0.5) within group (order by value_seconds) as p50, sum(value_seconds) as sm from d group by key)
  select jsonb_object_agg(sp.key, jsonb_build_object('n', coalesce(s.n, 0), 'measured', coalesce(s.measured, 0), 'min', s.mn, 'avg', s.av, 'median', s.p50, 'max', s.mx, 'sum', s.sm)) into r
  from sp left join s on s.key = sp.key;
  return coalesce(r, '{}'::jsonb);
end $$;

-- Per-bucket counts and means of the values of a set (Cairo day / Sunday-week / month, zero-filled axis; buckets with no value have n = 0 and a NULL mean — never 0).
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
    with m as materialized (select * from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k where k.at >= p_from and k.at < p_to),
         sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segment text, bucket text)),
         d as (select distinct on (sp.key, m.order_id) sp.key, sp.bucket, m.order_id, m.value_seconds, m.at from sp join m on m.metric = sp.metric and m.segment = sp.segment order by sp.key, m.order_id, m.at desc)
    select d.key, app_private.kpi_bucket(d.at at time zone tz, d.bucket) as bk, count(*)::int as n, count(d.value_seconds)::int as measured, avg(d.value_seconds) as av, max(d.value_seconds) as mx from d group by 1, 2) r;
  return jsonb_build_object('axes', v_axes, 'rows', v_rows, 'mode', p_mode);
end $$;

-- Distribution of values: bins [e0,e1), [e1,e2) ... [e_last, +inf). Values below e0 are reported as `below`; orders without a value as `without_value`.
create or replace function public.kpi_histogram(p_actor uuid, p_specs jsonb, p_edges numeric[], p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb; i int;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_edges is null or cardinality(p_edges) not between 2 and 20 then raise exception 'validation: 2 to 20 bin edges are required' using errcode = 'SO004'; end if;
  for i in 2..cardinality(p_edges) loop if p_edges[i] <= p_edges[i - 1] then raise exception 'validation: bin edges must be strictly increasing' using errcode = 'SO004'; end if; end loop;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 10 then raise exception 'validation: specs must be a non-empty array (max 10)' using errcode = 'SO004'; end if;
  with m as materialized (select * from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode)),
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

-- Per-representative counts for any list of sets, e.g. delivered / verified / unverified per representative.
create or replace function public.kpi_rep_counts(p_actor uuid, p_specs jsonb, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 20 then raise exception 'validation: specs must be a non-empty array (max 20)' using errcode = 'SO004'; end if;
  with m as materialized (select k.metric, k.segment, k.order_id, o.sales_representative_id as rep from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k join public.orders o on o.id = k.order_id),
       sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segment text)),
       g as (select m.rep, sp.key, count(distinct m.order_id)::int as n from sp join m on m.metric = sp.metric and m.segment = sp.segment group by m.rep, sp.key)
  select coalesce(jsonb_agg(jsonb_build_object('rep_id', g.rep, 'name', coalesce(sr.name, 'Unassigned'), 'key', g.key, 'n', g.n) order by sr.name, g.key), '[]'::jsonb) into r from g left join public.sales_representatives sr on sr.id = g.rep;
  return r;
end $$;

-- Drill-down for one histogram bin: members of the set whose value lies in [p_v_from, p_v_to) (p_v_to NULL = no upper bound).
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
    from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k
    where k.metric = p_metric and k.segment = p_segment and k.value_seconds >= p_v_from and (p_v_to is null or k.value_seconds < p_v_to) order by k.order_id)
  select (select count(*) from s)::int,
         coalesce((select jsonb_agg(jsonb_build_object('order_id', t.order_id, 'order_number', t.order_number, 'value_seconds', t.value_seconds, 'at', t.at) order by t.value_seconds desc nulls last, t.order_number)
                   from (select * from s order by value_seconds desc nulls last, order_number limit p_limit offset p_offset) t), '[]'::jsonb)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

revoke all on function app_private.kpi_members_wh(uuid,timestamptz,timestamptz,jsonb,text) from public, anon, authenticated;
revoke all on function public.kpi_stats(uuid,jsonb,timestamptz,timestamptz,jsonb,text), public.kpi_series_stats(uuid,jsonb,timestamptz,timestamptz,jsonb,text), public.kpi_histogram(uuid,jsonb,numeric[],timestamptz,timestamptz,jsonb,text),
  public.kpi_rep_counts(uuid,jsonb,timestamptz,timestamptz,jsonb,text), public.kpi_drilldown_value(uuid,text,text,timestamptz,timestamptz,numeric,numeric,jsonb,text,integer,integer) from public, anon, authenticated;
grant execute on function app_private.kpi_members_wh(uuid,timestamptz,timestamptz,jsonb,text) to service_role;
grant execute on function public.kpi_stats(uuid,jsonb,timestamptz,timestamptz,jsonb,text), public.kpi_series_stats(uuid,jsonb,timestamptz,timestamptz,jsonb,text), public.kpi_histogram(uuid,jsonb,numeric[],timestamptz,timestamptz,jsonb,text),
  public.kpi_rep_counts(uuid,jsonb,timestamptz,timestamptz,jsonb,text), public.kpi_drilldown_value(uuid,text,text,timestamptz,timestamptz,numeric,numeric,jsonb,text,integer,integer) to service_role;
