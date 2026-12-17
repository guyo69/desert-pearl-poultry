-- Weekly report figures (16 Dec 2026, v1.5.0, migration 42). Runs after 28 (and 29).
-- Everything here runs in one transaction that is rolled back, so later tests see the data as it was.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
begin;
create temp table t_out (k text primary key, v jsonb);
grant all on t_out to authenticated;

-- ---------- the feed store below zero: a count, never negative bags, a negative percent or an order ----------
insert into feed_moves (d, kind, kg, house, note) values (biz_today() - 1, 'use', _feed_stock() + 2000, 'Production clerk', 'test: more given out than came in');
do $$ declare w jsonb := weekly_facts(biz_today() - 7, biz_today() - 1, 'owner'); f jsonb := w->'feed'; x jsonb; begin
  assert _feed_stock() = -2000, 'the book is 2,000 kg below zero: ' || _feed_stock();
  assert (f->>'needs_count')::boolean, 'the store needs a count: ' || f::text;
  assert (f->>'stock_bags')::numeric = 0 and (f->>'level_pct')::numeric = 0, 'the buffer stops at 0: ' || f::text;
  assert f->'order_bags' is null and f->'band' is null, 'no order figure and no band: ' || f::text;
  assert (f->>'gap_bags')::numeric = 40, 'the shortfall is 40 bags: ' || f::text;
  assert exists (select 1 from jsonb_array_elements(w->'insights') i where i->>'kind' = 'feed_count'), 'a feed count finding';
  assert not exists (select 1 from jsonb_array_elements(w->'insights') i where i->>'kind' = 'feed_buffer'), 'no feed buffer finding';
  for x in select i from jsonb_array_elements(w->'insights') i loop
    assert not (x->>'text' ~ '(^|[^0-9A-Za-z])-[0-9]' or x->>'action' ~ '(^|[^0-9A-Za-z])-[0-9]'), 'no negative figure in: ' || (x->>'text');
    assert x->>'text' !~ '(n/a|—|!|email|provisional)', 'plain words in: ' || (x->>'text');
  end loop;
  select i into x from jsonb_array_elements(w->'insights') i where i->>'kind' = 'feed_count';
  assert x->>'text' like 'The feed store needs a count. The book shows 40 more bags given out than ever recorded coming in%', x->>'text';
  assert x->>'text' !~ 'order [0-9]', 'no order figure: ' || (x->>'text');
end $$;

-- the store's morning reminder says the store needs a count, with no figure and no "Running low: Feed"
delete from notifications where dedupe_key = format('rem:morning:%s:store', biz_today());
select reminders('morning');
do $$ declare b text := (select body from notifications where dedupe_key = format('rem:morning:%s:store', biz_today())); begin
  assert b like 'The feed store needs a count: more feed was given out than was ever recorded coming in.%', 'store reminder: ' || coalesce(b, 'none sent');
  assert b !~ '(^|[^0-9A-Za-z])-[0-9]' and b !~ 'Running low: Feed' and b !~ ', Feed', 'no negative figure and feed not "low": ' || b;
end $$;
do $$ declare b text := (select body from notifications where dedupe_key = format('rem:morning:%s:clerk', biz_today())); begin
  assert b is null or b like '%Confirm the feed and medicine the store issues to you.%', 'clerk reminder: ' || b;
end $$;

-- "Feed used" from the store never answers with a negative figure
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000002');
select t_err($$select rpc_feed('use', 50, 'A')$$, 'The feed store needs a count');
reset role;

-- ---------- the starting count ----------
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000009');
insert into t_out values ('c1', rpc_store('feed_count', '{"lines":[{"bags":100,"kg_per_bag":50}],"loose_kg":0}'::jsonb));
select t_as(null);
reset role;
do $$ declare r feed_moves; begin
  select * into r from feed_moves where id = (select (v->>'id')::bigint from t_out where k = 'c1');
  assert r.starting, 'a count while the book is below zero is the starting count';
  assert r.kg = 7000 and r.counted = 5000, 'the stored figures are as before (counted 5,000, difference 7,000): ' || r.kg || ' ' || r.counted;
  assert _feed_stock() = 5000, 'the book follows the count';
