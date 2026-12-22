-- Part 04: least-privilege access model.
-- * anon: NO access to anything. authenticated: NO direct access to base tables, except SELECT on non-sensitive reference tables.
-- * Reads go through *_api views: row-scoped by the caller's role (looked up in public.profiles by auth.uid(); JWT claims are never trusted)
--   and field-masked per role. Views are owner-executed + security_barrier, so base-table RLS cannot be bypassed by callers.
-- * Writes happen only through service_role-only SECURITY DEFINER functions (transition_order, add_operational_note, admin_upsert_profile, ...)
--   called by the trusted server with an actor id taken from the verified session.
alter default privileges revoke execute on functions from public;

create schema if not exists app_private;
revoke all on schema app_private from public;

create or replace function app_private.role_of(p_uid uuid) returns text language sql stable security definer set search_path = public, pg_temp as $$
  select role from public.profiles where id = p_uid and active
$$;
create or replace function app_private.app_role() returns text language sql stable security definer set search_path = public, pg_temp as $$
  select app_private.role_of(auth.uid())
$$;
create or replace function app_private.order_visible_for(p_uid uuid, o public.orders) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(case app_private.role_of(p_uid)
    when 'administrator' then true
    when 'sales_operations' then true
    when 'sales' then exists (select 1 from public.sales_representatives r where r.id = o.sales_representative_id and r.profile_id = p_uid)
    when 'warehouse' then o.responsible_department_id = (select id from public.departments where code = 'warehouse')
                          or (o.order_status = 'New' and o.registered_at is not null)   -- registered work waiting for warehouse receipt (Part 07)
                          or exists (select 1 from public.order_assignments a where a.order_id = o.id and a.kind = 'user' and a.user_id = p_uid and a.valid_to is null)
    when 'finance' then o.delivery_status = 'Delivered' or exists (select 1 from public.payment_confirmations pc where pc.order_id = o.id)
    else false end, false)
$$;
create or replace function app_private.order_visible(o public.orders) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select app_private.order_visible_for(auth.uid(), o)
$$;
-- field policy (OD-11 defaults): phone hidden from finance; amounts hidden from warehouse; notes/additional info/external refs internal only
create or replace function app_private.can_see_phone(r text) returns boolean language sql immutable as $$ select r in ('administrator','sales_operations','sales','warehouse') $$;
create or replace function app_private.can_see_amount(r text) returns boolean language sql immutable as $$ select r in ('administrator','sales_operations','sales','finance') $$;
create or replace function app_private.can_see_internal(r text) returns boolean language sql immutable as $$ select r in ('administrator','sales_operations','sales') $$;
create or replace function app_private.can_export(r text, resource text) returns boolean language sql immutable as $$
  select case resource
    when 'orders'    then r in ('administrator','sales_operations','sales','warehouse','finance')
    when 'history'   then r in ('administrator','sales_operations')
    when 'analytics' then r in ('administrator','sales_operations')
    when 'finance'   then r in ('administrator','finance')
    when 'imports'   then r in ('administrator','sales_operations')
    when 'users'     then r = 'administrator'
    else false end
$$;

-- ---------- API views (the only surface exposed to authenticated users) ----------
create view public.orders_api with (security_barrier = true) as
select o.id, o.order_number, o.customer_name,
  case when app_private.can_see_phone(app_private.app_role()) then o.customer_phone end as customer_phone,
  o.sales_representative_id, r.name as sales_representative_name,
  o.submitted_at, o.registered_at, o.order_received_at, o.expected_collection_at,
  o.warehouse_status, o.delivery_status, o.delivery_confirmation_status, o.payment_status, o.order_status,
  o.responsible_department_id, d.code as responsible_department_code, d.name as responsible_department_name,
  o.delay_reason, o.order_description, o.order_type,
  case when app_private.can_see_amount(app_private.app_role()) then o.order_amount end as order_amount,
  o.currency,
  case when app_private.can_see_internal(app_private.app_role()) then o.notes end as notes,
  case when app_private.can_see_internal(app_private.app_role()) then o.additional_info end as additional_info,
  case when app_private.app_role() in ('administrator','sales_operations') then o.external_source end as external_source,
  case when app_private.app_role() in ('administrator','sales_operations') then o.external_reference end as external_reference,
  o.source, o.created_by, o.created_at, o.updated_at, o.row_version, o.archived_at, o.import_batch_id, o.import_row_number
