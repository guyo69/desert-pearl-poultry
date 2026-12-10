-- Gaps behind a count (10 Dec 2026): rpc_count_gaps names the days since the last count
-- at the same place that have no sales (or, at the farm, no egg collection), and who may ask.
-- Runs after 25_one_count_a_day.sql.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- earlier tests' counts at Tuala are set aside (voided) so this one has a known count before it
update stock_counts set voided_at = now(), void_reason = 'test' where location_id = 'TUALA' and voided_at is null;
-- tracking from 6 days ago; Tuala open every day; Tuala's last count 3 days ago
update settings set tracking_from = biz_today() - 6 where id = 1;
update locations set closed_dow = '{}' where id = 'TUALA';
insert into stock_counts (d, recorded_at, recorded_by, location_id, kind, cnt_n, cnt_c, cnt_j, adj_n, adj_c, adj_j)
values (biz_today() - 3, now() - interval '3 days', '00000000-0000-0000-0000-000000000006', 'TUALA', 'close', 0, 0, 0, 0, 0, 0);
-- a sale two days ago, none yesterday
delete from sales where location_id = 'TUALA' and d in (biz_today() - 2, biz_today() - 1);
insert into sales (d, location_id, n, c, j, cash, till, paybill, value, recorded_by)
values (biz_today() - 2, 'TUALA', 30, 0, 0, 450, 0, 0, 450, '00000000-0000-0000-0000-000000000006');

set role authenticated;
select t_as('00000000-0000-0000-0000-000000000006');   -- Tuala sales point
do $$ declare g jsonb; days jsonb; begin
  perform rpc_shop_day('TUALA', null, '{"closing": {"n": 0, "b": 0, "c": 0, "j": 0}}'::jsonb);
  g := rpc_count_gaps('[{"k": "count", "loc": "TUALA"}]'::jsonb);
  assert jsonb_array_length(g) = 1, 'one answer: ' || g::text;
  assert (g->0->>'since')::date = biz_today() - 3, 'since the last count: ' || g::text;
  days := g->0->'days';
  assert exists (select 1 from jsonb_array_elements(days) x where (x->>'day')::date = biz_today() - 1
                   and x->'missing'->0->'what' ? 'sales'), 'yesterday has no sales: ' || days::text;
  assert not exists (select 1 from jsonb_array_elements(days) x where (x->>'day')::date = biz_today() - 2), 'a day with a sale is not a gap';
  assert not exists (select 1 from jsonb_array_elements(days) x where (x->>'day')::date <= biz_today() - 3), 'only after the last count';
  assert not exists (select 1 from jsonb_array_elements(days) x, jsonb_array_elements(x->'missing') m, jsonb_array_elements_text(m->'what') w
                      where w not in ('eggs', 'sales')), 'only what moves eggs and cash';
  -- another place: nothing
  assert jsonb_array_length(rpc_count_gaps('[{"k": "count", "loc": "FARM"}]'::jsonb)) = 0, 'a sales point sees only its own place';
end $$;

select t_as('00000000-0000-0000-0000-000000000001');   -- owner, by id
do $$ declare g jsonb; v bigint; begin
  select max(id) into v from stock_counts where location_id = 'TUALA' and voided_at is null;
  g := rpc_count_gaps(jsonb_build_array(jsonb_build_object('k', 'count', 'id', v), jsonb_build_object('k', 'cash', 'id', -1)));
  assert jsonb_array_length(g) = 1 and (g->0->>'id')::bigint = v, 'the owner asks by id; unknown ids are left out: ' || g::text;
  begin
    perform rpc_count_gaps('{"k": "count"}'::jsonb);
    assert false, 'a list is required';
  exception when others then
    assert sqlerrm like '%list%', sqlerrm;
  end;
end $$;
reset role;
select 'ALL COUNT GAPS TESTS PASSED' as result;

-- banking behind a cash count (migration 37): what left the drawer since the cash count before
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000006');   -- Tuala sales point
do $$ declare g jsonb; begin
  perform rpc_cash_count('TUALA', 0);
  g := rpc_count_gaps('[{"k": "cash", "loc": "TUALA"}]'::jsonb);
  assert jsonb_array_length(g) = 1 and g->0 ? 'moved_out' and g->0 ? 'last_out', 'cash answers carry banking: ' || g::text;
  assert (g->0->>'moved_out')::numeric >= 0, 'an amount';
  g := rpc_count_gaps('[{"k": "count", "loc": "TUALA"}]'::jsonb);
  assert not (g->0 ? 'moved_out'), 'egg counts do not';
end $$;
reset role;
select 'ALL CASH BANKING GAPS TESTS PASSED' as result;
