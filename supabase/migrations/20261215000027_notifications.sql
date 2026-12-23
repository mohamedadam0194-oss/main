-- In-app notifications. A row per recipient, written by a trigger when an order reaches a hand-off point; read through row-level security (own rows only),
-- marked read through a service-role function. No customer phone, amount or notes are stored: only the order number, customer name and a short sentence.
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  order_id uuid references public.orders (id) on delete cascade,
  event_type text not null,
  title text not null check (length(title) between 1 and 200),
  body text not null check (length(body) between 1 and 500),
  href text not null default '/dashboard',
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notifications_user_recent_idx on public.notifications (user_id, created_at desc);
create index notifications_user_unread_idx on public.notifications (user_id) where read_at is null;
alter table public.notifications enable row level security; alter table public.notifications force row level security;
create policy notifications_own_read on public.notifications for select to authenticated using (user_id = (select auth.uid()));
revoke all on public.notifications from public, anon, authenticated;
grant select on public.notifications to authenticated;
grant all on public.notifications to service_role;

create or replace function public._so_notify_event() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare o public.orders%rowtype; v_roles text[]; v_title text; v_body text; v_href text; v_rep_profile uuid;
begin
  select * into o from public.orders where id = new.order_id;
  if not found then return new; end if;
  v_href := '/orders/' || o.id::text;
  if new.event_type in ('order_submitted', 'order_created') then
    v_roles := array['sales_operations']; v_title := 'New order to register'; v_body := format('%s from %s is waiting for registration.', o.order_number, o.customer_name);
  elsif new.event_type = 'order_registered' then
    v_roles := array['warehouse']; v_title := 'Order ready for the warehouse'; v_body := format('%s from %s is registered and waiting for warehouse receipt.', o.order_number, o.customer_name); v_href := '/pending';
  elsif new.event_type = 'delivery_recorded' then
    v_roles := array['sales_operations']; v_title := 'Delivery to verify'; v_body := format('%s was delivered and needs verification.', o.order_number);
  elsif new.event_type = 'delivery_verified' then
    v_roles := array['finance']; v_title := 'Payment to confirm'; v_body := format('%s is verified and waiting for payment confirmation.', o.order_number);
  elsif new.event_type = 'order_cancelled' then
    v_roles := array['sales_operations', 'warehouse']; v_title := 'Order cancelled'; v_body := format('%s from %s was cancelled.', o.order_number, o.customer_name);
  elsif new.event_type = 'order_completed' then
    v_roles := array[]::text[]; v_title := 'Order completed'; v_body := format('%s from %s is complete.', o.order_number, o.customer_name);
    select profile_id into v_rep_profile from public.sales_representatives where id = o.sales_representative_id;
    if v_rep_profile is not null and v_rep_profile is distinct from new.actor_id then
      insert into public.notifications (user_id, order_id, event_type, title, body, href) values (v_rep_profile, o.id, new.event_type, v_title, v_body, v_href);
    end if;
    return new;
  else
    return new;
  end if;
  insert into public.notifications (user_id, order_id, event_type, title, body, href)
  select p.id, o.id, new.event_type, v_title, v_body, v_href from public.profiles p
   where p.active and p.role = any (v_roles) and p.id is distinct from new.actor_id;
  return new;
end $$;
create trigger order_stage_events_notify after insert on public.order_stage_events for each row execute function public._so_notify_event();

create or replace function public.mark_notifications_read(p_actor uuid, p_ids uuid[] default null) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer;
begin
  update public.notifications set read_at = now() where user_id = p_actor and read_at is null and (p_ids is null or id = any (p_ids));
  get diagnostics n = row_count; return n;
end $$;
revoke all on function public.mark_notifications_read(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public._so_notify_event() from public, anon, authenticated;
grant execute on function public.mark_notifications_read(uuid, uuid[]) to service_role;
