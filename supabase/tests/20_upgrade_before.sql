-- state created under migrations 0001-0004, BEFORE 0005 is applied
set t.suite = 'upgrade';
insert into auth.users(id,email) values ('00000000-0000-0000-0000-0000000000b1','u@test.invalid');
insert into public.profiles(id,full_name,role) values ('00000000-0000-0000-0000-0000000000b1','Upg','administrator');
insert into public.sales_representatives(id,name) values ('20000000-0000-0000-0000-0000000000b1','Rep U');
insert into public.orders(id,customer_name,customer_phone,sales_representative_id,order_received_at,created_by,order_amount,currency)
 values ('70000000-0000-0000-0000-000000000001','Upg Cust','0100999','20000000-0000-0000-0000-0000000000b1','2026-01-31 22:00+00','00000000-0000-0000-0000-0000000000b1',123.45,'EGP');
insert into public.order_stage_events(order_id,event_type,effective_at,actor_id) values ('70000000-0000-0000-0000-000000000001','order_submitted','2026-01-31 21:00:00.5+00','00000000-0000-0000-0000-0000000000b1');
create table t.snap as select o.order_number, o.created_at, o.version, e.effective_at, e.recorded_at from public.orders o join public.order_stage_events e on e.order_id=o.id;
select t.check('U00 pre-upgrade rows present', (select count(*) from t.snap)=1);
