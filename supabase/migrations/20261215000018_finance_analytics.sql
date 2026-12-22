-- Part 16 / migration 18: Finance analytics. Same rules as migrations 14-17: sets of orders per (metric, segment), scoped to the ACTOR, service-role only; nothing reads updated_at.
-- MONEY RULES (OD-55..60, defaults pending owner confirmation):
--   order value        orders.order_amount (what was entered on the order)                 visible to roles that may see amounts (administrator, sales_operations, sales, finance)
--   confirmed receipt  the amount on the in-force payment confirmation record, in ITS OWN currency   visible to administrator and finance only (as payment_confirmations_api already enforces)
--   receipts ledger    public.payments (partial receipts; reversal rows subtract)                      administrator and finance only
--   outstanding balance  delivered, not yet payment-confirmed order: order value - net ledger receipts in the order's currency (never below 0).
--                      Unsupported when the ledger holds another currency or a negative net: listed, never summed. A CONFIRMED order is settled by Finance's confirmation: a smaller receipt is a
--                      variance to explain, never a collectible balance (no partial-settlement rule is approved).
--   Missing amounts are counted, never zero; a recorded 0 is a genuine zero. Currencies are never added together. Totals state their coverage.
--   Reversals: a receipt exists only while the latest valid confirmation event is not reversed, AS OF the cutoff; repeated confirmations count once (the latest record in force).
-- Also closes two permission gaps found while reviewing: money-valued sets from Part 14 (order_value) and this part are only released by kpi_members_all to roles allowed to see them,
-- and kpi_money (Part 13) now reads the confirmation record as of the cutoff and releases confirmed amounts to administrator and finance only.

