set t.suite = 'schema';
-- ---------- fixtures (isolated: exist only in the throwaway test database) ----------
insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000a1','admin@test.invalid'),
 ('00000000-0000-0000-0000-0000000000a2','sales@test.invalid');
insert into public.departments(id,code,name) values
 ('10000000-0000-0000-0000-000000000001','sales','Sales'),
 ('10000000-0000-0000-0000-000000000002','warehouse','Warehouse'),
 ('10000000-0000-0000-0000-000000000003','finance','Finance');
insert into public.profiles(id,full_name,role,department_id) values
 ('00000000-0000-0000-0000-0000000000a1','Test Admin','administrator','10000000-0000-0000-0000-000000000001'),
 ('00000000-0000-0000-0000-0000000000a2','Test Sales','sales','10000000-0000-0000-0000-000000000001');
insert into public.sales_representatives(id,name) values ('20000000-0000-0000-0000-000000000001','Rep One');

create function t.mk_order(p_suffix text default '') returns uuid language plpgsql as $$
declare v uuid; begin
  insert into public.orders(customer_name,customer_phone,sales_representative_id,order_received_at,created_by)
  values ('Cust'||p_suffix,'0100'||p_suffix,'20000000-0000-0000-0000-000000000001','2026-01-31 22:00+00','00000000-0000-0000-0000-0000000000a1')
  returning id into v; return v; end $$;

-- ---------- structure ----------
select t.check('S01 all 13 required tables exist', (select count(*) from information_schema.tables where table_schema='public' and table_name in
 ('orders','sales_representatives','profiles','delivery_confirmations','payment_confirmations','order_status_history','order_stage_events',
  'operational_notes','activity_logs','departments','sla_settings','import_batches','import_errors'))=13);
select t.check('S02 extra tables exist (assignments, payments, sla history, snapshots, calendars)', (select count(*) from information_schema.tables where table_schema='public' and table_name in
 ('order_assignments','payments','sla_settings_history','order_stage_snapshots','business_calendars','calendar_holidays'))=6);
select t.check('S03 RLS enabled AND forced on every public table', not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind='r' and not (c.relrowsecurity and c.relforcerowsecurity)));
select t.check('S04 anon/authenticated hold no privilege on any public table or view', not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in ('r','v') and (has_table_privilege('anon',c.oid,'select,insert,update,delete') or has_table_privilege('authenticated',c.oid,'select,insert,update,delete'))));
select t.throws('S05 authenticated cannot read orders (deny by default)','select * from public.orders','42501','authenticated');
select t.throws('S06 anon cannot read profiles','select * from public.profiles','42501','anon');
select t.throws('S07 authenticated cannot insert orders','insert into public.orders(customer_name,customer_phone,sales_representative_id,order_received_at,created_by) values (''x'',''1'',''20000000-0000-0000-0000-000000000001'',now(),''00000000-0000-0000-0000-0000000000a1'')','42501','authenticated');
select t.check('S08 orders.customer_phone is text', (select data_type from information_schema.columns where table_name='orders' and column_name='customer_phone')='text');

-- ---------- order number / phone ----------
select t.works('N01 insert 100 orders', $$select t.mk_order(g::text) from generate_series(1,100) g$$);
select t.check('N02 order_number unique & generated (100 distinct, format)', (select count(distinct order_number)=100 and bool_and(order_number ~ '^ORD-[0-9]{8}$') from public.orders));
select t.throws('N03 duplicate order_number rejected', $$insert into public.orders(order_number,customer_name,customer_phone,sales_representative_id,order_received_at,created_by)
  select order_number,'d','1',sales_representative_id,now(),created_by from public.orders limit 1$$,'23505');
