-- Water meters in m³, and the tank's size (16 Dec 2026, v1.5.0, migration 41).
-- Runs after 28_push_receipts.sql. House A's meter is in litres (set in 24_store_clerk_tools.sql);
-- House B keeps the default, cubic metres.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
create or replace function pg_temp.meter_l(h text) returns numeric language sql as $$
  select coalesce(sum(litres), 0) from water_logs where kind = 'intake' and house_id = h and reading_id is not null and voided_at is null $$;
reset role;
do $$ begin
  assert (select meter_unit from houses where id = 'B') = 'm3', 'a house''s meter is in m³ by default';
  assert (select meter_unit from houses where id = 'A') = 'l', 'House A was set to litres';
  assert not exists (select 1 from water_readings where house_id = 'B'), 'House B has no readings yet';
  begin update houses set meter_unit = 'gal' where id = 'B'; assert false, 'only l or m3';
  exception when check_violation then null; end;
  assert not has_function_privilege('authenticated', '_meter_text(numeric, text)', 'execute'), 'helper is internal';
  assert _meter_text(1905, 'm3') = '1,905 m³' and _meter_text(1886.5, 'm3') = '1,886.5 m³' and _meter_text(13400, 'l') = '13,400 L'
     and _meter_text(0, 'm3') = '0 m³' and _meter_text(1900.25, 'm3') = '1,900.25 m³', 'readings as people read them';
end $$;

-- ---------- 1. a meter in m³: the difference times 1000 ----------
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000003');
do $$ declare j jsonb; begin
  j := rpc_water_meter('B', 1783);
  assert (j->>'started')::boolean and j->>'litres' is null, 'the first reading starts the meter: ' || j;
  j := rpc_water_meter('B', 1786.5);
  assert (j->>'litres')::numeric = 3500 and not (j->>'started')::boolean, '3.5 m³ is 3,500 L: ' || j;
  assert (j->>'prev')::numeric = 1783, 'same answer as before: prev ' || j;
end $$;
reset role;
do $$ begin
  assert pg_temp.meter_l('B') = 3500, 'one intake of 3,500 L';
end $$;

-- ---------- 2. a meter in litres is unchanged ----------
select set_config('t.a0', pg_temp.meter_l('A')::text, false);
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000003');
do $$ declare j jsonb; begin
  j := rpc_water_meter('A', 3305);
  assert (j->>'litres')::numeric = 100, '100 L on a litre meter: ' || j;
end $$;
reset role;
do $$ begin
  assert pg_temp.meter_l('A') = current_setting('t.a0')::numeric + 100, 'House A in litres';
end $$;

-- ---------- 3. the messages use the house's unit ----------
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000003');
do $$ begin
  begin perform rpc_water_meter('B', 1780); assert false, 'goes down';
  exception when others then assert sqlerrm = format('The last reading for House B was 1,786.5 m³ on %s. A meter only goes up: check the reading, or say the meter is new or was reset',
    to_char(biz_today(), 'FMDD Mon')), sqlerrm; end;
  begin perform rpc_water_meter('A', 3300); assert false, 'goes down in litres';
  exception when others then assert sqlerrm like 'The last reading for House A was 3,305 L on %', sqlerrm; end;
  begin perform rpc_water_meter('B', -1); assert false, 'below zero';
  exception when others then assert sqlerrm = 'Enter the meter reading as shown on the meter, in m³', sqlerrm; end;
  begin perform rpc_water_meter('A', -1); assert false, 'below zero in litres';
  exception when others then assert sqlerrm = 'Enter the meter reading as shown on the meter, in litres', sqlerrm; end;
end $$;
select t_as('00000000-0000-0000-0000-000000000002');
do $$ begin
  begin perform rpc_water_meter('B', 1790, false, null, biz_today() - 1); assert false, 'higher than the next';
  exception when others then assert sqlerrm like 'The next reading for House B is 1,783 m³ on %. This reading cannot be higher', sqlerrm; end;
end $$;
reset role;

