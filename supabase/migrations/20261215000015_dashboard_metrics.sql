-- Part 13 / migration 15: dashboard metric extensions on top of the Part 12 engine.
-- Same rules as migration 14: sets of orders per (metric, segment), scoped to the ACTOR, service-role only. Nothing here reads updated_at.
--   cancelled              orders cancelled (valid cancellation as of the cutoff) with the cancellation time inside the range
--   verification_events / payment_events   confirmations RECORDED inside the range (event throughput, any delivery date)
--   trend_delivery_rate / trend_payment_rate   cohort numerators/denominators placed at the COHORT time, so a per-bucket rate never mixes cohorts
--   ops                    operational snapshot at the cutoff (in_warehouse, ready_for_collection, waiting_collection, delivered_unverified,
--                          delivered_awaiting_payment, approaching_sla, delayed_dept:<code>) — overlapping classifications are intentional and documented
-- Plus: time series (Cairo day/week(Sunday)/month buckets, zero-filled), per-representative figures and monetary sums from real records only.

create or replace function app_private.kpi_members_ext(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
  clock timestamptz := case when p_mode = 'current' then now() else p_to end;
  basis text := coalesce(p_filters ->> 'basis', 'received_at');
begin
  if p_mode not in ('asof','current') then raise exception 'validation: mode must be asof or current' using errcode = 'SO004'; end if;
  if p_from is null or p_to is null or p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  if basis not in ('received_at','created_at') then raise exception 'validation: basis must be received_at or created_at' using errcode = 'SO004'; end if;
  return query
  with a as (
    select x.*, case when basis = 'created_at' then x.created_at else x.received_at end as b, dp.code as dept_code
    from app_private.kpi_facts(p_actor, c) x left join public.departments dp on dp.id = x.dept_id
    where (p_filters ->> 'rep' is null or x.rep_id = (p_filters ->> 'rep')::uuid)
      and (p_filters ->> 'dept' is null or x.dept_id = (p_filters ->> 'dept')::uuid)
      and (p_filters ->> 'warehouse' is null or x.warehouse_status = p_filters ->> 'warehouse')
      and (p_filters ->> 'delivery' is null or (p_filters ->> 'delivery' = 'delivered') = (x.delivered_at is not null))
      and (p_filters ->> 'verification' is null or (p_filters ->> 'verification' = 'confirmed') = (x.verified_at is not null))
      and (p_filters ->> 'payment' is null or (p_filters ->> 'payment' = 'confirmed') = (x.paid_at is not null))
      and (p_filters ->> 'sla' is null or x.sla_class = p_filters ->> 'sla')
  ),
  f as (select * from a where a.cancelled_at is null),
  d as (select * from f where f.delivered_at >= p_from and f.delivered_at < p_to),
  open_ as (select * from f where f.b < p_to and f.completed_at is null)
  select 'cancelled', 'orders', a.order_id, a.order_number, null::numeric, a.cancelled_at from a where a.cancelled_at >= p_from and a.cancelled_at < p_to
  union all select 'verification_events', 'confirmed', f.order_id, f.order_number, null, f.verified_at from f where f.verified_at >= p_from and f.verified_at < p_to
  union all select 'payment_events', 'confirmed', f.order_id, f.order_number, null, f.paid_at from f where f.paid_at >= p_from and f.paid_at < p_to
  union all select 'trend_delivery_rate', 'denominator', f.order_id, f.order_number, null, f.b from f where f.b >= p_from and f.b < p_to
  union all select 'trend_delivery_rate', 'numerator', f.order_id, f.order_number, null, f.b from f where f.b >= p_from and f.b < p_to and f.delivered_at is not null
  union all select 'trend_payment_rate', 'denominator', d.order_id, d.order_number, null, d.delivered_at from d
  union all select 'trend_payment_rate', 'numerator', d.order_id, d.order_number, null, d.delivered_at from d where d.paid_at is not null
  union all select 'ops', 'in_warehouse', o.order_id, o.order_number, null, o.wh_received_at from open_ o where o.wh_received_at is not null and o.ready_at is null and o.delivered_at is null
  union all select 'ops', 'ready_for_collection', o.order_id, o.order_number, null, o.ready_at from open_ o where o.ready_at is not null and o.delivered_at is null
  union all select 'ops', 'waiting_collection', o.order_id, o.order_number, null, o.ready_at from open_ o where o.ready_at is not null and o.handover_at is null and o.delivered_at is null
  union all select 'ops', 'delivered_unverified', o.order_id, o.order_number, null, o.delivered_at from open_ o where o.delivered_at is not null and o.verified_at is null
  union all select 'ops', 'delivered_awaiting_payment', o.order_id, o.order_number, null, o.delivered_at from open_ o where o.delivered_at is not null and o.paid_at is null
  union all select 'ops', 'approaching_sla', o.order_id, o.order_number, null, o.b from open_ o where o.sla_class = 'approaching'
  union all select 'ops', 'delayed_dept:' || coalesce(o.dept_code, 'unassigned'), o.order_id, o.order_number, null, coalesce(o.expected_at, o.b) from open_ o
    where (o.expected_at is not null and o.expected_at < clock and o.delivered_at is null) or o.sla_breach;
end $$;

create or replace function app_private.kpi_members_all(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select * from app_private.kpi_members(p_actor, p_from, p_to, p_filters, p_mode)
  union all select * from app_private.kpi_members_ext(p_actor, p_from, p_to, p_filters, p_mode)
$$;

-- segments / drill-down now read the combined set (same signatures as migration 14)
create or replace function public.kpi_segments(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('metric', m.metric, 'segment', m.segment, 'n', m.n, 'measured', m.measured, 'avg_seconds', m.avg_s, 'sum_seconds', m.sum_s) order by m.metric, m.segment), '[]'::jsonb) into r
  from (select k.metric, k.segment, count(distinct k.order_id)::int as n, count(k.value_seconds)::int as measured, avg(k.value_seconds) as avg_s, sum(k.value_seconds) as sum_s
        from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k group by k.metric, k.segment) m;
  return jsonb_build_object('segments', r, 'sla_configured', exists (select 1 from public.sla_settings where active), 'mode', p_mode, 'from', p_from, 'to', p_to);
end $$;

create or replace function public.kpi_drilldown(p_actor uuid, p_metric text, p_segment text, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof',
  p_limit integer default 50, p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_total int; v_rows jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 500 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  with s as (
    select distinct on (k.order_id) k.order_id, k.order_number, k.value_seconds, k.at
    from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k where k.metric = p_metric and k.segment = p_segment order by k.order_id)
  select (select count(*) from s)::int,
         coalesce((select jsonb_agg(jsonb_build_object('order_id', t.order_id, 'order_number', t.order_number, 'value_seconds', t.value_seconds, 'at', t.at) order by t.at nulls last, t.order_number)
                   from (select * from s order by at nulls last, order_number limit p_limit offset p_offset) t), '[]'::jsonb)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

create or replace function app_private.kpi_bucket(ts timestamp, b text) returns date language sql immutable as $$
  select case b when 'day' then ts::date when 'week' then ts::date - extract(dow from ts)::int when 'month' then date_trunc('month', ts)::date end
$$;

-- Time series. p_specs = [{key, metric, segments[], bucket: day|week|month}]. Buckets are Africa/Cairo calendar days, Sunday-start weeks and months;
-- the first/last bucket may be partial: only events inside [from, to) are counted. The axis is zero-filled so "no events" is a visible 0, never a gap.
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
    with m as materialized (select * from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k where k.at >= p_from and k.at < p_to),
         sp as (select * from jsonb_to_recordset(p_specs) as x(key text, metric text, segments text[], bucket text))
    select sp.key, app_private.kpi_bucket(m.at at time zone tz, sp.bucket) as bk, m.segment, count(distinct m.order_id)::int as n
    from sp join m on m.metric = sp.metric and m.segment = any (sp.segments) group by 1, 2, 3) r;
  return jsonb_build_object('axes', v_axes, 'rows', v_rows, 'mode', p_mode);
end $$;

-- Per representative: received, delivered (event), completed (event) and the delivery-completion cohort. Reps with no activity in range are not listed.
create or replace function public.kpi_by_rep(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  select coalesce(jsonb_agg(to_jsonb(t) order by t.received desc, t.name), '[]'::jsonb) into r from (
    select o.sales_representative_id as rep_id, coalesce(sr.name, 'Unassigned') as name,
      count(distinct k.order_id) filter (where k.metric = 'received')::int as received,
      count(distinct k.order_id) filter (where k.metric = 'delivered')::int as delivered,
      count(distinct k.order_id) filter (where k.metric = 'completed')::int as completed,
      count(distinct k.order_id) filter (where k.metric = 'delivery_completion' and k.segment = 'denominator')::int as cohort,
      count(distinct k.order_id) filter (where k.metric = 'delivery_completion' and k.segment = 'numerator')::int as cohort_delivered
    from app_private.kpi_members(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k
    join public.orders o on o.id = k.order_id left join public.sales_representatives sr on sr.id = o.sales_representative_id
    where (k.metric, k.segment) in (('received','orders'),('delivered','orders'),('completed','orders'),('delivery_completion','denominator'),('delivery_completion','numerator'))
    group by o.sales_representative_id, sr.name) t;
  return r;
end $$;

-- Money: only from real records, only for roles that may see amounts. Confirmed = the amount on the latest (non-reversed) payment confirmation of each
-- order in the payment-confirmation numerator; pending = order_amount of delivered orders still awaiting payment. NULL amounts are counted, never summed as 0.
create or replace function public.kpi_money(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if not app_private.can_see_amount(app_private.role_of(p_actor)) then return jsonb_build_object('visible', false, 'currencies', '[]'::jsonb); end if;
  with m as materialized (select distinct k.segment, k.order_id from app_private.kpi_members(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k
                          where k.metric = 'payment_confirmation' and k.segment in ('numerator','pending_payment')),
  pay as (select distinct on (pc.order_id) pc.order_id, pc.action, pc.amount, pc.currency from public.payment_confirmations pc where pc.order_id in (select order_id from m) order by pc.order_id, pc.at desc, pc.id desc),
  rows_ as (
    select 'confirmed' as kind, m.order_id, p.amount, p.currency from m left join pay p on p.order_id = m.order_id and p.action = 'confirmed' where m.segment = 'numerator'
    union all select 'pending', m.order_id, o.order_amount, o.currency from m join public.orders o on o.id = m.order_id where m.segment = 'pending_payment')
  select jsonb_build_object('visible', true, 'currencies', coalesce(jsonb_agg(jsonb_build_object('currency', x.cur, 'confirmed_amount', x.ca, 'confirmed_with_amount', x.cn, 'pending_amount', x.pa, 'pending_with_amount', x.pn) order by x.cur), '[]'::jsonb),
      'confirmed_without_amount', (select count(*) from rows_ where kind = 'confirmed' and amount is null), 'pending_without_amount', (select count(*) from rows_ where kind = 'pending' and amount is null)) into r
  from (select currency as cur, coalesce(sum(amount) filter (where kind = 'confirmed'), 0) as ca, count(*) filter (where kind = 'confirmed' and amount is not null)::int as cn,
               coalesce(sum(amount) filter (where kind = 'pending'), 0) as pa, count(*) filter (where kind = 'pending' and amount is not null)::int as pn
        from rows_ where amount is not null group by currency) x;
  return r;
end $$;

revoke all on function app_private.kpi_members_ext(uuid,timestamptz,timestamptz,jsonb,text), app_private.kpi_members_all(uuid,timestamptz,timestamptz,jsonb,text), app_private.kpi_bucket(timestamp,text) from public, anon, authenticated;
revoke all on function public.kpi_series(uuid,jsonb,timestamptz,timestamptz,jsonb,text), public.kpi_by_rep(uuid,timestamptz,timestamptz,jsonb,text), public.kpi_money(uuid,timestamptz,timestamptz,jsonb,text) from public, anon, authenticated;
grant execute on function app_private.kpi_members_ext(uuid,timestamptz,timestamptz,jsonb,text), app_private.kpi_members_all(uuid,timestamptz,timestamptz,jsonb,text), app_private.kpi_bucket(timestamp,text) to service_role;
grant execute on function public.kpi_series(uuid,jsonb,timestamptz,timestamptz,jsonb,text), public.kpi_by_rep(uuid,timestamptz,timestamptz,jsonb,text), public.kpi_money(uuid,timestamptz,timestamptz,jsonb,text) to service_role;

-- Drill-down for ONE chart bucket: the same set as the number, narrowed to members whose event time lies in [p_at_from, p_at_to).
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
    from app_private.kpi_members_all(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k
    where k.metric = p_metric and k.segment = p_segment and k.at >= p_at_from and k.at < p_at_to order by k.order_id)
  select (select count(*) from s)::int,
         coalesce((select jsonb_agg(jsonb_build_object('order_id', t.order_id, 'order_number', t.order_number, 'value_seconds', t.value_seconds, 'at', t.at) order by t.at nulls last, t.order_number)
                   from (select * from s order by at nulls last, order_number limit p_limit offset p_offset) t), '[]'::jsonb)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;
revoke all on function public.kpi_drilldown_window(uuid,text,text,timestamptz,timestamptz,timestamptz,timestamptz,jsonb,text,integer,integer) from public, anon, authenticated;
grant execute on function public.kpi_drilldown_window(uuid,text,text,timestamptz,timestamptz,timestamptz,timestamptz,jsonb,text,integer,integer) to service_role;