select t.check('N04 phone preserved exactly (leading zeros/plus)', (select count(*) from public.orders where customer_phone='01001') = 1);
insert into public.orders(customer_name,customer_phone,sales_representative_id,order_received_at,created_by)
 values ('Phone','+20 (100) 000-0099','20000000-0000-0000-0000-000000000001',now(),'00000000-0000-0000-0000-0000000000a1'),
        ('Phone2','00201001234567','20000000-0000-0000-0000-000000000001',now(),'00000000-0000-0000-0000-0000000000a1');
select t.check('N05 phone formats stored verbatim', (select count(*) from public.orders where customer_phone in ('+20 (100) 000-0099','00201001234567'))=2);

-- ---------- relationships / checks ----------
select t.throws('R01 invalid sales_representative FK', $$insert into public.orders(customer_name,customer_phone,sales_representative_id,order_received_at,created_by)
 values ('x','1','99999999-0000-0000-0000-000000000000',now(),'00000000-0000-0000-0000-0000000000a1')$$,'23503');
select t.throws('R02 invalid created_by FK', $$insert into public.orders(customer_name,customer_phone,sales_representative_id,order_received_at,created_by)
 values ('x','1','20000000-0000-0000-0000-000000000001',now(),'99999999-0000-0000-0000-000000000000')$$,'23503');
select t.throws('R03 profile needs auth user', $$insert into public.profiles(id,full_name,role) values (gen_random_uuid(),'x','sales')$$,'23503');
select t.throws('R04 negative amount rejected', $$update public.orders set order_amount=-1, currency='EGP' where customer_name='Cust1'$$,'23514');
select t.throws('R05 amount without currency rejected', $$update public.orders set order_amount=10 where customer_name='Cust1'$$,'23514');
select t.works('R06 genuine zero amount accepted', $$update public.orders set order_amount=0, currency='EGP' where customer_name='Cust2'$$);
select t.check('R07 NULL amount distinct from zero', (select count(*) from public.orders where order_amount is null)>90 and (select count(*) from public.orders where order_amount=0)=1);
select t.throws('R08 expected collection before receipt rejected', $$update public.orders set expected_collection_at='2026-01-01' where customer_name='Cust3'$$,'23514');
select t.throws('R09 departments cannot be deleted while referenced', $$delete from public.departments where id='10000000-0000-0000-0000-000000000001'$$,'23503');
select t.throws('R10 profile referenced by orders cannot be deleted', $$delete from public.profiles where id='00000000-0000-0000-0000-0000000000a1'$$,'23503');

-- ---------- state consistency checks ----------
select t.throws('C01 Delivered status without delivered flag', $$update public.orders set order_status='Delivered' where customer_name='Cust4'$$,'23514');
select t.throws('C02 Completed with payment pending', $$update public.orders set order_status='Completed',delivery_status='Delivered',delivery_confirmation_status='Confirmed',completed_at=now() where customer_name='Cust4'$$,'23514');
select t.throws('C03 verification confirmed before delivery', $$update public.orders set delivery_confirmation_status='Confirmed' where customer_name='Cust4'$$,'23514');
select t.throws('C04 Cancelled without cancelled_at', $$update public.orders set order_status='Cancelled' where customer_name='Cust4'$$,'23514');
select t.works('C05 consistent Completed state accepted', $$update public.orders set order_status='Completed',delivery_status='Delivered',delivery_confirmation_status='Confirmed',payment_status='Confirmed',warehouse_status='Ready for Collection',completed_at=now() where customer_name='Cust5'$$);
select t.throws('C06 Completed row cannot silently drop payment', $$update public.orders set payment_status='Pending' where customer_name='Cust5'$$,'23514');
select t.works('C07 reopen: all fields move together', $$update public.orders set order_status='Delivered',payment_status='Pending',completed_at=null where customer_name='Cust5'$$);
select t.works('C08 consistent Cancelled accepted', $$update public.orders set order_status='Cancelled',cancelled_at=now(),cancellation_reason='test' where customer_name='Cust6'$$);
select t.throws('C09 Cancelled order cannot be Delivered', $$update public.orders set delivery_status='Delivered' where customer_name='Cust6'$$,'23514');

