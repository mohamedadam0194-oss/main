-- Part 22 / migration 24: performance of row scope and masking (follow-up to migration 23).
-- Before: every API view called app_private.order_visible(o) (auth.uid() + a profile lookup) and app_private.app_role() several times PER ROW, for every row of the table, before sorting and limiting
-- (25-row page of orders: 3.3 s at 20,000 orders). After: the caller's role is resolved ONCE per statement (an uncorrelated scalar sub-query = InitPlan); administrator and Sales Operations pass the row filter
-- without a per-row call (order_visible_for returns true for exactly those two roles); Sales is limited to the orders of its own representative(s), looked up once (the same test order_visible_for applies);
-- warehouse and finance still go through order_visible(o) unchanged. The original function stays in every filter for the remaining roles (warehouse, finance); an unknown or inactive caller has a NULL role, which fails every term exactly as before. Masks use the once-resolved role.
-- The view bodies below are the CURRENT definitions with only those two substitutions, so columns, filters and security_barrier are unchanged (CREATE OR REPLACE keeps the grants).
-- Also: index for the list pages' default sort (updated_at), and the same fast path in public.history_events and app_private.history_state.

create or replace view public.delivered_queue_api with (security_barrier = true) as
 SELECT o.id,
    o.order_number,
    o.customer_name,
    o.sales_representative_id,
    r.name AS sales_representative_name,
    o.order_received_at,
    m.delivered_at,
    o.order_status,
    o.delivery_confirmation_status,
    o.payment_status,
    o.row_version,
    o.updated_at,
    o.responsible_department_id,
    d.code AS responsible_department_code,
    o.delivery_confirmation_status = 'Pending Confirmation'::text AS section_pending,
    o.delivery_confirmation_status = 'Confirmed'::text AS section_confirmed,
    dc.at AS confirmed_at,
    dc.actor_id AS confirmed_by,
    rv.at AS last_reversal_at,
    rv.actor_id AS last_reversal_by,
    rv.reason AS last_reversal_reason,
    pc.at AS payment_confirmed_at,
    pc.actor_id AS payment_confirmed_by,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text]) THEN pc.amount
            ELSE NULL::numeric
        END AS payment_amount,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text]) THEN pc.currency
            ELSE NULL::bpchar
        END AS payment_currency,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text]) THEN pc.method
            ELSE NULL::text
        END AS payment_method,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text]) THEN pc.evidence_ref
            ELSE NULL::text
        END AS payment_evidence
   FROM orders o
     JOIN sales_representatives r ON r.id = o.sales_representative_id
     LEFT JOIN departments d ON d.id = o.responsible_department_id
     LEFT JOIN app_private.order_milestones m ON m.order_id = o.id
     LEFT JOIN LATERAL ( SELECT c.at,
            c.actor_id
           FROM delivery_confirmations c
          WHERE c.order_id = o.id AND c.action = 'confirmed'::text
          ORDER BY c.at DESC, c.id DESC
         LIMIT 1) dc ON o.delivery_confirmation_status = 'Confirmed'::text
     LEFT JOIN LATERAL ( SELECT c.at,
            c.actor_id,
            c.reason
           FROM delivery_confirmations c
          WHERE c.order_id = o.id AND c.action = 'reversed'::text
          ORDER BY c.at DESC, c.id DESC
         LIMIT 1) rv ON o.delivery_confirmation_status = 'Pending Confirmation'::text
     LEFT JOIN LATERAL ( SELECT c.at,
            c.actor_id,
            c.amount,
            c.currency,
            c.method,
            c.evidence_ref
           FROM payment_confirmations c
          WHERE c.order_id = o.id AND c.action = 'confirmed'::text
          ORDER BY c.at DESC, c.id DESC
         LIMIT 1) pc ON o.payment_status = 'Confirmed'::text
  WHERE o.delivery_status = 'Delivered'::text AND (o.order_status = ANY (ARRAY['Delivered'::text, 'Completed'::text])) AND o.archived_at IS NULL AND ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.delivery_confirmations_api with (security_barrier = true) as
 SELECT c.id,
    c.order_id,
    c.action,
    c.actor_id,
    c.at,
    c.reason,
    c.event_id
   FROM delivery_confirmations c
     JOIN orders o ON o.id = c.order_id
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.operational_notes_api with (security_barrier = true) as
 SELECT n.id,
    n.order_id,
    n.author_id,
    n.body,
    n.visibility,
    n.created_at
   FROM operational_notes n
     JOIN orders o ON o.id = n.order_id
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*))) AND (((select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'sales_operations'::text])) OR n.author_id = auth.uid() OR n.visibility =
        CASE (select app_private.app_role())
            WHEN 'sales'::text THEN 'sales'::text
            WHEN 'warehouse'::text THEN 'warehouse'::text
            WHEN 'finance'::text THEN 'finance'::text
            ELSE NULL::text
        END);

