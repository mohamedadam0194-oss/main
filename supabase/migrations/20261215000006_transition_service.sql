-- Part 03: single authoritative transition service.
-- CANONICAL current state = orders.{order_status, warehouse_status, delivery_status, delivery_confirmation_status, payment_status, registered_at, responsible_department_id, delay_reason}.
-- CANONICAL history      = order_stage_events (append-only).
-- DERIVED (same transaction as the change): order_status_history, order_stage_snapshots, delivery/payment_confirmations, command_log.
-- Everything else (milestones, queues, KPIs) is computed from these by views.
-- Error codes (SQLSTATE): SO001 invalid_transition, SO002 stale_version, SO003 forbidden, SO004 validation, SO005 idempotency_conflict.

create table public.command_log (
  idempotency_key text primary key,
  order_id uuid not null references public.orders (id) on delete restrict,
  command text not null,
  actor_id uuid not null references public.profiles (id) on delete restrict,
  result jsonb not null,
  created_at timestamptz not null default clock_timestamp()
);
create index command_log_order_idx on public.command_log (order_id, created_at);
create trigger command_log_append_only before update or delete on public.command_log for each row execute function public.tg_append_only();
create trigger command_log_no_truncate before truncate on public.command_log for each statement execute function public.tg_append_only();
alter table public.command_log enable row level security;
alter table public.command_log force row level security;
revoke all on public.command_log from anon, authenticated;

-- Block direct writes to lifecycle columns; only transition_order (which sets the flag for its own transaction) may change them.
create or replace function public.tg_orders_lifecycle_guard() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('app.transition_fn', true), '') <> 'on' then
    if tg_op = 'INSERT' then
      if new.order_status <> 'New' or new.warehouse_status is not null or new.delivery_status <> 'Not Delivered'
         or new.delivery_confirmation_status <> 'Pending Confirmation' or new.payment_status <> 'Pending' or new.registered_at is not null then
        raise exception 'orders must be created in state New; use transition_order' using errcode = 'SO001';
      end if;
    else
      if new.order_status is distinct from old.order_status or new.warehouse_status is distinct from old.warehouse_status
         or new.delivery_status is distinct from old.delivery_status
         or new.delivery_confirmation_status is distinct from old.delivery_confirmation_status
         or new.payment_status is distinct from old.payment_status or new.registered_at is distinct from old.registered_at
         or new.responsible_department_id is distinct from old.responsible_department_id or new.delay_reason is distinct from old.delay_reason then
        raise exception 'lifecycle columns can only be changed through transition_order' using errcode = 'SO001';
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger orders_lifecycle_guard before insert or update on public.orders for each row execute function public.tg_orders_lifecycle_guard();

-- ---------- internal helpers (not executable by API roles) ----------
create or replace function public._so_event(p_order uuid, p_type text, p_eff timestamptz, p_rec timestamptz, p_actor uuid, p_role text,
  p_dept uuid, p_prev jsonb, p_new jsonb, p_reason text, p_corrects uuid default null) returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, department_id, previous_values, new_values, reason, corrects_event_id)
  values (p_order, p_type, p_eff, p_rec, case when p_role = 'system' then null else p_actor end, p_role, p_dept, p_prev, p_new, p_reason, p_corrects)
  returning id into v;
  return v;
end $$;

