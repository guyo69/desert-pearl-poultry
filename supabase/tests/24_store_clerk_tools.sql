-- The inventory clerk's and production clerk's tools (3 Dec 2026): feed in bags of
-- any size, the feed store count, the raw material count on one form, medicine with
-- the production clerk, water meters, deaths with several causes, and sending eggs
-- on an earlier day. Runs after 23_manager_feed_starting.sql.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
create or replace function pg_temp.feed() returns numeric language sql as $$ select coalesce(sum(kg), 0) from v_feed_lines $$;
create or replace function pg_temp.drunk(h text, d date) returns numeric language sql as $$
  select coalesce(sum(litres), 0) from water_logs where kind = 'intake' and house_id = h and d = $2 and voided_at is null $$;

-- ---------- 1. feed received and issued in bags of each size ----------
reset role;
select set_config('t.f0', pg_temp.feed()::text, false);
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000009');
select rpc_store('feed_in', '{"lines":[{"bags":10,"kg_per_bag":50},{"bags":4,"kg_per_bag":70}],"note":"Two sizes"}');
reset role;
do $$ declare f feed_moves; begin
  select * into f from feed_moves where note = 'Two sizes' and voided_at is null;
  assert f.kg = 780 and f.bags = 14, format('780 kg in 14 bags, got %s in %s', f.kg, f.bags);
  assert jsonb_array_length(f.lines) = 2 and (f.lines->1->>'kg_per_bag')::numeric = 70, 'the lines are kept';
  assert pg_temp.feed() = current_setting('t.f0')::numeric + 780, 'into the book';
end $$;
-- a line without the bag size is refused, and so is a bag over 200 kg
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000009');
do $$ begin
  begin perform rpc_store('feed_in', '{"lines":[{"bags":3}]}'); assert false, 'no bag size';
  exception when others then assert sqlerrm like 'Enter the kg in each bag on line 1%', sqlerrm; end;
  begin perform rpc_store('feed_in', '{"lines":[{"bags":3,"kg_per_bag":250}]}'); assert false, 'too heavy';
  exception when others then assert sqlerrm like 'Enter the kg in each bag on line 1%', sqlerrm; end;
end $$;
-- the older form (bags and one size) still works
select rpc_store('feed_in', '{"bags":2,"kg_per_bag":50,"note":"Older form"}');
select rpc_store('feed_issue', '{"lines":[{"bags":2,"kg_per_bag":70}],"loose_kg":5,"note":"Lines issue"}');
reset role;
do $$ declare f feed_moves; begin
  assert (select kg from feed_moves where note = 'Older form') = 100, 'older form';
  select * into f from feed_moves where note = 'Lines issue';
  assert f.kg = 145 and f.bags = 2 and f.need_confirm and f.house_id is null, 'issued to the production clerk in bags with loose kg';
end $$;

-- ---------- 2. the feed store count ----------
reset role;
select set_config('t.book', pg_temp.feed()::text, false);
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000009');
select rpc_store('feed_count', '{"lines":[{"bags":20,"kg_per_bag":50}],"loose_kg":12.5,"note":"Monthly count"}') ->> 'difference';
reset role;
do $$ declare f feed_moves; begin
  select * into f from feed_moves where note = 'Monthly count' and voided_at is null;
  assert f.kind = 'adjust' and f.counted = 1012.5, 'counted kept';
  assert f.kg = 1012.5 - current_setting('t.book')::numeric, 'the difference is the adjustment';
  assert pg_temp.feed() = 1012.5, 'the book follows the count';
  perform set_config('t.fc', f.id::text, false);
end $$;
-- a delivery recorded later for before the count moves the count, not the book
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000009');
select rpc_store('feed_in', '{"lines":[{"bags":1,"kg_per_bag":50}],"note":"After count"}');
reset role;
select set_config('t.book2', pg_temp.feed()::text, false);
-- the farm manager corrects the count by what was counted
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000002');
select rpc_correct('feed', current_setting('t.fc')::bigint, 'Two more bags were behind the door', '{"counted":1112.5}');
reset role;
do $$ declare f feed_moves; begin
  select * into f from feed_moves where kind = 'adjust' and counted is not null and voided_at is null order by id desc limit 1;
  assert f.counted = 1112.5, 'new count kept';
  assert pg_temp.feed() = current_setting('t.book2')::numeric + 100, 'the book moves by the change in the count';
  assert (select count(*) from corrections where kind = 'feed' and reason = 'Two more bags were behind the door') = 1, 'logged';
