-- Part 10 / migration 12: transactional order import with an explicit outcome, row-level reasons, history and retry protection.
-- The server parses and validates the file (src/lib/import) and sends every row, including rows it already rejected, to import_orders_batch.
-- The database validates AGAIN through create_order (same rules as the order form, duplicates, scope) so a tampered request cannot bypass any rule.
-- Modes: all_or_nothing — any failed or skipped row rejects the whole batch (outcome failed, nothing imported);
--        valid_rows_only — valid rows are imported, the rest are listed as failed/skipped (outcome committed_valid_rows_only). Never silent: counts and reasons are stored.
-- A unexpected database failure aborts the whole function: no orders and no batch row are written, and the same idempotency key can be retried safely.

alter table public.import_batches add column result jsonb, add column register_orders boolean not null default false, add column default_external_source text;

create or replace function public.import_orders_batch(
  p_actor uuid, p_key text, p_file_name text, p_sha256 text, p_format text, p_mode text, p_register boolean, p_default_source text, p_allow_reimport boolean, p_rows jsonb
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  prof public.profiles%rowtype; b public.import_batches%rowtype; v_batch uuid := gen_random_uuid(); v_prev uuid;
  r jsonb; d jsonb; e jsonb; rn int; v_rep uuid; v_res jsonb; v_codes text[]; v_sqlstate text; v_msg text;
  v_submitted int; v_ok int := 0; v_failed int := 0; v_skipped int := 0; v_rejected boolean := false;
  v_errors jsonb := '[]'::jsonb; v_created jsonb := '[]'::jsonb; v_outcome text; v_result jsonb; v_src text; v_ref text;
begin
  select * into prof from public.profiles where id = p_actor and active;
  if not found then perform public._so_fail('SO003', 'forbidden: unknown or inactive actor'); end if;
  if prof.role not in ('administrator','sales_operations') then perform public._so_fail('SO003', format('forbidden: role %s may not import orders', prof.role)); end if;
  if p_key is null or length(btrim(p_key)) < 8 then perform public._so_fail('SO004', 'validation: idempotency key is required'); end if;
  if p_format not in ('xlsx','csv') or p_mode not in ('all_or_nothing','valid_rows_only') then perform public._so_fail('SO004', 'validation: unknown format or mode'); end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then perform public._so_fail('SO004', 'validation: file checksum is required'); end if;
  if length(btrim(coalesce(p_file_name, ''))) = 0 or length(p_file_name) > 255 then perform public._so_fail('SO004', 'validation: file name is required'); end if;
  if jsonb_typeof(p_rows) <> 'array' then perform public._so_fail('SO004', 'validation: rows must be a list'); end if;
  v_submitted := jsonb_array_length(p_rows);
  if v_submitted = 0 then perform public._so_fail('SO004', 'validation: the file has no data rows'); end if;
  if v_submitted > 5000 then perform public._so_fail('SO004', 'validation: at most 5000 rows per import'); end if;

  perform pg_advisory_xact_lock(hashtextextended('import:' || p_key, 0));
  select * into b from public.import_batches where idempotency_key = p_key;
  if found then
    if b.operator_id <> p_actor then perform public._so_fail('SO005', 'idempotency key already used for a different request'); end if;
    return coalesce(b.result, '{}'::jsonb) || jsonb_build_object('replayed', true);
  end if;
  if not coalesce(p_allow_reimport, false) then
    select id into v_prev from public.import_batches where file_sha256 = p_sha256 and outcome in ('committed','committed_valid_rows_only') order by created_at desc limit 1;
    if found then return jsonb_build_object('blocked', 'file_already_imported', 'batch_id', v_prev, 'imported', false); end if;
  end if;

  insert into public.import_batches (id, operator_id, file_name, file_sha256, format, mode, outcome, rows_submitted, idempotency_key, register_orders, default_external_source)
  values (v_batch, p_actor, p_file_name, p_sha256, p_format, p_mode, 'pending', v_submitted, p_key, coalesce(p_register, false), nullif(btrim(coalesce(p_default_source, '')), ''));

  begin   -- everything below up to the end of this block is undone if the batch is rejected
    for r in select value from jsonb_array_elements(p_rows) loop
      rn := (r ->> 'row')::int;
      if rn is null or rn < 1 then perform public._so_fail('SO004', 'validation: every row needs a row number'); end if;
      if jsonb_array_length(coalesce(r -> 'errors', '[]'::jsonb)) > 0 then
        select array_agg(x ->> 'code') into v_codes from jsonb_array_elements(r -> 'errors') x;
        if v_codes <@ array['duplicate_in_file','duplicate_confirmed','duplicate_suspected'] then v_skipped := v_skipped + 1; else v_failed := v_failed + 1; end if;
        for e in select value from jsonb_array_elements(r -> 'errors') loop v_errors := v_errors || jsonb_build_array(e || jsonb_build_object('row', rn)); end loop;
        continue;
      end if;
      d := r -> 'data';
      begin   -- per-row savepoint
        v_src := nullif(btrim(coalesce(d ->> 'external_source', '')), ''); v_ref := nullif(btrim(coalesce(d ->> 'external_reference', '')), '');
        if v_ref is not null and v_src is null then v_src := nullif(btrim(coalesce(p_default_source, '')), ''); end if;
        if v_ref is not null and v_src is null then perform public._so_fail('SO004', 'validation: an external reference needs an external source (set a default source for the import)'); end if;
        v_rep := (d ->> 'rep_id')::uuid;
        v_res := public.create_order(p_actor, 'imp:' || p_key || ':' || rn, v_rep, d ->> 'customer_name', d ->> 'customer_phone', (d ->> 'received_at')::timestamptz, d ->> 'description',
          nullif(d ->> 'expected_collection_at', '')::timestamptz, nullif(d ->> 'notes', ''), coalesce(d -> 'additional_info', '{}'::jsonb), nullif(d ->> 'amount', '')::numeric, nullif(d ->> 'order_type', ''),
          v_src, case when v_src is null then null else v_ref end, coalesce(p_register, false), coalesce((d ->> 'override_duplicate')::boolean, false), nullif(d ->> 'override_reason', ''), v_batch, rn);
        if (v_res ->> 'created')::boolean then
          v_ok := v_ok + 1; if jsonb_array_length(v_created) < 100 then v_created := v_created || jsonb_build_array(jsonb_build_object('row', rn, 'order_id', v_res ->> 'order_id', 'order_number', v_res ->> 'order_number')); end if;
        else
          v_skipped := v_skipped + 1;
          v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', rn, 'column', case when v_res ->> 'duplicate' = 'confirmed' then 'external_reference' else null end,
            'code', 'duplicate_' || (v_res ->> 'duplicate'), 'message', case when v_res ->> 'duplicate' = 'confirmed' then 'An order with this external reference already exists' else 'An order with the same customer phone, name, date and details already exists' end
              || coalesce(' (' || (v_res -> 'matches' -> 0 ->> 'order_number') || ')', '')));
        end if;
      exception when others then
        get stacked diagnostics v_sqlstate = returned_sqlstate, v_msg = message_text;
        v_failed := v_failed + 1;
        v_errors := v_errors || jsonb_build_array(jsonb_build_object('row', rn, 'column', null,
          'code', case v_sqlstate when 'SO004' then 'invalid' when 'SO003' then 'forbidden' else 'database_error' end,
          'message', case when v_sqlstate = 'SO004' and v_msg like 'validation: %' then substr(v_msg, 13) when v_sqlstate = 'SO003' then 'Not allowed for this row' else 'The row could not be saved' end));
      end;
    end loop;
    if p_mode = 'all_or_nothing' and (v_failed + v_skipped) > 0 then raise exception 'batch rejected' using errcode = 'SO009'; end if;
  exception when sqlstate 'SO009' then
    v_rejected := true; v_ok := 0; v_created := '[]'::jsonb;
  end;

  v_outcome := case when v_ok = 0 then 'failed' when v_failed + v_skipped > 0 then 'committed_valid_rows_only' else 'committed' end;
  insert into public.import_errors (batch_id, row_number, column_name, error_code, message, raw_value)
  select v_batch, (x ->> 'row')::int, x ->> 'column', coalesce(x ->> 'code', 'invalid'), left(coalesce(x ->> 'message', 'invalid'), 500), left(x ->> 'raw', 200)
  from jsonb_array_elements(v_errors) x;
  v_result := jsonb_build_object('batch_id', v_batch, 'outcome', v_outcome, 'mode', p_mode, 'submitted', v_submitted, 'succeeded', v_ok, 'failed', v_failed, 'skipped', v_skipped,
    'rejected', v_rejected, 'replayed', false, 'errors_total', jsonb_array_length(v_errors), 'created', v_created);
  update public.import_batches set outcome = v_outcome, rows_succeeded = v_ok, rows_failed = v_failed, rows_skipped = v_skipped, completed_at = clock_timestamp(), result = v_result where id = v_batch;
  insert into public.activity_logs (actor_id, action, entity, entity_id, detail) values (p_actor, 'import_batch', 'import_batches', v_batch::text,
    jsonb_build_object('outcome', v_outcome, 'mode', p_mode, 'format', p_format, 'submitted', v_submitted, 'succeeded', v_ok, 'failed', v_failed, 'skipped', v_skipped));
  return v_result;
end $$;

create view public.import_history_api with (security_barrier = true) as
select b.id, b.file_name, b.format, b.mode, b.outcome, b.rows_submitted, b.rows_succeeded, b.rows_failed, b.rows_skipped, b.register_orders, b.created_at, b.completed_at,
  b.operator_id, p.full_name as operator_name, coalesce((b.result ->> 'rejected')::boolean, false) as rejected
from public.import_batches b left join public.profiles p on p.id = b.operator_id
where app_private.app_role() in ('administrator','sales_operations');

revoke all on public.import_history_api from public, anon, authenticated;
grant select on public.import_history_api to authenticated, service_role;
revoke all on function public.import_orders_batch(uuid,text,text,text,text,text,boolean,text,boolean,jsonb) from public, anon, authenticated;
grant execute on function public.import_orders_batch(uuid,text,text,text,text,text,boolean,text,boolean,jsonb) to service_role;