create or replace function public._so_log_changes(p_old public.orders, p_new public.orders, p_event uuid, p_eff timestamptz, p_rec timestamptz, p_actor uuid) returns void language plpgsql as $$
begin
  if p_old.order_status is distinct from p_new.order_status then insert into public.order_status_history (order_id, domain, from_value, to_value, event_id, effective_at, recorded_at, actor_id) values (p_new.id,'order_status',p_old.order_status,p_new.order_status,p_event,p_eff,p_rec,p_actor); end if;
  if p_old.warehouse_status is distinct from p_new.warehouse_status then insert into public.order_status_history (order_id, domain, from_value, to_value, event_id, effective_at, recorded_at, actor_id) values (p_new.id,'warehouse_status',p_old.warehouse_status,p_new.warehouse_status,p_event,p_eff,p_rec,p_actor); end if;
  if p_old.delivery_status is distinct from p_new.delivery_status then insert into public.order_status_history (order_id, domain, from_value, to_value, event_id, effective_at, recorded_at, actor_id) values (p_new.id,'delivery_status',p_old.delivery_status,p_new.delivery_status,p_event,p_eff,p_rec,p_actor); end if;
  if p_old.delivery_confirmation_status is distinct from p_new.delivery_confirmation_status then insert into public.order_status_history (order_id, domain, from_value, to_value, event_id, effective_at, recorded_at, actor_id) values (p_new.id,'delivery_confirmation_status',p_old.delivery_confirmation_status,p_new.delivery_confirmation_status,p_event,p_eff,p_rec,p_actor); end if;
  if p_old.payment_status is distinct from p_new.payment_status then insert into public.order_status_history (order_id, domain, from_value, to_value, event_id, effective_at, recorded_at, actor_id) values (p_new.id,'payment_status',p_old.payment_status,p_new.payment_status,p_event,p_eff,p_rec,p_actor); end if;
end $$;

create or replace function public._so_stage_open(p_order uuid, p_stage text, p_event uuid, p_at timestamptz, p_dept uuid) returns void language sql as $$
  insert into public.order_stage_snapshots (order_id, stage, entered_event_id, entered_at, department_id)
  select p_order, p_stage, p_event, p_at, p_dept
  where not exists (select 1 from public.order_stage_snapshots s where s.order_id = p_order and s.stage = p_stage and s.outcome = 'open');
$$;
create or replace function public._so_stage_close(p_order uuid, p_stage text, p_event uuid, p_at timestamptz, p_outcome text) returns void language sql as $$
  update public.order_stage_snapshots set exited_event_id = p_event, exited_at = greatest(p_at, entered_at), outcome = p_outcome
  where order_id = p_order and stage = p_stage and outcome = 'open';
$$;
-- completed stage later invalidated by a reversal: mark superseded and open a fresh interval
create or replace function public._so_stage_reopen(p_order uuid, p_stage text, p_event uuid, p_at timestamptz, p_dept uuid) returns void language plpgsql as $$
begin
  update public.order_stage_snapshots set outcome = 'reopened'
  where order_id = p_order and stage = p_stage and outcome = 'completed'
    and id = (select id from public.order_stage_snapshots where order_id = p_order and stage = p_stage order by entered_at desc, created_at desc limit 1);
  perform public._so_stage_open(p_order, p_stage, p_event, p_at, p_dept);
end $$;
create or replace function public._so_fail(p_code text, p_msg text) returns void language plpgsql as $$
begin raise exception '%', p_msg using errcode = p_code; end $$;

create or replace function public._so_allowed(p_role text, p_command text) returns boolean language sql immutable as $$
  select case p_command
    when 'register'              then p_role in ('administrator','sales_operations')
    when 'warehouse_receive'     then p_role in ('administrator','warehouse')
    when 'start_preparation'     then p_role in ('administrator','warehouse')
    when 'complete_preparation'  then p_role in ('administrator','warehouse')
    when 'mark_ready'            then p_role in ('administrator','warehouse')
    when 'record_handover'       then p_role in ('administrator','warehouse','sales_operations')
    when 'record_delivery'       then p_role in ('administrator','warehouse','sales_operations')
    when 'verify_delivery'       then p_role in ('administrator','sales_operations')
    when 'reverse_verification'  then p_role in ('administrator','sales_operations')
    when 'confirm_payment'       then p_role in ('administrator','finance')
    when 'reverse_payment'       then p_role in ('administrator','finance')
    when 'cancel'                then p_role in ('administrator','sales_operations','sales')  -- sales: own New orders only (checked in function)
    when 'uncancel'              then p_role = 'administrator'
    when 'reverse_delivery'      then p_role = 'administrator'
    when 'apply_correction'      then p_role = 'administrator'
    when 'reassign_department'   then p_role in ('administrator','sales_operations')
    when 'set_delay_reason'      then p_role in ('administrator','sales_operations','warehouse')
    else false end;
$$;

-- latest valid milestone time for an order (any lifecycle event)
create or replace function public._so_last_milestone(p_order uuid) returns timestamptz language sql stable as $$
  select max(effective_at) from public.v_current_valid_events
  where order_id = p_order and event_type in ('order_registered','warehouse_received','preparation_started','preparation_completed','ready_for_collection','customer_handover','delivery_recorded');