end $$;
-- the dashboard shows the last count
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000002');
do $$ declare d jsonb := dashboard(); begin
  assert (d->'feed_count'->>'counted')::numeric = 1112.5, 'last count on the dashboard';
end $$;

-- ---------- 3. the raw material store counted on one form ----------
reset role;
do $$ declare a bigint; b bigint; begin
  select id into a from raw_materials where active order by sort, id limit 1;
  select id into b from raw_materials where active and id <> a order by sort, id limit 1;
  perform set_config('t.ra', a::text, false); perform set_config('t.rb', b::text, false);
end $$;
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000009');
select rpc_raw_count(jsonb_build_array(jsonb_build_object('material', current_setting('t.ra')::bigint, 'counted_kg', 1500),
                                       jsonb_build_object('material', current_setting('t.rb')::bigint, 'counted_kg', 0)), 'Whole store');
do $$ begin
  begin perform rpc_raw_count(jsonb_build_array(jsonb_build_object('material', current_setting('t.ra')::bigint, 'counted_kg', 1),
                                                 jsonb_build_object('material', current_setting('t.ra')::bigint, 'counted_kg', 2)));
    assert false, 'twice';
  exception when others then assert sqlerrm like '%counted twice', sqlerrm; end;
end $$;
reset role;
do $$ begin
  assert (select kg from v_raw_stock where material_id = current_setting('t.ra')::bigint) = 1500, 'first material at its count';
  assert (select kg from v_raw_stock where material_id = current_setting('t.rb')::bigint) = 0, 'second material at its count';
  assert (select count(*) from raw_moves where note = 'Whole store' and kind = 'count') = 2, 'one count each';
end $$;

-- ---------- 4. medicine with the production clerk ----------
reset role;
insert into medicines (name, category, unit, reorder, active) values ('Test tylosin 3 Dec', 'Antibiotic', 'g', 0, true);
select set_config('t.m', (select id from medicines where name = 'Test tylosin 3 Dec')::text, false);
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000009');
select rpc_store('med_in', jsonb_build_object('medicine', current_setting('t.m')::bigint, 'qty', 500));
select rpc_store('med_issue', jsonb_build_object('medicine', current_setting('t.m')::bigint, 'qty', 200, 'note', 'To the clerk'));
reset role;
do $$ declare x med_moves; begin
  select * into x from med_moves where medicine_id = current_setting('t.m')::bigint and kind = 'use';
  assert x.house_id is null and x.house = 'Production clerk' and x.need_confirm, 'issued to the production clerk';
  perform set_config('t.mi', x.id::text, false);
  assert (select qty from v_med_stock where medicine_id = current_setting('t.m')::bigint) = 300, 'out of the store';
  assert _clerk_med_stock(current_setting('t.m')::bigint) = 200, 'with the production clerk while waiting';
end $$;
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000003');
select rpc_confirm_issue('med', current_setting('t.mi')::bigint, 190, 'One sachet torn');
select rpc_clerk_med('give', jsonb_build_object('medicine', current_setting('t.m')::bigint, 'house', 'A', 'qty', 60, 'purpose', 'Respiratory'));
select rpc_clerk_med('give', jsonb_build_object('medicine', current_setting('t.m')::bigint, 'house', 'B', 'qty', 40));
do $$ begin
  begin perform rpc_clerk_med('give', jsonb_build_object('medicine', current_setting('t.m')::bigint, 'qty', 1)); assert false, 'no house';
  exception when others then assert sqlerrm = 'Choose the house', sqlerrm; end;
  begin perform rpc_clerk_med('give', jsonb_build_object('medicine', current_setting('t.m')::bigint, 'house', 'A', 'qty', 5), biz_today() - 1); assert false, 'earlier day';
  exception when others then assert sqlerrm like 'Only the owner or farm manager%', sqlerrm; end;
end $$;
do $$ declare d jsonb := dashboard(); x jsonb; begin
  select e into x from jsonb_array_elements(d->'clerk_meds') e where (e->>'medicine_id')::bigint = current_setting('t.m')::bigint;
  assert (x->>'received')::numeric = 190 and (x->>'given')::numeric = 100 and (x->>'stock')::numeric = 90, format('clerk stock %s', x);