create or replace function app_private.kpi_fin_rows(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (order_id uuid, order_number text, delivered_at timestamptz, verified_at timestamptz, paid_at timestamptz, cancelled_at timestamptz, order_amount numeric, order_ccy text,
  rec_amount numeric, rec_ccy text, has_record boolean, reversed_now boolean, ledger_same numeric, ledger_other boolean, pay_target bigint, pay_warning bigint, pay_elapsed bigint, clock timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
  v_clock timestamptz := case when p_mode = 'current' then now() else p_to end;
begin
  if p_mode not in ('asof','current') then raise exception 'validation: mode must be asof or current' using errcode = 'SO004'; end if;
  if p_from is null or p_to is null or p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  return query
  with a as (
    select x.*, o.order_amount as amt, o.currency::text as occy
    from app_private.kpi_facts(p_actor, c) x join public.orders o on o.id = x.order_id
    where (p_filters ->> 'rep' is null or x.rep_id = (p_filters ->> 'rep')::uuid)
      and (p_filters ->> 'dept' is null or x.dept_id = (p_filters ->> 'dept')::uuid)
      and (p_filters ->> 'warehouse' is null or x.warehouse_status = p_filters ->> 'warehouse')
      and (p_filters ->> 'delivery' is null or (p_filters ->> 'delivery' = 'delivered') = (x.delivered_at is not null))
      and (p_filters ->> 'verification' is null or (p_filters ->> 'verification' = 'confirmed') = (x.verified_at is not null))
      and (p_filters ->> 'payment' is null or (p_filters ->> 'payment' = 'confirmed') = (x.paid_at is not null))
      and (p_filters ->> 'sla' is null or x.sla_class = p_filters ->> 'sla')
  )
  select a.order_id, a.order_number, a.delivered_at, a.verified_at, a.paid_at, a.cancelled_at, a.amt, a.occy,
    rc.amount, rc.currency::text, (rc.order_id is not null),
    (a.paid_at is null and exists (select 1 from public.order_stage_events e where e.order_id = a.order_id and e.event_type = 'payment_reversed' and e.recorded_at < c)),
    coalesce(l.net_same, 0), coalesce(l.other, false), sn.target_seconds, sn.warning_seconds,
    case when sn.id is not null then app_private.sla_elapsed(sn.calendar_id, sn.calendar_mode, sn.entered_at, least(c, now())) end, v_clock
  from a
  left join lateral (select pc.order_id, pc.amount, pc.currency from public.payment_confirmations pc where pc.order_id = a.order_id and pc.action = 'confirmed' and pc.at < c order by pc.at desc, pc.id desc limit 1) rc on a.paid_at is not null
  left join lateral (select sum(case when p.currency = a.occy then case p.kind when 'receipt' then p.amount else - p.amount end end) as net_same, coalesce(bool_or(p.currency <> a.occy), false) as other
                     from public.payments p where p.order_id = a.order_id and p.received_at < c) l on true
  left join lateral (select s.* from public.order_stage_snapshots s where s.order_id = a.order_id and s.stage = 'delivery_to_payment' and s.entered_at < c and (s.exited_at is null or s.exited_at >= c) order by s.entered_at desc limit 1) sn
    on a.paid_at is null and a.delivered_at is not null;
end $$;

create or replace function app_private.kpi_members_fin(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
begin
  return query
  with r as materialized (select * from app_private.kpi_fin_rows(p_actor, p_from, p_to, p_filters, p_mode)),
  f as (select * from r where r.cancelled_at is null),
  d as (select * from f where f.delivered_at >= p_from and f.delivered_at < p_to),
  pend as (select f.*, case when f.clock >= f.delivered_at then extract(epoch from f.clock - f.delivered_at) end as age,
                  app_private.sla_classify(f.pay_target, f.pay_warning, f.pay_elapsed, false) as cls from f where f.delivered_at is not null and f.paid_at is null),
  conf as (select * from f where f.paid_at >= p_from and f.paid_at < p_to)
  select 'fin_status', case when d.paid_at is not null then 'confirmed' when d.reversed_now then 'reversed' when d.verified_at is not null then 'pending_verified' else 'pending_unverified' end, d.order_id, d.order_number, null::numeric, d.delivered_at from d
  union all select 'fin_confirmed', 'orders', x.order_id, x.order_number, null, x.paid_at from conf x
  union all select 'fin_confirmed', case when x.verified_at is null then 'verification_pending' else 'verification_confirmed' end, x.order_id, x.order_number, null, x.paid_at from conf x
  union all select 'fin_pending', 'orders', p.order_id, p.order_number, p.age, p.delivered_at from pend p
  union all select 'fin_pending', case when p.verified_at is null then 'verification_pending' else 'verification_confirmed' end, p.order_id, p.order_number, p.age, p.delivered_at from pend p
  union all select 'fin_pending', 'with_target', p.order_id, p.order_number, p.age, p.delivered_at from pend p where p.cls <> 'unavailable'
  union all select 'fin_pending', 'approaching', p.order_id, p.order_number, p.age, p.delivered_at from pend p where p.cls = 'approaching'
  union all select 'fin_pending', 'overdue', p.order_id, p.order_number, p.age, p.delivered_at from pend p where p.cls = 'breached'
  union all select 'fin_value', case when d.order_amount is null then 'missing' else 'recorded' end, d.order_id, d.order_number, d.order_amount, d.delivered_at from d
  union all select 'fin_receipt', case when x.rec_amount is null then 'missing' else 'recorded' end, x.order_id, x.order_number, x.rec_amount, x.paid_at from conf x
  union all select 'fin_receipt', 'currency_mismatch', x.order_id, x.order_number, x.rec_amount, x.paid_at from conf x where x.rec_amount is not null and x.rec_ccy <> x.order_ccy
  union all select 'fin_receipt', 'variance', x.order_id, x.order_number, x.rec_amount - x.order_amount, x.paid_at from conf x where x.rec_amount is not null and x.order_amount is not null and x.rec_ccy = x.order_ccy and x.rec_amount <> x.order_amount
  union all select 'fin_balance', case when p.order_amount is null then 'missing' when p.ledger_other or p.ledger_same < 0 then 'unsupported' else 'recorded' end, p.order_id, p.order_number,
      case when p.order_amount is not null and not p.ledger_other and p.ledger_same >= 0 then greatest(p.order_amount - p.ledger_same, 0) end, p.delivered_at from pend p
  union all select 'fin_balance', 'overpaid', p.order_id, p.order_number, p.ledger_same - p.order_amount, p.delivered_at from pend p where p.order_amount is not null and not p.ledger_other and p.ledger_same > p.order_amount
  union all select 'fin_ledger', 'orders', x.order_id, x.order_number, null, (select max(p.received_at) from public.payments p where p.order_id = x.order_id and p.received_at >= p_from and p.received_at < p_to and p.received_at < c)
    from f x where exists (select 1 from public.payments p where p.order_id = x.order_id and p.received_at >= p_from and p.received_at < p_to and p.received_at < c);
end $$;

-- The single choke point: money-valued sets are released only to the roles that may see them. Everything (segments, drill-downs, series, stats, histograms) reads this function.
create or replace function app_private.kpi_members_all(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb, p_mode text)
returns table (metric text, segment text, order_id uuid, order_number text, value_seconds numeric, at timestamptz)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_role text := coalesce(app_private.role_of(p_actor), '');
begin
  return query
  select u.* from (
    select * from app_private.kpi_members(p_actor, p_from, p_to, p_filters, p_mode)
    union all select * from app_private.kpi_members_ext(p_actor, p_from, p_to, p_filters, p_mode)
    union all select * from app_private.kpi_members_sales(p_actor, p_from, p_to, p_filters, p_mode)
    union all select * from app_private.kpi_members_wh(p_actor, p_from, p_to, p_filters, p_mode)
    union all select * from app_private.kpi_members_fin(p_actor, p_from, p_to, p_filters, p_mode)) u
  where case when u.metric in ('order_value', 'fin_value') then app_private.can_see_amount(v_role)
             when u.metric in ('fin_receipt', 'fin_balance', 'fin_ledger') then v_role in ('administrator', 'finance') else true end;
end $$;

-- Totals per currency, from the same per-order rows as the sets (so a total always reconciles to its listed orders). NULL blocks are not visible to the caller's role.
create or replace function public.kpi_finance_money(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_role text; v_value boolean; v_rec boolean; r jsonb; c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
begin
  v_role := app_private.role_of(p_actor); if v_role is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  v_value := app_private.can_see_amount(v_role); v_rec := v_role in ('administrator', 'finance');
  if not v_value then return jsonb_build_object('order_value_visible', false, 'receipts_visible', false, 'currencies', '[]'::jsonb); end if;
  with rows_ as materialized (select * from app_private.kpi_fin_rows(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode)),
  f as (select * from rows_ where cancelled_at is null),
  ov as (select order_ccy as ccy, sum(order_amount) as total, count(order_amount)::int as n from f where delivered_at >= p_from and delivered_at < p_to group by order_ccy),
  pv as (select order_ccy as ccy, sum(order_amount) as total, count(order_amount)::int as n from f where delivered_at is not null and paid_at is null group by order_ccy),
  rc as (select rec_ccy as ccy, sum(rec_amount) as total, count(rec_amount)::int as n from f where v_rec and paid_at >= p_from and paid_at < p_to and rec_amount is not null group by rec_ccy),
  bl as (select order_ccy as ccy, sum(greatest(order_amount - ledger_same, 0)) as total, count(*)::int as n, count(*) filter (where ledger_same > order_amount)::int as overpaid
         from f where v_rec and delivered_at is not null and paid_at is null and order_amount is not null and not ledger_other and ledger_same >= 0 group by order_ccy),
  lg as (select p.currency::text as ccy, sum(case p.kind when 'receipt' then p.amount else - p.amount end) as total, count(distinct p.order_id)::int as n
         from public.payments p join f on f.order_id = p.order_id where v_rec and p.received_at >= p_from and p.received_at < p_to and p.received_at < c group by p.currency),
  cc as (select ccy from ov union select ccy from pv union select ccy from rc union select ccy from bl union select ccy from lg)
  select jsonb_build_object('order_value_visible', true, 'receipts_visible', v_rec, 'payment_sla_configured', exists (select 1 from public.sla_settings where active and stage = 'delivery_to_payment'),
    'currencies', coalesce(jsonb_agg(jsonb_build_object('currency', cc.ccy,
      'order_value', (select jsonb_build_object('total', ov.total, 'n', ov.n) from ov where ov.ccy = cc.ccy), 'pending_value', (select jsonb_build_object('total', pv.total, 'n', pv.n) from pv where pv.ccy = cc.ccy),
      'receipts', (select jsonb_build_object('total', rc.total, 'n', rc.n) from rc where rc.ccy = cc.ccy), 'balance', (select jsonb_build_object('total', bl.total, 'n', bl.n, 'overpaid', bl.overpaid) from bl where bl.ccy = cc.ccy),
      'ledger', (select jsonb_build_object('total', lg.total, 'n', lg.n) from lg where lg.ccy = cc.ccy)) order by cc.ccy), '[]'::jsonb)) into r
  from cc;
  return coalesce(r, jsonb_build_object('order_value_visible', true, 'receipts_visible', v_rec, 'payment_sla_configured', false, 'currencies', '[]'::jsonb));
end $$;

-- Collections per bucket: confirmed receipts (by confirmation time, in-force record, own currency) and ledger receipts (by received_at, net of reversals). Administrator and finance only.
create or replace function public.kpi_collections_series(p_actor uuid, p_bucket text, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare tz constant text := 'Africa/Cairo'; v_role text; v_axis jsonb; v_rows jsonb; v_first date; v_last date; v_step interval; v_n int; c timestamptz := case when p_mode = 'current' then 'infinity'::timestamptz else p_to end;
begin
  v_role := app_private.role_of(p_actor); if v_role is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if p_bucket not in ('day','week','month') then raise exception 'validation: bucket must be day, week or month' using errcode = 'SO004'; end if;
  if p_to <= p_from then raise exception 'validation: range must be a non-empty half-open interval' using errcode = 'SO004'; end if;
  v_first := app_private.kpi_bucket(p_from at time zone tz, p_bucket); v_last := app_private.kpi_bucket((p_to - interval '1 microsecond') at time zone tz, p_bucket);
  v_step := case p_bucket when 'day' then interval '1 day' when 'week' then interval '7 days' else interval '1 month' end;
  select count(*) into v_n from generate_series(v_first::timestamp, v_last::timestamp, v_step); if v_n > 400 then raise exception 'validation: % buckets is too many (max 400)', v_n using errcode = 'SO004'; end if;
  select jsonb_agg(to_char(g, 'YYYY-MM-DD') order by g) into v_axis from generate_series(v_first::timestamp, v_last::timestamp, v_step) g;
  if v_role not in ('administrator', 'finance') then return jsonb_build_object('receipts_visible', false, 'axis', v_axis, 'rows', '[]'::jsonb); end if;
  with rows_ as materialized (select * from app_private.kpi_fin_rows(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode)), f as (select * from rows_ where cancelled_at is null),
  conf as (select app_private.kpi_bucket(f.paid_at at time zone tz, p_bucket) as bk, f.rec_ccy as ccy, sum(f.rec_amount) as total, count(f.rec_amount)::int as n_recorded, count(*) filter (where f.rec_amount is null)::int as n_missing
           from f where f.paid_at >= p_from and f.paid_at < p_to group by 1, 2),
  led as (select app_private.kpi_bucket(p.received_at at time zone tz, p_bucket) as bk, p.currency::text as ccy, sum(case p.kind when 'receipt' then p.amount else - p.amount end) as total, count(distinct p.order_id)::int as n
          from public.payments p join f on f.order_id = p.order_id where p.received_at >= p_from and p.received_at < p_to and p.received_at < c group by 1, 2)
  select coalesce(jsonb_agg(x.j), '[]'::jsonb) into v_rows from (
    select jsonb_build_object('kind', 'confirmed', 'bucket', to_char(bk, 'YYYY-MM-DD'), 'currency', ccy, 'total', total, 'n_recorded', n_recorded, 'n_missing', n_missing) as j from conf
    union all select jsonb_build_object('kind', 'ledger', 'bucket', to_char(bk, 'YYYY-MM-DD'), 'currency', ccy, 'total', total, 'n_recorded', n, 'n_missing', 0) from led) x;
  return jsonb_build_object('receipts_visible', true, 'axis', v_axis, 'rows', v_rows);
end $$;

-- Part 13's dashboard panel: same shape as before, now (a) as of the cutoff, (b) confirmed amounts for administrator and finance only.
create or replace function public.kpi_money(p_actor uuid, p_from timestamptz, p_to timestamptz, p_filters jsonb default '{}'::jsonb, p_mode text default 'asof') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_role text; v_rec boolean; r jsonb;
begin
  v_role := app_private.role_of(p_actor); if v_role is null then raise exception 'forbidden: unknown or inactive actor' using errcode = 'SO003'; end if;
  if not app_private.can_see_amount(v_role) then return jsonb_build_object('visible', false, 'receipts_visible', false, 'currencies', '[]'::jsonb); end if; v_rec := v_role in ('administrator', 'finance');
  with rows_ as materialized (select * from app_private.kpi_fin_rows(p_actor, p_from, p_to, coalesce(p_filters, '{}'::jsonb), p_mode)), f as (select * from rows_ where cancelled_at is null),
  conf as (select rec_ccy as cur, sum(rec_amount) as total, count(rec_amount)::int as n from f where v_rec and delivered_at >= p_from and delivered_at < p_to and paid_at is not null and rec_amount is not null group by rec_ccy),
  pen as (select order_ccy as cur, sum(order_amount) as total, count(order_amount)::int as n from f where delivered_at >= p_from and delivered_at < p_to and delivered_at is not null and paid_at is null and order_amount is not null group by order_ccy),
  cc as (select cur from conf union select cur from pen)
  select jsonb_build_object('visible', true, 'receipts_visible', v_rec,
    'currencies', coalesce((select jsonb_agg(jsonb_build_object('currency', cc.cur, 'confirmed_amount', coalesce(conf.total, 0), 'confirmed_with_amount', coalesce(conf.n, 0), 'pending_amount', coalesce(pen.total, 0), 'pending_with_amount', coalesce(pen.n, 0)) order by cc.cur)
                            from cc left join conf on conf.cur = cc.cur left join pen on pen.cur = cc.cur), '[]'::jsonb),
    'confirmed_without_amount', case when v_rec then (select count(*) from f where delivered_at >= p_from and delivered_at < p_to and paid_at is not null and rec_amount is null) end,
    'pending_without_amount', (select count(*) from f where delivered_at >= p_from and delivered_at < p_to and delivered_at is not null and paid_at is null and order_amount is null)) into r;
  return r;
end $$;

revoke all on function app_private.kpi_fin_rows(uuid,timestamptz,timestamptz,jsonb,text), app_private.kpi_members_fin(uuid,timestamptz,timestamptz,jsonb,text) from public, anon, authenticated;
revoke all on function public.kpi_finance_money(uuid,timestamptz,timestamptz,jsonb,text), public.kpi_collections_series(uuid,text,timestamptz,timestamptz,jsonb,text) from public, anon, authenticated;
grant execute on function app_private.kpi_fin_rows(uuid,timestamptz,timestamptz,jsonb,text), app_private.kpi_members_fin(uuid,timestamptz,timestamptz,jsonb,text) to service_role;
grant execute on function public.kpi_finance_money(uuid,timestamptz,timestamptz,jsonb,text), public.kpi_collections_series(uuid,text,timestamptz,timestamptz,jsonb,text) to service_role;
