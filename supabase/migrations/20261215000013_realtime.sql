-- Part 11 / migration 13: Realtime synchronisation by scoped, data-free invalidation signals.
-- Design (docs/analysis/07-realtime.md): the business tables are NOT published to Realtime (publishing them would either bypass the Part 04 field masks and row
-- scope, or require opening direct table access). Instead every change appends a tiny signal row to public.sync_events — scope, entity, optional order id, time,
-- never any customer, phone, amount, note or status value. sync_events IS in the supabase_realtime publication; Realtime evaluates its row-level-security policy
-- per subscriber, so a user only ever receives signals for scopes they belong to. Clients react by re-reading through the permission-aware *_api views
-- (safe invalidation). The strictly increasing id gives de-duplication, ordering and gap-free "what did I miss" replay after a reconnect.
-- Scopes: staff (administrator, sales_operations) | warehouse | finance | user:<id> (a Sales rep's own orders, assigned warehouse users, role changes) | config.

create table public.sync_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default clock_timestamp(),
  tx bigint not null default txid_current(),
  scope text not null check (scope in ('staff','warehouse','finance','user','config')),
  scope_id uuid,
  entity text not null check (entity in ('orders','timeline','confirmations','notes','assignments','config','imports','session')),
  order_id uuid,
  check ((scope = 'user') = (scope_id is not null))
);
create index sync_events_at_idx on public.sync_events (at);
-- one signal per (transaction, scope, entity, order): multi-event transitions do not flood subscribers
create unique index sync_events_dedupe_uq on public.sync_events (tx, scope, coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid), entity, coalesce(order_id, '00000000-0000-0000-0000-000000000000'::uuid));
alter table public.sync_events enable row level security; alter table public.sync_events force row level security;

create or replace function app_private.sync_visible(p_scope text, p_scope_id uuid) returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select case p_scope
    when 'staff' then app_private.app_role() in ('administrator','sales_operations')
    when 'warehouse' then app_private.app_role() = 'warehouse'
    when 'finance' then app_private.app_role() = 'finance'
    when 'user' then p_scope_id = auth.uid() and app_private.app_role() is not null
    when 'config' then app_private.app_role() is not null
    else false end
$$;
create policy sync_read on public.sync_events for select to authenticated using (app_private.sync_visible(scope, scope_id));
revoke all on public.sync_events from public, anon, authenticated;
grant select on public.sync_events to authenticated;
grant all on public.sync_events to service_role;
grant execute on function app_private.sync_visible(text, uuid) to authenticated;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then alter publication supabase_realtime add table public.sync_events; end if;
end $$;

-- ---------- emitters ----------
create or replace function app_private.emit_sync(p_scope text, p_scope_id uuid, p_entity text, p_order uuid) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id bigint;
begin
  insert into public.sync_events (scope, scope_id, entity, order_id) values (p_scope, p_scope_id, p_entity, p_order) on conflict do nothing returning id into v_id;
  if v_id is not null and v_id % 200 = 0 then          -- opportunistic retention: signals are only needed for reconnect replay
    delete from public.sync_events where id in (select id from public.sync_events where at < now() - interval '2 days' order by id limit 1000);
  end if;
end $$;

-- scopes that can see an order right now (mirrors app_private.order_visible_for, expressed per scope instead of per user)
create or replace function app_private.order_scopes(o public.orders) returns table (scope text, scope_id uuid) language sql stable security definer set search_path = public, pg_temp as $$
  select 'staff', null::uuid where o.id is not null
  union select 'user', r.profile_id from public.sales_representatives r where r.id = o.sales_representative_id and r.profile_id is not null
  union select 'warehouse', null::uuid where o.id is not null and (o.responsible_department_id = (select id from public.departments where code = 'warehouse') or (o.order_status = 'New' and o.registered_at is not null))
  union select 'finance', null::uuid where o.id is not null and (o.delivery_status = 'Delivered' or exists (select 1 from public.payment_confirmations pc where pc.order_id = o.id))
  union select 'user', a.user_id from public.order_assignments a where a.order_id = o.id and a.kind = 'user' and a.valid_to is null and a.user_id is not null
$$;

-- a change can also REMOVE visibility (reversal, reassignment): notify the scopes of the old state as well as the new one
create or replace function app_private.emit_order(p_entity text, p_old public.orders, p_new public.orders) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare s record; oid uuid := coalesce(p_new.id, p_old.id);
begin
  for s in select distinct x.scope, x.scope_id from (
      select * from app_private.order_scopes(p_new) where p_new.id is not null
      union select * from app_private.order_scopes(p_old) where p_old.id is not null) x loop
    perform app_private.emit_sync(s.scope, s.scope_id, p_entity, oid);
  end loop;
end $$;

create or replace function public.tg_sync_orders() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then perform app_private.emit_order('orders', null, new); else perform app_private.emit_order('orders', old, new); end if;
  return null;
end $$;
create trigger sync_orders after insert or update on public.orders for each row execute function public.tg_sync_orders();

create or replace function public.tg_sync_child() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare o public.orders; v_entity text := tg_argv[0];
begin
  select * into o from public.orders where id = new.order_id;
  if found then perform app_private.emit_order(v_entity, o, o); end if;
  if tg_table_name = 'order_assignments' then                       -- the person who just gained or lost an assignment must hear about it too
    if new.user_id is not null then perform app_private.emit_sync('user', new.user_id, 'orders', new.order_id); end if;
    if tg_op = 'UPDATE' and old.user_id is not null then perform app_private.emit_sync('user', old.user_id, 'orders', new.order_id); end if;
  end if;
  return null;
end $$;
create trigger sync_events_child after insert on public.order_stage_events for each row execute function public.tg_sync_child('timeline');
create trigger sync_delivery_conf after insert on public.delivery_confirmations for each row execute function public.tg_sync_child('confirmations');
create trigger sync_payment_conf after insert on public.payment_confirmations for each row execute function public.tg_sync_child('confirmations');
create trigger sync_notes after insert on public.operational_notes for each row execute function public.tg_sync_child('notes');
create trigger sync_assignments after insert or update on public.order_assignments for each row execute function public.tg_sync_child('assignments');

create or replace function public.tg_sync_config() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin perform app_private.emit_sync('config', null, 'config', null); return null; end $$;
create trigger sync_sla after insert or update on public.sla_settings for each row execute function public.tg_sync_config();
create trigger sync_calendars after insert or update on public.business_calendars for each row execute function public.tg_sync_config();
create trigger sync_app_settings after insert or update on public.app_settings for each row execute function public.tg_sync_config();

create or replace function public.tg_sync_imports() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin perform app_private.emit_sync('staff', null, 'imports', null); return null; end $$;
create trigger sync_imports after insert or update on public.import_batches for each row execute function public.tg_sync_imports();

create or replace function public.tg_sync_profiles() returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' or new.role is distinct from old.role or new.active is distinct from old.active or new.department_id is distinct from old.department_id then
    perform app_private.emit_sync('user', new.id, 'session', null);          -- the affected user re-reads their permissions at once
  end if;
  return null;
end $$;
create trigger sync_profiles after insert or update on public.profiles for each row execute function public.tg_sync_profiles();

revoke all on function app_private.emit_sync(text, uuid, text, uuid), app_private.order_scopes(public.orders), app_private.emit_order(text, public.orders, public.orders) from public, anon, authenticated;
revoke all on function public.tg_sync_orders(), public.tg_sync_child(), public.tg_sync_config(), public.tg_sync_imports(), public.tg_sync_profiles() from public, anon, authenticated;