$$;
create or replace function public._so_has_valid(p_order uuid, p_type text) returns boolean language sql stable as $$
  select exists (select 1 from public.v_current_valid_events where order_id = p_order and event_type = p_type);
$$;


-- Row scope (Part 04): which orders a role may act on. Authorisation by role is checked first, then scope.
create or replace function public._so_in_scope(p_actor uuid, p_role text, p_order public.orders, p_command text) returns boolean language sql stable as $$
  select coalesce(case
    when p_role in ('administrator','sales_operations') then true
    when p_role = 'warehouse' then
      case when p_command = 'warehouse_receive' then true
           when p_command in ('start_preparation','complete_preparation','mark_ready','record_handover','record_delivery','set_delay_reason') then
             (p_order.responsible_department_id = (select id from public.departments where code = 'warehouse')
              or exists (select 1 from public.order_assignments a where a.order_id = p_order.id and a.kind = 'user' and a.user_id = p_actor and a.valid_to is null))
           else false end
    when p_role = 'finance' then p_command in ('confirm_payment','reverse_payment')
         and (p_order.delivery_status = 'Delivered' or exists (select 1 from public.payment_confirmations pc where pc.order_id = p_order.id))
    when p_role = 'sales' then p_command = 'cancel'          -- ownership + New-only enforced inside the function
    else false end, false);   -- NULL (e.g. order without department) must mean "not in scope", never "allowed"
$$;

