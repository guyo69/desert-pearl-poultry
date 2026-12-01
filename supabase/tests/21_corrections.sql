-- Correcting a mistake in data entry (26 Nov 2026). Runs after 20_clerk_counter_feed.sql.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
create or replace function pg_temp.tot(loc text) returns int language sql as $$ select coalesce(sum(n + b + c + j), 0)::int from v_stock_moves where location_id = loc $$;
grant execute on function pg_temp.tot(text) to authenticated;

-- ---------- a day at Rayan: open, sell, close; then the sale is corrected ----------
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000002');   -- farm manager sends eggs to Rayan, Rayan receives
do $$ declare x bigint; begin
  perform rpc_collect_eggs('A', 300, 0, 0, 0, 0);
  perform rpc_dispatch_many('FARM', '[{"to":"RAYAN","n":120,"c":0,"j":0}]');
end $$;
select t_as('00000000-0000-0000-0000-000000000007');   -- Rayan attendant receives
do $$ declare x bigint; begin
  select id into x from transfers where to_loc = 'RAYAN' and status = 'in_transit' order by id desc limit 1;
  perform rpc_receive_delivery(x, 120, 0, 0, 0, 0);
end $$;
reset role;
select set_config('t.n', (select (n + b)::text from _stock4('RAYAN')), false), set_config('t.c', (select c::text from _stock4('RAYAN')), false),
       set_config('t.j', (select j::text from _stock4('RAYAN')), false);
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000007');   -- opens with a true count, sells, closes with 10 more than the book
do $$ declare v numeric := (select pc_n from settings); n int := current_setting('t.n')::int; c int := current_setting('t.c')::int; j int := current_setting('t.j')::int; begin
  perform rpc_count_stock('RAYAN', 'open', n, 0, j, c);
end $$;
select rpc_sale_with_credit('RAYAN', 30, 0, 0, 30 * (select pc_n from settings), 0, 0, 0, null, 30 * (select pc_n from settings));   -- typed 30, really sold 20
select rpc_count_stock('RAYAN', 'close', current_setting('t.n')::int - 30 + 10, 0, current_setting('t.j')::int, current_setting('t.c')::int);
reset role;
do $$ declare c stock_counts; begin
  select * into c from stock_counts where location_id = 'RAYAN' and kind = 'close' and voided_at is null order by id desc limit 1;
  assert c.adj_n = 10, 'the closing count found 10 more than the book: ' || c.adj_n;
end $$;
set role authenticated;
-- the attendant reports it
select t_as('00000000-0000-0000-0000-000000000007');
do $$ declare r jsonb; begin
  r := rpc_report_mistake('sale', (select id from sales where location_id = 'RAYAN' and voided_at is null order by id desc limit 1), 'I typed 30, it was 20');
  assert (r->>'id') is not null, 'reported';
  assert jsonb_array_length(rpc_mistakes()) >= 1, 'they see their own report';
  perform set_config('t.sale', (select max(id) from sales where location_id = 'RAYAN')::text, false);
end $$;
select t_err($$select rpc_report_mistake('sale', (select id from sales where location_id = 'RAYAN' and voided_at is null order by id desc limit 1), 'again')$$, 'already reported');
select t_err($$select rpc_correct('sale', 1, 'x', '{}')$$, 'not available');                          -- attendants cannot correct
select t_as('00000000-0000-0000-0000-000000000006');                                                    -- Tuala cannot report Rayan's sale
select t_err($$select rpc_report_mistake('sale', current_setting('t.sale')::bigint, 'x')$$, 'own place');
select t_as('00000000-0000-0000-0000-000000000001');                                                    -- the owner sees, cannot correct
do $$ begin assert exists (select 1 from jsonb_array_elements(rpc_mistakes(true)) m where m->>'what' = 'I typed 30, it was 20'), 'owner sees reports'; end $$;
select t_err($$select rpc_correct('sale', 1, 'x', '{}')$$, 'not available');