-- ---------- identity / versioning ----------
select t.throws('I01 order_number immutable', $$update public.orders set order_number='ORD-X' where customer_name='Cust7'$$,'23001');
select t.throws('I02 orders cannot be deleted', $$delete from public.orders where customer_name='Cust7'$$,'23001');
select t.check('I03 version increments & updated_at advances', (select version from public.orders where customer_name='Cust5') = 3
   and (select updated_at > created_at from public.orders where customer_name='Cust5'));
select t.works('E00 external reference first use', $$update public.orders set external_source='legacy', external_reference='A-1' where customer_name='Cust8'$$);
select t.throws('E01 duplicate external reference rejected', $$update public.orders set external_source='legacy', external_reference='A-1' where customer_name='Cust9'$$,'23505');
select t.throws('E02 external source without reference rejected', $$update public.orders set external_source='legacy' where customer_name='Cust10'$$,'23514');
select t.works('E03 same reference in different source allowed', $$update public.orders set external_source='other', external_reference='A-1' where customer_name='Cust9'$$);

-- ---------- events: timestamps, immutability ----------
do $$ declare o uuid := (select id from public.orders where customer_name='Cust20'); e record; begin
  insert into public.order_stage_events(order_id,event_type,effective_at,recorded_at,actor_id,new_values)
   values (o,'order_submitted','2026-01-31 21:59:30.123456+00','1999-01-01','00000000-0000-0000-0000-0000000000a1','{"k":1}');
  select * into e from public.order_stage_events where order_id=o;
  perform t.check('V01 effective_at preserved to the microsecond', e.effective_at='2026-01-31 21:59:30.123456+00');
  perform t.check('V02 recorded_at is server-authoritative (client value ignored)', e.recorded_at > now() - interval '1 minute');
  perform t.check('V03 effective and recorded timestamps distinct', e.effective_at <> e.recorded_at);
end $$;
select t.throws('V04 event UPDATE rejected', $$update public.order_stage_events set notes='x'$$,'23001');
select t.throws('V05 event DELETE rejected', $$delete from public.order_stage_events$$,'23001');
select t.throws('V06 reversal needs reason', $$insert into public.order_stage_events(order_id,event_type,effective_at,actor_id)
  select id,'payment_reversed',now(),'00000000-0000-0000-0000-0000000000a1' from public.orders limit 1$$,'23514');
select t.throws('V07 event needs actor or system flag', $$insert into public.order_stage_events(order_id,event_type,effective_at)
  select id,'note_added',now() from public.orders limit 1$$,'23514');
select t.works('V08 system event accepted', $$insert into public.order_stage_events(order_id,event_type,effective_at,is_system)
  select id,'sla_version_bound',now(),true from public.orders limit 1$$);
select t.works('V09 idempotency key first use', $$insert into public.order_stage_events(order_id,event_type,effective_at,actor_id,idempotency_key)
  select id,'note_added',now(),'00000000-0000-0000-0000-0000000000a1','k1' from public.orders where customer_name='Cust20'$$);
select t.throws('V10 idempotency key replay rejected', $$insert into public.order_stage_events(order_id,event_type,effective_at,actor_id,idempotency_key)
  select id,'note_added',now(),'00000000-0000-0000-0000-0000000000a1','k1' from public.orders where customer_name='Cust20'$$,'23505');
select t.throws('V11 event for unknown order', $$insert into public.order_stage_events(order_id,event_type,effective_at,is_system) values (gen_random_uuid(),'note_added',now(),true)$$,'23503');
insert into public.order_status_history(order_id,domain,old_value,new_value,changed_by)
 select id,'order_status','New','Pending Preparation','00000000-0000-0000-0000-0000000000a1' from public.orders where customer_name='Cust20';
