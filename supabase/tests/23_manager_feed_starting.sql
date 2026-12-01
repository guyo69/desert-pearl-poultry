-- Feed to the production clerk, the farm manager's corrections of any record,
-- and starting stock (2 Dec 2026). Runs after 22_farm_report.sql.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
create or replace function pg_temp.tot(loc text) returns int language sql as $$ select coalesce(sum(n + b + c + j), 0)::int from v_stock_moves where location_id = loc $$;

-- ---------- 1. starting stock: a count that differs because records from before the app were never entered ----------
-- Lucky Summer's book says it holds stock; the attendant opens with a true count of 0
reset role;
insert into stock_adj (d, location_id, kind, n, party, note, imported) values (biz_today() - 9, 'LUCKY', 'in', 4684, 'Paper book', 'test', true);
select set_config('t.book', pg_temp.tot('LUCKY')::text, false);
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000008');
select rpc_count_stock('LUCKY', 'open', 0, 0, 0, 0, null);
reset role;
do $$ declare c stock_counts; begin
  select * into c from stock_counts where location_id = 'LUCKY' and kind = 'open' and voided_at is null order by id desc limit 1;
  assert c.adj_n + c.adj_b + c.adj_c + c.adj_j = -current_setting('t.book')::int, 'the count shows the whole book as a variance';
  perform set_config('t.c1', c.id::text, false);
end $$;
-- a plain correction keeps the variance: the count was right, the book was not
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000002');
select rpc_correct('count', current_setting('t.c1')::bigint, 'Recount, same figure', '{"n":0,"c":0,"j":0}');
reset role;
do $$ declare c stock_counts; begin
  select * into c from stock_counts where location_id = 'LUCKY' and kind = 'open' and voided_at is null order by id desc limit 1;
  assert c.adj_n + c.adj_b + c.adj_c + c.adj_j = -current_setting('t.book')::int, 'a plain correction still shows the variance';
  perform set_config('t.c2', c.id::text, false);
end $$;
-- the farm manager saves the difference as starting stock
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000002');
select rpc_correct('count', current_setting('t.c2')::bigint, 'Stock from the paper book, before the app', '{"n":0,"c":0,"j":0,"starting":true}');
reset role;
do $$ declare c stock_counts; w jsonb; begin
  select * into c from stock_counts where location_id = 'LUCKY' and kind = 'open' and voided_at is null order by id desc limit 1;
  assert c.adj_n + c.adj_b + c.adj_c + c.adj_j = 0, 'no variance';
  assert c.base_n + c.base_b + c.base_c + c.base_j = -current_setting('t.book')::int and c.base_note = 'Stock from the paper book, before the app', 'the difference is starting stock';
  assert c.kind = 'open', 'still the opening count of the day';
  assert pg_temp.tot('LUCKY') = 0, 'the book is the count';
  assert exists (select 1 from v_stock_moves where location_id = 'LUCKY' and kind = 'base'), 'a move of its own';
  w := weekly_facts(biz_today() - 6, biz_today(), 'manager', null);
  assert not exists (select 1 from jsonb_array_elements(w->'insights') x where x->>'kind' = 'count_variance' and x->>'where' like '%Lucky%'),
    'starting stock is not a count variance';
  assert (select count(*) from corrections where kind = 'count' and reason = 'Stock from the paper book, before the app') = 1, 'logged';
  perform set_config('t.c3', c.id::text, false);
end $$;
-- a later correction of that count keeps its starting stock; a sale and close follow as usual
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000002');
select rpc_correct('count', current_setting('t.c3')::bigint, 'There were 2 cracked eggs', '{"n":0,"c":2,"j":0}');
reset role;
do $$ declare c stock_counts; begin
  select * into c from stock_counts where location_id = 'LUCKY' and kind = 'open' and voided_at is null order by id desc limit 1;
  assert c.base_n + c.base_b + c.base_c + c.base_j = -current_setting('t.book')::int, 'starting stock kept';
  assert c.adj_c = 2 and c.adj_n = 0, 'only the new difference is a variance';
  assert pg_temp.tot('LUCKY') = 2, 'book follows the count';
end $$;

-- ---------- 2. feed goes to the production clerk ----------
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000009');   -- the inventory clerk
do $$ declare r jsonb; s0 numeric := (dashboard()->>'feed_stock')::numeric; begin
  perform rpc_store('feed_in', '{"bags": 100}');
  r := rpc_store('feed_issue', '{"kg": 1125, "note": "Morning feed"}');      -- no house
  r := rpc_store('feed_issue', '{"kg": 1125, "note": "Morning feed"}');      -- the same issue entered twice
  assert (dashboard()->>'feed_stock')::numeric = s0 + 100 * (select bag_kg from settings) - 2250, 'both left the store';
end $$;
reset role;
do $$ begin
  assert (select count(*) from feed_moves where kg = 1125 and kind = 'use' and house_id is null and house = 'Production clerk' and need_confirm and voided_at is null) = 2,
    'issued to the production clerk, waiting for confirmation';
  update settings set feed_eaten_from = biz_today() - 1 where id = 1;