select t_as('00000000-0000-0000-0000-000000000002');   -- the farm manager corrects it
do $$ declare m jsonb; r jsonb; v numeric := (select pc_n from settings); before int := pg_temp.tot('RAYAN'); begin
  select x into m from jsonb_array_elements(rpc_mistakes(true)) x where x->>'what' = 'I typed 30, it was 20';
  r := rpc_correct('sale', (m->>'record_id')::bigint, 'Typed 30 instead of 20',
                   jsonb_build_object('n', 20, 'c', 0, 'j', 0, 'cash', 20 * v, 'till', 0, 'paybill', 0, 'credit', 0), (m->>'id')::bigint);
  assert (r->>'new_id') is not null, 'a new sale ' || r;
  assert (select voided_at is not null and void_reason like 'Corrected:%' from sales where id = (m->>'record_id')::bigint), 'old sale marked corrected';
  assert (select n from sales where id = (r->>'new_id')::bigint) = 20, 'new sale of 20';
  assert pg_temp.tot('RAYAN') = before, 'stock after the closing count is still the count: ' || pg_temp.tot('RAYAN') || ' vs ' || before;
  assert exists (select 1 from jsonb_array_elements(rpc_mistakes()) x where x->>'id' = m->>'id' and x->>'status' = 'corrected'), 'report closed';
end $$;
reset role;
do $$ declare c stock_counts; begin
  select * into c from stock_counts where location_id = 'RAYAN' and kind = 'close' and voided_at is null order by id desc limit 1;
  assert c.adj_n = 0, 'with the right sale the closing count matches the book: ' || c.adj_n;
end $$;
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000002');

-- ---------- the closing count itself was wrong ----------
do $$ declare id0 bigint; r jsonb; c0 stock_counts; c1 stock_counts; begin
  select * into c0 from stock_counts where location_id = 'RAYAN' and kind = 'close' and voided_at is null order by id desc limit 1;
  r := rpc_correct('count', c0.id, 'Missed a tray in the count', jsonb_build_object('n', c0.cnt_n + c0.cnt_b + 30, 'c', c0.cnt_c, 'j', c0.cnt_j));
  select * into c1 from stock_counts where id = (r->>'new_id')::bigint;
  assert c1.cnt_n = c0.cnt_n + c0.cnt_b + 30 and c1.adj_n = c0.adj_n + 30, 'new count, adjustment moved with it';
  assert pg_temp.tot('RAYAN') = c1.cnt_n + c1.cnt_c + c1.cnt_j, 'stock is now the corrected count';
end $$;

-- ---------- a sale that should not exist at all ----------
do $$ declare v numeric := (select pc_n from settings); r jsonb; s0 int; begin
  perform rpc_sale_with_credit('RAYAN', 10, 0, 0, 10 * v, 0, 0, 0, null, 10 * v, null);
  s0 := pg_temp.tot('RAYAN');
  r := rpc_correct('sale', (select max(id) from sales where location_id = 'RAYAN'), 'Entered twice', '{"remove": true}');
  assert r->>'new_id' is null and (r->>'removed')::boolean, 'removed';
  assert pg_temp.tot('RAYAN') = s0 + 10, 'the eggs are back in stock (no count after it)';
end $$;

-- ---------- an earlier day: the next count keeps its counted figure ----------
do $$ declare y date := biz_today() - 3; r jsonb; c stock_counts; f0 int; begin
  perform rpc_collect_eggs('B', 200, 0, 0, 0, 0, y);
  perform rpc_count_stock('FARM', 'close', 500, 0, 0, 0, y);
  f0 := pg_temp.tot('FARM');
  r := rpc_correct('collect', (select max(id) from egg_collections where house_id = 'B' and d = y), 'It was 150', '{"n":150,"c":0,"j":0,"dmg":0}');
  assert pg_temp.tot('FARM') = f0, 'farm stock unchanged: the count after it stands';
  select * into c from stock_counts where location_id = 'FARM' and d = y and kind = 'close' and voided_at is null;
  assert c.cnt_n = 500, 'the count is untouched';
end $$;

