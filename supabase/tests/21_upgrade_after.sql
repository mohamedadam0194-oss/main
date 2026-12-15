set t.suite = 'upgrade';
select t.check('U01 order row identical after upgrade', (select count(*) from public.orders o join t.snap s on s.order_number=o.order_number and s.created_at=o.created_at and s.version=o.version)=1);
select t.check('U02 event effective_at AND recorded_at preserved across upgrade', (select count(*) from public.order_stage_events e join t.snap s on s.effective_at=e.effective_at and s.recorded_at=e.recorded_at)=1);
select t.check('U03 amount/phone preserved', (select order_amount=123.45 and customer_phone='0100999' from public.orders));
select t.check('U04 new indexes created by upgrade', (select count(*) from pg_indexes where schemaname='public' and indexname in ('orders_received_at_idx','order_events_order_idx','orders_pending_payment_idx'))=3);
select t.check('U05 view exists after upgrade and returns the row', (select count(*) from public.orders_queue_v)=1);
select t.check('U06 RLS still enforced after upgrade', not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not (c.relrowsecurity and c.relforcerowsecurity)));
