-- Sales representatives can be added by name only (no login account). Orders are attributed to them; Sales Operations and administrators choose them on the order form.
-- Administrator-only, service role only, every change logged — same shape as the other admin_* functions.
create or replace function public.admin_add_sales_rep(p_actor uuid, p_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_name text := btrim(coalesce(p_name, '')); v_id uuid;
begin
  perform public._so_admin_only(p_actor);
  if length(v_name) = 0 or length(v_name) > 100 then perform public._so_fail('SO004', 'validation: the sales representative name is required (max 100 characters)'); end if;
  if exists (select 1 from public.sales_representatives where lower(btrim(name)) = lower(v_name)) then
    perform public._so_fail('SO004', 'validation: a sales representative with this name already exists');
  end if;
  insert into public.sales_representatives (name) values (v_name) returning id into v_id;
  insert into public.activity_logs (actor_id, action, entity, entity_id, detail) values (p_actor, 'sales_rep_added', 'sales_representatives', v_id::text, jsonb_build_object('name', v_name));
  return jsonb_build_object('id', v_id, 'name', v_name);
end $$;

create or replace function public.admin_set_sales_rep_active(p_actor uuid, p_rep uuid, p_active boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._so_admin_only(p_actor);
  update public.sales_representatives set active = p_active where id = p_rep;
  if not found then perform public._so_fail('SO004', 'validation: unknown sales representative'); end if;
  insert into public.activity_logs (actor_id, action, entity, entity_id, detail) values (p_actor, 'sales_rep_active_changed', 'sales_representatives', p_rep::text, jsonb_build_object('active', p_active));
  return jsonb_build_object('id', p_rep, 'active', p_active);
end $$;

revoke all on function public.admin_add_sales_rep(uuid, text), public.admin_set_sales_rep_active(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.admin_add_sales_rep(uuid, text), public.admin_set_sales_rep_active(uuid, uuid, boolean) to service_role;
