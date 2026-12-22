-- Part 06 / migration 8: order creation (Sales submission, Sales Ops registration) and editing, with duplicate rules.
-- Writes happen only through service_role-only SECURITY DEFINER functions; the actor id comes from the verified server session.
-- Duplicate rules (defaults OD-07, unconfirmed by the owner):
--   confirmed duplicate = same external source + reference (database unique index; reported as SO006, never created)
--   suspected duplicate = same normalised phone + customer name + received date (Africa/Cairo) + description (blocked unless explicitly overridden with a reason)
-- Concurrency: an advisory transaction lock per fingerprint / per idempotency key serialises racing submissions.

-- ---------- duplicate fingerprint, always consistent via trigger ----------
alter table public.orders add column duplicate_fingerprint text;

create or replace function public._so_fingerprint(p_name text, p_phone text, p_received timestamptz, p_description text) returns text
language sql immutable as $$
  select md5(
    regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') || '|' ||
    lower(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g')) || '|' ||
    to_char(p_received at time zone 'Africa/Cairo', 'YYYY-MM-DD') || '|' ||
    lower(regexp_replace(btrim(coalesce(p_description, '')), '\s+', ' ', 'g')))
$$;

create or replace function public.tg_orders_fingerprint() returns trigger language plpgsql as $$
begin
  new.duplicate_fingerprint := public._so_fingerprint(new.customer_name, new.customer_phone, new.order_received_at, new.order_description);
  return new;
end $$;
create trigger orders_fingerprint before insert or update on public.orders for each row execute function public.tg_orders_fingerprint();
update public.orders set duplicate_fingerprint = public._so_fingerprint(customer_name, customer_phone, order_received_at, order_description);
create index orders_fingerprint_idx on public.orders (duplicate_fingerprint);

-- ---------- shared validation ----------
create or replace function public._so_validate_order(p_name text, p_phone text, p_received timestamptz, p_expected timestamptz,
  p_description text, p_amount numeric, p_notes text, p_ext_source text, p_ext_ref text) returns void language plpgsql as $$
declare v_digits int;
begin
  if length(btrim(coalesce(p_name, ''))) = 0 or length(p_name) > 200 then perform public._so_fail('SO004', 'validation: customer name is required (max 200 characters)'); end if;
  v_digits := length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'));
  if p_phone !~ '^[0-9+()\-\s]+$' or v_digits < 7 or v_digits > 15 then perform public._so_fail('SO004', 'validation: phone must have 7 to 15 digits'); end if;
  if length(btrim(coalesce(p_description, ''))) = 0 or length(p_description) > 4000 then perform public._so_fail('SO004', 'validation: order description is required (max 4000 characters)'); end if;
  if p_received is null or p_received > clock_timestamp() + interval '5 minutes' then perform public._so_fail('SO004', 'validation: received date cannot be in the future'); end if;
  if p_received < timestamptz '2000-01-01' then perform public._so_fail('SO004', 'validation: received date is implausibly old'); end if;
  if p_expected is not null and (p_expected < p_received or p_expected > timestamptz '2100-01-01') then perform public._so_fail('SO004', 'validation: expected collection date must not be before the received date'); end if;
  if p_amount is not null and (p_amount < 0 or p_amount >= 1e12) then perform public._so_fail('SO004', 'validation: amount must be zero or more'); end if;
  if p_notes is not null and length(p_notes) > 4000 then perform public._so_fail('SO004', 'validation: notes are too long'); end if;
  if (p_ext_source is null) <> (p_ext_ref is null) or length(coalesce(p_ext_source, 'x')) > 100 or length(coalesce(p_ext_ref, 'x')) > 200
     or (p_ext_source is not null and (length(btrim(p_ext_source)) = 0 or length(btrim(p_ext_ref)) = 0)) then
    perform public._so_fail('SO004', 'validation: external source and reference must be given together');
  end if;
end $$;

-- ---------- create ----------
create or replace function public.create_order(
  p_actor uuid, p_idempotency_key text, p_rep uuid, p_customer_name text, p_customer_phone text, p_received_at timestamptz,
  p_description text, p_expected_collection_at timestamptz default null, p_notes text default null, p_additional_info jsonb default '{}'::jsonb,
  p_amount numeric default null, p_order_type text default null, p_external_source text default null, p_external_reference text default null,
  p_register boolean default false, p_override_duplicate boolean default false, p_override_reason text default null,
  p_import_batch uuid default null, p_import_row integer default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  prof public.profiles%rowtype; r public.sales_representatives%rowtype; o public.orders%rowtype; v_fp text; v_now timestamptz := clock_timestamp();
  v_matches jsonb; v_visible jsonb; v_total int; v_ev uuid; v_ref_dup uuid; v_existing uuid; v_reg jsonb;
begin
  if p_idempotency_key is null or length(btrim(p_idempotency_key)) < 8 then perform public._so_fail('SO004', 'validation: idempotency key is required'); end if;
  select * into prof from public.profiles where id = p_actor and active;
  if not found then perform public._so_fail('SO003', 'forbidden: unknown or inactive actor'); end if;
  if prof.role not in ('administrator','sales_operations','sales') then perform public._so_fail('SO003', format('forbidden: role %s may not create orders', prof.role)); end if;

  perform pg_advisory_xact_lock(hashtextextended('create:' || p_idempotency_key, 0));
  select order_id into v_existing from public.order_stage_events where idempotency_key = 'create:' || p_idempotency_key;
  if found then
    select * into o from public.orders where id = v_existing;
    if o.created_by <> p_actor then perform public._so_fail('SO005', 'idempotency key already used for a different request'); end if;
    return jsonb_build_object('created', true, 'replayed', true, 'order_id', o.id, 'order_number', o.order_number, 'duplicate', null);
  end if;

  select * into r from public.sales_representatives where id = p_rep and active;
  if not found then perform public._so_fail('SO004', 'validation: unknown or inactive sales representative'); end if;
  if prof.role = 'sales' and r.profile_id is distinct from p_actor then perform public._so_fail('SO003', 'forbidden: Sales may only submit orders for their own representative record'); end if;
  if p_register and prof.role = 'sales' then perform public._so_fail('SO003', 'forbidden: only Sales Operations or an administrator may register an order'); end if;
  if jsonb_typeof(coalesce(p_additional_info, '{}'::jsonb)) <> 'object' then perform public._so_fail('SO004', 'validation: additional information must be a set of named fields'); end if;
  perform public._so_validate_order(p_customer_name, p_customer_phone, p_received_at, p_expected_collection_at, p_description, p_amount, p_notes, p_external_source, p_external_reference);

  -- confirmed duplicate: same external reference. Never created, never overridable.
  if p_external_source is not null then
    perform pg_advisory_xact_lock(hashtextextended('ext:' || p_external_source || '|' || p_external_reference, 0));
    select id into v_ref_dup from public.orders where external_source = p_external_source and external_reference = p_external_reference;
    if found then
      insert into public.activity_logs (actor_id, action, entity, entity_id, detail) values (p_actor, 'duplicate_confirmed_blocked', 'order', v_ref_dup::text, jsonb_build_object('external_source', p_external_source));
      return jsonb_build_object('created', false, 'duplicate', 'confirmed', 'matches', jsonb_build_array(jsonb_build_object('order_id', v_ref_dup, 'order_number', (select order_number from public.orders where id = v_ref_dup))), 'visible_matches', 1, 'total_matches', 1);
    end if;
  end if;

  -- suspected duplicate: serialise racing submissions with the same fingerprint, then look.
  v_fp := public._so_fingerprint(p_customer_name, p_customer_phone, p_received_at, p_description);
  perform pg_advisory_xact_lock(hashtextextended('fp:' || v_fp, 0));
  select coalesce(jsonb_agg(jsonb_build_object('order_id', x.id, 'order_number', x.order_number)), '[]'::jsonb), count(*)::int,
         coalesce(jsonb_agg(jsonb_build_object('order_id', x.id, 'order_number', x.order_number)) filter (where app_private.order_visible_for(p_actor, x)), '[]'::jsonb)
    into v_matches, v_total, v_visible
    from public.orders x where x.duplicate_fingerprint = v_fp and x.order_status <> 'Cancelled';
  if v_total > 0 then
    if not coalesce(p_override_duplicate, false) then
      insert into public.activity_logs (actor_id, action, entity, detail) values (p_actor, 'duplicate_suspected_blocked', 'order', jsonb_build_object('matches', v_total));
      -- only orders the actor may see are named; others are counted so no data leaks across owners
      return jsonb_build_object('created', false, 'duplicate', 'suspected', 'matches', v_visible, 'visible_matches', jsonb_array_length(v_visible), 'total_matches', v_total);
    end if;
    if length(btrim(coalesce(p_override_reason, ''))) = 0 then perform public._so_fail('SO004', 'validation: a reason is required to override a suspected duplicate'); end if;
  end if;

  insert into public.orders (customer_name, customer_phone, sales_representative_id, submitted_at, order_received_at, expected_collection_at, order_description,
      order_type, order_amount, notes, additional_info, source, created_by, external_source, external_reference, import_batch_id, import_row_number)
  values (btrim(p_customer_name), btrim(p_customer_phone), p_rep, v_now, p_received_at, p_expected_collection_at, btrim(p_description),
      nullif(btrim(coalesce(p_order_type, '')), ''), p_amount, nullif(btrim(coalesce(p_notes, '')), ''), coalesce(p_additional_info, '{}'::jsonb),
      case when p_import_batch is not null then 'import' when prof.role = 'sales' then 'sales_submission' else 'manual' end, p_actor, p_external_source, p_external_reference, p_import_batch, p_import_row)
  returning * into o;

  insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, new_values, idempotency_key)
  values (o.id, case when prof.role = 'sales' then 'order_submitted' else 'order_created' end, v_now, v_now, p_actor, prof.role,
    jsonb_build_object('customer_name', o.customer_name, 'sales_representative_id', o.sales_representative_id, 'order_received_at', o.order_received_at,
      'expected_collection_at', o.expected_collection_at, 'order_amount', o.order_amount) || case when p_import_batch is not null then jsonb_build_object('import_batch_id', p_import_batch, 'import_row', p_import_row) else '{}'::jsonb end, 'create:' || p_idempotency_key)
  returning id into v_ev;

  perform public._so_stage_open(o.id, 'registration', v_ev, v_now, null);   -- the registration SLA clock starts at submission (Part 09)
  if v_total > 0 then
    perform public._so_event(o.id, 'duplicate_overridden', v_now, v_now, p_actor, prof.role, null, null, jsonb_build_object('matches', v_matches), btrim(p_override_reason));
  end if;
  if p_register then
    v_reg := public.transition_order(o.id, 'register', p_actor, 'create-reg:' || p_idempotency_key);
  end if;
  select * into o from public.orders where id = o.id;
  return jsonb_build_object('created', true, 'replayed', false, 'order_id', o.id, 'order_number', o.order_number, 'row_version', o.row_version,
    'registered', o.registered_at is not null, 'duplicate', case when v_total > 0 then 'overridden' else null end);
end $$;

-- ---------- edit (non-lifecycle fields only) ----------
create or replace function public.update_order(
  p_order uuid, p_actor uuid, p_expected_version integer, p_changes jsonb, p_reason text default null,
  p_override_duplicate boolean default false, p_override_reason text default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  prof public.profiles%rowtype; o public.orders%rowtype; n public.orders%rowtype; k text; v_prev jsonb := '{}'; v_new jsonb := '{}';
  v_allowed text[] := array['customer_name','customer_phone','order_description','order_received_at','expected_collection_at','notes','additional_info','order_amount','order_type','sales_representative_id'];
  v_fp text; v_total int; v_now timestamptz := clock_timestamp(); v_rep_changed boolean := false; v_ev uuid;
begin
  select * into prof from public.profiles where id = p_actor and active;
  if not found then perform public._so_fail('SO003', 'forbidden: unknown or inactive actor'); end if;
  if prof.role not in ('administrator','sales_operations','sales') then perform public._so_fail('SO003', format('forbidden: role %s may not edit orders', prof.role)); end if;
  if jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then perform public._so_fail('SO004', 'validation: no changes given'); end if;
  for k in select jsonb_object_keys(p_changes) loop
    if not (k = any (v_allowed)) then perform public._so_fail('SO004', format('validation: field %s cannot be edited here (statuses change only through actions)', k)); end if;
  end loop;

  select * into o from public.orders where id = p_order for update;
  if not found or not app_private.order_visible_for(p_actor, o) then perform public._so_fail('SO003', 'forbidden: order not accessible'); end if;
  if p_expected_version is null or o.row_version <> p_expected_version then
    perform public._so_fail('SO002', format('stale_version: expected %s, current %s', p_expected_version, o.row_version));
  end if;
  if prof.role = 'sales' and (o.registered_at is not null or o.order_status <> 'New') then
    perform public._so_fail('SO003', 'forbidden: Sales may edit their own orders only until they are registered');
  end if;
  if o.order_status in ('Completed','Cancelled') then
    if prof.role <> 'administrator' then perform public._so_fail('SO003', format('forbidden: %s orders can only be corrected by an administrator', lower(o.order_status))); end if;
    if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'validation: a reason is required to change a completed or cancelled order'); end if;
  end if;
  if p_changes ? 'sales_representative_id' and prof.role = 'sales' then perform public._so_fail('SO003', 'forbidden: Sales may not reassign the representative'); end if;
  if o.archived_at is not null then perform public._so_fail('SO001', 'order is archived'); end if;

  n := o;
  if p_changes ? 'customer_name' then n.customer_name := btrim(p_changes->>'customer_name'); end if;
  if p_changes ? 'customer_phone' then n.customer_phone := btrim(p_changes->>'customer_phone'); end if;
  if p_changes ? 'order_description' then n.order_description := btrim(p_changes->>'order_description'); end if;
  if p_changes ? 'order_received_at' then n.order_received_at := (p_changes->>'order_received_at')::timestamptz; end if;
  if p_changes ? 'expected_collection_at' then n.expected_collection_at := (p_changes->>'expected_collection_at')::timestamptz; end if;
  if p_changes ? 'notes' then n.notes := nullif(btrim(coalesce(p_changes->>'notes', '')), ''); end if;
  if p_changes ? 'additional_info' then
    if jsonb_typeof(p_changes->'additional_info') <> 'object' then perform public._so_fail('SO004', 'validation: additional information must be a set of named fields'); end if;
    n.additional_info := p_changes->'additional_info';
  end if;
  if p_changes ? 'order_amount' then n.order_amount := (p_changes->>'order_amount')::numeric; end if;
  if p_changes ? 'order_type' then n.order_type := nullif(btrim(coalesce(p_changes->>'order_type', '')), ''); end if;
  if p_changes ? 'sales_representative_id' then
    if not exists (select 1 from public.sales_representatives where id = (p_changes->>'sales_representative_id')::uuid and active) then perform public._so_fail('SO004', 'validation: unknown or inactive sales representative'); end if;
    n.sales_representative_id := (p_changes->>'sales_representative_id')::uuid; v_rep_changed := n.sales_representative_id is distinct from o.sales_representative_id;
  end if;
  perform public._so_validate_order(n.customer_name, n.customer_phone, n.order_received_at, n.expected_collection_at, n.order_description, n.order_amount, n.notes, n.external_source, n.external_reference);
  if v_rep_changed and length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'validation: a reason is required to reassign the sales representative'); end if;

  -- record only what actually changed
  foreach k in array v_allowed loop
    if to_jsonb(n) -> k is distinct from to_jsonb(o) -> k then v_prev := v_prev || jsonb_build_object(k, to_jsonb(o) -> k); v_new := v_new || jsonb_build_object(k, to_jsonb(n) -> k); end if;
  end loop;
  if v_new = '{}'::jsonb then return jsonb_build_object('changed', false, 'order_id', o.id, 'row_version', o.row_version); end if;

  v_fp := public._so_fingerprint(n.customer_name, n.customer_phone, n.order_received_at, n.order_description);
  if v_fp is distinct from o.duplicate_fingerprint then
    perform pg_advisory_xact_lock(hashtextextended('fp:' || v_fp, 0));
    select count(*)::int into v_total from public.orders x where x.duplicate_fingerprint = v_fp and x.id <> o.id and x.order_status <> 'Cancelled';
    if v_total > 0 then
      if not coalesce(p_override_duplicate, false) then return jsonb_build_object('changed', false, 'duplicate', 'suspected', 'total_matches', v_total); end if;
      if length(btrim(coalesce(p_override_reason, ''))) = 0 then perform public._so_fail('SO004', 'validation: a reason is required to override a suspected duplicate'); end if;
    end if;
  end if;

  update public.orders set customer_name = n.customer_name, customer_phone = n.customer_phone, order_description = n.order_description,
    order_received_at = n.order_received_at, expected_collection_at = n.expected_collection_at, notes = n.notes, additional_info = n.additional_info,
    order_amount = n.order_amount, order_type = n.order_type, sales_representative_id = n.sales_representative_id where id = o.id;
  v_ev := public._so_event(o.id, case when v_rep_changed and (v_new - 'sales_representative_id') = '{}'::jsonb then 'rep_reassigned' else 'order_edited' end,
    v_now, v_now, p_actor, prof.role, o.responsible_department_id, v_prev, v_new, nullif(btrim(coalesce(p_reason, '')), ''));
  if coalesce(v_total, 0) > 0 and coalesce(p_override_duplicate, false) then
    perform public._so_event(o.id, 'duplicate_overridden', v_now, v_now, p_actor, prof.role, o.responsible_department_id, null, jsonb_build_object('matches', v_total), btrim(p_override_reason));
  end if;
  return jsonb_build_object('changed', true, 'order_id', o.id, 'row_version', o.row_version + 1, 'event_id', v_ev);
end $$;

revoke all on function public._so_fingerprint(text,text,timestamptz,text) from public, anon, authenticated;
revoke all on function public._so_validate_order(text,text,timestamptz,timestamptz,text,numeric,text,text,text) from public, anon, authenticated;
revoke all on function public.create_order(uuid,text,uuid,text,text,timestamptz,text,timestamptz,text,jsonb,numeric,text,text,text,boolean,boolean,text,uuid,integer) from public, anon, authenticated;
revoke all on function public.update_order(uuid,uuid,integer,jsonb,text,boolean,text) from public, anon, authenticated;
grant execute on function public.create_order(uuid,text,uuid,text,text,timestamptz,text,timestamptz,text,jsonb,numeric,text,text,text,boolean,boolean,text,uuid,integer) to service_role;
grant execute on function public.update_order(uuid,uuid,integer,jsonb,text,boolean,text) to service_role;
