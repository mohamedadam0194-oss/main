-- Part 20 / migration 22: nothing that records what happened can be deleted or truncated, even by the service role.
-- Audit of every public table (tests/db/retention.test.ts keeps this honest):
--   already append-only (update/delete/truncate blocked): activity_logs, app_settings, command_log, delivery_confirmations, operational_notes, order_stage_events, order_status_history, payment_confirmations, payments
--   already guarded (delete blocked, limited updates): orders (delete), order_stage_snapshots, sla_settings; reference rows protected by foreign keys: profiles, sales_representatives, departments
--   GAPS closed here: orders could be TRUNCATEd; order_assignments (who owned an order, and when), import_batches and import_errors (batch history) could be deleted or truncated.
-- Updates stay allowed on these tables (assignments close with valid_to; batches record progress). Retention is therefore "keep forever": no purge job exists or is added (OD-82).
create or replace function public.tg_never_purge() returns trigger language plpgsql as $$
begin
  raise exception 'table %.% is never purged (% blocked); history is kept', tg_table_schema, tg_table_name, tg_op using errcode = 'restrict_violation';
end $$;

do $$ declare t text; begin
  foreach t in array array['order_assignments', 'import_batches', 'import_errors'] loop
    execute format('create trigger %I before delete on public.%I for each row execute function public.tg_never_purge()', t || '_no_delete', t);
    execute format('create trigger %I before truncate on public.%I for each statement execute function public.tg_never_purge()', t || '_no_truncate', t);
  end loop;
  execute 'create trigger orders_no_truncate before truncate on public.orders for each statement execute function public.tg_never_purge()';
end $$;
revoke all on function public.tg_never_purge() from public, anon, authenticated;