create or replace view public.order_events_api with (security_barrier = true) as
 SELECT e.id,
    e.seq,
    e.order_id,
    e.event_type,
    e.effective_at,
    e.recorded_at,
    e.actor_id,
    e.actor_role,
    e.department_id,
        CASE
            WHEN (select app_private.app_role()) <> 'warehouse'::text THEN e.previous_values
            ELSE NULL::jsonb
        END AS previous_values,
        CASE
            WHEN (select app_private.app_role()) <> 'warehouse'::text THEN e.new_values
            ELSE NULL::jsonb
        END AS new_values,
    e.reason,
    e.corrects_event_id
   FROM order_stage_events e
     JOIN orders o ON o.id = e.order_id
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.order_milestones_api with (security_barrier = true) as
 SELECT m.order_id,
    m.registered_at,
    m.warehouse_received_at,
    m.preparation_started_at,
    m.preparation_completed_at,
    m.ready_at,
    m.handover_at,
    m.delivered_at,
    m.verified_at,
    m.payment_confirmed_at,
    m.first_completed_at,
    m.latest_completed_at
   FROM app_private.order_milestones m
     JOIN orders o ON o.id = m.order_id
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.order_stage_snapshots_api with (security_barrier = true) as
 SELECT s.id,
    s.order_id,
    s.stage,
    s.entered_at,
    s.exited_at,
    s.outcome,
    s.department_id,
    s.target_seconds,
    s.warning_seconds,
    s.calendar_mode
   FROM order_stage_snapshots s
     JOIN orders o ON o.id = s.order_id
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.order_status_history_api with (security_barrier = true) as
 SELECT h.id,
    h.order_id,
    h.domain,
    h.from_value,
    h.to_value,
    h.event_id,
    h.effective_at,
    h.recorded_at,
    h.actor_id
   FROM order_status_history h
     JOIN orders o ON o.id = h.order_id
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.orders_api with (security_barrier = true) as
 SELECT o.id,
    o.order_number,
    o.customer_name,
        CASE
            WHEN app_private.can_see_phone((select app_private.app_role())) THEN o.customer_phone
            ELSE NULL::text
        END AS customer_phone,
    o.sales_representative_id,
    r.name AS sales_representative_name,
    o.submitted_at,
    o.registered_at,
    o.order_received_at,
    o.expected_collection_at,
    o.warehouse_status,
    o.delivery_status,
    o.delivery_confirmation_status,
    o.payment_status,
    o.order_status,
    o.responsible_department_id,
    d.code AS responsible_department_code,
    d.name AS responsible_department_name,
    o.delay_reason,
    o.order_description,
    o.order_type,
        CASE
            WHEN app_private.can_see_amount((select app_private.app_role())) THEN o.order_amount
            ELSE NULL::numeric
        END AS order_amount,
    o.currency,
        CASE
            WHEN app_private.can_see_internal((select app_private.app_role())) THEN o.notes
            ELSE NULL::text
        END AS notes,
        CASE
            WHEN app_private.can_see_internal((select app_private.app_role())) THEN o.additional_info
            ELSE NULL::jsonb
        END AS additional_info,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'sales_operations'::text]) THEN o.external_source
            ELSE NULL::text
        END AS external_source,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'sales_operations'::text]) THEN o.external_reference
            ELSE NULL::text
        END AS external_reference,
    o.source,
    o.created_by,
    o.created_at,
    o.updated_at,
    o.row_version,
    o.archived_at,
    o.import_batch_id,
    o.import_row_number
   FROM orders o
     JOIN sales_representatives r ON r.id = o.sales_representative_id
     LEFT JOIN departments d ON d.id = o.responsible_department_id
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.payment_confirmations_api with (security_barrier = true) as
 SELECT c.id,
    c.order_id,
    c.action,
    c.actor_id,
    c.at,
    c.reason,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text]) THEN c.amount
            ELSE NULL::numeric
        END AS amount,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text]) THEN c.currency
            ELSE NULL::bpchar
        END AS currency,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text]) THEN c.method
            ELSE NULL::text
        END AS method,
        CASE
            WHEN (select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text]) THEN c.evidence_ref
            ELSE NULL::text
        END AS evidence_ref,
    c.event_id
   FROM payment_confirmations c
     JOIN orders o ON o.id = c.order_id
  WHERE ((select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text, 'sales_operations'::text])) AND ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.payments_api with (security_barrier = true) as
 SELECT p.id,
    p.order_id,
    p.kind,
    p.amount,
    p.currency,
    p.received_at,
    p.reference,
    p.reverses_payment_id,
    p.recorded_by,
    p.recorded_at,
    p.reason
   FROM payments p
     JOIN orders o ON o.id = p.order_id
  WHERE ((select app_private.app_role()) = ANY (ARRAY['administrator'::text, 'finance'::text])) AND ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create or replace view public.pending_queue_api with (security_barrier = true) as
 WITH cfg AS (
         SELECT app_private.setting_number('collection_approaching_hours'::text) AS approaching_h,
            app_private.setting_number('long_wait_hours'::text) AS long_h
        ), base AS (
         SELECT o.id,
            o.order_number,
            o.customer_name,
            o.sales_representative_id,
            r.name AS sales_representative_name,
            o.submitted_at,
            o.registered_at,
            o.order_received_at,
            o.expected_collection_at,
            o.order_status,
            o.warehouse_status,
            o.delivery_status,
            o.delivery_confirmation_status,
            o.payment_status,
            o.responsible_department_id,
            d.code AS responsible_department_code,
            d.name AS responsible_department_name,
            o.delay_reason,
            o.row_version,
            o.updated_at,
            m.preparation_completed_at,
            m.handover_at,
                CASE o.order_status
                    WHEN 'New'::text THEN COALESCE(o.registered_at, o.submitted_at)
                    WHEN 'Pending Preparation'::text THEN m.warehouse_received_at
                    WHEN 'Preparing'::text THEN m.preparation_started_at
                    WHEN 'Ready for Collection'::text THEN m.ready_at
                    WHEN 'Delivered'::text THEN m.delivered_at
                    ELSE NULL::timestamp with time zone
                END AS stage_since,
            o.expected_collection_at IS NOT NULL AND o.expected_collection_at < now() AND o.delivery_status = 'Not Delivered'::text AS collection_overdue,
            cfg.approaching_h IS NOT NULL AND o.expected_collection_at IS NOT NULL AND o.expected_collection_at >= now() AND o.expected_collection_at < (now() + make_interval(hours => cfg.approaching_h::integer)) AND o.delivery_status = 'Not Delivered'::text AS collection_approaching,
            cfg.long_h AS long_wait_hours,
            ( SELECT max(e.effective_at) AS max
                   FROM app_private.valid_events e
                  WHERE e.order_id = o.id AND e.event_type = 'delay_reason_set'::text) AS delay_reason_at,
            sla.stage AS sla_stage,
            COALESCE(sla.sla_class, 'unavailable'::text) AS sla_class,
            sla.deadline_at AS sla_deadline_at,
            sla.elapsed_seconds AS sla_elapsed_seconds,
            sla.target_seconds AS sla_target_seconds,
            sla.calendar_mode AS sla_calendar_mode
           FROM orders o
             CROSS JOIN cfg
             JOIN sales_representatives r ON r.id = o.sales_representative_id
             LEFT JOIN departments d ON d.id = o.responsible_department_id
             LEFT JOIN app_private.order_milestones m ON m.order_id = o.id
             LEFT JOIN LATERAL ( SELECT i.snapshot_id,
                    i.order_id,
                    i.stage,
                    i.entered_at,
                    i.exited_at,
                    i.outcome,
                    i.department_id,
                    i.sla_setting_id,
                    i.target_seconds,
                    i.warning_seconds,
                    i.calendar_id,
                    i.calendar_mode,
                    i.is_open,
                    i.responsible_department_id,
                    i.elapsed_seconds,
                    i.deadline_at,
                    i.sla_class
                   FROM app_private.sla_intervals i
                  WHERE i.order_id = o.id AND i.is_open
                  ORDER BY (
                        CASE i.sla_class
                            WHEN 'breached'::text THEN 4
                            WHEN 'approaching'::text THEN 3
                            WHEN 'within'::text THEN 2
                            ELSE 1
                        END) DESC, i.deadline_at
                 LIMIT 1) sla ON true
          WHERE (o.order_status <> ALL (ARRAY['Completed'::text, 'Cancelled'::text])) AND o.archived_at IS NULL AND ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)))
        )
 SELECT id,
    order_number,
    customer_name,
    sales_representative_id,
    sales_representative_name,
    submitted_at,
    registered_at,
    order_received_at,
    expected_collection_at,
    order_status,
    warehouse_status,
    delivery_status,
    delivery_confirmation_status,
    payment_status,
    responsible_department_id,
    responsible_department_code,
    responsible_department_name,
    delay_reason,
    row_version,
    updated_at,
    preparation_completed_at,
    handover_at,
    stage_since,
    collection_overdue,
    collection_approaching,
    delay_reason_at,
    registered_at IS NOT NULL AND order_status = 'New'::text AS newly_registered,
    order_status = 'New'::text AS q_new,
    order_status = 'Pending Preparation'::text AS q_pending_preparation,
    order_status = 'Preparing'::text AS q_preparing,
    order_status = 'Ready for Collection'::text AS q_ready,
    delay_reason IS NOT NULL OR collection_overdue OR sla_class = 'breached'::text AS q_delayed,
    delivery_status = 'Delivered'::text AND delivery_confirmation_status = 'Pending Confirmation'::text AS q_pending_delivery_confirmation,
    delivery_status = 'Delivered'::text AND payment_status = 'Pending'::text AS q_pending_payment,
    GREATEST(0::numeric, EXTRACT(epoch FROM now() - stage_since))::bigint AS waiting_seconds,
    long_wait_hours IS NOT NULL AND stage_since IS NOT NULL AND (now() - stage_since) > make_interval(hours => long_wait_hours::integer) AS long_wait,
        CASE
            WHEN delay_reason IS NOT NULL OR collection_overdue OR sla_class = 'breached'::text THEN GREATEST(0::numeric, EXTRACT(epoch FROM now() - LEAST(
            CASE
                WHEN collection_overdue THEN expected_collection_at
                ELSE NULL::timestamp with time zone
            END, delay_reason_at,
            CASE
                WHEN sla_class = 'breached'::text THEN sla_deadline_at
                ELSE NULL::timestamp with time zone
            END)))::bigint
            ELSE NULL::bigint
        END AS delay_seconds,
    sla_class,
    sla_stage,
    sla_deadline_at,
    sla_elapsed_seconds,
    sla_target_seconds,
    sla_calendar_mode,
    sla_class = 'breached'::text AS sla_breached
   FROM base b;

