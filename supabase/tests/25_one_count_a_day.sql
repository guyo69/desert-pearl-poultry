-- One stock check a day, at closing (6 Dec 2026): the opening count is no longer
-- expected or reminded, and rpc_count_trail gives the activity log the day of each count
-- for the people who may see it. Runs after 24_store_clerk_tools.sql.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
do $$ declare c jsonb := completeness(date '2026-12-07'); i jsonb; begin   -- a Monday
  for i in select x from jsonb_array_elements(c->'items') x where x->>'scope' = 'outlet' and not (x->>'mobile')::boolean loop
    assert not (i->'expected') ? 'opening count' and not (i->'missing') ? 'opening count', 'no opening count: ' || i::text;
    assert (i->'closed')::boolean or (i->'expected') ? 'closing count', 'the closing count is still expected: ' || i::text;
  end loop;
end $$;

-- the trail: the owner sees every place, a sales point only its own
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000001');
do $$ declare t jsonb := rpc_count_trail(400); begin
  assert jsonb_array_length(t) > 0, 'counts in the trail';
  assert (select count(*) from jsonb_array_elements(t) x where x->>'k' not in ('count', 'cash')) = 0, 'egg and cash counts only';
  assert (select count(distinct x->>'loc') from jsonb_array_elements(t) x) > 1, 'the owner sees every place';
  assert (select count(*) from jsonb_array_elements(t) x where x->>'k' = 'count')
       = (select count(*) from stock_counts where voided_at is null and d >= current_date - 400), 'every egg count still standing';
end $$;
select t_as('00000000-0000-0000-0000-000000000006');
do $$ declare t jsonb := rpc_count_trail(400); begin
  assert (select count(*) from jsonb_array_elements(t) x where x->>'loc' <> 'TUALA') = 0, 'Tuala sees only Tuala';
end $$;
reset role;
select 'ALL ONE COUNT A DAY TESTS PASSED' as result;