select t.throws('H01 history append-only (update)', $$update public.order_status_history set new_value='x'$$,'23001');
select t.throws('H02 history old=new rejected', $$insert into public.order_status_history(order_id,domain,old_value,new_value) select id,'order_status','New','New' from public.orders limit 1$$,'23514');
select t.throws('H03 history unknown domain rejected', $$insert into public.order_status_history(order_id,domain,new_value) select id,'bogus','x' from public.orders limit 1$$,'23514');

-- ---------- confirmations / payments ----------
do $$ declare o uuid := (select id from public.orders where customer_name='Cust30'); begin
  insert into public.delivery_confirmations(order_id,confirmed_by) values (o,'00000000-0000-0000-0000-0000000000a1');
  perform t.throws('D01 second ACTIVE verification rejected', format($f$insert into public.delivery_confirmations(order_id,confirmed_by) values (%L,'00000000-0000-0000-0000-0000000000a1')$f$,o),'23505');
  perform t.throws('D02 reversal without reason rejected', format($f$update public.delivery_confirmations set reversed_at=now(),reversed_by='00000000-0000-0000-0000-0000000000a1' where order_id=%L$f$,o),'23514');
  perform t.throws('D03 blank reversal reason rejected', format($f$update public.delivery_confirmations set reversed_at=now(),reversed_by='00000000-0000-0000-0000-0000000000a1',reversal_reason='  ' where order_id=%L$f$,o),'23514');
  perform t.throws('D04 confirmation actor immutable', format($f$update public.delivery_confirmations set confirmed_by='00000000-0000-0000-0000-0000000000a2' where order_id=%L$f$,o),'23001');
  update public.delivery_confirmations set reversed_at=now(),reversed_by='00000000-0000-0000-0000-0000000000a1',reversal_reason='wrong order' where order_id=o;
  perform t.check('D05 reversal recorded on the row', (select reversal_reason from public.delivery_confirmations where order_id=o)='wrong order');
  perform t.throws('D06 double reversal rejected', format($f$update public.delivery_confirmations set reversal_reason='again' where order_id=%L$f$,o),'23001');
  insert into public.delivery_confirmations(order_id,confirmed_by) values (o,'00000000-0000-0000-0000-0000000000a1');
  perform t.check('D07 re-confirmation after reversal = new row, old preserved', (select count(*) from public.delivery_confirmations where order_id=o)=2);
  perform t.throws('D08 confirmation delete rejected', 'delete from public.delivery_confirmations','23001');
  insert into public.payment_confirmations(id,order_id,confirmed_by,evidence_reference) values ('30000000-0000-0000-0000-000000000001',o,'00000000-0000-0000-0000-0000000000a1','TX-1');
  insert into public.payments(payment_confirmation_id,order_id,amount,currency,created_by) values ('30000000-0000-0000-0000-000000000001',o,0,'EGP','00000000-0000-0000-0000-0000000000a1');
  perform t.check('P01 zero payment amount is storable (genuine zero)', (select amount from public.payments where order_id=o)=0);
  perform t.throws('P02 negative payment rejected', format($f$insert into public.payments(payment_confirmation_id,order_id,amount,currency,created_by) values ('30000000-0000-0000-0000-000000000001',%L,-5,'EGP','00000000-0000-0000-0000-0000000000a1')$f$,o),'23514');
  perform t.throws('P03 payments append-only', 'update public.payments set amount=5','23001');
  perform t.throws('P04 second active payment confirmation rejected', format($f$insert into public.payment_confirmations(order_id,confirmed_by) values (%L,'00000000-0000-0000-0000-0000000000a1')$f$,o),'23505');
