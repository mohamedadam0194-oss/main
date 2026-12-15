-- Part 07 / migration 9: pending-order queues as filtered views over the same orders (no copies, no stored duplicates).
-- Queues: New, Pending Warehouse Preparation, Preparing, Ready for Collection, Delayed, Pending Delivery Confirmation, Pending Payment Confirmation.
-- An order can be in several queues (Delivered with both checks open; any open order can also be delayed). total_unique counts each order once.
-- Time rules are elapsed calendar time for now; SLA targets / business-hours calendars arrive with Part 09 (defaults OD-21: approaching = within 24h of expected
-- collection, long wait = more than 48h in the current stage).
-- Row scope and masking reuse app_private.order_visible (role + auth.uid()).

-- Owner-executed copies of the Part 02 event/milestone views. The public originals are security_invoker (a belt-and-braces default for anyone who ever grants
-- SELECT on them), which makes them unusable from the owner-executed *_api views for API roles that have no table access. tests/db/queues.test.ts asserts
-- the copies return exactly the same rows as the originals, so the logic cannot silently drift.
create view app_private.valid_events as
select e.*
from public.order_stage_events e
where not exists (select 1 from public.order_stage_events c where c.corrects_event_id = e.id)
  and not (e.event_type = 'delivery_verified' and exists (
        select 1 from public.order_stage_events r where r.order_id = e.order_id and r.seq > e.seq
          and r.event_type in ('delivery_verification_reversed','delivery_reversed')))
  and not (e.event_type = 'payment_confirmed' and exists (
        select 1 from public.order_stage_events r where r.order_id = e.order_id and r.seq > e.seq
          and r.event_type in ('payment_reversed','delivery_reversed')))
  and not (e.event_type in ('delivery_recorded','customer_handover') and exists (
        select 1 from public.order_stage_events r where r.order_id = e.order_id and r.seq > e.seq
          and r.event_type = 'delivery_reversed'));

create view app_private.order_milestones as
select o.id as order_id,
  max(e.effective_at) filter (where e.event_type = 'order_registered')      as registered_at,
  max(e.effective_at) filter (where e.event_type = 'warehouse_received')    as warehouse_received_at,
  max(e.effective_at) filter (where e.event_type = 'preparation_started')   as preparation_started_at,
  max(e.effective_at) filter (where e.event_type = 'preparation_completed') as preparation_completed_at,
  max(e.effective_at) filter (where e.event_type = 'ready_for_collection')  as ready_at,
  max(e.effective_at) filter (where e.event_type = 'customer_handover')     as handover_at,
  max(e.effective_at) filter (where e.event_type = 'delivery_recorded')     as delivered_at,
  max(e.recorded_at)  filter (where e.event_type = 'delivery_verified')     as verified_at,
  max(e.recorded_at)  filter (where e.event_type = 'payment_confirmed')     as payment_confirmed_at,
  min(e.effective_at) filter (where e.event_type = 'order_completed')       as first_completed_at,
  max(e.effective_at) filter (where e.event_type = 'order_completed')       as latest_completed_at
from public.orders o
left join app_private.valid_events e on e.order_id = o.id
group by o.id;
revoke all on app_private.valid_events, app_private.order_milestones from public, anon, authenticated;

create view public.order_milestones_api with (security_barrier = true) as
select m.* from app_private.order_milestones m join public.orders o on o.id = m.order_id where app_private.order_visible(o);

create view public.pending_queue_api with (security_barrier = true) as
with base as (
  select o.id, o.order_number, o.customer_name, o.sales_representative_id, r.name as sales_representative_name,
    o.submitted_at, o.registered_at, o.order_received_at, o.expected_collection_at,
    o.order_status, o.warehouse_status, o.delivery_status, o.delivery_confirmation_status, o.payment_status,
    o.responsible_department_id, d.code as responsible_department_code, d.name as responsible_department_name,
    o.delay_reason, o.row_version, o.updated_at,
    m.preparation_completed_at, m.handover_at,
    case o.order_status when 'New' then coalesce(o.registered_at, o.submitted_at) when 'Pending Preparation' then m.warehouse_received_at
      when 'Preparing' then m.preparation_started_at when 'Ready for Collection' then m.ready_at when 'Delivered' then m.delivered_at end as stage_since,
    (o.expected_collection_at is not null and o.expected_collection_at < now() and o.delivery_status = 'Not Delivered') as collection_overdue,
    (o.expected_collection_at is not null and o.expected_collection_at >= now() and o.expected_collection_at < now() + interval '24 hours' and o.delivery_status = 'Not Delivered') as collection_approaching,
    (select max(e.effective_at) from app_private.valid_events e where e.order_id = o.id and e.event_type = 'delay_reason_set') as delay_reason_at
  from public.orders o
  join public.sales_representatives r on r.id = o.sales_representative_id
  left join public.departments d on d.id = o.responsible_department_id
  left join app_private.order_milestones m on m.order_id = o.id
  where o.order_status not in ('Completed', 'Cancelled') and o.archived_at is null and app_private.order_visible(o)
)
select b.*,
  (b.registered_at is not null and b.order_status = 'New') as newly_registered,
  (b.order_status = 'New') as q_new,
  (b.order_status = 'Pending Preparation') as q_pending_preparation,
  (b.order_status = 'Preparing') as q_preparing,
  (b.order_status = 'Ready for Collection') as q_ready,
  (b.delay_reason is not null or b.collection_overdue) as q_delayed,
  (b.delivery_status = 'Delivered' and b.delivery_confirmation_status = 'Pending Confirmation') as q_pending_delivery_confirmation,
  (b.delivery_status = 'Delivered' and b.payment_status = 'Pending') as q_pending_payment,
  greatest(0, extract(epoch from now() - b.stage_since))::bigint as waiting_seconds,
  (b.stage_since is not null and now() - b.stage_since > interval '48 hours') as long_wait,
  case when b.delay_reason is not null or b.collection_overdue
       then greatest(0, extract(epoch from now() - least(case when b.collection_overdue then b.expected_collection_at end, b.delay_reason_at)))::bigint end as delay_seconds
from base b;

create view public.pending_queue_counts_api with (security_barrier = true) as
select * from (
select count(*)::int as total_unique,
  (count(*) filter (where q_new))::int as new_orders,
  (count(*) filter (where q_new and newly_registered))::int as new_registered,
  (count(*) filter (where q_pending_preparation))::int as pending_preparation,
  (count(*) filter (where q_preparing))::int as preparing,
  (count(*) filter (where q_ready))::int as ready_for_collection,
  (count(*) filter (where q_delayed))::int as delayed,
  (count(*) filter (where q_pending_delivery_confirmation))::int as pending_delivery_confirmation,
  (count(*) filter (where q_pending_payment))::int as pending_payment,
  (count(*) filter (where q_pending_delivery_confirmation and q_pending_payment))::int as both_checks_pending,
  (count(*) filter (where collection_overdue))::int as collection_overdue,
  (count(*) filter (where collection_approaching))::int as collection_approaching,
  (count(*) filter (where long_wait))::int as long_wait
from public.pending_queue_api) t
where app_private.app_role() is not null;     -- an unknown or inactive caller gets no row (an aggregate alone would return a row of zeros)

revoke all on public.order_milestones_api, public.pending_queue_api, public.pending_queue_counts_api from public, anon, authenticated;
grant select on public.order_milestones_api, public.pending_queue_api, public.pending_queue_counts_api to authenticated;
grant select on public.order_milestones_api, public.pending_queue_api, public.pending_queue_counts_api to service_role;
