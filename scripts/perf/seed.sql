-- Synthetic large dataset for benchmarking (local scratch database only). Deterministic. :n = number of orders.
select setseed(0.42);
create temp table _base as
select g, gen_random_uuid() as id, ('2026-01-01'::timestamptz + (random() * 355) * interval '1 day') as r,
       random() as p_reg, random() as p_wh, random() as p_ps, random() as p_rd, random() as p_dl, random() as p_vf, random() as p_pay, random() as amt, random() as rp, random() as ex
from generate_series(1, :n) g;
insert into public.orders (id, customer_name, customer_phone, sales_representative_id, order_received_at, order_description, created_by, created_at, submitted_at, expected_collection_at, order_amount, currency)
select b.id, 'Customer ' || (b.g % 2000) || ' Trading', '0100' || lpad((b.g % 10000000)::text, 7, '0'), (select id from public.sales_representatives order by name offset (b.g % 8) limit 1), b.r, 'item ' || b.g,
       (select id from public.profiles where role = 'administrator' limit 1), b.r, b.r, case when b.ex < 0.8 then b.r + (1 + (b.ex * 10)::int) * interval '1 day' end, case when b.amt < 0.1 then null else round((100 + b.amt * 4900)::numeric, 2) end, case when b.g % 9 = 0 then 'USD' else 'EGP' end
from _base b;
create temp table _t as
select b.*, b.r + (b.p_reg * 6) * interval '1 hour' as t_reg, b.r + (b.p_reg * 6 + 1 + b.p_wh * 20) * interval '1 hour' as t_wh,
       b.r + (b.p_reg * 6 + 1 + b.p_wh * 20 + 1 + b.p_ps * 30) * interval '1 hour' as t_ps, b.r + (b.p_reg * 6 + 1 + b.p_wh * 20 + 1 + b.p_ps * 30 + 1 + b.p_rd * 24) * interval '1 hour' as t_rd,
       b.r + (b.p_reg * 6 + 1 + b.p_wh * 20 + 1 + b.p_ps * 30 + 1 + b.p_rd * 24 + 1 + b.p_dl * 48) * interval '1 hour' as t_dl
from _base b;
create temp table _e as
select t.id, v.type, v.at, row_number() over (partition by t.id order by v.at) as rn from _t t cross join lateral (values
  ('order_registered', t.t_reg, t.p_reg < 0.95), ('warehouse_received', t.t_wh, t.p_reg < 0.95 and t.p_wh < 0.92), ('preparation_started', t.t_ps, t.p_reg < 0.95 and t.p_wh < 0.92 and t.p_ps < 0.92),
  ('ready_for_collection', t.t_rd, t.p_reg < 0.95 and t.p_wh < 0.92 and t.p_ps < 0.92 and t.p_rd < 0.9), ('delivery_recorded', t.t_dl, t.p_reg < 0.95 and t.p_wh < 0.92 and t.p_ps < 0.92 and t.p_rd < 0.9 and t.p_dl < 0.85),
  ('delivery_verified', t.t_dl + (1 + t.p_vf * 40) * interval '1 hour', t.p_reg < 0.95 and t.p_wh < 0.92 and t.p_ps < 0.92 and t.p_rd < 0.9 and t.p_dl < 0.85 and t.p_vf < 0.8),
  ('payment_confirmed', t.t_dl + (2 + t.p_pay * 90) * interval '1 hour', t.p_reg < 0.95 and t.p_wh < 0.92 and t.p_ps < 0.92 and t.p_rd < 0.9 and t.p_dl < 0.85 and t.p_pay < 0.7)) v(type, at, ok) where v.ok and v.at < now();
insert into public.order_stage_events (order_id, event_type, effective_at, recorded_at, actor_id, actor_role, department_id, reason)
select e.id, e.type, e.at, e.at, (select id from public.profiles where role = 'administrator' limit 1), 'administrator',
       (select id from public.departments where code = case e.type when 'order_registered' then 'sales_operations' when 'delivery_verified' then 'sales_operations' when 'payment_confirmed' then 'finance' else 'warehouse' end), 'bench'
from _e e order by e.at;
insert into public.payment_confirmations (order_id, action, actor_id, at, reason, amount, currency, event_id)
select ev.order_id, 'confirmed', (select id from public.profiles where role = 'finance' limit 1), ev.effective_at, null, o.order_amount, case when o.order_amount is null then null else o.currency end, ev.id
from public.order_stage_events ev join public.orders o on o.id = ev.order_id where ev.event_type = 'payment_confirmed' and ev.reason = 'bench';
analyze;
