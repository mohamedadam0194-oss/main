-- Part 02 / migration 5: derived views (no stored duplicates). security_invoker so RLS of the caller applies.
create view public.v_current_valid_events with (security_invoker = on) as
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

create view public.v_order_milestones with (security_invoker = on) as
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
left join public.v_current_valid_events e on e.order_id = o.id
group by o.id;

create view public.v_orders_current with (security_invoker = on) as
select o.*, r.name as sales_representative_name, d.code as responsible_department_code, d.name as responsible_department_name,
       (o.order_status not in ('Completed','Cancelled')) as is_open,
       (o.delivery_status = 'Delivered' and o.delivery_confirmation_status = 'Pending Confirmation' and o.order_status <> 'Cancelled') as pending_delivery_confirmation,
       (o.delivery_status = 'Delivered' and o.payment_status = 'Pending' and o.order_status <> 'Cancelled') as pending_payment_confirmation
from public.orders o
join public.sales_representatives r on r.id = o.sales_representative_id
left join public.departments d on d.id = o.responsible_department_id;
revoke all on all tables in schema public from anon, authenticated;

-- Hardening: block TRUNCATE on every append-only table (row triggers do not fire for TRUNCATE).
do $$ declare t text; begin
  foreach t in array array['app_settings','order_status_history','delivery_confirmations','payment_confirmations','payments','operational_notes','activity_logs','order_stage_snapshots','sla_settings'] loop
    execute format('create trigger %I before truncate on public.%I for each statement execute function public.tg_append_only()', t || '_no_truncate', t);
  end loop; end $$;
