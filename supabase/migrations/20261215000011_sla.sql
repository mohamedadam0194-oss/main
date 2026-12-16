-- Part 09 / migration 11: SLA configuration, snapshots at stage entry, classification, performance, settings-driven warnings.
-- Nothing here hardcodes a business target. Targets come from public.sla_settings (versioned, immutable except `active`); the warning windows used on the
-- pending page come from public.app_settings. Where no rule/config exists the result is "unavailable", never "within".
--
-- Stage clocks (entry -> end), measured on order_stage_snapshots:
--   registration            order submitted (order creation)            -> registered
--   preparation_start       received by warehouse                       -> preparation started
--   preparation_completion  preparation started                         -> preparation completed (mark_ready records it together with readiness)
--   ready_to_delivery       ready for collection                        -> delivery recorded
--   delivery_to_verification delivery recorded                          -> delivery verified
--   delivery_to_payment     delivery recorded                           -> payment confirmed
--   (registered -> received by warehouse has no SLA stage: AMB-05.)
-- Rule precedence at stage entry (ties broken top to bottom):
--   1. rules whose order_type equals the order's order_type beat rules with order_type NULL ("all types")
--   2. rules for the order's responsible department at entry beat rules for the stage owner department (registration & verification: Sales Operations;
--      preparation/ready: Warehouse; payment: Finance)
--   3. for the same dept/stage/type, the version with the latest effective_from <= entry time wins; if that newest version is inactive the key has NO rule
--      (so it falls through to less specific keys, and finally to "unavailable")
-- A snapshot copies target, warning, calendar id and mode at entry and is immutable afterwards (tg_snapshot_guard), so later configuration changes never
-- alter existing stage intervals. Classes: within | approaching | breached (open) and completed_within | completed_outside (closed) | unavailable.
-- Boundaries: elapsed == target is NOT breached; approaching starts at elapsed >= warning; closed intervals are "within" when elapsed <= target.
-- Working calendars: weekly hours per weekday in the calendar's timezone, minus holidays. A calendar that is used by a rule or snapshot is locked; change it by
-- creating a new calendar version. Unit "days" is only allowed for elapsed (calendar-less) rules because a working "day" is ambiguous.