from public.orders o
join public.sales_representatives r on r.id = o.sales_representative_id
left join public.departments d on d.id = o.responsible_department_id
where app_private.order_visible(o);

create view public.order_events_api with (security_barrier = true) as
select e.id, e.seq, e.order_id, e.event_type, e.effective_at, e.recorded_at, e.actor_id, e.actor_role, e.department_id,
  case when app_private.app_role() <> 'warehouse' then e.previous_values end as previous_values,
  case when app_private.app_role() <> 'warehouse' then e.new_values end as new_values,
  e.reason, e.corrects_event_id
from public.order_stage_events e join public.orders o on o.id = e.order_id
where app_private.order_visible(o);

create view public.order_status_history_api with (security_barrier = true) as
select h.* from public.order_status_history h join public.orders o on o.id = h.order_id where app_private.order_visible(o);
create view public.order_stage_snapshots_api with (security_barrier = true) as
select s.id, s.order_id, s.stage, s.entered_at, s.exited_at, s.outcome, s.department_id, s.target_seconds, s.warning_seconds, s.calendar_mode
from public.order_stage_snapshots s join public.orders o on o.id = s.order_id where app_private.order_visible(o);
create view public.delivery_confirmations_api with (security_barrier = true) as
select c.* from public.delivery_confirmations c join public.orders o on o.id = c.order_id where app_private.order_visible(o);
create view public.payment_confirmations_api with (security_barrier = true) as
select c.id, c.order_id, c.action, c.actor_id, c.at, c.reason,
  case when app_private.app_role() in ('administrator','finance') then c.amount end as amount,
  case when app_private.app_role() in ('administrator','finance') then c.currency end as currency,
  case when app_private.app_role() in ('administrator','finance') then c.method end as method,
  case when app_private.app_role() in ('administrator','finance') then c.evidence_ref end as evidence_ref,
  c.event_id
from public.payment_confirmations c join public.orders o on o.id = c.order_id
where app_private.app_role() in ('administrator','finance','sales_operations') and app_private.order_visible(o);
create view public.payments_api with (security_barrier = true) as
select p.* from public.payments p join public.orders o on o.id = p.order_id
where app_private.app_role() in ('administrator','finance') and app_private.order_visible(o);
create view public.order_assignments_api with (security_barrier = true) as
select a.* from public.order_assignments a where app_private.app_role() in ('administrator','sales_operations');
create view public.operational_notes_api with (security_barrier = true) as
select n.* from public.operational_notes n join public.orders o on o.id = n.order_id
where app_private.order_visible(o) and (
  app_private.app_role() in ('administrator','sales_operations') or n.author_id = auth.uid()
  or n.visibility = case app_private.app_role() when 'sales' then 'sales' when 'warehouse' then 'warehouse' when 'finance' then 'finance' end);
create view public.profiles_api with (security_barrier = true) as
select p.id, p.full_name, p.role, p.department_id, p.active from public.profiles p where app_private.app_role() is not null;
create view public.activity_logs_api with (security_barrier = true) as
select l.* from public.activity_logs l where app_private.app_role() = 'administrator';
create view public.import_batches_api with (security_barrier = true) as
select b.* from public.import_batches b where app_private.app_role() in ('administrator','sales_operations');
create view public.import_errors_api with (security_barrier = true) as
select e.* from public.import_errors e where app_private.app_role() in ('administrator','sales_operations');