end $$;
insert into public.order_assignments(order_id,department_id) select id,'10000000-0000-0000-0000-000000000002' from public.orders where customer_name='Cust30';
select t.throws('A01 second current assignment rejected', $$insert into public.order_assignments(order_id,department_id) select id,'10000000-0000-0000-0000-000000000003' from public.orders where customer_name='Cust30'$$,'23505');
select t.works('A02 end assignment then reassign', $$update public.order_assignments set ended_at=now(); insert into public.order_assignments(order_id,department_id) select id,'10000000-0000-0000-0000-000000000003' from public.orders where customer_name='Cust30'$$);
select t.throws('A03 notes append-only', $$insert into public.operational_notes(order_id,author_id,body) select id,'00000000-0000-0000-0000-0000000000a1','n' from public.orders where customer_name='Cust30'; update public.operational_notes set body='x'$$,'23001');
select t.throws('A04 blank note rejected', $$insert into public.operational_notes(order_id,author_id,body) select id,'00000000-0000-0000-0000-0000000000a1','  ' from public.orders limit 1$$,'23514');
select t.throws('A05 activity log append-only', $$insert into public.activity_logs(action,entity_type) values ('x','y'); delete from public.activity_logs$$,'23001');

-- ---------- SLA ----------
insert into public.sla_settings(id,department_id,stage,target_duration,unit,responsible_department_id,effective_from,effective_to)
 values ('40000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','preparation_start',4,'hours','10000000-0000-0000-0000-000000000002','2026-01-01','2026-06-01');
select t.throws('L01 overlapping active SLA version rejected', $$insert into public.sla_settings(department_id,stage,target_duration,unit,responsible_department_id,effective_from)
 values ('10000000-0000-0000-0000-000000000002','preparation_start',2,'hours','10000000-0000-0000-0000-000000000002','2026-03-01')$$,'23P01');
select t.works('L02 adjacent version (starts at previous effective_to) accepted', $$insert into public.sla_settings(department_id,stage,target_duration,unit,responsible_department_id,effective_from)
 values ('10000000-0000-0000-0000-000000000002','preparation_start',2,'hours','10000000-0000-0000-0000-000000000002','2026-06-01')$$);
select t.works('L03 same window different stage accepted', $$insert into public.sla_settings(department_id,stage,target_duration,unit,responsible_department_id,effective_from)
 values ('10000000-0000-0000-0000-000000000002','preparation_completion',1,'days','10000000-0000-0000-0000-000000000002','2026-01-01')$$);
select t.throws('L04 SLA target edit in place rejected', $$update public.sla_settings set target_duration=99 where id='40000000-0000-0000-0000-000000000001'$$,'23001');
select t.throws('L05 SLA delete rejected', $$delete from public.sla_settings$$,'23001');
select t.throws('L06 zero duration rejected', $$insert into public.sla_settings(department_id,stage,target_duration,unit,responsible_department_id,effective_from) values ('10000000-0000-0000-0000-000000000003','registration',0,'hours','10000000-0000-0000-0000-000000000003','2026-01-01')$$,'23514');
select t.works('L07 deactivate version allowed', $$update public.sla_settings set is_active=false where id='40000000-0000-0000-0000-000000000001'$$);
do $$ declare o uuid := (select id from public.orders where customer_name='Cust40'); begin
  insert into public.order_stage_snapshots(id,order_id,stage,entered_at,department_id,sla_setting_id,target_seconds,deadline_at)
   values ('50000000-0000-0000-0000-000000000001',o,'preparation_start','2026-02-01 08:00+00','10000000-0000-0000-0000-000000000002','40000000-0000-0000-0000-000000000001',14400,'2026-02-01 12:00+00');
  perform t.throws('L08 second open snapshot for same stage rejected', format($f$insert into public.order_stage_snapshots(order_id,stage,entered_at) values (%L,'preparation_start',now())$f$,o),'23505');
  perform t.throws('L09 snapshot entry data immutable', 'update public.order_stage_snapshots set deadline_at=now()','23001');
  perform t.throws('L10 exit before entry rejected', 'update public.order_stage_snapshots set exited_at=''2026-02-01 07:00+00'', outcome=''completed''','23514');
  update public.order_stage_snapshots set exited_at='2026-02-01 09:00+00', outcome='completed';
  perform t.throws('L11 closed snapshot cannot change', 'update public.order_stage_snapshots set outcome=''cancelled''','23001');
  perform t.works('L12 reopened stage gets a new snapshot cycle', format($f$insert into public.order_stage_snapshots(order_id,stage,entered_at) values (%L,'preparation_start','2026-02-02 08:00+00')$f$,o));
