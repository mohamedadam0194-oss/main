-- Part 08 / migration 10: page 3 data — delivered orders split into "Pending Confirmation" and "Confirmed" over the same records.
-- Both confirmations are independent fields on the order; this view only reads them. All changes still go through transition_order.
-- Row scope reuses app_private.order_visible. Payment amount/method/evidence are visible to administrator and finance only (same rule as payment_confirmations_api).

create view public.delivered_queue_api with (security_barrier = true) as
select o.id, o.order_number, o.customer_name, o.sales_representative_id, r.name as sales_representative_name,
  o.order_received_at, m.delivered_at, o.order_status, o.delivery_confirmation_status, o.payment_status, o.row_version, o.updated_at,
  o.responsible_department_id, d.code as responsible_department_code,
  (o.delivery_confirmation_status = 'Pending Confirmation') as section_pending,
  (o.delivery_confirmation_status = 'Confirmed') as section_confirmed,
  dc.at as confirmed_at, dc.actor_id as confirmed_by,
  rv.at as last_reversal_at, rv.actor_id as last_reversal_by, rv.reason as last_reversal_reason,
  pc.at as payment_confirmed_at, pc.actor_id as payment_confirmed_by,
  case when app_private.app_role() in ('administrator','finance') then pc.amount end as payment_amount,
  case when app_private.app_role() in ('administrator','finance') then pc.currency end as payment_currency,
  case when app_private.app_role() in ('administrator','finance') then pc.method end as payment_method,
  case when app_private.app_role() in ('administrator','finance') then pc.evidence_ref end as payment_evidence
from public.orders o
join public.sales_representatives r on r.id = o.sales_representative_id
left join public.departments d on d.id = o.responsible_department_id
left join app_private.order_milestones m on m.order_id = o.id
left join lateral (select c.at, c.actor_id from public.delivery_confirmations c where c.order_id = o.id and c.action = 'confirmed' order by c.at desc, c.id desc limit 1) dc
  on o.delivery_confirmation_status = 'Confirmed'
left join lateral (select c.at, c.actor_id, c.reason from public.delivery_confirmations c where c.order_id = o.id and c.action = 'reversed' order by c.at desc, c.id desc limit 1) rv
  on o.delivery_confirmation_status = 'Pending Confirmation'
left join lateral (select c.at, c.actor_id, c.amount, c.currency, c.method, c.evidence_ref from public.payment_confirmations c where c.order_id = o.id and c.action = 'confirmed' order by c.at desc, c.id desc limit 1) pc
  on o.payment_status = 'Confirmed'
where o.delivery_status = 'Delivered' and o.order_status in ('Delivered', 'Completed') and o.archived_at is null and app_private.order_visible(o);

create view public.delivered_queue_counts_api with (security_barrier = true) as
select * from (
  select count(*)::int as total, (count(*) filter (where section_pending))::int as pending_confirmation, (count(*) filter (where section_confirmed))::int as confirmed,
    (count(*) filter (where payment_status = 'Pending'))::int as payment_pending, (count(*) filter (where payment_status = 'Confirmed'))::int as payment_confirmed
  from public.delivered_queue_api) t
where app_private.app_role() is not null;

revoke all on public.delivered_queue_api, public.delivered_queue_counts_api from public, anon, authenticated;
grant select on public.delivered_queue_api, public.delivered_queue_counts_api to authenticated;
grant select on public.delivered_queue_api, public.delivered_queue_counts_api to service_role;