-- non-sensitive reference tables: readable by signed-in users via explicit RLS policy, never writable by API roles
create policy ref_read on public.departments for select to authenticated using (true);
create policy ref_read on public.sales_representatives for select to authenticated using (true);
create policy ref_read on public.sla_settings for select to authenticated using (true);
create policy ref_read on public.business_calendars for select to authenticated using (true);
create policy ref_read on public.calendar_hours for select to authenticated using (true);
create policy ref_read on public.calendar_holidays for select to authenticated using (true);
create policy ref_read on public.app_settings for select to authenticated using (true);

revoke all on all tables in schema public from anon, authenticated;
grant select on public.departments, public.sales_representatives, public.sla_settings, public.business_calendars,
  public.calendar_hours, public.calendar_holidays, public.app_settings to authenticated;
grant select on public.orders_api, public.order_events_api, public.order_status_history_api, public.order_stage_snapshots_api,
  public.delivery_confirmations_api, public.payment_confirmations_api, public.payments_api, public.order_assignments_api,
  public.operational_notes_api, public.profiles_api, public.activity_logs_api, public.import_batches_api, public.import_errors_api to authenticated;
-- service_role keeps full table rights for trusted server code (it bypasses RLS by Supabase design)
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant usage on schema app_private to service_role;

-- ---------- profiles: no role escalation from end-user sessions ----------
create or replace function public.tg_profiles_guard() returns trigger language plpgsql as $$
begin
  if auth.uid() is not null and (new.id <> old.id or new.role <> old.role or new.active <> old.active) then
    raise exception 'role, status and id of a profile can only be changed by an administrator through admin_upsert_profile' using errcode = 'SO003';
  end if;
  return new;
end $$;
create trigger profiles_guard before update on public.profiles for each row execute function public.tg_profiles_guard();

-- ---------- service-role-only write functions ----------
create or replace function public.admin_upsert_profile(p_actor uuid, p_user uuid, p_full_name text, p_role text, p_department uuid, p_active boolean default true)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare prev public.profiles%rowtype; result public.profiles%rowtype; admins int;
begin
  if app_private.role_of(p_actor) is distinct from 'administrator' then raise exception 'forbidden: administrators only' using errcode = 'SO003'; end if;
  if p_role not in ('administrator','sales_operations','sales','warehouse','finance') then raise exception 'validation: unknown role' using errcode = 'SO004'; end if;
  if length(btrim(coalesce(p_full_name, ''))) = 0 then raise exception 'validation: full name required' using errcode = 'SO004'; end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'validation: auth user does not exist' using errcode = 'SO004'; end if;
  select * into prev from public.profiles where id = p_user for update;
  if found and prev.role = 'administrator' and prev.active and (p_role <> 'administrator' or not p_active) then
    select count(*) into admins from public.profiles where role = 'administrator' and active and id <> p_user;
    if admins = 0 then raise exception 'validation: at least one active administrator must remain' using errcode = 'SO004'; end if;
  end if;
  insert into public.profiles (id, full_name, role, department_id, active) values (p_user, p_full_name, p_role, p_department, p_active)
  on conflict (id) do update set full_name = excluded.full_name, role = excluded.role, department_id = excluded.department_id, active = excluded.active
  returning * into result;
  insert into public.activity_logs (actor_id, action, entity, entity_id, detail) values (p_actor,
    case when prev.id is null then 'profile_created' when prev.role <> result.role then 'role_changed' when prev.active <> result.active then 'profile_status_changed' else 'profile_updated' end,
    'profile', p_user::text, jsonb_build_object('previous', to_jsonb(prev) - 'created_at' - 'updated_at', 'new', to_jsonb(result) - 'created_at' - 'updated_at'));
  return jsonb_build_object('id', result.id, 'role', result.role, 'active', result.active);
end $$;

