-- The monthly workbook by email (14 Dec 2026): the server's copies give exactly what the owner downloads,
-- and no app role can call them. Runs after 26.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
create temp table t_app (k text primary key, v jsonb);
grant all on t_app to authenticated;
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000001');
insert into t_app values
  ('book', rpc_month_book() - 'generated_at'),
  ('book_prev', rpc_month_book((date_trunc('month', biz_today()) - interval '1 day')::date) - 'generated_at'),
  ('fixes', rpc_corrections(date_trunc('month', biz_today())::date, (date_trunc('month', biz_today()) + interval '1 month' - interval '1 day')::date)),
  ('farm', rpc_farm_report());
select t_as(null);
reset role;
do $$ declare r jsonb := _report_data(); begin
  assert (r->'book') - 'generated_at' = (select v from t_app where k = 'book'), 'the book matches what the owner downloads';
  assert _month_book_export((date_trunc('month', biz_today()) - interval '1 day')::date) - 'generated_at' = (select v from t_app where k = 'book_prev'), 'last month matches too';
  assert r->'corrections' = (select v from t_app where k = 'fixes'), 'the corrections match';
  assert r->'farm' = (select v from t_app where k = 'farm'), 'the farm report matches';
  assert r->'kinds'->>'VAN' = 'van', 'each place''s kind: ' || (r->'kinds')::text;
  assert report_link() ~ '^https://desert-pearl-poultry\.vercel\.app/api/report\?m=\d{4}-\d{2}&exp=\d+&sig=[0-9a-f]{64}$', 'a signed link: ' || report_link();
end $$;
do $$ declare f text; begin
  foreach f in array array['_month_book_export(date)', '_corrections_export(date,date)', '_farm_report_export(date)', '_report_data(date)', 'report_link(date,integer)'] loop
    assert not has_function_privilege('anon', 'public.' || f, 'execute'), 'anon cannot run ' || f;
    assert not has_function_privilege('authenticated', 'public.' || f, 'execute'), 'the app cannot run ' || f;
  end loop;
  assert has_function_privilege('service_role', 'public._report_data(date)', 'execute'), 'the report-data function can read';
  assert not has_function_privilege('service_role', 'public.report_link(date,integer)', 'execute'), 'only the console makes links';
end $$;
select 'ALL REPORT EXPORT TESTS PASSED' as result;