create or replace view public.sla_performance_api with (security_barrier = true) as
 SELECT i.stage,
    COALESCE(i.responsible_department_id, i.department_id) AS responsible_department_id,
    d.code AS responsible_department_code,
    d.name AS responsible_department_name,
    (i.entered_at AT TIME ZONE 'Africa/Cairo'::text)::date AS entered_day,
    count(*)::integer AS intervals,
    count(*) FILTER (WHERE i.sla_class = 'within'::text)::integer AS within_sla,
    count(*) FILTER (WHERE i.sla_class = 'approaching'::text)::integer AS approaching,
    count(*) FILTER (WHERE i.sla_class = 'breached'::text)::integer AS breached,
    count(*) FILTER (WHERE i.sla_class = 'completed_within'::text)::integer AS completed_within,
    count(*) FILTER (WHERE i.sla_class = 'completed_outside'::text)::integer AS completed_outside,
    count(*) FILTER (WHERE i.sla_class = 'unavailable'::text)::integer AS unavailable,
    COALESCE(sum(i.elapsed_seconds) FILTER (WHERE NOT i.is_open AND i.sla_class <> 'unavailable'::text), 0::numeric)::bigint AS closed_elapsed_seconds,
    count(*) FILTER (WHERE NOT i.is_open AND i.sla_class <> 'unavailable'::text)::integer AS closed_measured
   FROM app_private.sla_intervals i
     JOIN orders o ON o.id = i.order_id
     LEFT JOIN departments d ON d.id = COALESCE(i.responsible_department_id, i.department_id)
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)))
  GROUP BY i.stage, (COALESCE(i.responsible_department_id, i.department_id)), d.code, d.name, ((i.entered_at AT TIME ZONE 'Africa/Cairo'::text)::date);

