create schema if not exists t;
create table if not exists t.results (id serial primary key, suite text, name text not null, ok boolean not null, detail text);
create or replace function t.check(p_name text, p_ok boolean, p_detail text default null) returns void language plpgsql as
$$ begin insert into t.results(suite,name,ok,detail) values (current_setting('t.suite', true), p_name, coalesce(p_ok,false), p_detail); end $$;
-- expects stmt to raise (optionally with a given SQLSTATE); runs as p_role when given
create or replace function t.throws(p_name text, p_stmt text, p_sqlstate text default null, p_role text default null) returns void language plpgsql as
$$ declare v_state text; v_msg text; begin
  begin
    if p_role is not null then execute format('set local role %I', p_role); end if;
    execute p_stmt;
    reset role;
    perform t.check(p_name, false, 'statement succeeded but should have failed');
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
    reset role;
    perform t.check(p_name, p_sqlstate is null or v_state = p_sqlstate, 'sqlstate='||v_state||' '||v_msg);
  end; end $$;
-- expects stmt to succeed
create or replace function t.works(p_name text, p_stmt text) returns void language plpgsql as
$$ declare v_msg text; begin
  begin execute p_stmt; perform t.check(p_name, true);
  exception when others then get stacked diagnostics v_msg = message_text; perform t.check(p_name, false, v_msg); end; end $$;
