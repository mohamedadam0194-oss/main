-- Part 19 / migration 21: complete history, state reconstruction, activity log and report-order listings. Service-role only; every function takes the verified session user as actor and
-- sees only orders that user may see (order_visible_for). Masks follow the API views: event old/new values are hidden from the warehouse role; activity logs are administrator-only.
-- RECONSTRUCTION (OD-76): the event log is append-only, so any past state can be rebuilt. Two bases:
--   'recorded'  the state AS IT WAS KNOWN at T: only events recorded before T, and only corrections recorded before T apply (a correction made later does not rewrite what was known then);
--   'corrected' what happened before T as we understand it TODAY: events effective before T, with every correction applied.
-- Reversals apply only when they happened before T in the basis' own sense (recorded before T / effective before T).

create or replace function app_private.hist_at(p_order uuid, p_type text, p_as_of timestamptz, p_basis text, p_reversals text[]) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select e.effective_at from public.order_stage_events e
  where e.order_id = p_order and e.event_type = p_type
    and case p_basis when 'recorded' then e.recorded_at < p_as_of and e.effective_at < p_as_of and not exists (select 1 from public.order_stage_events c where c.corrects_event_id = e.id and c.recorded_at < p_as_of)
                     else e.effective_at < p_as_of and not exists (select 1 from public.order_stage_events c where c.corrects_event_id = e.id) end
    and not exists (select 1 from public.order_stage_events r where r.order_id = e.order_id and r.event_type = any (p_reversals) and r.seq > e.seq and case p_basis when 'recorded' then r.recorded_at < p_as_of else r.effective_at < p_as_of end)
  order by e.seq desc limit 1
$$;