end $$;
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000002');
insert into t_out values ('dash', dashboard());
insert into t_out values ('c2', rpc_store('feed_count', '{"lines":[{"bags":99,"kg_per_bag":50}],"loose_kg":0}'::jsonb));
insert into t_out values ('dash2', dashboard());
insert into t_out values ('book', rpc_month_book() - 'generated_at');
select t_as(null);
reset role;
do $$ declare d jsonb := (select v from t_out where k = 'dash'); d2 jsonb := (select v from t_out where k = 'dash2'); book jsonb; r jsonb; begin
  assert (d->'feed_count'->>'starting')::boolean, 'the dashboard says the last count was the starting count: ' || (d->'feed_count')::text;
  assert not (d2->'feed_count'->>'starting')::boolean, 'a later count with the book above zero is an ordinary count: ' || (d2->'feed_count')::text;
  assert (d2->'feed_count'->>'diff')::numeric = -50, 'its difference is kept: ' || (d2->'feed_count')::text;
  -- the workbook's feed rows: the starting count inside the day's adjustment, the same in the rpc and the server copy
  book := (select v from t_out where k = 'book');
  select x into r from jsonb_array_elements(book->'feed') x where x->>'d' = biz_today()::text;
  assert (r->>'starting')::numeric = (select sum(m.kg) from feed_moves m where m.d = biz_today() and m.kind = 'adjust' and m.starting and m.voided_at is null)
     and (r->>'adjust')::numeric = (select sum(m.kg) from feed_moves m where m.d = biz_today() and m.kind = 'adjust' and m.voided_at is null)
     and (r->>'adjust')::numeric - (r->>'starting')::numeric = (select sum(m.kg) from feed_moves m where m.d = biz_today() and m.kind = 'adjust' and not coalesce(m.starting, false) and m.voided_at is null),
    'today''s feed row: the starting counts inside the adjustment: ' || r::text;
  assert _month_book_export() - 'generated_at' = book, 'the workbook by email matches the download';
end $$;

-- the first count ever is the starting count even when the book is above zero
update feed_moves set voided_at = now(), void_reason = 'test' where kind = 'adjust' and counted is not null and voided_at is null;
insert into feed_moves (d, kind, kg, note) values (biz_today(), 'in', 1000, 'test delivery');
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000009');
insert into t_out values ('c3', rpc_store('feed_count', '{"lines":[{"bags":20,"kg_per_bag":50}],"loose_kg":0}'::jsonb));
insert into t_out values ('c4', rpc_store('feed_count', '{"lines":[{"bags":20,"kg_per_bag":50}],"loose_kg":0}'::jsonb));
select t_as(null);
reset role;
do $$ begin
  assert _feed_stock() >= 0, 'the book is above zero';
  assert (select starting from feed_moves where id = (select (v->>'id')::bigint from t_out where k = 'c3')), 'the first count ever is the starting count';
  assert not (select starting from feed_moves where id = (select (v->>'id')::bigint from t_out where k = 'c4')), 'the next one is not';
  assert (select starting from feed_moves where kind = 'in' and note = 'test delivery') is null, 'only counts are marked';
end $$;

-- ---------- every finding reaches the report: cash, stock counts, deliveries, unbanked cash ----------
update settings set go_live = null, unbanked_max = 1000, cash_tol = 150 where id = 1;
insert into cash_counts (d, location_id, counted, expected, diff) values
  (biz_today() - 2, 'RAYAN', 1000, 7180, -6180), (biz_today() - 3, 'FARM', 1000, 2785, -1785);
insert into money_moves (d, kind, to_acc, amount, note) values (biz_today() - 2, 'opening', 'CASH:TUALA', 14097, 'test: cash held');
insert into stock_counts (d, location_id, kind, cnt_n, cnt_c, cnt_j, adj_n, adj_c, adj_j, recorded_by)
  values (biz_today() - 2, 'TUALA', 'close', 300, 0, 0, -450, 0, 0, '00000000-0000-0000-0000-000000000006');
insert into transfers (d, from_loc, to_loc, sent_n) values (biz_today() - 5, 'FARM', 'VAN', 900), (biz_today() - 4, 'FARM', 'LUCKY', 600);
do $$ declare w jsonb := weekly_facts(biz_today() - 7, biz_today() - 1, 'owner'); k jsonb; n int; begin
  select jsonb_agg(i->>'kind' || ':' || (i->>'where')), count(*) into k, n from jsonb_array_elements(w->'insights') i;
  assert n > 5, 'more than five findings come back: ' || k::text;
  assert k ? 'cash_variance:Rayan Fedha' and k ? 'cash_variance:Central Farm', 'both cash shortfalls: ' || k::text;
  assert exists (select 1 from jsonb_array_elements(w->'insights') i where i->>'kind' = 'count_variance' and i->>'where' like 'Tuala%'), 'the stock count difference: ' || k::text;
  assert exists (select 1 from jsonb_array_elements(w->'insights') i where i->>'kind' = 'transit'), 'the deliveries still on the way: ' || k::text;
  assert exists (select 1 from jsonb_array_elements(w->'insights') i where i->>'kind' = 'unbanked' and i->>'where' like 'Tuala%'), 'unbanked cash with no opening balances: ' || k::text;
  assert w->'period'->>'label' !~ ' 0[1-9] ', 'dates as the app writes them: ' || (w->'period'->>'label');
  -- the manager's report is the same engine
  assert jsonb_array_length(weekly_facts(biz_today() - 7, biz_today() - 1, 'manager', 'FARM')->'insights') = n, 'the manager gets the same findings';
