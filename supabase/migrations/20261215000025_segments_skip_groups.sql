-- Part 22 / migration 25: let a caller skip metric families it does not read.
-- The Bottlenecks families (bn, bo) are about two thirds of every kpi_segments call (3-4 s of 6 s at 20,000 orders) but only the Bottlenecks page, the dashboard and the report families read them.
-- kpi_segments gets an optional p_skip text[] (default NULL = compute everything, i.e. unchanged behaviour); the Warehouse, Delivery, Finance and Efficiency loaders pass ['bn','bo'].
-- Skipped families are simply absent from the result; no figure in any other family changes (tests/db/segments-skip.test.ts).

CREATE OR REPLACE FUNCTION app_private.kpi_members_for(p_actor uuid, p_from timestamp with time zone, p_to timestamp with time zone, p_filters jsonb, p_mode text, p_metrics text[], p_skip text[])
 RETURNS TABLE(metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_role text := coalesce(app_private.role_of(p_actor), '');
  g text[] := case when p_metrics is null then array['base','ext','sales','wh','fin','ee','bn','bo'] else (select array_agg(distinct app_private.kpi_metric_group(x)) from unnest(p_metrics) x) end;
  v_amt boolean := app_private.can_see_amount(v_role); v_rec boolean := v_role in ('administrator', 'finance');
begin
  if 'all' = any (g) then g := array['base','ext','sales','wh','fin','ee','bn','bo']; end if;
  if p_skip is not null then g := array(select x from unnest(g) x where x <> all (p_skip)); end if;   -- families the caller does not read (default NULL = none skipped)
  if 'base' = any (g) then return query select u.* from app_private.kpi_members(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'ext' = any (g) then return query select u.* from app_private.kpi_members_ext(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'sales' = any (g) then return query select u.* from app_private.kpi_members_sales(p_actor, p_from, p_to, p_filters, p_mode) u where (p_metrics is null or u.metric = any (p_metrics)) and (u.metric <> 'order_value' or v_amt); end if;
  if 'wh' = any (g) then return query select u.* from app_private.kpi_members_wh(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'fin' = any (g) then return query select u.* from app_private.kpi_members_fin(p_actor, p_from, p_to, p_filters, p_mode) u where (p_metrics is null or u.metric = any (p_metrics))
      and case when u.metric = 'fin_value' then v_amt when u.metric in ('fin_receipt', 'fin_balance', 'fin_ledger') then v_rec else true end; end if;
  if 'ee' = any (g) then return query select u.* from app_private.kpi_members_ee(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'bn' = any (g) then return query select u.* from app_private.kpi_members_bn(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
  if 'bo' = any (g) then return query select u.* from app_private.kpi_members_bo(p_actor, p_from, p_to, p_filters, p_mode) u where p_metrics is null or u.metric = any (p_metrics); end if;
end $function$;

drop function if exists public.kpi_segments(uuid, timestamptz, timestamptz, jsonb, text);
CREATE OR REPLACE FUNCTION public.kpi_segments(p_actor uuid, p_from timestamp with time zone, p_to timestamp with time zone, p_filters jsonb DEFAULT '{}'::jsonb, p_mode text DEFAULT 'asof'::text, p_skip text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r jsonb;
begin
  if app_private.role_of(p_actor) is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('metric', m.metric, 'segment', m.segment, 'n', m.n, 'measured', m.measured, 'avg_seconds', m.avg_s, 'sum_seconds', m.sum_s) order by m.metric, m.segment), '[]'::jsonb) into r
  from (select k.metric, k.segment, count(distinct k.order_id)::int as n, count(k.value_seconds)::int as measured, avg(k.value_seconds) as avg_s, sum(k.value_seconds) as sum_s
        from app_private.kpi_members_for(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode, null, p_skip) k group by k.metric, k.segment) m;
  return jsonb_build_object('segments', r, 'sla_configured', exists (select 1 from public.sla_settings where active), 'mode', p_mode, 'from', p_from, 'to', p_to);
end $function$;

revoke all on function app_private.kpi_members_for(uuid,timestamptz,timestamptz,jsonb,text,text[],text[]) from public, anon, authenticated;
grant execute on function app_private.kpi_members_for(uuid,timestamptz,timestamptz,jsonb,text,text[],text[]) to service_role;
revoke all on function public.kpi_segments(uuid,timestamptz,timestamptz,jsonb,text,text[]) from public, anon, authenticated;
grant execute on function public.kpi_segments(uuid,timestamptz,timestamptz,jsonb,text,text[]) to service_role;