-- ---------- a delivery counted wrong on arrival, and damaged eggs ----------
do $$ declare x bigint; r jsonb; t0 int; begin
  perform rpc_dispatch_many('FARM', '[{"to":"TUALA","n":60,"c":0,"j":0}]');
  select id into x from transfers where to_loc = 'TUALA' and status = 'in_transit' order by id desc limit 1;
  perform rpc_receive_delivery(x, 50, 0, 0, 0, 0);                 -- counted 50, all 60 arrived
  t0 := pg_temp.tot('TUALA');
  r := rpc_correct('xfer', x, 'All 60 arrived', '{"recv_n": 60}');
  assert pg_temp.tot('TUALA') = t0 + 10, 'Tuala has the 10 eggs';
  assert (select status = 'received' and recv_n = 60 from transfers where id = (r->>'new_id')::bigint), 'new delivery received in full';
  perform rpc_breakage('TUALA', 'N', 5, 'Dropped');
  t0 := pg_temp.tot('TUALA');
  r := rpc_correct('brk', (select max(id) from breakages where location_id = 'TUALA' and not transit), 'Only 2 broke', '{"item":"N","qty":2}');
  assert pg_temp.tot('TUALA') = t0 + 3, 'three eggs back';
end $$;

-- ---------- cash, deaths, water, feed eaten, money ----------
do $$ declare r jsonb; cc cash_counts; begin
  perform rpc_cash_count('RAYAN', 1000);
  select * into cc from cash_counts where location_id = 'RAYAN' and voided_at is null order by id desc limit 1;
  r := rpc_correct('cash', cc.id, 'Counted a 1000 note twice', '{"counted": 0}');
  assert (select diff from cash_counts where id = (r->>'new_id')::bigint) = -cc.expected, 'new difference';
  assert (select count(*) from money_moves where cash_count_id = cc.id and voided_at is null) = 0, 'old variance gone';
  perform rpc_mortality('A', 2, 'Unknown');
  r := rpc_correct('mort', (select max(id) from mortality), 'One bird', '{"birds": 1}');
  assert (select birds from mortality where id = (r->>'new_id')::bigint) = 1, 'deaths';
  perform rpc_water('intake', 300, 'A');
  r := rpc_correct('water', (select max(id) from water_logs where kind = 'intake'), 'Meter misread', '{"litres": 280}');
  assert (select litres from water_logs where id = (r->>'new_id')::bigint) = 280, 'water';
  perform rpc_feed_eaten('[{"house":"A","kg":100}]');
  r := rpc_correct('eaten', (select max(id) from feed_eaten), 'Two bags, not two and a half', '{"kg": 100}');
  perform rpc_expense('CASH:FARM', 50, 'Transport', 'Boda');
end $$;
select t_err($$select rpc_correct('money', (select max(id) from money_moves where kind = 'expense'), '', '{"amount": 40}')$$, 'reason');
select t_err($$select rpc_correct('flock', 1, 'x', '{}')$$, 'cannot be corrected here');   -- flocks are edited with Edit flock
do $$ begin
  assert jsonb_array_length(rpc_corrections()) >= 7, 'the log';
  assert (select count(*) from jsonb_array_elements(rpc_corrections()) c where c->>'reason' = 'Typed 30 instead of 20' and c->>'reported_by' is not null) = 1, 'with who reported it';
  perform rpc_mistake_close((select max((x->>'id')::bigint) from jsonb_array_elements(rpc_mistakes()) x), 'Checked: the figure was right');
exception when others then
  if sqlerrm not like '%already answered%' then raise; end if;
end $$;
select t_as(null);
reset role;
do $$ begin
  assert not has_function_privilege('anon', 'public.rpc_correct(text, bigint, text, jsonb, bigint)', 'execute'), 'anon';
  assert not has_function_privilege('authenticated', 'public._rebase_at(text, date, timestamptz, boolean, bigint[], int, int, int, int)', 'execute'), 'helper';
  assert not has_table_privilege('authenticated', 'public.corrections', 'select'), 'log not readable directly';
end $$;
select 'ALL CORRECTION TESTS PASSED' as result;