-- ---------- helpers ----------
create or replace function app_private.setting_number(p_key text) returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select (value #>> '{}')::numeric from public.app_settings where key = p_key and effective_from <= now() order by effective_from desc, created_at desc limit 1
$$;

create or replace function app_private.sla_classify(p_target bigint, p_warning bigint, p_elapsed bigint, p_closed boolean) returns text language sql immutable as $$
  select case
    when p_target is null or p_elapsed is null then 'unavailable'
    when p_closed then case when p_elapsed <= p_target then 'completed_within' else 'completed_outside' end
    when p_elapsed > p_target then 'breached'
    when p_warning is not null and p_elapsed >= p_warning then 'approaching'
    else 'within' end
$$;

create or replace function app_private.working_seconds(p_cal uuid, p_from timestamptz, p_to timestamptz) returns bigint
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare tz text; d date; d_from date; d_to date; total numeric := 0; h record; s timestamptz; e timestamptz;
begin
  if p_to <= p_from then return 0; end if;
  select timezone into tz from public.business_calendars where id = p_cal;
  if tz is null or not exists (select 1 from public.calendar_hours where calendar_id = p_cal) then return null; end if;     -- insufficient configuration
  d_from := (p_from at time zone tz)::date; d_to := (p_to at time zone tz)::date;
  if d_to - d_from > 3660 then return null; end if;
  for d in select g::date from generate_series(d_from::timestamp, d_to::timestamp, interval '1 day') g loop
    if exists (select 1 from public.calendar_holidays where calendar_id = p_cal and holiday_date = d) then continue; end if;
    for h in select start_time, end_time from public.calendar_hours where calendar_id = p_cal and weekday = extract(dow from d)::int loop
      s := (d + h.start_time) at time zone tz; e := (d + h.end_time) at time zone tz;
      total := total + greatest(0, extract(epoch from least(e, p_to) - greatest(s, p_from)));
    end loop;
  end loop;
  return floor(total)::bigint;
end $$;

create or replace function app_private.add_working_seconds(p_cal uuid, p_from timestamptz, p_seconds bigint) returns timestamptz
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare tz text; d date; d_from date; remaining numeric := p_seconds; h record; s timestamptz; e timestamptz; avail numeric; n int := 0;
begin
  select timezone into tz from public.business_calendars where id = p_cal;
  if tz is null or not exists (select 1 from public.calendar_hours where calendar_id = p_cal) then return null; end if;
  d_from := (p_from at time zone tz)::date;
  for d in select g::date from generate_series(d_from::timestamp, (d_from + 3660)::timestamp, interval '1 day') g loop
    if exists (select 1 from public.calendar_holidays where calendar_id = p_cal and holiday_date = d) then continue; end if;
    for h in select start_time, end_time from public.calendar_hours where calendar_id = p_cal and weekday = extract(dow from d)::int order by start_time loop
      s := greatest((d + h.start_time) at time zone tz, p_from); e := (d + h.end_time) at time zone tz;
      if e <= s then continue; end if;
      avail := extract(epoch from e - s);
      if remaining <= avail then return s + make_interval(secs => remaining::double precision); end if;
      remaining := remaining - avail;
    end loop;
  end loop;
  return null;
end $$;

create or replace function app_private.sla_elapsed(p_cal uuid, p_mode text, p_from timestamptz, p_to timestamptz) returns bigint
language sql stable security definer set search_path = public, pg_temp as $$
  select case when p_mode = 'working' then app_private.working_seconds(p_cal, p_from, p_to) else floor(greatest(0, extract(epoch from p_to - p_from)))::bigint end
$$;

create or replace function app_private.sla_deadline(p_from timestamptz, p_target bigint, p_cal uuid, p_mode text) returns timestamptz
language sql stable security definer set search_path = public, pg_temp as $$
  select case when p_target is null then null
              when p_mode = 'working' then app_private.add_working_seconds(p_cal, p_from, p_target)
              else p_from + make_interval(secs => p_target::double precision) end
$$;

-- ---------- calendars: immutable once used ----------
create or replace function public.tg_calendar_lock() returns trigger language plpgsql as $$
declare cal uuid := coalesce(new.calendar_id, old.calendar_id);
begin
  if exists (select 1 from public.sla_settings where calendar_id = cal) or exists (select 1 from public.order_stage_snapshots where calendar_id = cal) then
    raise exception 'this calendar is in use by SLA rules or stage records; create a new calendar version instead' using errcode = 'restrict_violation';
  end if;
  return coalesce(new, old);
end $$;
create trigger calendar_hours_lock before insert or update or delete on public.calendar_hours for each row execute function public.tg_calendar_lock();
create trigger calendar_holidays_lock before insert or update or delete on public.calendar_holidays for each row execute function public.tg_calendar_lock();
create or replace function public.tg_calendar_immutable() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'calendars are never deleted' using errcode = 'restrict_violation'; end if;
  if (to_jsonb(new) - 'active') is distinct from (to_jsonb(old) - 'active') then raise exception 'calendar versions are immutable; only active may change' using errcode = 'restrict_violation'; end if;
  return new;
end $$;
create trigger business_calendars_immutable before update or delete on public.business_calendars for each row execute function public.tg_calendar_immutable();

-- ---------- rule resolution at stage entry (internal) ----------
create or replace function public._so_sla_resolve(p_stage text, p_dept uuid, p_order_type text, p_at timestamptz,
  out o_rule uuid, out o_target bigint, out o_warning bigint, out o_calendar uuid, out o_mode text) returns record language plpgsql stable as $$
declare v_owner uuid; r public.sla_settings%rowtype; cal public.business_calendars%rowtype;
begin
  select id into v_owner from public.departments where code = case p_stage when 'registration' then 'sales_operations' when 'preparation_start' then 'warehouse'
    when 'preparation_completion' then 'warehouse' when 'ready_to_delivery' then 'warehouse' when 'delivery_to_verification' then 'sales_operations'
    when 'delivery_to_payment' then 'finance' end;
  if v_owner is null then return; end if;                    -- not an SLA stage
  select latest.* into r from (
    select distinct on (x.department_id, coalesce(x.order_type, '')) x.*
    from public.sla_settings x
    where x.stage = p_stage and x.effective_from <= p_at and (x.order_type is null or x.order_type = p_order_type) and (x.department_id = v_owner or x.department_id = p_dept)
    order by x.department_id, coalesce(x.order_type, ''), x.effective_from desc, x.created_at desc
  ) latest
  where latest.active
  order by (latest.order_type is not null) desc, (latest.department_id = p_dept) desc nulls last, latest.effective_from desc limit 1;
  if not found then return; end if;
  o_rule := r.id;
  o_target := greatest(1, round(r.target_value * case r.unit when 'minutes' then 60 when 'hours' then 3600 else 86400 end)::bigint);
  if r.warning_threshold_pct is not null then o_warning := greatest(1, least(o_target - 1, round(o_target * r.warning_threshold_pct / 100)::bigint)); if o_warning < 1 then o_warning := null; end if; end if;
  if r.calendar_id is not null then
    select * into cal from public.business_calendars where id = r.calendar_id;
    o_calendar := cal.id; o_mode := cal.mode;
  else o_mode := 'elapsed'; end if;
end $$;

create or replace function public._so_stage_open(p_order uuid, p_stage text, p_event uuid, p_at timestamptz, p_dept uuid) returns void language plpgsql as $$
declare ot text; v_rule uuid; v_target bigint; v_warning bigint; v_cal uuid; v_mode text;
begin
  if exists (select 1 from public.order_stage_snapshots s where s.order_id = p_order and s.stage = p_stage and s.outcome = 'open') then return; end if;
  select order_type into ot from public.orders where id = p_order;
  select o_rule, o_target, o_warning, o_calendar, o_mode into v_rule, v_target, v_warning, v_cal, v_mode from public._so_sla_resolve(p_stage, p_dept, ot, p_at);
  insert into public.order_stage_snapshots (order_id, stage, entered_event_id, entered_at, department_id, sla_setting_id, target_seconds, warning_seconds, calendar_id, calendar_mode)
  values (p_order, p_stage, p_event, p_at, p_dept, v_rule, v_target, v_warning, v_cal, v_mode);
end $$;

-- ---------- administrator functions (service role only; audited) ----------
create or replace function public._so_admin_only(p_actor uuid) returns void language plpgsql as $$
begin
  if app_private.role_of(p_actor) is distinct from 'administrator' then raise exception 'forbidden: administrators only' using errcode = 'SO003'; end if;
end $$;

create or replace function public.admin_save_sla_rule(p_actor uuid, p_department uuid, p_stage text, p_order_type text, p_value numeric, p_unit text, p_warning_pct numeric,
  p_effective_from timestamptz, p_responsible uuid, p_calendar uuid default null, p_active boolean default true, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_prev uuid; v_id uuid; cal public.business_calendars%rowtype; v_type text := nullif(btrim(coalesce(p_order_type, '')), '');
begin
  perform public._so_admin_only(p_actor);
  if p_stage not in ('registration','preparation_start','preparation_completion','ready_to_delivery','delivery_to_verification','delivery_to_payment') then perform public._so_fail('SO004', 'validation: unknown SLA stage'); end if;
  if not exists (select 1 from public.departments where id = p_department and active) or not exists (select 1 from public.departments where id = p_responsible and active) then perform public._so_fail('SO004', 'validation: unknown or inactive department'); end if;
  if p_value is null or p_value <= 0 or p_value > 99999999 then perform public._so_fail('SO004', 'validation: target must be greater than zero'); end if;
  if p_unit not in ('minutes','hours','days') then perform public._so_fail('SO004', 'validation: unit must be minutes, hours or days'); end if;
  if p_warning_pct is not null and (p_warning_pct <= 0 or p_warning_pct >= 100) then perform public._so_fail('SO004', 'validation: warning threshold must be between 0 and 100 percent'); end if;
  if p_effective_from is null or p_effective_from > now() + interval '5 years' then perform public._so_fail('SO004', 'validation: a valid effective date is required'); end if;
  if v_type is not null and length(v_type) > 100 then perform public._so_fail('SO004', 'validation: order type is too long'); end if;
  if p_calendar is not null then
    select * into cal from public.business_calendars where id = p_calendar and active;
    if not found then perform public._so_fail('SO004', 'validation: unknown or inactive calendar'); end if;
    if cal.effective_from > p_effective_from then perform public._so_fail('SO004', 'validation: the calendar is not yet in force on the rule’s effective date'); end if;
    if cal.mode = 'working' and p_unit = 'days' then perform public._so_fail('SO004', 'validation: use hours or minutes with a working-hours calendar (a working day is ambiguous)'); end if;
  end if;
  if exists (select 1 from public.sla_settings where department_id = p_department and stage = p_stage and coalesce(order_type, '') = coalesce(v_type, '') and effective_from = p_effective_from) then
    perform public._so_fail('SO004', 'validation: a version with this department, stage, order type and effective date already exists');
  end if;
  select id into v_prev from public.sla_settings where department_id = p_department and stage = p_stage and coalesce(order_type, '') = coalesce(v_type, '') and effective_from < p_effective_from order by effective_from desc limit 1;
  insert into public.sla_settings (department_id, stage, order_type, target_value, unit, warning_threshold_pct, effective_from, active, responsible_department_id, calendar_id, supersedes_id, created_by)
  values (p_department, p_stage, v_type, p_value, p_unit, p_warning_pct, p_effective_from, coalesce(p_active, true), p_responsible, p_calendar, v_prev, p_actor) returning id into v_id;
  insert into public.activity_logs (actor_id, action, entity, entity_id, detail) values (p_actor, 'sla_rule_saved', 'sla_settings', v_id::text,
    jsonb_build_object('stage', p_stage, 'department_id', p_department, 'order_type', v_type, 'value', p_value, 'unit', p_unit, 'warning_pct', p_warning_pct, 'effective_from', p_effective_from, 'supersedes', v_prev, 'reason', p_reason));
  return jsonb_build_object('id', v_id, 'supersedes', v_prev);
end $$;

create or replace function public.admin_set_sla_active(p_actor uuid, p_rule uuid, p_active boolean, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._so_admin_only(p_actor);
  if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'validation: a reason is required'); end if;
  update public.sla_settings set active = p_active where id = p_rule;
  if not found then perform public._so_fail('SO004', 'validation: unknown rule'); end if;
  insert into public.activity_logs (actor_id, action, entity, entity_id, detail) values (p_actor, 'sla_rule_active_changed', 'sla_settings', p_rule::text, jsonb_build_object('active', p_active, 'reason', p_reason));
  return jsonb_build_object('id', p_rule, 'active', p_active);
end $$;

create or replace function public.admin_save_calendar(p_actor uuid, p_name text, p_timezone text, p_week_start smallint, p_mode text, p_effective_from timestamptz,
  p_hours jsonb default '[]', p_holidays jsonb default '[]') returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; h jsonb; v_wd int; v_s time; v_e time; hd jsonb;
begin
  perform public._so_admin_only(p_actor);
  if length(btrim(coalesce(p_name, ''))) = 0 or length(p_name) > 100 then perform public._so_fail('SO004', 'validation: calendar name is required'); end if;
  if not exists (select 1 from pg_timezone_names where name = p_timezone) then perform public._so_fail('SO004', 'validation: unknown time zone'); end if;
  if p_mode not in ('elapsed','working') then perform public._so_fail('SO004', 'validation: mode must be elapsed or working'); end if;
  if p_week_start is null or p_week_start not between 0 and 6 then perform public._so_fail('SO004', 'validation: week start must be 0 (Sunday) to 6'); end if;
  if p_effective_from is null then perform public._so_fail('SO004', 'validation: effective date is required'); end if;
  if jsonb_typeof(p_hours) <> 'array' or jsonb_typeof(p_holidays) <> 'array' then perform public._so_fail('SO004', 'validation: hours and holidays must be lists'); end if;
  if p_mode = 'working' and jsonb_array_length(p_hours) = 0 then perform public._so_fail('SO004', 'validation: a working-hours calendar needs at least one working period'); end if;
  if p_mode = 'elapsed' and (jsonb_array_length(p_hours) > 0 or jsonb_array_length(p_holidays) > 0) then perform public._so_fail('SO004', 'validation: an elapsed-time calendar has no hours or holidays'); end if;
  if exists (select 1 from public.business_calendars where name = p_name and effective_from = p_effective_from) then perform public._so_fail('SO004', 'validation: a calendar with this name and effective date already exists'); end if;
  insert into public.business_calendars (name, timezone, week_start, mode, effective_from, created_by) values (btrim(p_name), p_timezone, p_week_start, p_mode, p_effective_from, p_actor) returning id into v_id;
  for h in select * from jsonb_array_elements(p_hours) loop
    v_wd := (h ->> 'weekday')::int; v_s := (h ->> 'start')::time; v_e := (h ->> 'end')::time;
    if v_wd not between 0 and 6 or v_e <= v_s then perform public._so_fail('SO004', 'validation: each period needs a weekday 0-6 and an end after its start'); end if;
    if exists (select 1 from public.calendar_hours where calendar_id = v_id and weekday = v_wd and v_s < end_time and v_e > start_time) then perform public._so_fail('SO004', 'validation: working periods on the same weekday must not overlap'); end if;
    insert into public.calendar_hours (calendar_id, weekday, start_time, end_time) values (v_id, v_wd, v_s, v_e);
  end loop;
  for hd in select * from jsonb_array_elements(p_holidays) loop
    if length(btrim(coalesce(hd ->> 'name', ''))) = 0 then perform public._so_fail('SO004', 'validation: each holiday needs a name'); end if;
    insert into public.calendar_holidays (calendar_id, holiday_date, name) values (v_id, (hd ->> 'date')::date, btrim(hd ->> 'name'));
  end loop;
  insert into public.activity_logs (actor_id, action, entity, entity_id, detail) values (p_actor, 'calendar_saved', 'business_calendars', v_id::text,
    jsonb_build_object('name', p_name, 'mode', p_mode, 'timezone', p_timezone, 'periods', jsonb_array_length(p_hours), 'holidays', jsonb_array_length(p_holidays)));
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.admin_set_setting(p_actor uuid, p_key text, p_value numeric, p_reason text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public._so_admin_only(p_actor);
  if p_key not in ('collection_approaching_hours','long_wait_hours') then perform public._so_fail('SO004', 'validation: unknown setting'); end if;
  if p_value is not null and (p_value <= 0 or p_value > 8760) then perform public._so_fail('SO004', 'validation: value must be between 0 and 8760 hours (or empty to switch the warning off)'); end if;
  if length(btrim(coalesce(p_reason, ''))) = 0 then perform public._so_fail('SO004', 'validation: a reason is required'); end if;
  insert into public.app_settings (key, value, effective_from, set_by, reason) values (p_key, coalesce(to_jsonb(p_value), 'null'::jsonb), clock_timestamp(), p_actor, btrim(p_reason));
  insert into public.activity_logs (actor_id, action, entity, entity_id, detail) values (p_actor, 'setting_changed', 'app_settings', p_key, jsonb_build_object('value', p_value, 'reason', p_reason));
  return jsonb_build_object('key', p_key, 'value', p_value);
end $$;

-- ---------- monitoring views ----------
create view app_private.sla_intervals as
select x.*, app_private.sla_classify(x.target_seconds, x.warning_seconds, x.elapsed_seconds, not x.is_open) as sla_class
from (
  select s.id as snapshot_id, s.order_id, s.stage, s.entered_at, s.exited_at, s.outcome, s.department_id, s.sla_setting_id, s.target_seconds, s.warning_seconds, s.calendar_id, s.calendar_mode,
    (s.outcome = 'open') as is_open, st.responsible_department_id,
    app_private.sla_elapsed(s.calendar_id, s.calendar_mode, s.entered_at, coalesce(s.exited_at, now())) as elapsed_seconds,
    app_private.sla_deadline(s.entered_at, s.target_seconds, s.calendar_id, s.calendar_mode) as deadline_at
  from public.order_stage_snapshots s left join public.sla_settings st on st.id = s.sla_setting_id
  where s.outcome in ('open', 'completed') and s.stage in ('registration','preparation_start','preparation_completion','ready_to_delivery','delivery_to_verification','delivery_to_payment')
) x;
revoke all on app_private.sla_intervals from public, anon, authenticated;

create view public.sla_stage_status_api with (security_barrier = true) as
select i.snapshot_id, i.order_id, o.order_number, i.stage, i.entered_at, i.exited_at, i.is_open, i.target_seconds, i.warning_seconds, i.calendar_mode,
  case when i.calendar_mode = 'working' then 'working hours' else 'elapsed calendar time' end as time_basis,
  i.elapsed_seconds, i.deadline_at, i.sla_class,
  coalesce(i.responsible_department_id, i.department_id) as responsible_department_id, d.code as responsible_department_code, d.name as responsible_department_name
from app_private.sla_intervals i join public.orders o on o.id = i.order_id
left join public.departments d on d.id = coalesce(i.responsible_department_id, i.department_id)
where app_private.order_visible(o);

create view public.sla_performance_api with (security_barrier = true) as
select i.stage, coalesce(i.responsible_department_id, i.department_id) as responsible_department_id, d.code as responsible_department_code, d.name as responsible_department_name,
  (i.entered_at at time zone 'Africa/Cairo')::date as entered_day,
  count(*)::int as intervals,
  (count(*) filter (where i.sla_class = 'within'))::int as within_sla,
  (count(*) filter (where i.sla_class = 'approaching'))::int as approaching,
  (count(*) filter (where i.sla_class = 'breached'))::int as breached,
  (count(*) filter (where i.sla_class = 'completed_within'))::int as completed_within,
  (count(*) filter (where i.sla_class = 'completed_outside'))::int as completed_outside,
  (count(*) filter (where i.sla_class = 'unavailable'))::int as unavailable,
  coalesce(sum(i.elapsed_seconds) filter (where not i.is_open and i.sla_class <> 'unavailable'), 0)::bigint as closed_elapsed_seconds,
  (count(*) filter (where not i.is_open and i.sla_class <> 'unavailable'))::int as closed_measured
from app_private.sla_intervals i join public.orders o on o.id = i.order_id
left join public.departments d on d.id = coalesce(i.responsible_department_id, i.department_id)
where app_private.order_visible(o)
group by i.stage, coalesce(i.responsible_department_id, i.department_id), d.code, d.name, (i.entered_at at time zone 'Africa/Cairo')::date;

-- ---------- pending queues rebuilt on settings + SLA ----------
drop view public.pending_queue_counts_api;
drop view public.pending_queue_api;

create view public.pending_queue_api with (security_barrier = true) as
with cfg as (select app_private.setting_number('collection_approaching_hours') as approaching_h, app_private.setting_number('long_wait_hours') as long_h),
base as (
  select o.id, o.order_number, o.customer_name, o.sales_representative_id, r.name as sales_representative_name,
    o.submitted_at, o.registered_at, o.order_received_at, o.expected_collection_at,
    o.order_status, o.warehouse_status, o.delivery_status, o.delivery_confirmation_status, o.payment_status,
    o.responsible_department_id, d.code as responsible_department_code, d.name as responsible_department_name,
    o.delay_reason, o.row_version, o.updated_at, m.preparation_completed_at, m.handover_at,
    case o.order_status when 'New' then coalesce(o.registered_at, o.submitted_at) when 'Pending Preparation' then m.warehouse_received_at
      when 'Preparing' then m.preparation_started_at when 'Ready for Collection' then m.ready_at when 'Delivered' then m.delivered_at end as stage_since,
    (o.expected_collection_at is not null and o.expected_collection_at < now() and o.delivery_status = 'Not Delivered') as collection_overdue,
    (cfg.approaching_h is not null and o.expected_collection_at is not null and o.expected_collection_at >= now()
       and o.expected_collection_at < now() + make_interval(hours => cfg.approaching_h::int) and o.delivery_status = 'Not Delivered') as collection_approaching,
    cfg.long_h as long_wait_hours,
    (select max(e.effective_at) from app_private.valid_events e where e.order_id = o.id and e.event_type = 'delay_reason_set') as delay_reason_at,
    sla.stage as sla_stage, coalesce(sla.sla_class, 'unavailable') as sla_class, sla.deadline_at as sla_deadline_at, sla.elapsed_seconds as sla_elapsed_seconds, sla.target_seconds as sla_target_seconds, sla.calendar_mode as sla_calendar_mode
  from public.orders o
  cross join cfg
  join public.sales_representatives r on r.id = o.sales_representative_id
  left join public.departments d on d.id = o.responsible_department_id
  left join app_private.order_milestones m on m.order_id = o.id
  left join lateral (
    select i.* from app_private.sla_intervals i where i.order_id = o.id and i.is_open
    order by case i.sla_class when 'breached' then 4 when 'approaching' then 3 when 'within' then 2 else 1 end desc, i.deadline_at nulls last limit 1
  ) sla on true
  where o.order_status not in ('Completed', 'Cancelled') and o.archived_at is null and app_private.order_visible(o)
)
select b.id, b.order_number, b.customer_name, b.sales_representative_id, b.sales_representative_name, b.submitted_at, b.registered_at, b.order_received_at, b.expected_collection_at,
  b.order_status, b.warehouse_status, b.delivery_status, b.delivery_confirmation_status, b.payment_status, b.responsible_department_id, b.responsible_department_code,
  b.responsible_department_name, b.delay_reason, b.row_version, b.updated_at, b.preparation_completed_at, b.handover_at, b.stage_since, b.collection_overdue, b.collection_approaching, b.delay_reason_at,
  (b.registered_at is not null and b.order_status = 'New') as newly_registered,
  (b.order_status = 'New') as q_new,
  (b.order_status = 'Pending Preparation') as q_pending_preparation,
  (b.order_status = 'Preparing') as q_preparing,
  (b.order_status = 'Ready for Collection') as q_ready,
  (b.delay_reason is not null or b.collection_overdue or b.sla_class = 'breached') as q_delayed,
  (b.delivery_status = 'Delivered' and b.delivery_confirmation_status = 'Pending Confirmation') as q_pending_delivery_confirmation,
  (b.delivery_status = 'Delivered' and b.payment_status = 'Pending') as q_pending_payment,
  greatest(0, extract(epoch from now() - b.stage_since))::bigint as waiting_seconds,
  (b.long_wait_hours is not null and b.stage_since is not null and now() - b.stage_since > make_interval(hours => b.long_wait_hours::int)) as long_wait,
  case when b.delay_reason is not null or b.collection_overdue or b.sla_class = 'breached'
       then greatest(0, extract(epoch from now() - least(case when b.collection_overdue then b.expected_collection_at end, b.delay_reason_at,
              case when b.sla_class = 'breached' then b.sla_deadline_at end)))::bigint end as delay_seconds,
  b.sla_class, b.sla_stage, b.sla_deadline_at, b.sla_elapsed_seconds, b.sla_target_seconds, b.sla_calendar_mode,
  (b.sla_class = 'breached') as sla_breached
from base b;

create view public.pending_queue_counts_api with (security_barrier = true) as
select * from (
  select count(*)::int as total_unique,
    (count(*) filter (where q_new))::int as new_orders, (count(*) filter (where q_new and newly_registered))::int as new_registered,
    (count(*) filter (where q_pending_preparation))::int as pending_preparation, (count(*) filter (where q_preparing))::int as preparing,
    (count(*) filter (where q_ready))::int as ready_for_collection, (count(*) filter (where q_delayed))::int as delayed,
    (count(*) filter (where q_pending_delivery_confirmation))::int as pending_delivery_confirmation, (count(*) filter (where q_pending_payment))::int as pending_payment,
    (count(*) filter (where q_pending_delivery_confirmation and q_pending_payment))::int as both_checks_pending,
    (count(*) filter (where collection_overdue))::int as collection_overdue, (count(*) filter (where collection_approaching))::int as collection_approaching,
    (count(*) filter (where long_wait))::int as long_wait,
    (count(*) filter (where sla_class = 'breached'))::int as sla_breached, (count(*) filter (where sla_class = 'approaching'))::int as sla_approaching,
    (count(*) filter (where sla_class = 'within'))::int as sla_within, (count(*) filter (where sla_class = 'unavailable'))::int as sla_unavailable
  from public.pending_queue_api) t
where app_private.app_role() is not null;

-- ---------- grants ----------
revoke all on public.sla_stage_status_api, public.sla_performance_api, public.pending_queue_api, public.pending_queue_counts_api from public, anon, authenticated;
grant select on public.sla_stage_status_api, public.sla_performance_api, public.pending_queue_api, public.pending_queue_counts_api to authenticated, service_role;
-- functions evaluated inside the owner-executed views are checked against the caller (see Part 04 notes)
grant execute on function app_private.setting_number(text), app_private.sla_classify(bigint,bigint,bigint,boolean), app_private.working_seconds(uuid,timestamptz,timestamptz),
  app_private.add_working_seconds(uuid,timestamptz,bigint), app_private.sla_elapsed(uuid,text,timestamptz,timestamptz), app_private.sla_deadline(timestamptz,bigint,uuid,text) to authenticated;
revoke all on function public._so_sla_resolve(text,uuid,text,timestamptz), public._so_admin_only(uuid) from public, anon, authenticated;
revoke all on function public.admin_save_sla_rule(uuid,uuid,text,text,numeric,text,numeric,timestamptz,uuid,uuid,boolean,text), public.admin_set_sla_active(uuid,uuid,boolean,text),
  public.admin_save_calendar(uuid,text,text,smallint,text,timestamptz,jsonb,jsonb), public.admin_set_setting(uuid,text,numeric,text) from public, anon, authenticated;
grant execute on function public.admin_save_sla_rule(uuid,uuid,text,text,numeric,text,numeric,timestamptz,uuid,uuid,boolean,text), public.admin_set_sla_active(uuid,uuid,boolean,text),
  public.admin_save_calendar(uuid,text,text,smallint,text,timestamptz,jsonb,jsonb), public.admin_set_setting(uuid,text,numeric,text) to service_role;
