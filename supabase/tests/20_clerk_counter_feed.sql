-- Feed eaten, and the production clerk at the farm counter (24 Nov 2026). Runs after 19_days_complete.sql.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
set role authenticated;

-- ---------- 1. feed eaten ----------
select t_as('00000000-0000-0000-0000-000000000003');   -- production clerk
do $$ declare r jsonb; left_a numeric; d jsonb; begin
  r := rpc_feed_eaten('[{"house":"A","kg":120.5},{"house":"B","kg":0}]');
  assert (r->>'houses')::int = 1 and (r->>'kg')::numeric = 120.5, 'one house recorded, a zero is skipped ' || r;
  d := dashboard();
  assert exists (select 1 from jsonb_array_elements(d->'feed_houses') x where x->>'house_id' = 'A' and x->>'d' = biz_today()::text and (x->>'eaten')::numeric = 120.5), 'on the dashboard';
  assert exists (select 1 from jsonb_array_elements(d->'feed_left') x where x->>'house_id' = 'A'), 'feed left in the house';
  assert (select count(*) from feed_moves where kg = 120.5) = 0, 'not a stock move';
end $$;
select t_err($$select rpc_feed_eaten('[]')$$, 'at least one house');
select t_err($$select rpc_feed_eaten('[{"house":"A","kg":-3}]')$$, 'below zero');
select t_err($$select rpc_feed_eaten('[{"house":"A","kg":9000}]')$$, 'Check the figure');
select t_err($$select rpc_feed_eaten('[{"house":"ZZ","kg":10}]')$$, 'Unknown house');
select t_err($$select rpc_feed_eaten('[{"house":"A","kg":10}]', biz_today() - 1)$$, 'earlier day');
-- the day's check expects feed eaten from today on (an internal check: as the database owner)
reset role;
do $$ declare c jsonb := completeness(biz_today()); i jsonb; begin
  select x into i from jsonb_array_elements(c->'items') x where x->>'scope' = 'house' and x->>'id' = 'A';
  assert i->'expected' ? 'feed eaten' and not (i->'missing' ? 'feed eaten'), 'house A has it ' || i;
  select x into i from jsonb_array_elements(c->'items') x where x->>'scope' = 'house' and x->>'id' = 'B';
  assert i->'missing' ? 'feed eaten', 'house B still needs it ' || i;
  select x into i from jsonb_array_elements(completeness(biz_today() - 3)->'items') x where x->>'scope' = 'house' limit 1;
  assert not (i->'expected' ? 'feed eaten'), 'earlier days are not asked for it';
end $$;
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000003');
-- the queued path works for it too
do $$ declare r jsonb; begin
  r := rpc_queued(gen_random_uuid(), 'rpc_feed_eaten', '{"p_rows":[{"house":"B","kg":95}]}');
  assert (r->>'kg')::numeric = 95, 'queued ' || r;
end $$;
select t_as('00000000-0000-0000-0000-000000000006');   -- an outlet attendant cannot
select t_err($$select rpc_feed_eaten('[{"house":"A","kg":10}]')$$, 'not available');
select t_as('00000000-0000-0000-0000-000000000002');   -- the farm manager can, for an earlier day
do $$ begin assert (rpc_feed_eaten('[{"house":"A","kg":80}]', biz_today() - 2)->>'d')::date = biz_today() - 2, 'manager backfill'; end $$;
select t_as('00000000-0000-0000-0000-000000000001');   -- the owner is view only
select t_err($$select rpc_feed_eaten('[{"house":"A","kg":10}]')$$, 'not available');

-- ---------- 2. the production clerk at the farm counter ----------
select t_as('00000000-0000-0000-0000-000000000003');
do $$ declare r jsonb; v_cash numeric := (select tray_n from settings); begin
  perform rpc_collect_eggs('A', 90, 0, 0, 0, 0);
  r := to_jsonb(rpc_sale_with_credit('FARM', 30, 0, 0, v_cash, 0, 0, 0, null));
  assert exists (select 1 from sales where location_id = 'FARM' and recorded_by = '00000000-0000-0000-0000-000000000003' and n = 30), 'clerk sold at the farm';
  r := to_jsonb(rpc_sale_with_credit('FARM', 30, 0, 0, 0, 0, 0, v_cash, 'Mama Wanjiru'));
  r := to_jsonb(rpc_credit_paid('FARM', 'Mama Wanjiru', 100, 'cash'));
  assert exists (select 1 from credit_payments where location_id = 'FARM' and customer = 'Mama Wanjiru'), 'credit paid at the farm';
end $$;
select t_err($$select rpc_sale_with_credit('TUALA', 30, 0, 0, 450, 0, 0, 0, null)$$, 'own location');
select t_err($$select rpc_credit_paid('TUALA', 'Hotel Baraka', 100, 'cash')$$, 'own location');
select t_as(null);
reset role;
-- the clerk's day includes the counter
do $$ declare r jsonb; begin
  r := _my_day('clerk', 'FARM', '{"items":[{"scope":"house","id":"A","name":"House A","missing":[]},{"scope":"outlet","id":"FARM","name":"Central Farm","closed":false,"missing":["closing count"]},{"scope":"outlet","id":"TUALA","name":"Tuala","closed":false,"missing":["sales"]}]}');
  assert r->>'state' = 'missed' and r->'missing' = '["closing count for Central Farm"]', 'counter in the clerk''s day ' || r;
end $$;
-- a farm counter reminder reaches the production clerk; other outlets' do not
do $$ declare a staff_role[]; b staff_role[]; begin
  insert into notifications (sev, title, to_roles, location_id, kind) values ('info', 'Test farm', array['pos']::staff_role[], 'FARM', 'reminder') returning to_roles into a;
  insert into notifications (sev, title, to_roles, location_id, kind) values ('info', 'Test shop', array['pos']::staff_role[], 'TUALA', 'reminder') returning to_roles into b;
  assert 'clerk' = any (a) and not ('clerk' = any (b)), 'farm reminders to the clerk ' || a::text || b::text;
  delete from notifications where title in ('Test farm', 'Test shop');
  assert not has_function_privilege('anon', 'public.rpc_feed_eaten(jsonb, date, text)', 'execute'), 'anon';
  assert not has_table_privilege('authenticated', 'public.feed_eaten', 'insert'), 'no direct writes';
  assert 'rpc_feed_eaten' = any (_queueable()), 'queueable';
end $$;
select 'ALL CLERK COUNTER / FEED EATEN TESTS PASSED' as result;