end $$;
select t.throws('L14 snapshot sla/target pairing enforced', $$insert into public.order_stage_snapshots(order_id,stage,entered_at,target_seconds) select id,'registration',now(),60 from public.orders limit 1$$,'23514');

-- ---------- imports ----------
insert into public.import_batches(id,file_name,file_hash,file_format,operator_id,status,submitted_count,success_count,committed_at)
 values ('60000000-0000-0000-0000-000000000001','a.xlsx','h1','xlsx','00000000-0000-0000-0000-0000000000a1','committed',10,10,now());
select t.throws('M01 same file committed twice rejected', $$insert into public.import_batches(file_name,file_hash,file_format,operator_id,status,submitted_count,committed_at) values ('a2.xlsx','h1','xlsx','00000000-0000-0000-0000-0000000000a1','committed',1,now())$$,'23505');
select t.works('M02 failed batch with same hash allowed (retry path)', $$insert into public.import_batches(file_name,file_hash,file_format,operator_id,status,submitted_count,failed_count) values ('a.xlsx','h1','xlsx','00000000-0000-0000-0000-0000000000a1','failed',10,10)$$);
select t.throws('M03 counts cannot exceed submitted', $$insert into public.import_batches(file_name,file_hash,file_format,operator_id,submitted_count,success_count) values ('b','h2','csv','00000000-0000-0000-0000-0000000000a1',1,5)$$,'23514');
select t.throws('M04 committed needs committed_at', $$insert into public.import_batches(file_name,file_hash,file_format,operator_id,status,submitted_count) values ('b','h3','csv','00000000-0000-0000-0000-0000000000a1','committed',1)$$,'23514');
select t.throws('M05 unsupported format rejected', $$insert into public.import_batches(file_name,file_hash,file_format,operator_id) values ('b','h4','pdf','00000000-0000-0000-0000-0000000000a1')$$,'23514');
select t.works('M06 row-level error recorded', $$insert into public.import_errors(batch_id,row_number,column_name,error_code,message,raw_row) values ('60000000-0000-0000-0000-000000000001',3,'customer_phone','required','missing','{"a":1}')$$);
select t.throws('M07 batch with errors cannot be deleted', $$delete from public.import_batches where id='60000000-0000-0000-0000-000000000001'$$,'23503');
select t.works('M08 order may reference its import batch', $$update public.orders set import_batch_id='60000000-0000-0000-0000-000000000001' where customer_name='Cust50'$$);

-- ---------- view ----------
update public.orders set order_status='Delivered', delivery_status='Delivered', warehouse_status='Ready for Collection' where customer_name='Cust11';
select t.check('W01 queue view: delivered order with BOTH checks pending appears once in both queues', (
  select count(*)=1 from public.orders_queue_v where q_pending_delivery_confirmation and q_pending_payment and customer_name='Cust11'));
select t.check('W01b queue view: reopened order with verification done is only in pending-payment', (
  select q_pending_payment and not q_pending_delivery_confirmation from public.orders_queue_v where customer_name='Cust5'));
select t.check('W02 queue view row count == orders row count (no duplication)', (select count(*) from public.orders_queue_v)=(select count(*) from public.orders));
select t.throws('W03 view not readable by authenticated', 'select * from public.orders_queue_v','42501','authenticated');
select t.check('W04 view is security_invoker', (select reloptions::text from pg_class where relname='orders_queue_v') like '%security_invoker=true%');