-- ---------- the transition service ----------
create or replace function public.transition_order(
  p_order_id uuid, p_command text, p_actor_id uuid, p_idempotency_key text,
  p_expected_version integer default null, p_effective_at timestamptz default null,
  p_reason text default null, p_payload jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  prof public.profiles%rowtype; o public.orders%rowtype; old public.orders%rowtype; cl public.command_log%rowtype;
  v_now timestamptz; v_eff timestamptz; v_ev uuid; v_ev2 uuid; v_events uuid[] := '{}';
  v_dept uuid; v_role text; v_result jsonb; v_prev jsonb; v_last timestamptz; v_target public.order_stage_events%rowtype;
  v_cancel public.order_stage_events%rowtype; s record;
begin
  perform set_config('app.transition_fn', 'on', true);
  if p_idempotency_key is null or length(btrim(p_idempotency_key)) = 0 then perform public._so_fail('SO004', 'idempotency key is required'); end if;
  select * into prof from public.profiles where id = p_actor_id and active;
  if not found then perform public._so_fail('SO003', 'forbidden: unknown or inactive actor'); end if;
  v_role := prof.role;
  if not public._so_allowed(v_role, p_command) then
    perform public._so_fail('SO003', format('forbidden: role %s may not run %s', v_role, p_command));
  end if;

  select * into o from public.orders where id = p_order_id for update;      -- serialises all writers of this order
  if not found then perform public._so_fail('SO004', 'order not found'); end if;

  if public._so_in_scope(p_actor_id, v_role, o, p_command) is not true then
    perform public._so_fail('SO003', format('forbidden: order is outside the scope of role %s for %s', v_role, p_command));
  end if;

  select * into cl from public.command_log where idempotency_key = p_idempotency_key;
  if found then
    if cl.order_id <> o.id or cl.command <> p_command or cl.actor_id <> p_actor_id then
      perform public._so_fail('SO005', 'idempotency key already used for a different request');
    end if;
    return cl.result || jsonb_build_object('replayed', true);
  end if;

  if p_expected_version is not null and o.row_version <> p_expected_version then
    perform public._so_fail('SO002', format('stale_version: expected %s, current %s', p_expected_version, o.row_version));
  end if;
  if o.archived_at is not null then perform public._so_fail('SO001', 'order is archived'); end if;

  v_now := clock_timestamp();
  if p_command in ('verify_delivery','reverse_verification','confirm_payment','reverse_payment') and p_effective_at is not null then
    perform public._so_fail('SO004', 'confirmation timestamps are server time only');
  end if;
  v_eff := coalesce(p_effective_at, v_now);
  if v_eff > v_now + interval '1 second' then perform public._so_fail('SO004', 'effective time cannot be in the future'); end if;
  if p_command in ('register','warehouse_receive','start_preparation','complete_preparation','mark_ready','record_handover','record_delivery') then
    v_last := public._so_last_milestone(o.id);
    if v_last is not null and v_eff < v_last then
      perform public._so_fail('SO004', 'effective time precedes an earlier recorded stage');
    end if;
  end if;
  old := o;
  v_dept := o.responsible_department_id;

  if p_command = 'register' then
    if o.order_status <> 'New' then perform public._so_fail('SO001', format('invalid_transition: register requires New, order is %s', o.order_status)); end if;
    if o.registered_at is not null then perform public._so_fail('SO001', 'invalid_transition: order already registered'); end if;
    update public.orders set registered_at = greatest(v_eff, submitted_at) where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'order_registered', v_eff, v_now, p_actor_id, v_role, v_dept, jsonb_build_object('registered_at', null), jsonb_build_object('registered_at', o.registered_at), null);
    perform public._so_stage_close(o.id, 'registration', v_ev, v_eff, 'completed');
    perform public._so_stage_open(o.id, 'warehouse_receipt', v_ev, v_eff, v_dept);

  elsif p_command = 'warehouse_receive' then
    if o.order_status <> 'New' or o.registered_at is null then perform public._so_fail('SO001', format('invalid_transition: warehouse_receive requires a registered New order (status %s, registered=%s)', o.order_status, o.registered_at is not null)); end if;
    select id into v_dept from public.departments where code = 'warehouse';
    update public.orders set order_status = 'Pending Preparation', warehouse_status = 'Pending Preparation', responsible_department_id = v_dept where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'warehouse_received', v_eff, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.order_status), to_jsonb(o.order_status), null);
    if old.responsible_department_id is distinct from v_dept then
      v_ev2 := public._so_event(o.id, 'department_reassigned', v_eff, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.responsible_department_id), to_jsonb(v_dept), 'warehouse receipt');
      v_events := v_events || v_ev2;
    end if;
    perform public._so_stage_close(o.id, 'warehouse_receipt', v_ev, v_eff, 'completed');
    perform public._so_stage_open(o.id, 'preparation_start', v_ev, v_eff, v_dept);

  elsif p_command = 'start_preparation' then
    if o.order_status <> 'Pending Preparation' then perform public._so_fail('SO001', format('invalid_transition: start_preparation requires Pending Preparation, order is %s', o.order_status)); end if;
    update public.orders set order_status = 'Preparing', warehouse_status = 'Preparing' where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'preparation_started', v_eff, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.order_status), to_jsonb(o.order_status), null);
    perform public._so_stage_close(o.id, 'preparation_start', v_ev, v_eff, 'completed');
    perform public._so_stage_open(o.id, 'preparation_completion', v_ev, v_eff, v_dept);

  elsif p_command = 'complete_preparation' then
    if o.order_status <> 'Preparing' then perform public._so_fail('SO001', format('invalid_transition: complete_preparation requires Preparing, order is %s', o.order_status)); end if;
    if public._so_has_valid(o.id, 'preparation_completed') then perform public._so_fail('SO001', 'invalid_transition: preparation already completed'); end if;
    v_ev := public._so_event(o.id, 'preparation_completed', v_eff, v_now, p_actor_id, v_role, v_dept, null, jsonb_build_object('milestone', 'preparation_completed'), null);
    perform public._so_stage_close(o.id, 'preparation_completion', v_ev, v_eff, 'completed');

  elsif p_command = 'mark_ready' then
    if o.order_status <> 'Preparing' then perform public._so_fail('SO001', format('invalid_transition: mark_ready requires Preparing, order is %s', o.order_status)); end if;
    if not public._so_has_valid(o.id, 'preparation_completed') then          -- AMB-03: complete + ready recorded together
      v_ev2 := public._so_event(o.id, 'preparation_completed', v_eff, v_now, p_actor_id, v_role, v_dept, null, jsonb_build_object('milestone', 'preparation_completed'), null);
      v_events := v_events || v_ev2;
      perform public._so_stage_close(o.id, 'preparation_completion', v_ev2, v_eff, 'completed');
    end if;
    update public.orders set order_status = 'Ready for Collection', warehouse_status = 'Ready for Collection' where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'ready_for_collection', v_eff, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.order_status), to_jsonb(o.order_status), null);
    perform public._so_stage_open(o.id, 'ready_to_delivery', v_ev, v_eff, v_dept);

  elsif p_command = 'record_handover' then
    if o.order_status <> 'Ready for Collection' then perform public._so_fail('SO001', format('invalid_transition: record_handover requires Ready for Collection, order is %s', o.order_status)); end if;
    if public._so_has_valid(o.id, 'customer_handover') then perform public._so_fail('SO001', 'invalid_transition: handover already recorded'); end if;
    v_ev := public._so_event(o.id, 'customer_handover', v_eff, v_now, p_actor_id, v_role, v_dept, null, jsonb_build_object('milestone', 'customer_handover'), null);

  elsif p_command = 'record_delivery' then
    if o.order_status <> 'Ready for Collection' then perform public._so_fail('SO001', format('invalid_transition: record_delivery requires Ready for Collection, order is %s', o.order_status)); end if;
    if not public._so_has_valid(o.id, 'customer_handover') then
      if coalesce((p_payload ->> 'with_handover')::boolean, false) then
        v_ev2 := public._so_event(o.id, 'customer_handover', v_eff, v_now, p_actor_id, v_role, v_dept, null, jsonb_build_object('milestone', 'customer_handover'), null);
        v_events := v_events || v_ev2;
      else
        perform public._so_fail('SO001', 'invalid_transition: handover must be recorded before delivery');
      end if;
    end if;
    update public.orders set order_status = 'Delivered', delivery_status = 'Delivered' where id = o.id returning * into o;   -- confirmation stays Pending, payment untouched
    v_ev := public._so_event(o.id, 'delivery_recorded', v_eff, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.order_status), to_jsonb(o.order_status), null);
    perform public._so_stage_close(o.id, 'ready_to_delivery', v_ev, v_eff, 'completed');
    perform public._so_stage_open(o.id, 'delivery_to_verification', v_ev, v_eff, v_dept);
    perform public._so_stage_open(o.id, 'delivery_to_payment', v_ev, v_eff, v_dept);

  elsif p_command = 'verify_delivery' then
    if o.delivery_status <> 'Delivered' or o.order_status not in ('Delivered','Completed') then perform public._so_fail('SO001', 'invalid_transition: verification requires a delivered order'); end if;
    if o.delivery_confirmation_status = 'Confirmed' then perform public._so_fail('SO001', 'invalid_transition: delivery already confirmed'); end if;
    update public.orders set delivery_confirmation_status = 'Confirmed', order_status = case when payment_status = 'Confirmed' then 'Completed' else order_status end where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'delivery_verified', v_now, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.delivery_confirmation_status), to_jsonb(o.delivery_confirmation_status), null);
    insert into public.delivery_confirmations (order_id, action, actor_id, at, event_id) values (o.id, 'confirmed', p_actor_id, v_now, v_ev);
    perform public._so_stage_close(o.id, 'delivery_to_verification', v_ev, v_now, 'completed');

  elsif p_command = 'reverse_verification' then
    if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'a reason is required to reverse verification'); end if;
    if o.delivery_confirmation_status <> 'Confirmed' or o.order_status not in ('Delivered','Completed') then perform public._so_fail('SO001', 'invalid_transition: delivery is not confirmed'); end if;
    update public.orders set delivery_confirmation_status = 'Pending Confirmation', order_status = 'Delivered' where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'delivery_verification_reversed', v_now, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.delivery_confirmation_status), to_jsonb(o.delivery_confirmation_status), p_reason);
    insert into public.delivery_confirmations (order_id, action, actor_id, at, reason, event_id) values (o.id, 'reversed', p_actor_id, v_now, p_reason, v_ev);
    perform public._so_stage_reopen(o.id, 'delivery_to_verification', v_ev, v_now, v_dept);
    if old.order_status = 'Completed' then v_events := v_events || public._so_event(o.id, 'order_reopened', v_now, v_now, p_actor_id, 'system', v_dept, to_jsonb(old.order_status), to_jsonb(o.order_status), null); end if;

  elsif p_command = 'confirm_payment' then
    if o.delivery_status <> 'Delivered' or o.order_status not in ('Delivered','Completed') then perform public._so_fail('SO001', 'invalid_transition: payment can only be confirmed after delivery'); end if;
    if o.payment_status = 'Confirmed' then perform public._so_fail('SO001', 'invalid_transition: payment already confirmed'); end if;
    if (p_payload ->> 'amount') is not null and ((p_payload ->> 'amount')::numeric < 0 or coalesce(p_payload ->> 'currency', o.currency) !~ '^[A-Z]{3}$') then perform public._so_fail('SO004', 'invalid payment amount or currency'); end if;
    update public.orders set payment_status = 'Confirmed', order_status = case when delivery_confirmation_status = 'Confirmed' then 'Completed' else order_status end where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'payment_confirmed', v_now, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.payment_status), jsonb_build_object('payment_status', o.payment_status, 'amount', p_payload -> 'amount'), null);
    insert into public.payment_confirmations (order_id, action, actor_id, at, amount, currency, method, evidence_ref, event_id)
      values (o.id, 'confirmed', p_actor_id, v_now, (p_payload ->> 'amount')::numeric, case when p_payload ->> 'amount' is null then null else coalesce(p_payload ->> 'currency', o.currency) end, p_payload ->> 'method', p_payload ->> 'evidence_ref', v_ev);
    perform public._so_stage_close(o.id, 'delivery_to_payment', v_ev, v_now, 'completed');

  elsif p_command = 'reverse_payment' then
    if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'a reason is required to reverse payment'); end if;
    if o.payment_status <> 'Confirmed' or o.order_status not in ('Delivered','Completed') then perform public._so_fail('SO001', 'invalid_transition: payment is not confirmed'); end if;
    update public.orders set payment_status = 'Pending', order_status = 'Delivered' where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'payment_reversed', v_now, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.payment_status), to_jsonb(o.payment_status), p_reason);
    insert into public.payment_confirmations (order_id, action, actor_id, at, reason, event_id) values (o.id, 'reversed', p_actor_id, v_now, p_reason, v_ev);
    perform public._so_stage_reopen(o.id, 'delivery_to_payment', v_ev, v_now, v_dept);
    if old.order_status = 'Completed' then v_events := v_events || public._so_event(o.id, 'order_reopened', v_now, v_now, p_actor_id, 'system', v_dept, to_jsonb(old.order_status), to_jsonb(o.order_status), null); end if;

  elsif p_command = 'cancel' then
    if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'a reason is required to cancel'); end if;
    if o.order_status not in ('New','Pending Preparation','Preparing','Ready for Collection') then
      perform public._so_fail('SO001', format('invalid_transition: cannot cancel an order that is %s', o.order_status));
    end if;
    if v_role = 'sales' and not (o.order_status = 'New' and exists (select 1 from public.sales_representatives r where r.id = o.sales_representative_id and r.profile_id = p_actor_id)) then
      perform public._so_fail('SO003', 'forbidden: Sales may cancel only their own orders that are still New');
    end if;
    update public.orders set order_status = 'Cancelled' where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'order_cancelled', v_now, v_now, p_actor_id, v_role, v_dept,
              jsonb_build_object('order_status', old.order_status, 'warehouse_status', old.warehouse_status), to_jsonb(o.order_status), p_reason);
    for s in select stage from public.order_stage_snapshots where order_id = o.id and outcome = 'open' loop
      perform public._so_stage_close(o.id, s.stage, v_ev, v_now, 'cancelled');
    end loop;

  elsif p_command = 'uncancel' then
    if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'a reason is required to reinstate'); end if;
    if o.order_status <> 'Cancelled' then perform public._so_fail('SO001', 'invalid_transition: order is not cancelled'); end if;
    select * into v_cancel from public.order_stage_events where order_id = o.id and event_type = 'order_cancelled' order by seq desc limit 1;
    update public.orders set order_status = v_cancel.previous_values ->> 'order_status' where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'order_uncancelled', v_now, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.order_status), to_jsonb(o.order_status), p_reason);
    perform public._so_stage_open(o.id,
      case o.order_status when 'New' then (case when o.registered_at is null then 'registration' else 'warehouse_receipt' end)
        when 'Pending Preparation' then 'preparation_start'
        when 'Preparing' then (case when public._so_has_valid(o.id, 'preparation_completed') then 'ready_to_delivery' else 'preparation_completion' end)
        else 'ready_to_delivery' end, v_ev, v_now, v_dept);

  elsif p_command = 'reverse_delivery' then
    if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'a reason is required to reverse delivery'); end if;
    if o.delivery_status <> 'Delivered' or o.order_status not in ('Delivered','Completed') then perform public._so_fail('SO001', 'invalid_transition: order is not delivered'); end if;
    v_prev := jsonb_build_object('order_status', o.order_status, 'delivery_status', o.delivery_status, 'delivery_confirmation_status', o.delivery_confirmation_status, 'payment_status', o.payment_status);
    select * into v_target from public.v_current_valid_events where order_id = o.id and event_type = 'delivery_recorded' order by seq desc limit 1;
    update public.orders set order_status = 'Ready for Collection', delivery_status = 'Not Delivered', delivery_confirmation_status = 'Pending Confirmation', payment_status = 'Pending' where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'delivery_reversed', v_now, v_now, p_actor_id, v_role, v_dept, v_prev,
              jsonb_build_object('order_status', o.order_status, 'delivery_status', o.delivery_status, 'delivery_confirmation_status', o.delivery_confirmation_status, 'payment_status', o.payment_status), p_reason, v_target.id);
    if old.delivery_confirmation_status = 'Confirmed' then
      insert into public.delivery_confirmations (order_id, action, actor_id, at, reason, event_id) values (o.id, 'reversed', p_actor_id, v_now, 'cascade: ' || p_reason, v_ev);
    end if;
    if old.payment_status = 'Confirmed' then
      insert into public.payment_confirmations (order_id, action, actor_id, at, reason, event_id) values (o.id, 'reversed', p_actor_id, v_now, 'cascade: ' || p_reason, v_ev);
    end if;
    for s in select stage from public.order_stage_snapshots where order_id = o.id and stage in ('delivery_to_verification','delivery_to_payment') and outcome = 'open' loop
      perform public._so_stage_close(o.id, s.stage, v_ev, v_now, 'cancelled');
    end loop;
    update public.order_stage_snapshots set outcome = 'reopened' where order_id = o.id and stage in ('delivery_to_verification','delivery_to_payment','ready_to_delivery') and outcome = 'completed';
    perform public._so_stage_open(o.id, 'ready_to_delivery', v_ev, v_now, v_dept);
    if old.order_status = 'Completed' then v_events := v_events || public._so_event(o.id, 'order_reopened', v_now, v_now, p_actor_id, 'system', v_dept, to_jsonb(old.order_status), to_jsonb(o.order_status), null); end if;

  elsif p_command = 'apply_correction' then
    if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'a reason is required for a correction'); end if;
    select * into v_target from public.v_current_valid_events where id = (p_payload ->> 'event_id')::uuid and order_id = o.id;
    if not found or v_target.event_type not in ('order_registered','warehouse_received','preparation_started','preparation_completed','ready_for_collection','customer_handover','delivery_recorded') then
      perform public._so_fail('SO004', 'correction target must be a current valid lifecycle event of this order');
    end if;
    if p_effective_at is null or p_effective_at > v_now + interval '1 second' or p_effective_at < o.order_received_at then
      perform public._so_fail('SO004', 'corrected effective time is missing, in the future, or before order receipt');
    end if;
    v_ev := public._so_event(o.id, 'correction_applied', p_effective_at, v_now, p_actor_id, v_role, v_dept,
              jsonb_build_object('event_type', v_target.event_type, 'effective_at', v_target.effective_at), jsonb_build_object('event_type', v_target.event_type, 'effective_at', p_effective_at), p_reason, v_target.id);
    v_events := v_events || public._so_event(o.id, v_target.event_type, p_effective_at, v_now, p_actor_id, v_role, v_target.department_id, v_target.previous_values, v_target.new_values, 'correction of ' || v_target.id::text);

  elsif p_command = 'reassign_department' then
    v_dept := (p_payload ->> 'department_id')::uuid;
    if v_dept is null or not exists (select 1 from public.departments where id = v_dept and active) then perform public._so_fail('SO004', 'valid department_id required'); end if;
    if o.responsible_department_id = v_dept then perform public._so_fail('SO001', 'invalid_transition: department unchanged'); end if;
    if o.order_status in ('Completed','Cancelled') then perform public._so_fail('SO001', 'invalid_transition: closed orders cannot be reassigned'); end if;
    update public.orders set responsible_department_id = v_dept where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'department_reassigned', v_now, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.responsible_department_id), to_jsonb(v_dept), p_reason);
    update public.order_assignments set valid_to = v_now where order_id = o.id and kind = 'department' and valid_to is null;
    insert into public.order_assignments (order_id, kind, department_id, valid_from, actor_id, reason) values (o.id, 'department', v_dept, v_now, p_actor_id, p_reason);

  elsif p_command = 'set_delay_reason' then
    if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'a delay reason is required'); end if;
    if o.order_status in ('Completed','Cancelled') then perform public._so_fail('SO001', 'invalid_transition: closed orders have no delay reason'); end if;
    update public.orders set delay_reason = p_reason where id = o.id returning * into o;
    v_ev := public._so_event(o.id, 'delay_reason_set', v_now, v_now, p_actor_id, v_role, v_dept, to_jsonb(old.delay_reason), to_jsonb(p_reason), p_reason);

  else
    perform public._so_fail('SO004', format('unknown command %s', p_command));
  end if;

  -- Completion bookkeeping: the status flip to Completed happens in the same UPDATE as the second confirmation (CHECK forbids
  -- an intermediate 'Delivered + both confirmed' row); here we only record the system completion event exactly once per transition.
  if o.order_status = 'Completed' and old.order_status <> 'Completed' then
    v_events := v_events || public._so_event(o.id, 'order_completed', v_now, v_now, p_actor_id, 'system', o.responsible_department_id, to_jsonb(old.order_status), to_jsonb(o.order_status), null);
  end if;

  perform public._so_log_changes(old, o, v_ev, v_eff, v_now, p_actor_id);
  v_result := jsonb_build_object('order_id', o.id, 'command', p_command, 'order_status', o.order_status, 'warehouse_status', o.warehouse_status,
    'delivery_status', o.delivery_status, 'delivery_confirmation_status', o.delivery_confirmation_status, 'payment_status', o.payment_status,
    'row_version', o.row_version, 'event_id', v_ev, 'extra_event_ids', to_jsonb(v_events), 'replayed', false);
  insert into public.command_log (idempotency_key, order_id, command, actor_id, result) values (p_idempotency_key, o.id, p_command, p_actor_id, v_result);
  return v_result;