end $$;

-- ---------- lay rate only against a realistic target ----------
update houses set expected_lay = 1 where id = 'A';
update flocks set expected_lay = 1 where house_id = 'A' and voided_at is null;
do $$ declare w jsonb := weekly_facts(biz_today() - 7, biz_today() - 1, 'owner'); begin
  assert not exists (select 1 from jsonb_array_elements(w->'insights') i where i->>'kind' = 'lay_rate' and i->>'where' = 'House A'), 'no lay finding against a 100% target';
  assert exists (select 1 from jsonb_array_elements(w->'production'->'houses') h where h->>'id' = 'A' and not (h->>'target_set')::boolean), 'House A has no realistic target';
end $$;

-- ---------- comparison only with a fully entered week ----------
do $$ declare w jsonb := weekly_facts(biz_today() - 7, biz_today() - 1, 'owner'); begin
  assert not (w->'baseline'->>'comparable')::boolean or (w->'baseline'->>'prior_pct')::int = 100,
    'a week is compared only with a fully entered one: ' || (w->'baseline')::text;
end $$;

-- ---------- feed per egg and water to feed: days with both entered, feed eaten per house where recorded ----------
-- a quiet week before tracking began: feed eaten counts from Thu 24 Sep 2026, feed issued before it
update settings set feed_eaten_from = '2026-09-24' where id = 1;
insert into feed_moves (d, kind, kg, house) values ('2026-09-21', 'use', 100, 'Production clerk'), ('2026-09-22', 'use', 100, 'Production clerk'),
                                                   ('2026-09-25', 'use', 999, 'Production clerk');
insert into egg_collections (d, house_id, n) values ('2026-09-21', 'A', 600), ('2026-09-23', 'A', 600), ('2026-09-24', 'A', 500), ('2026-09-24', 'B', 400), ('2026-09-26', 'A', 500);
insert into feed_eaten (d, house_id, kg) values ('2026-09-24', 'A', 60), ('2026-09-24', 'B', 50), ('2026-09-25', 'A', 60);
insert into water_logs (d, kind, house_id, litres) values ('2026-09-22', 'intake', 'A', 180), ('2026-09-24', 'intake', 'A', 120), ('2026-09-27', 'intake', 'B', 90);
do $$ declare e record; w record; begin
  select * into e from _feed_pairs('2026-09-21', '2026-09-27', 'eggs');
  -- 21 Sep: 100 kg issued and 600 eggs (22 Sep has no eggs, 23 Sep no feed); 24 Sep: A and B ate 110 kg for 900 eggs; 25 Sep no eggs, 26 Sep no feed eaten
  assert e.feed_kg = 210 and e.other = 1500 and e.days = 2 and e.basis = 'mixed', format('feed per egg pairs: %s', e);
  select * into w from _feed_pairs('2026-09-21', '2026-09-27', 'water');
  -- 22 Sep: 100 kg issued, 180 L; 24 Sep: House A ate 60 kg and drank 120 L (House B drank nothing entered); 27 Sep nothing eaten
  assert w.feed_kg = 160 and w.other = 300 and w.days = 2 and w.basis = 'mixed', format('water to feed pairs: %s', w);
  w := null;
  select * into w from _feed_pairs('2026-09-25', '2026-09-25', 'water');
  assert w.days = 0 and w.basis is null, 'no day with both: nothing to work out';
end $$;
do $$ declare f jsonb := weekly_facts('2026-09-21', '2026-09-27', 'owner')->'feed'; begin
  assert (f->>'per_egg_g')::numeric = 140 and (f->>'per_egg_days')::int = 2 and f->>'per_egg_basis' = 'mixed', 'feed per egg in the facts: ' || f::text;
  assert (f->>'ratio')::numeric = 1.88 and (f->>'ratio_days')::int = 2, 'water to feed in the facts: ' || f::text;
  assert (f->>'used_kg')::numeric = 1199 and (f->>'eaten_kg')::numeric = 170, 'issued and eaten kept apart: ' || f::text;
end $$;

-- ---------- privileges ----------
do $$ begin
  assert not has_function_privilege('authenticated', 'public._feed_pairs(date, date, text)', 'execute'), 'the app cannot call _feed_pairs';
  assert not has_function_privilege('anon', 'public._feed_pairs(date, date, text)', 'execute'), 'nor can anyone signed out';
  assert not has_function_privilege('authenticated', 'public.weekly_facts(date, date, public.staff_role, text)', 'execute'), 'the engine stays internal';
  assert has_function_privilege('authenticated', 'public.rpc_weekly_report(date)', 'execute'), 'the report is callable';
end $$;
rollback;
select 'ALL WEEKLY REPORT TESTS PASSED' as result;
