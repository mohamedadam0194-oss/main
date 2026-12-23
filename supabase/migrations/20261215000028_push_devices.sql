-- Phone push (Firebase Cloud Messaging). A device token belongs to one person; the server sends a push for each notification row once, then stamps pushed_at.
create table public.device_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  token text not null unique check (length(token) between 20 and 4096),
  platform text not null default 'android' check (platform in ('android','ios')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index device_tokens_user_idx on public.device_tokens (user_id);
alter table public.device_tokens enable row level security; alter table public.device_tokens force row level security;
revoke all on public.device_tokens from public, anon, authenticated;
grant all on public.device_tokens to service_role;

alter table public.notifications add column pushed_at timestamptz;
create index notifications_unpushed_idx on public.notifications (created_at) where pushed_at is null;

create or replace function public.register_device_token(p_actor uuid, p_token text, p_platform text default 'android') returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.device_tokens (user_id, token, platform) values (p_actor, p_token, p_platform)
  on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, last_seen_at = now();
end $$;

create or replace function public.remove_device_token(p_token text) returns void
language sql security definer set search_path = public, pg_temp as $$ delete from public.device_tokens where token = p_token $$;

-- Claims up to p_limit notifications created in the last day that have not been pushed, stamps them, and returns them with the recipient's tokens.
create or replace function public.claim_push_batch(p_limit integer default 50)
returns table (notification_id uuid, user_id uuid, title text, body text, href text, token text)
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  return query
  with c as (
    select n.id from public.notifications n where n.pushed_at is null and n.created_at > now() - interval '1 day'
    order by n.created_at limit greatest(1, least(p_limit, 200)) for update skip locked
  ), u as (update public.notifications n set pushed_at = now() from c where n.id = c.id returning n.id, n.user_id, n.title, n.body, n.href)
  select u.id, u.user_id, u.title, u.body, u.href, d.token from u join public.device_tokens d on d.user_id = u.user_id;
end $$;

revoke all on function public.register_device_token(uuid, text, text), public.remove_device_token(text), public.claim_push_batch(integer) from public, anon, authenticated;
grant execute on function public.register_device_token(uuid, text, text), public.remove_device_token(text), public.claim_push_batch(integer) to service_role;