end $$;

-- Only the server-side service role may execute the service; helpers are internal.
revoke all on function public.transition_order(uuid, text, uuid, text, integer, timestamptz, text, jsonb) from public, anon, authenticated;
revoke all on function public._so_event(uuid,text,timestamptz,timestamptz,uuid,text,uuid,jsonb,jsonb,text,uuid) from public, anon, authenticated;
revoke all on function public._so_log_changes(public.orders,public.orders,uuid,timestamptz,timestamptz,uuid) from public, anon, authenticated;
revoke all on function public._so_stage_open(uuid,text,uuid,timestamptz,uuid) from public, anon, authenticated;
revoke all on function public._so_stage_close(uuid,text,uuid,timestamptz,text) from public, anon, authenticated;
revoke all on function public._so_stage_reopen(uuid,text,uuid,timestamptz,uuid) from public, anon, authenticated;
revoke all on function public._so_fail(text,text) from public, anon, authenticated;
revoke all on function public._so_allowed(text,text) from public, anon, authenticated;
revoke all on function public._so_in_scope(uuid,text,public.orders,text) from public, anon, authenticated;
revoke all on function public._so_last_milestone(uuid) from public, anon, authenticated;
revoke all on function public._so_has_valid(uuid,text) from public, anon, authenticated;
grant execute on function public.transition_order(uuid, text, uuid, text, integer, timestamptz, text, jsonb) to service_role;
