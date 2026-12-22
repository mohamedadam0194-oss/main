-- Part 14 / migration 16: Sales analytics on top of the Part 12/13 engine. Same rules: sets of orders per (metric, segment), scoped to the ACTOR, service-role only.
--   submitted / orders          orders whose Sales submission time (orders.submitted_at) is in the range — an intake count: orders later cancelled stay submitted
--   sub_to_wh / valid_pairs     submission -> warehouse receipt, for orders whose warehouse receipt is in the range (value = seconds); end-before-start pairs are listed as invalid_pairs
--   order_value / recorded|missing   non-cancelled submitted orders with / without a recorded order_amount (value = the amount). NEVER collected revenue.
-- Plus per-representative aggregates and per-representative time series. Nothing here reads updated_at.

create or replace function app_private.kpi_members_sales(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
begin
  if p_mode not in ('asof','current') then raise exception 'validation: mode must be asof or current' using errcode = 'SO004'; end if;
  if p_from is null or p_to is null or p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  return query
  with a as (
    select x.*, o.submitted_at, o.order_amount
    from app_private.kpi_facts(p_actor, c) x join public.orders o on o.id = x.order_id
    where (p_filters ->> 'rep' is null or x.rep_id = (p_filters ->> 'rep')::uuid)
      and (p_filters ->> 'dept' is null or x.dept_id = (p_filters ->> 'dept')::uuid)
      and (p_filters ->> 'warehouse' is null or x.warehouse_status = p_filters ->> 'warehouse')
      and (p_filters ->> 'delivery' is null or (p_filters ->> 'delivery' = 'delivered') = (x.delivered_at is not null))
      and (p_filters ->> 'verification' is null or (p_filters ->> 'verification' = 'confirmed') = (x.verified_at is not null))
      and (p_filters ->> 'payment' is null or (p_filters ->> 'payment' = 'confirmed') = (x.paid_at is not null))
      and (p_filters ->> 'sla' is null or x.sla_class = p_filters ->> 'sla')
  ),
  f as (select * from a where a.cancelled_at is null)
  select 'submitted', 'orders', a.order_id, a.order_number, null::numeric, a.submitted_at from a where a.submitted_at >= p_from and a.submitted_at < p_to
  union all select 'order_value', 'recorded', f.order_id, f.order_number, f.order_amount::numeric, f.submitted_at from f where f.submitted_at >= p_from and f.submitted_at < p_to and f.order_amount is not null
  union all select 'order_value', 'missing', f.order_id, f.order_number, null, f.submitted_at from f where f.submitted_at >= p_from and f.submitted_at < p_to and f.order_amount is null
  union all select 'sub_to_wh', case when f.wh_received_at < f.submitted_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.wh_received_at >= f.submitted_at then extract(epoch from f.wh_received_at - f.submitted_at) end, f.wh_received_at from f where f.wh_received_at >= p_from and f.wh_received_at < p_to;
end $$;

create or replace function app_private.kpi_members_all(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select * from app_private.kpi_members(p_actor, p_from, p_to, p_filters, p_mode)
  union all select * from app_private.kpi_members_ext(p_actor, p_from, p_to, p_filters, p_mode)
  union all select * from app_private.kpi_members_sales(p_actor, p_from, p_to, p_filters, p_mode)
$$;

-- One row per representative that has any activity in the range, plus whether the actor may see amounts.
create or replace function public.kpi_sales_by_rep(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_visible boolean; r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  v_visible := app_private.can_see_amount(app_private.role_of(p_actor));
  with m as materialized (
    select k.metric, k.segment, k.order_id, k.value_seconds, o.sales_representative_id as rep, o.currency
    from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k join public.orders o on o.id = k.order_id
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

-- Time series per representative. p_specs = [{key, metric, segments[], bucket}], p_reps = optional list of representatives (null = every visible one).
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
    with m as materialized (select k.*, o.sales_representative_id as rep from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k join public.orders o on o.id = k.order_id
                            where k.at >= p_from and k.at < p_to and (p_reps is null or o.sales_representative_id = any (p_reps))),
         sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segments text[], bucket text))
    select sp.key, m.rep, app_private.kpi_bucket(m.at at time zone tz, sp.bucket) as bk, m.segment, count(distinct m.order_id)::int as n
    from sp join m on m.metric = sp.metric and m.segment = any (sp.segments) group by 1, 2, 3, 4) r;
  return jsonb_build_object('axes', v_axes, 'rows', v_rows, 'mode', p_mode);
end $$;

revoke all on function app_private.kpi_members_sales(uuid,timestamptz,timestamptz,jsonb,text) from public, anon, authenticated;
revoke all on function public.kpi_sales_by_rep(uuid,timestamptz,timestamptz,jsonb,text), public.kpi_rep_series(uuid,jsonb,timestamptz,timestamptz,jsonb,text,uuid[]) from public, anon, authenticated;
grant execute on function app_private.kpi_members_sales(uuid,timestamptz,timestamptz,jsonb,text) to service_role;
grant execute on function public.kpi_sales_by_rep(uuid,timestamptz,timestamptz,jsonb,text), public.kpi_rep_series(uuid,jsonb,timestamptz,timestamptz,jsonb,text,uuid[]) to service_role;
