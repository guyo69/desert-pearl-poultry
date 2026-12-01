-- 1 Dec 2026: the farm's own report, tab for tab, in the monthly workbook.
-- The client keeps a workbook of six tabs (Combined Summary, Location Breakdown,
-- Outlet Sales & Revenue, Cracked Pricing & Valuation, Transfers &
-- Reconciliation, House Flock & Production). The monthly workbook now opens with
-- the same six tabs.
--   * paper_rows: rows of the client's own sheets kept exactly as written, for
--     the days the app was not yet in use (17-23 Nov 2026). For those days the
--     tabs show the sheet's figures and notes as written; every other day comes
--     from the app's records.
--   * settings.farm_tray_c: the farm's price for a tray of cracked eggs (the
--     outlets use tray_c).
--   * rpc_farm_report(month): owner and farm manager. The paper rows for the
--     month, the transfers, the houses day by day, cracked eggs sold, and the
--     cracked prices.
-- New only: no existing function or data changes.

alter table public.settings add column if not exists farm_tray_c numeric check (farm_tray_c is null or farm_tray_c >= 0);
comment on column public.settings.farm_tray_c is 'Price of a tray of cracked eggs at the farm. Outlets use tray_c.';

create table if not exists public.paper_rows (
  id bigint generated always as identity primary key,
  source text not null,                   -- the file the rows were copied from
  period_from date not null,              -- the days that file covers
  period_to date not null,
  tab text not null check (tab in ('combined', 'breakdown', 'sales', 'cracked', 'transfers', 'house')),
  section int not null,
  seq int not null,                       -- row order as in the file
  d date,
  location_id text references public.locations(id),
  house_id text references public.houses(id),
  cells jsonb not null check (jsonb_typeof(cells) = 'array'),
  recorded_at timestamptz not null default now(),
  recorded_by uuid references public.staff(id),
  voided_at timestamptz,
  voided_by uuid references public.staff(id),
  void_reason text,
  check (period_from <= period_to)
);
create index if not exists paper_rows_period on public.paper_rows (period_from, period_to) where voided_at is null;
comment on table public.paper_rows is 'Rows of the client''s own paper or Excel sheets, kept exactly as written, for days before the app was in use. Read by rpc_farm_report.';

alter table public.paper_rows enable row level security;
revoke all on public.paper_rows from public, anon, authenticated;
grant all on public.paper_rows to service_role;
drop trigger if exists zz_bump on public.paper_rows;
create trigger zz_bump after insert or update or delete on public.paper_rows for each statement execute function public._bump();

create or replace function public.rpc_farm_report(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t date := biz_today(); m0 date; m1 date;
begin
  perform _require(array['owner','manager']::staff_role[]);
  m0 := date_trunc('month', coalesce(p_month, t))::date;
  if m0 > t then raise exception 'That month has not started yet'; end if;
  m1 := least((m0 + interval '1 month' - interval '1 day')::date, t);
  return jsonb_build_object(
    'from', m0, 'to', m1,
    'prices', (select jsonb_build_object('tray_c', tray_c, 'farm_tray_c', farm_tray_c) from settings where id = 1),
    -- the client's own rows for any file that covers a day of this month
    'paper', (select coalesce(jsonb_agg(jsonb_build_object('source', p.source, 'from', p.period_from, 'to', p.period_to, 'tab', p.tab,
                     'section', p.section, 'seq', p.seq, 'd', p.d, 'loc', p.location_id, 'house', p.house_id, 'cells', p.cells)
                   order by p.tab, p.section, p.seq), '[]')
                from paper_rows p where p.voided_at is null and p.period_from <= m1 and p.period_to >= m0),
    'transfers', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'd', x.d, 'from', x.from_loc, 'to', x.to_loc,
                     'sent', x.sent_n + coalesce(x.sent_b, 0) + x.sent_c + x.sent_j, 'status', x.status, 'received_d', x.received_d,
                     'recv', case when x.status = 'received' then x.recv_n + coalesce(x.recv_b, 0) + x.recv_c + x.recv_j end,
                     'recv_dmg', x.recv_dmg, 'note', x.note) order by x.d, x.id), '[]')
                from transfers x where x.voided_at is null and x.d between m0 and m1),
    -- cracked eggs sold, by place and day; value is what sales of cracked eggs alone brought in
    'cracked', (select coalesce(jsonb_agg(to_jsonb(q) order by q.d, q.loc), '[]') from (
        select s.d, s.location_id loc, sum(s.c)::int eggs,
               sum(s.value) filter (where s.n + s.b + s.j = 0) value,
               count(*) filter (where s.c > 0 and s.n + s.b + s.j > 0)::int mixed
          from sales s where s.voided_at is null and s.c > 0 and s.d between m0 and m1 group by 1, 2) q),
    -- each house each day: the flock in it, eggs by grade, deaths, feed eaten and water drunk
    'houses', (select coalesce(jsonb_agg(to_jsonb(q) order by q.d, q.sort), '[]') from (
        select x.d, h.id house, h.name, h.sort, f.hens, f.placed_on, f.age_weeks,
               (select coalesce(sum(m.birds), 0) from mortality m where m.house_id = h.id and m.voided_at is null
                   and m.d >= f.placed_on and m.d < x.d)::int dead_before,
               (select coalesce(sum(m.birds), 0) from mortality m where m.house_id = h.id and m.voided_at is null and m.d = x.d)::int deaths,
               e.n, e.b, e.j, e.c, e.dmg,
               (select sum(k.kg) from feed_eaten k where k.house_id = h.id and k.d = x.d and k.voided_at is null) feed_kg,
               (select sum(w.litres) from water_logs w where w.house_id = h.id and w.d = x.d and w.kind = 'intake' and w.voided_at is null) water_l
          from houses h
          cross join (select g::date d from generate_series(m0, m1, interval '1 day') g) x
          left join lateral (select * from flocks fl where fl.house_id = h.id and fl.voided_at is null and fl.placed_on <= x.d
                               and (fl.ended_on is null or fl.ended_on > x.d) order by fl.placed_on desc limit 1) f on true
          left join lateral (select sum(n)::int n, sum(b)::int b, sum(j)::int j, sum(c)::int c, sum(dmg)::int dmg from egg_collections ec
                               where ec.house_id = h.id and ec.d = x.d and ec.voided_at is null) e on true
         where exists (select 1 from egg_collections ec where ec.house_id = h.id and ec.d = x.d and ec.voided_at is null)
            or exists (select 1 from mortality m where m.house_id = h.id and m.d = x.d and m.voided_at is null)
            or exists (select 1 from water_logs w where w.house_id = h.id and w.d = x.d and w.kind = 'intake' and w.voided_at is null)
            or exists (select 1 from feed_eaten k where k.house_id = h.id and k.d = x.d and k.voided_at is null)) q),
    -- deaths after each day, so a house's birds can be carried on from the client's own closing count
    'deaths', (select coalesce(jsonb_agg(jsonb_build_object('house', m.house_id, 'd', m.d, 'birds', m.birds)), '[]')
                 from (select house_id, d, sum(birds)::int birds from mortality where voided_at is null and d <= m1 and d >= m0 - 62 group by 1, 2) m)
  );
end $$;
revoke execute on function public.rpc_farm_report(date) from public, anon;
grant execute on function public.rpc_farm_report(date) to authenticated;
