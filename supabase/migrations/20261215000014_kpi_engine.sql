-- Part 12 / migration 14: shared KPI metric layer (single definition used by cards, charts, tables, drill-downs and exports).
-- Everything is derived from the ORDER EVENT LOG (never from updated_at, never from status columns), per order, with an "as-of" cutoff:
--   mode 'asof'    : state as it was at the end of the range (cutoff = p_to) — a reversal only counts from the moment it was recorded
--   mode 'current' : what is true today about the events in the range
-- app_private.kpi_members returns, for ONE set of filters, every (metric, segment, order) membership; counts, averages, ratios and drill-downs are all
-- aggregates/selections of that one set, so a number can never disagree with the order list behind it. Rows are limited to orders the ACTOR may see
-- (order_visible_for); the functions are service-role only and the server passes the verified session user as the actor.
-- Formal definitions: docs/analysis/03-kpi-dictionary.md and src/lib/kpi/dictionary.ts.

-- latest valid time of an event type for an order as of a cutoff. "valid" = not replaced by an authorised correction, and not undone by a reversal
-- event of the listed types that was RECORDED before the cutoff (a reversal recorded later does not rewrite earlier history). Use 'eff' (effective time)
-- for lifecycle events and 'rec' (server record time) for confirmations.
create or replace function app_private.kpi_event_at(p_order uuid, p_type text, p_use text, p_cutoff timestamptz, p_reversals text[]) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select case p_use when 'rec' then e.recorded_at else e.effective_at end
  from public.order_stage_events e
  where e.order_id = p_order and e.event_type = p_type
    and (case p_use when 'rec' then e.recorded_at else e.effective_at end) < p_cutoff
    and not exists (select 1 from public.order_stage_events c where c.corrects_event_id = e.id)
    and not exists (select 1 from public.order_stage_events r where r.order_id = e.order_id and r.event_type = any (p_reversals) and r.seq > e.seq and r.recorded_at < p_cutoff)
  order by e.seq desc limit 1
$$;