create or replace view public.sla_stage_status_api with (security_barrier = true) as
 SELECT i.snapshot_id,
    i.order_id,
    o.order_number,
    i.stage,
    i.entered_at,
    i.exited_at,
    i.is_open,
    i.target_seconds,
    i.warning_seconds,
    i.calendar_mode,
        CASE
            WHEN i.calendar_mode = 'working'::text THEN 'working hours'::text
            ELSE 'elapsed calendar time'::text
        END AS time_basis,
    i.elapsed_seconds,
    i.deadline_at,
    i.sla_class,
    COALESCE(i.responsible_department_id, i.department_id) AS responsible_department_id,
    d.code AS responsible_department_code,
    d.name AS responsible_department_name
   FROM app_private.sla_intervals i
     JOIN orders o ON o.id = i.order_id
     LEFT JOIN departments d ON d.id = COALESCE(i.responsible_department_id, i.department_id)
  WHERE ((select app_private.app_role()) in ('administrator', 'sales_operations')
   or ((select app_private.app_role()) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = auth.uid()))
   or ((select app_private.app_role()) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible(o.*)));

create index if not exists orders_updated_idx on public.orders (updated_at desc);

CREATE OR REPLACE FUNCTION public.history_events(p_actor uuid, p_filters jsonb DEFAULT '{}'::jsonb, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r jsonb; v_total int; f jsonb := coalesce(p_filters, '{}'::jsonb); v_role text; v_kind text[];
begin
  v_role := app_private.role_of(p_actor); if v_role is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_limit < 1 or p_limit > 50000 or p_offset < 0 then raise exception 'validation: bad paging' using errcode = 'SO004'; end if;
  v_kind := case when f ->> 'kind' is null or f ->> 'kind' = '' then null else case f ->> 'kind' when 'status' then array['order_submitted','order_created','order_registered','warehouse_received','preparation_started','preparation_completed','ready_for_collection','customer_handover','delivery_recorded','delivery_reversed','order_completed','order_reopened','order_cancelled','order_uncancelled']
    when 'verification' then array['delivery_verified','delivery_verification_reversed'] when 'payment' then array['payment_confirmed','payment_reversed'] when 'corrections' then array['correction_applied']
    when 'assignments' then array['rep_reassigned','department_reassigned'] when 'cancellations' then array['order_cancelled','order_uncancelled'] else array[f ->> 'kind'] end end;
  with e as materialized (
    select ev.id, ev.seq, ev.order_id, o.order_number, o.customer_name, ev.event_type, ev.effective_at, ev.recorded_at, ev.actor_id, p.full_name as actor_name, ev.actor_role, dp.code as dept_code, dp.name as dept_name, ev.reason, ev.corrects_event_id,
           case when v_role <> 'warehouse' then ev.previous_values end as previous_values, case when v_role <> 'warehouse' then ev.new_values end as new_values,
           o.order_status as current_status, o.payment_status as current_payment, o.delivery_confirmation_status as current_verification, sr.name as rep_name
    from public.order_stage_events ev join public.orders o on o.id = ev.order_id left join public.profiles p on p.id = ev.actor_id left join public.departments dp on dp.id = ev.department_id left join public.sales_representatives sr on sr.id = o.sales_representative_id
    where ((select app_private.role_of(p_actor)) in ('administrator', 'sales_operations')
   or ((select app_private.role_of(p_actor)) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = p_actor))
   or ((select app_private.role_of(p_actor)) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible_for(p_actor, o)))
      and (f ->> 'from' is null or ev.effective_at >= (f ->> 'from')::timestamptz) and (f ->> 'to' is null or ev.effective_at < (f ->> 'to')::timestamptz)
      and (f ->> 'order' is null or o.order_number ilike '%' || (f ->> 'order') || '%') and (f ->> 'customer' is null or o.customer_name ilike '%' || (f ->> 'customer') || '%')
      and (f ->> 'rep' is null or o.sales_representative_id = (f ->> 'rep')::uuid) and (f ->> 'dept' is null or dp.code = f ->> 'dept') and (f ->> 'status' is null or o.order_status = f ->> 'status')
      and (f ->> 'payment' is null or o.payment_status = f ->> 'payment') and (f ->> 'verification' is null or o.delivery_confirmation_status = f ->> 'verification')
      and (f ->> 'user' is null or ev.actor_id::text = f ->> 'user' or p.full_name ilike '%' || (f ->> 'user') || '%') and (v_kind is null or ev.event_type = any (v_kind))),
  pg as (select * from e order by e.effective_at desc, e.seq desc limit p_limit offset p_offset)
  select (select count(*) from e)::int, coalesce(jsonb_agg(to_jsonb(pg) order by pg.effective_at desc, pg.seq desc), '[]'::jsonb) into v_total, r from pg;
  return jsonb_build_object('total', v_total, 'rows', r);