create or replace function public.add_operational_note(p_order uuid, p_actor uuid, p_body text, p_visibility text, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare o public.orders%rowtype; v_role text; n public.operational_notes%rowtype; v_own text;
begin
  v_role := app_private.role_of(p_actor);
  if v_role is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if length(btrim(coalesce(p_body, ''))) = 0 or p_visibility not in ('internal','warehouse','finance','sales') then raise exception 'validation: body and valid visibility required' using errcode = 'SO004'; end if;
  if length(btrim(coalesce(p_idempotency_key, ''))) = 0 then raise exception 'validation: idempotency key required' using errcode = 'SO004'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found or not app_private.order_visible_for(p_actor, o) then raise exception 'forbidden: order not accessible' using errcode = 'SO003'; end if;
  v_own := case v_role when 'sales' then 'sales' when 'warehouse' then 'warehouse' when 'finance' then 'finance' else null end;
  if v_role not in ('administrator','sales_operations') and p_visibility is distinct from v_own then
    raise exception 'forbidden: role may only write % notes', v_role using errcode = 'SO003';
  end if;
  if exists (select 1 from public.order_stage_events where idempotency_key = 'note:' || p_idempotency_key) then
    raise exception 'idempotency_conflict: note request already processed' using errcode = 'SO005';
  end if;
  insert into public.operational_notes (order_id, author_id, body, visibility) values (p_order, p_actor, p_body, p_visibility) returning * into n;
  insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, department_id, new_values, idempotency_key)
    values (p_order, 'note_added', clock_timestamp(), clock_timestamp(), p_actor, v_role, o.responsible_department_id, jsonb_build_object('note_id', n.id, 'visibility', p_visibility), 'note:' || p_idempotency_key);
  return jsonb_build_object('note_id', n.id);
end $$;

-- Export gate: permission by role + audit row; data itself must be read through the *_api views so masks/scope apply.
create or replace function public.authorize_export(p_actor uuid, p_resource text, p_format text, p_filters jsonb, p_row_count integer)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_role text;
begin
  v_role := app_private.role_of(p_actor);
  if v_role is null or not app_private.can_export(v_role, p_resource) then
    -- return (not raise) so the audit row of the denied attempt is committed; the server turns allowed=false into HTTP 403
    insert into public.activity_logs (actor_id, action, entity, detail) values (p_actor, 'export_denied', p_resource, jsonb_build_object('format', p_format, 'role', v_role));
    return jsonb_build_object('allowed', false, 'role', v_role);
  end if;
  if p_format not in ('xlsx','csv') then raise exception 'validation: format must be xlsx or csv' using errcode = 'SO004'; end if;
  insert into public.activity_logs (actor_id, action, entity, detail) values (p_actor, 'export_generated', p_resource,
    jsonb_build_object('format', p_format, 'filters', coalesce(p_filters, '{}'::jsonb), 'row_count', p_row_count, 'role', v_role));
  return jsonb_build_object('allowed', true, 'role', v_role);
end $$;

revoke all on function public.admin_upsert_profile(uuid,uuid,text,text,uuid,boolean) from public, anon, authenticated;
revoke all on function public.add_operational_note(uuid,uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.authorize_export(uuid,text,text,jsonb,integer) from public, anon, authenticated;
grant execute on function public.admin_upsert_profile(uuid,uuid,text,text,uuid,boolean) to service_role;
grant execute on function public.add_operational_note(uuid,uuid,text,text,text) to service_role;
grant execute on function public.authorize_export(uuid,text,text,jsonb,integer) to service_role;
revoke all on all functions in schema public from anon, authenticated;
revoke all on all functions in schema app_private from public, anon, authenticated;
grant execute on all functions in schema app_private to service_role;
-- Postgres checks functions inside a view as the CALLER, so the view helpers need EXECUTE. app_private is not an API-exposed schema
-- (PostgREST serves public only), so these are not reachable as RPC endpoints; they only reveal the caller's own role / row visibility.
grant usage on schema app_private to authenticated;
grant execute on function app_private.app_role(), app_private.order_visible(public.orders), app_private.can_see_phone(text),
  app_private.can_see_amount(text), app_private.can_see_internal(text) to authenticated;