end $$;
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000003');   -- the production clerk confirms one, short by 25 kg, and records what the houses ate
do $$ declare d jsonb; begin
  perform rpc_confirm_issue('feed', (select min(id) from feed_moves where kg = 1125 and kind = 'use'), 1100);
  perform rpc_feed_eaten('[{"house":"A","kg":700},{"house":"B","kg":300}]');
  d := dashboard();
  assert (d->'feed_pool'->>'received')::numeric >= 1100 + 1125, 'what reached the production clerk: the confirmed 1,100 and the 1,125 still waiting';
  assert (d->'feed_pool'->>'waiting')::numeric = 1125, 'one issue still to confirm';
  assert (d->'feed_pool'->>'eaten')::numeric >= 1000, 'eaten by the houses';
end $$;

-- ---------- 3. the farm manager corrects the store's records ----------
select t_as('00000000-0000-0000-0000-000000000002');
do $$ declare s0 numeric := (dashboard()->>'feed_stock')::numeric; r jsonb; begin
  -- the duplicate issue is removed: the feed is back in the store
  r := rpc_correct('feed', (select max(id) from feed_moves where kg = 1125 and kind = 'use'), 'Entered twice', '{"remove": true}');
  assert (dashboard()->>'feed_stock')::numeric = s0 + 1125, 'back in the store';
  assert (dashboard()->'feed_pool'->>'waiting')::numeric = 0, 'nothing waits any more';
  -- the confirmed issue was really 1,000 kg: corrected, and its confirmation goes with it
  r := rpc_correct('feed', (select min(id) from feed_moves where kg = 1125 and kind = 'use' and voided_at is null), 'It was 20 bags', '{"kg": 1000}');
  assert (dashboard()->>'feed_stock')::numeric = s0 + 1125 + 125, 'the store book follows';
  assert (dashboard()->'feed_pool'->>'waiting')::numeric = 1000, 'the corrected issue is confirmed again';
  -- a delivery into the store
  r := rpc_correct('feed', (select max(id) from feed_moves where kind = 'in' and voided_at is null), 'It was 90 bags', jsonb_build_object('kg', 90 * (select bag_kg from settings)));
  assert (dashboard()->>'feed_stock')::numeric = s0 + 1250 - 10 * (select bag_kg from settings), 'delivery corrected';
end $$;
select t_as('00000000-0000-0000-0000-000000000003');
select rpc_confirm_issue('feed', (select max(id) from feed_moves where kg = 1000 and kind = 'use' and voided_at is null), 1000);
select t_as('00000000-0000-0000-0000-000000000002');
do $$ declare r jsonb; begin
  r := rpc_correct('confirm', (select max(id) from issue_confirms where kind = 'feed' and voided_at is null), 'Only 990 kg arrived', '{"received": 990}');
  assert (select received from issue_confirms where id = (r->>'new_id')::bigint) = 990, 'confirmation corrected';
end $$;
select t_err($$select rpc_correct('confirm', (select max(id) from issue_confirms where kind = 'feed' and voided_at is null), 'x', '{"received": 5000}')$$, 'more cannot arrive');
-- medicine and supplies
do $$ declare m bigint; s bigint; r jsonb; k numeric; begin
  r := rpc_store('med_new', '{"name": "Fowl pox vaccine (test)", "category": "Vaccine", "unit": "doses", "qty": 500, "reorder": 50}');
  m := (r->>'id')::bigint;
  k := (select (x->>'stock')::numeric from jsonb_array_elements(dashboard()->'medicines') x where (x->>'id')::bigint = m);
  r := rpc_correct('med', (select max(id) from med_moves where medicine_id = m and kind = 'in'), 'It was 1,000 doses', '{"qty": 1000}');
  assert (select (x->>'stock')::numeric from jsonb_array_elements(dashboard()->'medicines') x where (x->>'id')::bigint = m) = k + 500, 'medicine corrected';
  r := rpc_store('supply_new', '{"name": "Feed sacks", "category": "Packaging", "unit": "pieces", "qty": 40, "reorder": 10}');
  s := (r->>'id')::bigint;
  r := rpc_correct('supply', (select max(id) from supply_moves where supply_id = s), 'It was 400', '{"qty": 400}');
  assert (select qty from supply_moves where id = (r->>'new_id')::bigint) = 400, 'supplies corrected';
end $$;
-- raw materials: a delivery corrected keeps the later count true; a milling removed puts the materials back
-- (each in its own statement, as on the phone, so each has its own time)
select rpc_mill('raw_in', jsonb_build_object('material', (select id from raw_materials where name = 'Maize'), 'kg', 1000));
select rpc_mill('raw_count', jsonb_build_object('material', (select id from raw_materials where name = 'Maize'),
  'counted_kg', (select (x->>'stock')::numeric from jsonb_array_elements(dashboard()->'raw') x where x->>'name' = 'Maize')));