create or replace function app_private.kpi_facts(p_actor uuid, p_cutoff timestamptz default 'infinity')
returns table (order_id uuid, order_number text, rep_id uuid, dept_id uuid, received_at timestamptz, created_at timestamptz, expected_at timestamptz,
  registered_at timestamptz, wh_received_at timestamptz, prep_start_at timestamptz, prep_done_at timestamptz, ready_at timestamptz, handover_at timestamptz,
  delivered_at timestamptz, verified_at timestamptz, paid_at timestamptz, cancelled_at timestamptz, completed_at timestamptz,
  warehouse_status text, delivery_status text, verification_status text, payment_status text, sla_class text, sla_breach boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select s.*,
    (case when s.delivered_at is not null and s.verified_at is not null and s.paid_at is not null then greatest(s.delivered_at, s.verified_at, s.paid_at) end),
    (case when s.ready_at is not null then 'Ready for Collection' when s.prep_start_at is not null then 'Preparing' when s.wh_received_at is not null then 'Pending Preparation' end),
    (case when s.delivered_at is not null then 'Delivered' else 'Not Delivered' end),
    (case when s.verified_at is not null then 'Confirmed' else 'Pending Confirmation' end),
    (case when s.paid_at is not null then 'Confirmed' else 'Pending' end),
    (select case when bool_or(i.is_open and i.sla_class = 'breached') then 'breached' when bool_or(i.is_open and i.sla_class = 'approaching') then 'approaching'
                 when bool_or(i.is_open and i.sla_class = 'within') then 'within' when bool_or(not i.is_open and i.sla_class = 'completed_outside') then 'completed_outside'
                 when bool_or(not i.is_open and i.sla_class = 'completed_within') then 'completed_within' else 'unavailable' end
       from app_private.sla_intervals i where i.order_id = s.order_id),
    exists (select 1 from public.order_stage_snapshots n where n.order_id = s.order_id and n.outcome in ('open','completed')
              and n.stage in ('registration','preparation_start','preparation_completion','ready_to_delivery','delivery_to_verification','delivery_to_payment')
              and n.target_seconds is not null and n.entered_at < p_cutoff and (n.exited_at is null or n.exited_at >= p_cutoff)
              and app_private.sla_elapsed(n.calendar_id, n.calendar_mode, n.entered_at, least(p_cutoff, now())) > n.target_seconds)
  from (
    select o.id as order_id, o.order_number, o.sales_representative_id as rep_id, o.responsible_department_id as dept_id, o.order_received_at as received_at, o.created_at, o.expected_collection_at as expected_at,
      app_private.kpi_event_at(o.id, 'order_registered', 'eff', p_cutoff, '{}') as registered_at,
      app_private.kpi_event_at(o.id, 'warehouse_received', 'eff', p_cutoff, '{}') as wh_received_at,
      app_private.kpi_event_at(o.id, 'preparation_started', 'eff', p_cutoff, '{}') as prep_start_at,
      app_private.kpi_event_at(o.id, 'preparation_completed', 'eff', p_cutoff, '{}') as prep_done_at,
      app_private.kpi_event_at(o.id, 'ready_for_collection', 'eff', p_cutoff, '{}') as ready_at,
      app_private.kpi_event_at(o.id, 'customer_handover', 'eff', p_cutoff, array['delivery_reversed']) as handover_at,
      app_private.kpi_event_at(o.id, 'delivery_recorded', 'eff', p_cutoff, array['delivery_reversed']) as delivered_at,
      app_private.kpi_event_at(o.id, 'delivery_verified', 'rec', p_cutoff, array['delivery_verification_reversed','delivery_reversed']) as verified_at,
      app_private.kpi_event_at(o.id, 'payment_confirmed', 'rec', p_cutoff, array['payment_reversed','delivery_reversed']) as paid_at,
      app_private.kpi_event_at(o.id, 'order_cancelled', 'eff', p_cutoff, array['order_uncancelled']) as cancelled_at
    from public.orders o where o.archived_at is null and o.created_at < p_cutoff and app_private.order_visible_for(p_actor, o)
  ) s
$$;

create or replace function app_private.kpi_members(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
  clock timestamptz := case when p_mode = 'current' then now() else p_to end;
  basis text := coalesce(p_filters ->> 'basis', 'received_at');
  inc_cancelled boolean := coalesce((p_filters ->> 'include_cancelled')::boolean, false);
begin
  if p_mode not in ('asof','current') then raise exception 'validation: mode must be asof or current' using errcode = 'SO004'; end if;
  if p_from is null or p_to is null or p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  if basis not in ('received_at','created_at') then raise exception 'validation: basis must be received_at or created_at' using errcode = 'SO004'; end if;
  return query
  with f as (
    select x.*, case when basis = 'created_at' then x.created_at else x.received_at end as b
    from app_private.kpi_facts(p_actor, c) x
    where (inc_cancelled or x.cancelled_at is null)
      and (p_filters ->> 'rep' is null or x.rep_id = (p_filters ->> 'rep')::uuid)
      and (p_filters ->> 'dept' is null or x.dept_id = (p_filters ->> 'dept')::uuid)
      and (p_filters ->> 'warehouse' is null or x.warehouse_status = p_filters ->> 'warehouse')
      and (p_filters ->> 'delivery' is null or (p_filters ->> 'delivery' = 'delivered') = (x.delivered_at is not null))
      and (p_filters ->> 'verification' is null or (p_filters ->> 'verification' = 'confirmed') = (x.verified_at is not null))
      and (p_filters ->> 'payment' is null or (p_filters ->> 'payment' = 'confirmed') = (x.paid_at is not null))
      and (p_filters ->> 'sla' is null or x.sla_class = p_filters ->> 'sla')
  ),
  d as (select * from f where f.delivered_at >= p_from and f.delivered_at < p_to),                       -- deliveries in range (throughput population)
  late_sla as (select distinct i.order_id as oid from app_private.sla_intervals i where i.sla_class = 'completed_outside' and i.exited_at >= p_from and i.exited_at < p_to)
  select 'received', 'orders', f.order_id, f.order_number, null::numeric, f.b from f where f.b >= p_from and f.b < p_to
  union all select 'received', 'cancelled', f.order_id, f.order_number, null, f.b from f where inc_cancelled and f.cancelled_at is not null and f.b >= p_from and f.b < p_to
  union all select 'delivered', 'orders', d.order_id, d.order_number, null, d.delivered_at from d
  union all select 'pending', 'orders', f.order_id, f.order_number, null, f.b from f where f.b < p_to and f.completed_at is null and f.cancelled_at is null
  union all select 'delivery_completion', 'denominator', f.order_id, f.order_number, null, f.b from f where f.b >= p_from and f.b < p_to
  union all select 'delivery_completion', 'numerator', f.order_id, f.order_number, null, f.delivered_at from f where f.b >= p_from and f.b < p_to and f.delivered_at is not null
  union all select 'delivery_completion', 'not_delivered', f.order_id, f.order_number, null, f.b from f where f.b >= p_from and f.b < p_to and f.delivered_at is null
  union all select 'delivery_confirmation', 'denominator', d.order_id, d.order_number, null, d.delivered_at from d
  union all select 'delivery_confirmation', 'numerator', d.order_id, d.order_number, null, d.verified_at from d where d.verified_at is not null
  union all select 'delivery_confirmation', 'pending_confirmation', d.order_id, d.order_number, null, d.delivered_at from d where d.verified_at is null
  union all select 'payment_confirmation', 'denominator', d.order_id, d.order_number, null, d.delivered_at from d
  union all select 'payment_confirmation', 'numerator', d.order_id, d.order_number, null, d.paid_at from d where d.paid_at is not null
  union all select 'payment_confirmation', 'pending_payment', d.order_id, d.order_number, null, d.delivered_at from d where d.paid_at is null
  union all select 'completed', 'orders', f.order_id, f.order_number, null, f.completed_at from f where f.completed_at >= p_from and f.completed_at < p_to
  union all select 'on_time_delivery', 'denominator', d.order_id, d.order_number, null, d.delivered_at from d where d.expected_at is not null
  union all select 'on_time_delivery', 'numerator', d.order_id, d.order_number, extract(epoch from d.expected_at - d.delivered_at), d.delivered_at from d where d.expected_at is not null and d.delivered_at <= d.expected_at
  union all select 'on_time_delivery', 'late', d.order_id, d.order_number, extract(epoch from d.delivered_at - d.expected_at), d.delivered_at from d where d.expected_at is not null and d.delivered_at > d.expected_at
  union all select 'on_time_delivery', 'excluded_no_deadline', d.order_id, d.order_number, null, d.delivered_at from d where d.expected_at is null
  -- durations: only valid pairs (both events present, end not before start) are averaged; invalid and missing pairs are listed, never averaged
  union all select 'avg_preparation', case when f.prep_start_at is null then 'missing' when f.ready_at < f.prep_start_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.ready_at >= f.prep_start_at then extract(epoch from f.ready_at - f.prep_start_at) end, f.ready_at from f where f.ready_at >= p_from and f.ready_at < p_to
  union all select 'avg_delivery', case when f.ready_at is null then 'missing' when f.delivered_at < f.ready_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.delivered_at >= f.ready_at then extract(epoch from f.delivered_at - f.ready_at) end, f.delivered_at from d f
  union all select 'avg_verification', case when f.delivered_at is null then 'missing' when f.verified_at < f.delivered_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.verified_at >= f.delivered_at then extract(epoch from f.verified_at - f.delivered_at) end, f.verified_at from f where f.verified_at >= p_from and f.verified_at < p_to
  union all select 'avg_payment', case when f.delivered_at is null then 'missing' when f.paid_at < f.delivered_at then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.paid_at >= f.delivered_at then extract(epoch from f.paid_at - f.delivered_at) end, f.paid_at from f where f.paid_at >= p_from and f.paid_at < p_to
  union all select 'avg_cycle', case when f.completed_at < f.b then 'invalid_pairs' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.completed_at >= f.b then extract(epoch from f.completed_at - f.b) end, f.completed_at from f where f.completed_at >= p_from and f.completed_at < p_to
  -- processing = preparation start -> ready; waiting = receipt -> start, ready -> delivered, delivered -> completion (verification and payment overlap, never summed)  [OD-10 default]
  union all select 'avg_processing', case when f.wh_received_at is null or f.prep_start_at is null or f.ready_at is null or f.ready_at < f.prep_start_at or f.prep_start_at < f.wh_received_at or f.delivered_at < f.ready_at
      then 'insufficient_evidence' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.wh_received_at is not null and f.prep_start_at is not null and f.ready_at is not null and f.ready_at >= f.prep_start_at and f.prep_start_at >= f.wh_received_at and f.delivered_at >= f.ready_at
      then extract(epoch from f.ready_at - f.prep_start_at) end, f.completed_at from f where f.completed_at >= p_from and f.completed_at < p_to
  union all select 'avg_waiting', case when f.wh_received_at is null or f.prep_start_at is null or f.ready_at is null or f.ready_at < f.prep_start_at or f.prep_start_at < f.wh_received_at or f.delivered_at < f.ready_at
      then 'insufficient_evidence' else 'valid_pairs' end, f.order_id, f.order_number,
    case when f.wh_received_at is not null and f.prep_start_at is not null and f.ready_at is not null and f.ready_at >= f.prep_start_at and f.prep_start_at >= f.wh_received_at and f.delivered_at >= f.ready_at
      then extract(epoch from (f.prep_start_at - f.wh_received_at) + (f.delivered_at - f.ready_at) + (f.completed_at - f.delivered_at)) end, f.completed_at from f where f.completed_at >= p_from and f.completed_at < p_to
  -- delayed: still incomplete at the cutoff AND (expected collection date passed with nothing delivered OR an open SLA stage is over its target)
  union all select 'delayed', 'orders', f.order_id, f.order_number, null, coalesce(f.expected_at, f.b) from f
    where f.b < p_to and f.completed_at is null and f.cancelled_at is null and ((f.expected_at is not null and f.expected_at < clock and f.delivered_at is null) or f.sla_breach)
  union all select 'delayed', 'past_deadline', f.order_id, f.order_number, extract(epoch from clock - f.expected_at), f.expected_at from f
    where f.b < p_to and f.completed_at is null and f.cancelled_at is null and f.expected_at is not null and f.expected_at < clock and f.delivered_at is null
  union all select 'delayed', 'sla_breach', f.order_id, f.order_number, null, f.b from f where f.b < p_to and f.completed_at is null and f.cancelled_at is null and f.sla_breach
  -- completed late (history): delivered after the expected collection date, or a stage that ended in range outside its SLA
  union all select 'completed_late', 'orders', f.order_id, f.order_number, null, f.delivered_at from f
    where (f.delivered_at >= p_from and f.delivered_at < p_to and f.expected_at is not null and f.delivered_at > f.expected_at) or f.order_id in (select ls.oid from late_sla ls)
  union all select 'completed_late', 'late_deadline', d.order_id, d.order_number, extract(epoch from d.delivered_at - d.expected_at), d.delivered_at from d where d.expected_at is not null and d.delivered_at > d.expected_at
  union all select 'completed_late', 'late_sla', f.order_id, f.order_number, null, f.delivered_at from f where f.order_id in (select ls.oid from late_sla ls);
end $$;

-- aggregate view of the sets: one row per (metric, segment)
create or replace function public.kpi_segments(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('metric', m.metric, 'segment', m.segment, 'n', m.n, 'measured', m.measured, 'avg_seconds', m.avg_s, 'sum_seconds', m.sum_s) order by m.metric, m.segment), '[]'::jsonb) into r
  from (select k.metric, k.segment, count(distinct k.order_id)::int as n, count(k.value_seconds)::int as measured, avg(k.value_seconds) as avg_s, sum(k.value_seconds) as sum_s
        from app_private.kpi_members(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k group by k.metric, k.segment) m;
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
    from app_private.kpi_members(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode) k where k.metric = p_metric and k.segment = p_segment order by k.order_id)
  select (select count(*) from s)::int,
         coalesce((select jsonb_agg(jsonb_build_object('order_id', t.order_id, 'order_number', t.order_number, 'value_seconds', t.value_seconds, 'at', t.at) order by t.at nulls last, t.order_number)
                   from (select * from s order by at nulls last, order_number limit p_limit offset p_offset) t), '[]'::jsonb)
  into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end $$;

revoke all on function app_private.kpi_event_at(uuid,text,text,timestamptz,text[]), app_private.kpi_facts(uuid,timestamptz), app_private.kpi_members(uuid,timestamptz,timestamptz,jsonb,text) from public, anon, authenticated;
revoke all on function public.kpi_segments(uuid,timestamptz,timestamptz,jsonb,text), public.kpi_drilldown(uuid,text,text,timestamptz,timestamptz,jsonb,text,integer,integer) from public, anon, authenticated;
grant execute on function app_private.kpi_event_at(uuid,text,text,timestamptz,text[]), app_private.kpi_facts(uuid,timestamptz), app_private.kpi_members(uuid,timestamptz,timestamptz,jsonb,text) to service_role;
grant execute on function public.kpi_segments(uuid,timestamptz,timestamptz,jsonb,text), public.kpi_drilldown(uuid,text,text,timestamptz,timestamptz,jsonb,text,integer,integer) to service_role;
