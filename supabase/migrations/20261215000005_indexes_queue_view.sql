-- 0005 search/report indexes and a non-duplicating queue view (flags are computed, never stored)
create index orders_received_at_idx          on public.orders(order_received_at desc);
create index orders_expected_collection_idx  on public.orders(expected_collection_at) where order_status not in ('Completed','Cancelled');
create index orders_status_idx               on public.orders(order_status, updated_at desc);
create index orders_warehouse_status_idx     on public.orders(warehouse_status) where order_status not in ('Completed','Cancelled');
create index orders_dept_idx                 on public.orders(responsible_department_id, order_status);
create index orders_rep_idx                  on public.orders(sales_representative_id, order_received_at desc);
create index orders_created_by_idx           on public.orders(created_by);
create index orders_customer_idx             on public.orders(lower(customer_name));
create index orders_phone_idx                on public.orders(customer_phone);
create index orders_import_batch_idx         on public.orders(import_batch_id) where import_batch_id is not null;
create index orders_pending_confirm_idx      on public.orders(updated_at) where delivery_status='Delivered' and delivery_confirmation_status='Pending Confirmation' and order_status<>'Cancelled';
create index orders_pending_payment_idx      on public.orders(updated_at) where delivery_status='Delivered' and payment_status='Pending' and order_status<>'Cancelled';
create index order_events_order_idx          on public.order_stage_events(order_id, effective_at, id);
create index order_events_type_time_idx      on public.order_stage_events(event_type, effective_at);
create index order_events_actor_idx          on public.order_stage_events(actor_id, recorded_at desc);
create index order_events_dept_idx           on public.order_stage_events(department_id, event_type, effective_at);
create index order_status_history_order_idx  on public.order_status_history(order_id, changed_at);
create index order_status_history_domain_idx on public.order_status_history(domain, new_value, changed_at);

-- security_invoker: caller's RLS applies (Part 04 policies) — the view grants nothing by itself.
create view public.orders_queue_v with (security_invoker = true) as
select o.id, o.order_number, o.customer_name, o.sales_representative_id, o.order_received_at, o.expected_collection_at,
       o.order_status, o.warehouse_status, o.delivery_status, o.delivery_confirmation_status, o.payment_status,
       o.responsible_department_id, o.delay_reason, o.updated_at,
       (o.order_status not in ('Completed','Cancelled'))                                              as is_open,
       (o.order_status = 'New')                                                                       as q_new,
       (o.order_status = 'Pending Preparation')                                                       as q_pending_preparation,
       (o.order_status = 'Preparing')                                                                 as q_preparing,
       (o.order_status = 'Ready for Collection')                                                      as q_ready,
       (o.delivery_status = 'Delivered' and o.delivery_confirmation_status = 'Pending Confirmation'
          and o.order_status <> 'Cancelled')                                                          as q_pending_delivery_confirmation,
       (o.delivery_status = 'Delivered' and o.payment_status = 'Pending'
          and o.order_status <> 'Cancelled')                                                          as q_pending_payment,
       (o.order_status not in ('Delivered','Completed','Cancelled') and o.expected_collection_at is not null
          and o.expected_collection_at < now())                                                       as q_past_expected_collection
from public.orders o;
revoke all on public.orders_queue_v from anon, authenticated;
