-- The farm's own report (1 Dec 2026). Runs after 21_corrections.sql.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- the client's sheet rows are kept as written and read back unchanged
insert into paper_rows (source, period_from, period_to, tab, section, seq, d, location_id, cells)
values ('sheet.xlsx', biz_today() - 3, biz_today() - 2, 'breakdown', 1, 6, biz_today() - 3, 'TUALA', '["17/11/2026", "Tuala Shop (Ahroba)", 485, 0, 0, 0, 85, 0, 1, 399, 0, null, null, "84 good + 1 cracked"]'),
       ('old.xlsx', biz_today() - 400, biz_today() - 399, 'breakdown', 1, 6, biz_today() - 400, 'TUALA', '["x"]');
-- a cracked egg sale on its own and one with other eggs
insert into sales (d, location_id, n, c, value, cash, imported) values (biz_today() - 3, 'TUALA', 0, 30, 300, 300, true), (biz_today() - 3, 'TUALA', 60, 8, 1000, 1000, true);

set role authenticated;
select t_as('00000000-0000-0000-0000-000000000006');   -- an outlet attendant cannot read it
select t_err($$select rpc_farm_report()$$, '');
select t_as('00000000-0000-0000-0000-000000000003');   -- nor the production clerk
select t_err($$select rpc_farm_report()$$, '');
select t_as('00000000-0000-0000-0000-000000000002');   -- the farm manager can
do $$ declare r jsonb := rpc_farm_report(biz_today() - 3); p jsonb; k jsonb; begin
  select x into p from jsonb_array_elements(r->'paper') x where x->>'source' = 'sheet.xlsx';
  assert p is not null, 'the sheet row of the month is returned';
  assert p->'cells'->>13 = '84 good + 1 cracked' and (p->'cells'->>6)::int = 85 and p->'cells'->11 = 'null'::jsonb, 'as written';
  assert not exists (select 1 from jsonb_array_elements(r->'paper') x where x->>'source' = 'old.xlsx'), 'other months'' sheets are not';
  select x into k from jsonb_array_elements(r->'cracked') x where x->>'loc' = 'TUALA' and (x->>'d')::date = biz_today() - 3;
  assert (k->>'eggs')::int >= 38 and (k->>'value')::numeric >= 300 and (k->>'mixed')::int >= 1, 'cracked: the cracked-only sale has a value, the mixed one is counted: ' || k::text;
  assert r ? 'houses' and r ? 'transfers' and r ? 'deaths' and r->'prices' ? 'farm_tray_c', 'every part is there';
end $$;
select t_as('00000000-0000-0000-0000-000000000001');   -- and the owner
select rpc_farm_report() is not null;
reset role;

-- nobody reads or writes the sheet rows directly
do $$ begin
  assert not has_table_privilege('authenticated', 'public.paper_rows', 'select'), 'no direct read';
  assert not has_table_privilege('anon', 'public.paper_rows', 'insert'), 'no direct write';
  assert not has_function_privilege('anon', 'public.rpc_farm_report(date)', 'execute'), 'anon cannot call it';
end $$;
select 'ALL FARM REPORT TESTS PASSED';