do $$ declare mz bigint := (select id from raw_materials where name = 'Maize'); k0 numeric; r jsonb; t0 numeric; f0 numeric; begin
  k0 := (select (x->>'stock')::numeric from jsonb_array_elements(dashboard()->'raw') x where (x->>'id')::bigint = mz);
  r := rpc_correct('raw', (select max(id) from raw_moves where material_id = mz and kind = 'in' and kg = 1000 and voided_at is null), 'It was 800 kg', '{"kg": 800}');
  assert (select (x->>'stock')::numeric from jsonb_array_elements(dashboard()->'raw') x where (x->>'id')::bigint = mz) = k0, 'the later count still stands: the stock is what was counted';
  perform rpc_mill('raw_in', jsonb_build_object('material', id, 'kg', per_tonne)) from raw_materials where active;
  t0 := (select (x->>'stock')::numeric from jsonb_array_elements(dashboard()->'raw') x where (x->>'id')::bigint = mz); f0 := (dashboard()->>'feed_stock')::numeric;
  r := rpc_mill('mill', '{"tonnes": 1}');
  begin
    perform rpc_correct('mill', (r->>'id')::bigint, 'x', '{"tonnes": 2}');
    raise exception 'a milling was changed';
  exception when others then
    if sqlerrm not like '%can only be removed%' then raise; end if;
  end;
  r := rpc_correct('mill', (r->>'id')::bigint, 'Milled by mistake', '{"remove": true}');
  assert (select (x->>'stock')::numeric from jsonb_array_elements(dashboard()->'raw') x where (x->>'id')::bigint = mz) = t0, 'materials back in the store';
  assert (dashboard()->>'feed_stock')::numeric = f0, 'the feed it made is gone';
end $$;
select t_err($$select rpc_correct('raw', (select max(id) from raw_moves where kind = 'mill' and voided_at is null), 'x', '{"remove": true}')$$, 'correct the milling');

-- ---------- 4. any day, opening balances, credit payments ----------
reset role;
insert into mortality (d, house_id, birds, cause, recorded_by) values (biz_today() - 120, 'A', 5, 'Unknown', '00000000-0000-0000-0000-000000000003');
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000002');
do $$ declare r jsonb; begin
  r := rpc_correct('mort', (select max(id) from mortality where d = biz_today() - 120), 'It was 4 birds', '{"birds": 4}');
  assert (select birds from mortality where id = (r->>'new_id')::bigint) = 4, 'four months back';
  -- opening balances: the farm manager sets them, and corrects them
  perform rpc_opening_balances('{"stock": {"TUALA": {"n": 900, "b": 0, "j": 0, "c": 0}}}');
  r := rpc_correct('count', (select max(id) from stock_counts where location_id = 'TUALA' and kind = 'opening_balance'), 'Typed 900, it was 960', '{"n": 960, "c": 0, "j": 0}');
  assert (select cnt_n from stock_counts where id = (r->>'new_id')::bigint) = 960, 'opening balance corrected';
  -- a credit payment entered against the wrong customer is removed
  perform rpc_sale_with_credit('TUALA', 30, 0, 0, 0, 0, 0, (select tray_n from settings), 'Hotel Amani', null, null);
  perform rpc_credit_paid('TUALA', 'Hotel Amani', 100, 'cash', null, null);
  r := rpc_correct('credit', (select max(id) from credit_payments where customer ilike 'hotel amani'), 'Paid by another customer', '{"remove": true}');
  assert r->>'removed' = 'true', 'credit payment removed';
  assert jsonb_array_length(rpc_manager_changes(1)) >= 10, 'every change listed for the owner and the farm manager';
  assert (select count(*) from jsonb_array_elements(rpc_manager_changes(1)) x where x->>'kind' = 'mill' and x->>'removed' = 'true') = 1, 'with what was done';
end $$;
select t_err($$select rpc_correct('credit', (select max(id) from credit_payments where voided_at is null), 'x', '{"amount": 50}')$$, 'can only be removed');
select t_err($$select rpc_correct('raw', (select max(id) from raw_moves where kind = 'in' and voided_at is null), 'x', '{"kg": 5, "starting": true}')$$, 'only a stock count');
select t_as('00000000-0000-0000-0000-000000000001');   -- the owner reads the log, corrects nothing
do $$ begin assert jsonb_array_length(rpc_manager_changes(30)) >= 10, 'owner sees the changes'; end $$;
select t_err($$select rpc_correct('mort', (select max(id) from mortality where voided_at is null), 'x', '{"birds": 1}')$$, 'not available');
select t_as('00000000-0000-0000-0000-000000000009');   -- nor the inventory clerk
select t_err($$select rpc_manager_changes(30)$$, 'not available');
select t_err($$select rpc_correct('feed', (select max(id) from feed_moves where voided_at is null), 'x', '{"kg": 1}')$$, 'not available');
select t_as(null);
reset role;
do $$ begin
  assert not has_function_privilege('anon', 'public.rpc_manager_changes(int)', 'execute'), 'anon';
  assert not has_function_privilege('authenticated', 'public._rebase_store(text, bigint, date, timestamptz, bigint, numeric)', 'execute'), 'helper';
end $$;
select 'ALL MANAGER / FEED / STARTING STOCK TESTS PASSED' as result;
