-- Part 22 / migration 23: performance. kpi_facts looked up nine milestones per order with nine correlated sub-queries (about 0.2 ms per order, repeated by every metric family:
-- 15 s for one page-5 call at 5,000 orders). It now reads the event log once, set-based, with identical results.
-- Row scope: the actor's role is resolved ONCE per call; administrator and Sales Operations see every order (exactly what order_visible_for returns for them), other roles still call it per row.
-- Rule reproduced exactly (see kpi_event_at in migration 14): for an event type take the LATEST event (by seq) that
--   (a) happened before the cutoff (effective_at; recorded_at for verification and payment),
--   (b) has not been superseded by a correction, and
--   (c) is not followed by a reversal event recorded before the cutoff (the reversal types depend on the milestone).
-- Because any earlier event has a smaller seq, (c) is equivalent to "the latest valid event has seq greater than the newest such reversal".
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
    with vis as materialized (
      select o.id, o.order_number, o.sales_representative_id, o.responsible_department_id, o.order_received_at, o.created_at, o.expected_collection_at
      from public.orders o where o.archived_at is null and o.created_at < p_cutoff
        and ((select app_private.role_of(p_actor)) in ('administrator', 'sales_operations')
          or ((select app_private.role_of(p_actor)) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = p_actor))
          or ((select app_private.role_of(p_actor)) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible_for(p_actor, o)))),
    latest as (
      select distinct on (e.order_id, e.event_type) e.order_id, e.event_type, e.seq,
             case when e.event_type in ('delivery_verified', 'payment_confirmed') then e.recorded_at else e.effective_at end as at
      from public.order_stage_events e join vis v on v.id = e.order_id
      where e.event_type in ('order_registered','warehouse_received','preparation_started','preparation_completed','ready_for_collection','customer_handover','delivery_recorded','delivery_verified','payment_confirmed','order_cancelled')
        and (case when e.event_type in ('delivery_verified', 'payment_confirmed') then e.recorded_at else e.effective_at end) < p_cutoff
        and not exists (select 1 from public.order_stage_events c where c.corrects_event_id = e.id)
      order by e.order_id, e.event_type, e.seq desc),
    rev as (
      select r.order_id, max(r.seq) filter (where r.event_type = 'delivery_reversed') as dr, max(r.seq) filter (where r.event_type = 'delivery_verification_reversed') as vr,
             max(r.seq) filter (where r.event_type = 'payment_reversed') as pr, max(r.seq) filter (where r.event_type = 'order_uncancelled') as uc
      from public.order_stage_events r join vis v on v.id = r.order_id
      where r.event_type in ('delivery_reversed','delivery_verification_reversed','payment_reversed','order_uncancelled') and r.recorded_at < p_cutoff group by r.order_id),
    piv as (
      select l.order_id,
        max(l.at) filter (where l.event_type = 'order_registered') as registered_at, max(l.at) filter (where l.event_type = 'warehouse_received') as wh_received_at,
        max(l.at) filter (where l.event_type = 'preparation_started') as prep_start_at, max(l.at) filter (where l.event_type = 'preparation_completed') as prep_done_at,
        max(l.at) filter (where l.event_type = 'ready_for_collection') as ready_at,
        max(l.at) filter (where l.event_type = 'customer_handover' and l.seq > coalesce(r.dr, 0)) as handover_at,
        max(l.at) filter (where l.event_type = 'delivery_recorded' and l.seq > coalesce(r.dr, 0)) as delivered_at,
        max(l.at) filter (where l.event_type = 'delivery_verified' and l.seq > greatest(coalesce(r.vr, 0), coalesce(r.dr, 0))) as verified_at,
        max(l.at) filter (where l.event_type = 'payment_confirmed' and l.seq > greatest(coalesce(r.pr, 0), coalesce(r.dr, 0))) as paid_at,
        max(l.at) filter (where l.event_type = 'order_cancelled' and l.seq > coalesce(r.uc, 0)) as cancelled_at
      from latest l left join rev r on r.order_id = l.order_id group by l.order_id)
    select v.id as order_id, v.order_number, v.sales_representative_id as rep_id, v.responsible_department_id as dept_id, v.order_received_at as received_at, v.created_at, v.expected_collection_at as expected_at,
      p.registered_at, p.wh_received_at, p.prep_start_at, p.prep_done_at, p.ready_at, p.handover_at, p.delivered_at, p.verified_at, p.paid_at, p.cancelled_at
    from vis v left join piv p on p.order_id = v.id
  ) s
$$;
