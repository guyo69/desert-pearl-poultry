-- 24 Nov 2026: a fresh start, asked for by the client. ONE-OFF: run once in the
-- SQL editor, AFTER migration 20261124000029. It is not a migration.
--
-- What it does, in one transaction (all or nothing):
--   1. Copies every day-to-day record table into a private schema,
--      archive_20261124, so nothing is lost: the October paper-book import,
--      the setup-time records and the staff entries of 23 and 24 Nov.
--      The app and its API cannot read that schema.
--   2. Empties those tables, and the old notifications.
--   3. Counts days from 25 Nov (tracking and feed eaten), and clears go-live
--      so the owner is asked for opening balances again.
-- Kept as they are: staff and their sign-ins, houses, flocks, outlets, cash
-- accounts, prices and thresholds, the medicine and supplies lists, the raw
-- materials and recipe, the vaccination schedule, the sign-in security log,
-- and app problem notes.
begin;

create schema if not exists archive_20261124;
revoke all on schema archive_20261124 from public, anon, authenticated;

do $$
declare
  t text;
  v_tables text[] := array['egg_collections','mortality','feed_moves','feed_eaten','water_logs','med_moves','transfers','sales',
                           'breakages','stock_counts','stock_adj','money_moves','cash_counts','credit_payments','day_marks',
                           'supply_moves','issue_confirms','raw_moves','mill_batches','client_ops','notifications','notification_reads'];
  v_have text[] := '{}';
begin
  foreach t in array v_tables loop
    continue when to_regclass('public.' || t) is null;
    execute format('create table archive_20261124.%I as select * from public.%I', t, t);
    v_have := v_have || t;
  end loop;
  -- every table in one statement, so the links between them are emptied together
  execute 'truncate table ' || (select string_agg(format('public.%I', x), ', ') from unnest(v_have) x);
  raise notice 'Archived and emptied: %', array_to_string(v_have, ', ');
end $$;

update public.settings set tracking_from = date '2026-11-25', go_live = null where id = 1;
update public.settings set feed_eaten_from = date '2026-11-25' where id = 1;   -- column added by migration 29

-- phones see the change on their next check
select nextval('public.data_change_seq');

commit;

-- check: every record table now empty, the archive holds the old rows
select 'sales' as t, (select count(*) from public.sales) as now, (select count(*) from archive_20261124.sales) as archived
union all select 'stock_counts', (select count(*) from public.stock_counts), (select count(*) from archive_20261124.stock_counts)
union all select 'egg_collections', (select count(*) from public.egg_collections), (select count(*) from archive_20261124.egg_collections)
union all select 'notifications', (select count(*) from public.notifications), (select count(*) from archive_20261124.notifications);