end $$;
-- he counts what he has: 85 g, 5 short
select rpc_clerk_med('count', jsonb_build_object('rows', jsonb_build_array(jsonb_build_object('medicine', current_setting('t.m')::bigint, 'counted', 85)), 'note', 'Weekly'));
reset role;
do $$ declare c clerk_meds; begin
  select * into c from clerk_meds where kind = 'count' and medicine_id = current_setting('t.m')::bigint;
  assert c.qty = -5 and c.counted = 85, 'difference kept';
  assert _clerk_med_stock(current_setting('t.m')::bigint) = 85, 'his book is the count';
  assert exists (select 1 from activity(50, null, null, 'cmed') a where a.data->>'house' = 'House A' and a.data->>'purpose' = 'Respiratory'), 'in the activity log';
  perform set_config('t.give', (select id from clerk_meds where kind = 'give' and house_id = 'B' and medicine_id = current_setting('t.m')::bigint)::text, false);
end $$;
-- the farm manager corrects a give from before the count: the count moves, his medicine stays at the count
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000002');
select rpc_correct('cmed', current_setting('t.give')::bigint, 'It was 30 g', '{"qty":30}');
reset role;
do $$ begin
  assert _clerk_med_stock(current_setting('t.m')::bigint) = 85, 'still the count';
  assert (select qty from clerk_meds where kind = 'count' and medicine_id = current_setting('t.m')::bigint and voided_at is null) = -15, 'the count''s difference moved';
end $$;
-- an older issue to a house still works
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000009');
select rpc_store('med_issue', jsonb_build_object('medicine', current_setting('t.m')::bigint, 'qty', 10, 'house', 'A'));
reset role;
do $$ begin
  assert _clerk_med_stock(current_setting('t.m')::bigint) = 85, 'an issue to a house is not with the production clerk';
end $$;