end $function$;

CREATE OR REPLACE FUNCTION app_private.history_state(p_actor uuid, p_as_of timestamp with time zone, p_basis text)
 RETURNS TABLE(order_id uuid, order_number text, customer_name text, rep_id uuid, rep_name text, dept_code text, current_status text, registered_at timestamp with time zone, wh_received_at timestamp with time zone, prep_start_at timestamp with time zone, ready_at timestamp with time zone, delivered_at timestamp with time zone, verified_at timestamp with time zone, paid_at timestamp with time zone, cancelled_at timestamp with time zone, status_at text, verification_at text, payment_at text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if p_basis not in ('recorded', 'corrected') then raise exception 'validation: basis must be recorded or corrected' using errcode = 'SO004'; end if;
  return query
  select s.order_id, s.order_number, s.customer_name, s.rep_id, s.rep_name, s.dept_code, s.current_status, s.registered_at, s.wh_received_at, s.prep_start_at, s.ready_at, s.delivered_at, s.verified_at, s.paid_at, s.cancelled_at,
    case when s.cancelled_at is not null then 'Cancelled' when s.delivered_at is not null and s.verified_at is not null and s.paid_at is not null then 'Completed' when s.delivered_at is not null then 'Delivered'
         when s.ready_at is not null then 'Ready for Collection' when s.prep_start_at is not null then 'Preparing' when s.wh_received_at is not null then 'Pending Preparation' when s.registered_at is not null then 'Registered' else 'New' end,
    case when s.delivered_at is not null and s.verified_at is not null then 'Confirmed' else 'Pending Confirmation' end, case when s.delivered_at is not null and s.paid_at is not null then 'Confirmed' else 'Pending' end, s.created_at
  from (select o.id as order_id, o.order_number, o.customer_name, o.sales_representative_id as rep_id, sr.name as rep_name,
      (select dp.code from public.departments dp where dp.id = (select e.department_id from public.order_stage_events e where e.order_id = o.id and e.department_id is not null
          and case p_basis when 'recorded' then e.recorded_at < p_as_of and e.effective_at < p_as_of else e.effective_at < p_as_of end order by e.effective_at desc, e.seq desc limit 1)) as dept_code, o.order_status as current_status,
      app_private.hist_at(o.id, 'order_registered', p_as_of, p_basis, '{}') as registered_at, app_private.hist_at(o.id, 'warehouse_received', p_as_of, p_basis, '{}') as wh_received_at, app_private.hist_at(o.id, 'preparation_started', p_as_of, p_basis, '{}') as prep_start_at,
      app_private.hist_at(o.id, 'ready_for_collection', p_as_of, p_basis, '{}') as ready_at, app_private.hist_at(o.id, 'delivery_recorded', p_as_of, p_basis, array['delivery_reversed']) as delivered_at,
      app_private.hist_at(o.id, 'delivery_verified', p_as_of, p_basis, array['delivery_verification_reversed', 'delivery_reversed']) as verified_at, app_private.hist_at(o.id, 'payment_confirmed', p_as_of, p_basis, array['payment_reversed', 'delivery_reversed']) as paid_at,
      app_private.hist_at(o.id, 'order_cancelled', p_as_of, p_basis, array['order_uncancelled']) as cancelled_at, o.created_at
    from public.orders o left join public.sales_representatives sr on sr.id = o.sales_representative_id
    where o.created_at < p_as_of and ((select app_private.role_of(p_actor)) in ('administrator', 'sales_operations')
   or ((select app_private.role_of(p_actor)) = 'sales' and o.sales_representative_id in (select r.id from public.sales_representatives r where r.profile_id = p_actor))
   or ((select app_private.role_of(p_actor)) not in ('administrator', 'sales_operations', 'sales') and app_private.order_visible_for(p_actor, o)))) s;
end $function$;