create or replace function app_private.history_state(p_actor uuid, p_as_of timestamptz, p_basis text)
returns table (order_id uuid, order_number text, customer_name text, rep_id uuid, rep_name text, dept_code text, current_status text, registered_at timestamptz, wh_received_at timestamptz, prep_start_at timestamptz, ready_at timestamptz,
  delivered_at timestamptz, verified_at timestamptz, paid_at timestamptz, cancelled_at timestamptz, status_at text, verification_at text, payment_at text, created_at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if p_basis not in ('recorded', 'corrected') then raise exception 'validation: basis must be recorded or corrected' using errcode = 'SO004'; end if;
  return query
  select s.order_id, s.order_number, s.customer_name, s.rep_id, s.rep_name, s.dept_code, s.current_status, s.registered_at, s.wh_received_at, s.prep_start_at, s.ready_at, s.delivered_at, s.verified_at, s.paid_at, s.cancelled_at,
    case when s.cancelled_at is not null then 'Cancelled' when s.delivered_at is not null and s.verified_at is not null and s.paid_at is not null then 'Completed' when s.delivered_at is not null then 'Delivered'
         when s.ready_at is not null then 'Ready for Collection' when s.prep_start_at is not null then 'Preparing' when s.wh_received_at is not null then 'Pending Preparation' when s.registered_at is not null then 'Registered' else 'New' end,
    case when s.delivered_at is not null and s.verified_at is not null then 'Confirmed' else 'Pending Confirmation' end, case when s.delivered_at is not null and s.paid_at is not null then 'Confirmed' else 'Pending' end, s.created_at
  from (select o.id as order_id, o.order_number, o.customer_name, o.sales_representative_id as rep_id, sr.name as rep_name,
      (select dp.code from public.departments dp where dp.id = (select e.department_id from public.order_stage_events e where e.order_id = o.id and e.department_id is not null
          and case p_basis when 'recorded' then e.recorded_at < p_as_of and e.effective_at < p_as_of else e.effective_at < p_as_of end order by e.effective_at desc, e.seq desc limit 1)) as dept_code, o.order_status as current_status,
      app_private.hist_at(o.id, 'order_registered', p_as_of, p_basis, '{}') as registered_at, app_private.hist_at(o.id, 'warehouse_received', p_as_of, p_basis, '{}') as wh_received_at, app_private.hist_at(o.id, 'preparation_started', p_as_of, p_basis, '{}') as prep_start_at,
      app_private.hist_at(o.id, 'ready_for_collection', p_as_of, p_basis, '{}') as ready_at, app_private.hist_at(o.id, 'delivery_recorded', p_as_of, p_basis, array['delivery_reversed']) as delivered_at,
      app_private.hist_at(o.id, 'delivery_verified', p_as_of, p_basis, array['delivery_verification_reversed', 'delivery_reversed']) as verified_at, app_private.hist_at(o.id, 'payment_confirmed', p_as_of, p_basis, array['payment_reversed', 'delivery_reversed']) as paid_at,
      app_private.hist_at(o.id, 'order_cancelled', p_as_of, p_basis, array['order_uncancelled']) as cancelled_at, o.created_at
    from public.orders o left join public.sales_representatives sr on sr.id = o.sales_representative_id
    where o.created_at < p_as_of and app_private.order_visible_for(p_actor, o)) s;
end $$;


create or replace function public.history_snapshot(p_actor uuid, p_as_of timestamptz, p_basis text default 'recorded', p_filters jsonb default '{}'::jsonb, p_limit int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb; v_total int; f jsonb := coalesce(p_filters, '{}'::jsonb);
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 50000 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  with s as materialized (select * from app_private.history_state(p_actor, p_as_of, p_basis) x
    where (f ->> 'order' is null or x.order_number ilike '%' || (f ->> 'order') || '%') and (f ->> 'customer' is null or x.customer_name ilike '%' || (f ->> 'customer') || '%')
      and (f ->> 'rep' is null or x.rep_id = (f ->> 'rep')::uuid) and (f ->> 'dept' is null or x.dept_code = f ->> 'dept') and (f ->> 'status' is null or x.status_at = f ->> 'status')
      and (f ->> 'verification' is null or x.verification_at = f ->> 'verification') and (f ->> 'payment' is null or x.payment_at = f ->> 'payment')),
  pg as (select * from s order by s.created_at desc, s.order_number limit p_limit offset p_offset)
  select (select count(*) from s)::int, coalesce(jsonb_agg(to_jsonb(pg) order by pg.created_at desc, pg.order_number), '[]'::jsonb) into v_total, r from pg;
  return jsonb_build_object('total', v_total, 'rows', r, 'as_of', p_as_of, 'basis', p_basis);
end $$;

-- Orders whose reconstructed state differs between two moments (e.g. before and after a reversal).
create or replace function public.history_diff(p_actor uuid, p_t1 timestamptz, p_t2 timestamptz, p_basis text default 'recorded', p_filters jsonb default '{}'::jsonb, p_limit int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb; v_total int; f jsonb := coalesce(p_filters, '{}'::jsonb);
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 50000 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  if p_t2 <= p_t1 then raise exception 'validation: the second moment must be after the first' using errcode = 'SO004'; end if;
  with a as materialized (select * from app_private.history_state(p_actor, p_t1, p_basis)), b as materialized (select * from app_private.history_state(p_actor, p_t2, p_basis)),
  d as (select b.order_id, b.order_number, b.customer_name, b.rep_name, a.status_at as status_before, b.status_at as status_after, a.verification_at as verification_before, b.verification_at as verification_after,
               a.payment_at as payment_before, b.payment_at as payment_after, b.created_at from b left join a on a.order_id = b.order_id
        where (a.order_id is null or a.status_at is distinct from b.status_at or a.verification_at is distinct from b.verification_at or a.payment_at is distinct from b.payment_at)
          and (f ->> 'order' is null or b.order_number ilike '%' || (f ->> 'order') || '%') and (f ->> 'customer' is null or b.customer_name ilike '%' || (f ->> 'customer') || '%') and (f ->> 'rep' is null or b.rep_id = (f ->> 'rep')::uuid)),
  pg as (select * from d order by d.created_at desc, d.order_number limit p_limit offset p_offset)
  select (select count(*) from d)::int, coalesce(jsonb_agg(to_jsonb(pg) order by pg.created_at desc, pg.order_number), '[]'::jsonb) into v_total, r from pg;
  return jsonb_build_object('total', v_total, 'rows', r);
end $$;

-- The event feed: every status change, confirmation, reversal, cancellation and correction, with who and when. Filters: from/to (effective time), order, customer, rep, dept (department on the event), status/payment/verification (CURRENT state of the order), user (id or name), kind.
create or replace function public.history_events(p_actor uuid, p_filters jsonb default '{}'::jsonb, p_limit int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb; v_total int; f jsonb := coalesce(p_filters, '{}'::jsonb); v_role text; v_kind text[];
begin
  v_role := app_private.role_of(p_actor); if v_role is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 50000 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  v_kind := case when f ->> 'kind' is null or f ->> 'kind' = '' then null else case f ->> 'kind' when 'status' then array['order_submitted','order_created','order_registered','warehouse_received','preparation_started','preparation_completed','ready_for_collection','customer_handover','delivery_recorded','delivery_reversed','order_completed','order_reopened','order_cancelled','order_uncancelled']
    when 'verification' then array['delivery_verified','delivery_verification_reversed'] when 'payment' then array['payment_confirmed','payment_reversed'] when 'corrections' then array['correction_applied']
    when 'assignments' then array['rep_reassigned','department_reassigned'] when 'cancellations' then array['order_cancelled','order_uncancelled'] else array[f ->> 'kind'] end end;
  with e as materialized (
    select ev.id, ev.seq, ev.order_id, o.order_number, o.customer_name, ev.event_type, ev.effective_at, ev.recorded_at, ev.actor_id, p.full_name as actor_name, ev.actor_role, dp.code as dept_code, dp.name as dept_name, ev.reason, ev.corrects_event_id,
           case when v_role <> 'warehouse' then ev.previous_values end as previous_values, case when v_role <> 'warehouse' then ev.new_values end as new_values,
           o.order_status as current_status, o.payment_status as current_payment, o.delivery_confirmation_status as current_verification, sr.name as rep_name
    from public.order_stage_events ev join public.orders o on o.id = ev.order_id left join public.profiles p on p.id = ev.actor_id left join public.departments dp on dp.id = ev.department_id left join public.sales_representatives sr on sr.id = o.sales_representative_id
    where app_private.order_visible_for(p_actor, o)
      and (f ->> 'from' is null or ev.effective_at >= (f ->> 'from')::timestamptz) and (f ->> 'to' is null or ev.effective_at < (f ->> 'to')::timestamptz)
      and (f ->> 'order' is null or o.order_number ilike '%' || (f ->> 'order') || '%') and (f ->> 'customer' is null or o.customer_name ilike '%' || (f ->> 'customer') || '%')
      and (f ->> 'rep' is null or o.sales_representative_id = (f ->> 'rep')::uuid) and (f ->> 'dept' is null or dp.code = f ->> 'dept') and (f ->> 'status' is null or o.order_status = f ->> 'status')
      and (f ->> 'payment' is null or o.payment_status = f ->> 'payment') and (f ->> 'verification' is null or o.delivery_confirmation_status = f ->> 'verification')
      and (f ->> 'user' is null or ev.actor_id::text = f ->> 'user' or p.full_name ilike '%' || (f ->> 'user') || '%') and (v_kind is null or ev.event_type = any (v_kind))),
  pg as (select * from e order by e.effective_at desc, e.seq desc limit p_limit offset p_offset)
  select (select count(*) from e)::int, coalesce(jsonb_agg(to_jsonb(pg) order by pg.effective_at desc, pg.seq desc), '[]'::jsonb) into v_total, r from pg;
  return jsonb_build_object('total', v_total, 'rows', r);
end $$;

-- User activity (exports, imports, administration): administrator only. Others get visible = false and nothing else.
create or replace function public.history_activity(p_actor uuid, p_filters jsonb default '{}'::jsonb, p_limit int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb; v_total int; f jsonb := coalesce(p_filters, '{}'::jsonb);
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if app_private.role_of(p_actor) <> 'administrator' then return jsonb_build_object('visible', false, 'total', 0, 'rows', '[]'::jsonb); end if;
  if p_limit < 1 or p_limit > 50000 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  with a as materialized (select l.id, l.at, l.actor_id, p.full_name as actor_name, l.action, l.entity, l.entity_id, l.detail from public.activity_logs l left join public.profiles p on p.id = l.actor_id
    where (f ->> 'from' is null or l.at >= (f ->> 'from')::timestamptz) and (f ->> 'to' is null or l.at < (f ->> 'to')::timestamptz) and (f ->> 'user' is null or l.actor_id::text = f ->> 'user' or p.full_name ilike '%' || (f ->> 'user') || '%')
      and (f ->> 'action' is null or l.action = f ->> 'action')),
  pg as (select * from a order by a.at desc, a.id limit p_limit offset p_offset)
  select (select count(*) from a)::int, coalesce(jsonb_agg(to_jsonb(pg) order by pg.at desc, pg.id), '[]'::jsonb) into v_total, r from pg;
  return jsonb_build_object('visible', true, 'total', v_total, 'rows', r);
end $$;

-- Contributing orders behind report sections: specs = [{section, metric, segment}]. One row per (section, order), authorised and money-gated exactly like the figures (kpi_members_for).
create or replace function public.kpi_export_orders(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text, p_specs jsonb, p_max int default 50000) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r jsonb; v_total int;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if jsonb_typeof(p_specs) <> 'array' or jsonb_array_length(p_specs) not between 1 and 60 then raise exception 'validation: specs must be a non-empty array (max 60)' using errcode = 'SO004'; end if;
  with m as materialized (select * from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, (select array_agg(distinct x ->> 'metric') from jsonb_array_elements(p_specs) x))),
       sp as (select * from jsonb_to_recordset(p_specs) as x(section text, metric text, segment text)),
       d as (select distinct on (sp.section, m.order_id) sp.section, m.order_id, m.order_number, m.value_seconds, m.at from sp join m on m.metric = sp.metric and m.segment = sp.segment order by sp.section, m.order_id),
       pg as (select * from d order by d.section, d.at nulls last, d.order_number limit p_max)
  select (select count(*) from d)::int, coalesce(jsonb_agg(to_jsonb(pg) order by pg.section, pg.at nulls last, pg.order_number), '[]'::jsonb) into v_total, r from pg;
  return jsonb_build_object('total', v_total, 'truncated', v_total > p_max, 'rows', r);
end $$;

revoke all on function app_private.hist_at(uuid,text,timestamptz,text,text[]), app_private.history_state(uuid,timestamptz,text) from public, anon, authenticated;
revoke all on function public.history_snapshot(uuid,timestamptz,text,jsonb,int,int), public.history_diff(uuid,timestamptz,timestamptz,text,jsonb,int,int), public.history_events(uuid,jsonb,int,int), public.history_activity(uuid,jsonb,int,int),
  public.kpi_export_orders(uuid,timestamptz,timestamptz,jsonb,text,jsonb,int) from public, anon, authenticated;
grant execute on function app_private.hist_at(uuid,text,timestamptz,text,text[]), app_private.history_state(uuid,timestamptz,text) to service_role;
grant execute on function public.history_snapshot(uuid,timestamptz,text,jsonb,int,int), public.history_diff(uuid,timestamptz,timestamptz,text,jsonb,int,int), public.history_events(uuid,jsonb,int,int), public.history_activity(uuid,jsonb,int,int),
  public.kpi_export_orders(uuid,timestamptz,timestamptz,jsonb,text,jsonb,int) to service_role;