-- ---------- 5. water meters ----------
-- a meter in litres (since 16 Dec 2026 a house's meter is in m³ unless set to litres; 29_water_units.sql covers m³)
reset role;
update houses set meter_unit = 'l' where id = 'A';
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000003');
select rpc_water_meter('A', 10000) ->> 'started';
reset role;
do $$ begin
  assert not exists (select 1 from water_logs where reading_id is not null and voided_at is null), 'the first reading starts the meter: no intake';
end $$;
select set_config('t.w0', pg_temp.drunk('A', biz_today())::text, false);
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000003');
select rpc_water_meter('A', 13400) ->> 'litres';
do $$ begin
  begin perform rpc_water_meter('A', 13000); assert false, 'goes down';
  exception when others then assert sqlerrm like 'The last reading for House A was 13,400 L%', sqlerrm; end;
end $$;
reset role;
do $$ begin
  assert pg_temp.drunk('A', biz_today()) = current_setting('t.w0')::numeric + 3400, '3,400 L drunk';
  assert not exists (select 1 from activity(200, null, null, 'water') a where a.data->>'reading_id' is not null), 'not twice in the log';
  assert exists (select 1 from activity(50, null, null, 'meter') a where (a.data->>'litres')::numeric = 3400), 'the reading shows the litres';
end $$;
-- the farm manager enters a skipped reading for yesterday: it comes first, and today's first reading now has an intake
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  begin perform rpc_water_meter('A', 11000, false, null, biz_today() - 1); assert false, 'higher than the next';
  exception when others then assert sqlerrm like 'The next reading for House A is 10,000 L%', sqlerrm; end;
end $$;
select rpc_water_meter('A', 9000, false, null, biz_today() - 1);
reset role;
do $$ begin
  assert pg_temp.drunk('A', biz_today()) = current_setting('t.w0')::numeric + 4400, '1,000 L more today';
  assert (select count(*) from water_logs where reading_id is not null and voided_at is null and house_id = 'A') = 2, 'two intakes today';
end $$;
-- a new meter starts again
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000003');
select rpc_water_meter('A', 5, true, 'New meter fitted');
reset role;
select set_config('t.r5', (select id from water_readings where reading = 5)::text, false);
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000003');
select rpc_water_meter('A', 3205);
reset role;
select set_config('t.wt', pg_temp.drunk('A', biz_today())::text, false);
-- correcting the new meter's reading moves the next intake
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000002');
select rpc_correct('meter', current_setting('t.r5')::bigint, 'It read 205', '{"reading":205}');
do $$ begin
  begin perform rpc_correct('water', (select id from water_logs where reading_id is not null and voided_at is null order by id desc limit 1), 'x', '{"litres":1}');
    assert false, 'water from a meter';
  exception when others then assert sqlerrm like 'This came from a water meter reading%', sqlerrm; end;
end $$;
reset role;
do $$ begin
  assert pg_temp.drunk('A', biz_today()) = current_setting('t.wt')::numeric - 200, 'the next intake is 200 L less';
  assert (select count(*) from corrections where kind = 'meter') = 1, 'logged';
end $$;
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000002');
do $$ declare d jsonb := dashboard(); begin
  assert (select (e->>'reading')::numeric from jsonb_array_elements(d->'meters') e where e->>'house_id' = 'A') = 3205, 'last reading on the dashboard';
end $$;

-- ---------- 6. deaths with several causes ----------
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000003');
select rpc_deaths('B', '[{"cause":"Injury","birds":2},{"cause":"Weak / culled","birds":1},{"cause":"Unknown","birds":1}]');
do $$ begin
  begin perform rpc_deaths('B', '[{"cause":"Injury","birds":1},{"cause":"Injury","birds":1}]'); assert false, 'twice';
  exception when others then assert sqlerrm = 'Injury is entered twice', sqlerrm; end;
  begin perform rpc_deaths('B', '[{"cause":"Injury","birds":0}]'); assert false, 'none';
  exception when others then assert sqlerrm like 'Enter the birds that died of injury', sqlerrm; end;
end $$;
reset role;
do $$ begin
  assert (select count(*) from mortality where house_id = 'B' and d = biz_today() and voided_at is null and cause in ('Injury', 'Weak / culled', 'Unknown')) >= 3, 'a record per cause';
end $$;

-- ---------- 7. sending eggs to several places, and on an earlier day ----------
reset role;
select set_config('t.farm', (select coalesce(sum(n + b + c + j), 0) from v_stock_moves where location_id = 'FARM')::text, false);
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  begin perform rpc_send_eggs('FARM', '[{"to":"TUALA","n":30}]', null, biz_today() - 70); assert false, 'too far back';
  exception when others then assert sqlerrm like 'Records can be added up to 62 days back', sqlerrm; end;
end $$;
select rpc_send_eggs('FARM', '[{"to":"TUALA","n":30},{"to":"RAYAN","n":60}]', 'Skipped day', biz_today() - 1);
reset role;
do $$ begin
  assert (select count(*) from transfers where note = 'Skipped day' and d = biz_today() - 1 and status = 'in_transit') = 2, 'two deliveries yesterday';
end $$;
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000003');
do $$ begin
  begin perform rpc_send_eggs('FARM', '[{"to":"TUALA","n":30}]', null, biz_today() - 1); assert false, 'clerk earlier day';
  exception when others then assert sqlerrm like 'Only the owner or farm manager%', sqlerrm; end;
end $$;

-- ---------- 8. every new function checks the role, and the queue knows them ----------
reset role;
do $$ begin
  assert 'rpc_water_meter' = any (_queueable()) and 'rpc_deaths' = any (_queueable()) and 'rpc_clerk_med' = any (_queueable())
     and 'rpc_raw_count' = any (_queueable()), 'queueable offline';
  assert not has_function_privilege('anon', 'rpc_water_meter(text, numeric, boolean, text, date)', 'execute'), 'not for anon';
  assert not has_function_privilege('authenticated', '_meter_relink(text, uuid, text)', 'execute'), 'helper is internal';
  assert not has_function_privilege('authenticated', '_bag_lines(jsonb)', 'execute'), 'helper is internal';
  assert not has_function_privilege('authenticated', '_clerk_med_stock(bigint)', 'execute'), 'helper is internal';
end $$;
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000009');
do $$ begin
  begin perform rpc_water_meter('A', 99999); assert false, 'store cannot read meters';
  exception when others then assert sqlerrm like '%' , sqlerrm; end;
  begin perform rpc_clerk_med('count', '{"rows":[]}'); assert false, 'store cannot count the clerk''s medicine';
  exception when others then null; end;
end $$;
select t_as('00000000-0000-0000-0000-000000000001');
do $$ begin
  begin perform rpc_deaths('A', '[{"cause":"Unknown","birds":1}]'); assert false, 'owner is view-only';
  exception when others then assert sqlerrm like 'The owner account is view-only%', sqlerrm; end;
end $$;
reset role;
select 'ALL STORE CLERK TOOL TESTS PASSED';
