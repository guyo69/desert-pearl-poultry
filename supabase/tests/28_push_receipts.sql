-- Reminders that arrive (15 Dec 2026, v1.4.0). Runs after 27_report_export.sql.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
-- a phone with reminders on for the Tuala attendant
insert into push_subscriptions (staff_id, endpoint, p256dh, auth)
values ('00000000-0000-0000-0000-000000000006', 'https://push.example/t1', 'k', 'a'),
       ('00000000-0000-0000-0000-000000000002', 'https://push.example/m1', 'k', 'a');
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000006');
do $$ declare j jsonb; begin
  j := rpc_push_state('phoneTuala01', 'on', 'Android', 'https://push.example/t1');
  assert j = '{"not_reaching": false}', 'a new phone is not judged yet: ' || j;
  -- another person's subscription is never linked to this person's phone
  j := rpc_push_state('phoneTuala02', 'on', 'Android<script>', 'https://push.example/m1');
end $$;
select t_err($$select rpc_push_state('x', 'on')$$, 'Unknown phone');
select t_err($$select rpc_push_state('phoneTuala01', 'loud')$$, 'Unknown reminders state');
select t_as(null);
select t_err($$select rpc_push_state('phoneTuala01', 'on')$$, '');      -- signed out: refused by _require
reset role;
do $$ declare r record; begin
  select * into r from push_phones where phone = 'phoneTuala02';
  assert r.subscription_id is null, 'the manager''s subscription was not linked to the attendant';
  assert r.device = 'Androidscript', 'device name cleaned: ' || r.device;
  select * into r from push_phones where phone = 'phoneTuala01';
  assert r.subscription_id = (select id from push_subscriptions where endpoint = 'https://push.example/t1'), 'linked to its own subscription';
end $$;
-- three reminders since the phone first reported, accepted by the push service, none received
update push_phones set first_seen = now() - interval '3 days' where phone = 'phoneTuala01';
insert into push_sends (staff_id, subscription_id, token_hash, sent_at, accepted, received_at)
select '00000000-0000-0000-0000-000000000006', (select id from push_subscriptions where endpoint = 'https://push.example/t1'), md5(g::text), now() - (g || ' hours')::interval, true, null
  from generate_series(1, 3) g;
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000006');
do $$ begin
  assert (rpc_push_state('phoneTuala01', 'on', 'Android', 'https://push.example/t1')->>'not_reaching')::boolean, 'three missed: not reaching';
end $$;
reset role;
-- one of the last three arrives: reaching again
update push_sends set received_at = sent_at + interval '1 minute' where id = (select max(id) from push_sends);
set role authenticated;
select t_as('00000000-0000-0000-0000-000000000006');
do $$ begin
  assert not (rpc_push_state('phoneTuala01', 'on', 'Android', 'https://push.example/t1')->>'not_reaching')::boolean, 'one arrived: reaching';
end $$;
select t_as(null);
reset role;
-- sends from before the phone first reported (older app version, no receipts) are not judged
update push_sends set received_at = null;
update push_phones set first_seen = now() where phone = 'phoneTuala01';
do $$ begin
  assert not _push_not_reaching((select id from push_subscriptions where endpoint = 'https://push.example/t1'), now()), 'older sends are not judged';
end $$;
-- a send too fresh to judge
insert into push_sends (staff_id, subscription_id, token_hash, sent_at, accepted)
select '00000000-0000-0000-0000-000000000006', id, 'fresh', now() - interval '5 minutes', true from push_subscriptions where endpoint = 'https://push.example/t1';
do $$ begin
  -- a send under 15 minutes old is not judged yet, and does not hide the three missed before it
  assert _push_not_reaching((select id from push_subscriptions where endpoint = 'https://push.example/t1'), now() - interval '1 day'), 'three missed before the fresh one';
  assert not _push_not_reaching((select id from push_subscriptions where endpoint = 'https://push.example/t1'), now() - interval '150 minutes'), 'two judged, one too fresh';
end $$;
-- a phone that unsubscribes keeps its sends, unlinked
delete from push_subscriptions where endpoint = 'https://push.example/t1';
do $$ begin
  assert (select count(*) from push_sends where subscription_id is null) = 4, 'sends kept';
  assert (select subscription_id from push_phones where phone = 'phoneTuala01') is null, 'phone unlinked';
end $$;
do $$ begin
  assert not has_table_privilege('authenticated', 'public.push_sends', 'select'), 'sends are not readable from the app';
  assert not has_table_privilege('authenticated', 'public.push_phones', 'select'), 'phones are not readable from the app';
  assert not has_table_privilege('anon', 'public.push_sends', 'select'), 'nor signed out';
  assert not has_function_privilege('authenticated', 'public._push_not_reaching(bigint, timestamptz)', 'execute'), 'helper is server only';
  assert not has_function_privilege('anon', 'public.rpc_push_state(text, text, text, text)', 'execute'), 'anon cannot report';
end $$;
select 'ALL PUSH RECEIPT TESTS PASSED' as result;