-- ---------- 4. the migration re-links the readings so far ----------
-- Make House B look as it did before migration 41: its intake worked out as litres (3.5 L).
select t_as(null);
update houses set meter_unit = 'l' where id = 'B';
select _meter_relink('B', '00000000-0000-0000-0000-000000000003', 'Before migration 41');
update houses set meter_unit = 'm3' where id = 'B';
do $$ begin
  assert pg_temp.meter_l('B') = 3.5, 'the old intake was 3.5 L: ' || pg_temp.meter_l('B');
end $$;
select set_config('t.readings', (select md5(string_agg(to_jsonb(r)::text, ',' order by r.id)) from water_readings r), false);
select set_config('t.a1', pg_temp.meter_l('A')::text, false);
select set_config('t.old', (select id from water_logs where house_id = 'B' and reading_id is not null and voided_at is null)::text, false);
select set_config('t.max', (select max(id) from water_logs)::text, false);
-- the latest reading of House B is the farm manager's: the re-link is in that person's name
insert into water_readings (d, house_id, reading, recorded_by) values (biz_today(), 'B', 1788, '00000000-0000-0000-0000-000000000002');
select set_config('t.readings', (select md5(string_agg(to_jsonb(r)::text, ',' order by r.id)) from water_readings r), false);
-- the reading just added has no intake yet: the migration's re-link gives it one too
\i supabase/migrations/20261216000041_water_meter_units.sql
do $$ declare o water_logs; begin
  assert (select md5(string_agg(to_jsonb(r)::text, ',' order by r.id)) from water_readings r) = current_setting('t.readings'), 'readings are not changed';
  select * into o from water_logs where id = current_setting('t.old')::bigint;
  assert o.voided_at is not null and o.void_reason = 'Meter readings are in cubic metres (16 Dec 2026)', 'the old intake is voided with the reason';
  assert o.voided_by = '00000000-0000-0000-0000-000000000002', 'by the person who took the latest reading';
  assert o.litres = 3.5 and o.d = biz_today(), 'the old intake itself is not edited';
  assert pg_temp.meter_l('B') = 3500 + 1500, 'saved again in litres from m³, plus the new reading''s 1,500 L: ' || pg_temp.meter_l('B');
  assert (select count(*) from water_logs where id > current_setting('t.max')::bigint) = 2, 'two intakes added';
  assert (select bool_and(recorded_by = '00000000-0000-0000-0000-000000000002' and note = 'From the meter') from water_logs where id > current_setting('t.max')::bigint), 'added by that person, from the meter';
  assert pg_temp.meter_l('A') = current_setting('t.a1')::numeric, 'House A (litres) is untouched';
  assert not exists (select 1 from water_logs where house_id = 'A' and void_reason = 'Meter readings are in cubic metres (16 Dec 2026)'), 'nothing of House A voided';
end $$;
-- running it again changes nothing
select set_config('t.n', (select count(*) || ':' || count(voided_at) from water_logs), false);
\i supabase/migrations/20261216000041_water_meter_units.sql
do $$ begin
  assert (select count(*) || ':' || count(voided_at) from water_logs) = current_setting('t.n'), 'a second run changes nothing';
end $$;

-- ---------- 5. the tank holds no more than its size ----------
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000003');
do $$ declare cap numeric := (select tank_capacity_l from settings where id = 1); j jsonb; begin
  begin perform rpc_water('tank', cap + 1); assert false, 'more than the tank holds';
  exception when others then assert sqlerrm = format('The tank holds %s L. Check the reading.', to_char(cap, 'FM999,999,999,990')), sqlerrm; end;
  j := rpc_water('tank', cap);
  assert (j->>'level')::numeric = 1, 'a full tank is fine: ' || j;
end $$;
reset role;
update settings set tank_capacity_l = 12000 where id = 1;
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000003');
do $$ begin
  begin perform rpc_water('tank', 21000); assert false, '21,000 L';
  exception when others then assert sqlerrm = 'The tank holds 12,000 L. Check the reading.', sqlerrm; end;
end $$;
reset role;
select t_as(null);
