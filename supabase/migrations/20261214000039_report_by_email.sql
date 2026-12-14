-- The monthly workbook by email (14 Dec 2026).
-- A scheduled email carries the same workbook the owner downloads under Monthly workbooks.
-- The app's own reads (rpc_month_book, rpc_corrections, rpc_farm_report) need a signed-in owner or
-- farm manager, so the server reads through copies of them that no app role can call:
--   _month_book_export, _corrections_export, _farm_report_export   bodies identical to the rpc_* versions
--                                                                   less the sign-in check (tests compare them)
--   _report_data(month)   the three together, for the report-data edge function (service role only)
--   report_link(month)    a link to the workbook file that works for a few hours, signed with the gateway
--                         secret; run from the database console or a scheduled task, never by the app.
-- Nothing here changes data, and no existing function is changed.

create or replace function public._month_book_export(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s staff; t date := biz_today(); m0 date; m1 date; v_first date; r jsonb;
begin
  m0 := date_trunc('month', coalesce(p_month, t))::date;
  if m0 > t then raise exception 'That month has not started yet'; end if;
  if m0 < date_trunc('month', t - 800)::date then raise exception 'Choose a more recent month'; end if;
  m1 := least((m0 + interval '1 month' - interval '1 day')::date, t);
  select least((select min(d) from sales where voided_at is null), (select min(d) from stock_counts where voided_at is null),
               (select min(d) from transfers where voided_at is null), (select min(d) from egg_collections where voided_at is null))
    into v_first;

  with days as (select g::date d from generate_series(m0, m1, interval '1 day') g),
  grid as (select l.id loc, l.sort, x.d from locations l cross join days x),
  rows as (
    select g.loc, g.sort, g.d,
      (select c.cnt_n + c.cnt_b + c.cnt_c + c.cnt_j from stock_counts c where c.location_id = g.loc and c.d = g.d and c.voided_at is null
          and c.kind in ('open', 'opening_balance') order by c.recorded_at, c.id limit 1) open_cnt,
      (select c.cnt_n + c.cnt_b + c.cnt_c + c.cnt_j from stock_counts c where c.location_id = g.loc and c.d = g.d - 1 and c.voided_at is null
          and c.kind = 'close' order by c.recorded_at desc, c.id desc limit 1) prev_close,
      (select coalesce(sum(v.n + v.b + v.c + v.j), 0) from v_stock_moves v where v.location_id = g.loc and v.d < g.d) book_open,
      (select c.cnt_n + c.cnt_b + c.cnt_c + c.cnt_j from stock_counts c where c.location_id = g.loc and c.d = g.d and c.voided_at is null
          and c.kind = 'close' order by c.recorded_at desc, c.id desc limit 1) close_cnt,
      (select coalesce(sum(x.recv_n + coalesce(x.recv_b, 0) + x.recv_c + x.recv_j), 0) from transfers x
        where x.to_loc = g.loc and x.received_d = g.d and x.status = 'received' and x.voided_at is null) recv_xfer,
      case when g.loc = 'FARM' then (select coalesce(sum(e.n + e.b + e.c + e.j), 0) from egg_collections e where e.d = g.d and e.voided_at is null) else 0 end collected,
      (select coalesce(sum(a.n + a.b + a.c + a.j), 0) from stock_adj a where a.location_id = g.loc and a.d = g.d and a.kind = 'in' and a.voided_at is null) taken_in,
      (select coalesce(sum(x.sent_n + coalesce(x.sent_b, 0) + x.sent_c + x.sent_j), 0) from transfers x
        where x.from_loc = g.loc and x.d = g.d and x.voided_at is null) sent,
      (select coalesce(sum(b.qty), 0) from breakages b where b.location_id = g.loc and b.d = g.d and not b.transit and b.voided_at is null) broken,
      (select coalesce(sum(a.n + a.b + a.c + a.j), 0) from stock_adj a where a.location_id = g.loc and a.d = g.d and a.kind = 'out' and a.voided_at is null) issued,
      sa.*,
      (select coalesce(sum(p.amount), 0) from credit_payments p where p.location_id = g.loc and p.d = g.d and p.voided_at is null) credit_paid
    from grid g
    cross join lateral (
      select count(*)::int sales, coalesce(sum(x.n + x.b + x.c + x.j), 0) sold, coalesce(sum(x.value), 0) value,
             coalesce(sum(coalesce(x.list_value, x.value)), 0) list_value,
             coalesce(sum(x.cash), 0) cash, coalesce(sum(x.till), 0) till, coalesce(sum(x.paybill), 0) paybill, coalesce(sum(x.credit), 0) credit,
             -- eggs paid by each mode: a sale paid two ways is split by the money
             coalesce(sum(case when x.value > 0 then (x.n + x.b + x.c + x.j) * x.cash / x.value end), 0) e_cash,
             coalesce(sum(case when x.value > 0 then (x.n + x.b + x.c + x.j) * x.till / x.value end), 0) e_till,
             coalesce(sum(case when x.value > 0 then (x.n + x.b + x.c + x.j) * x.paybill / x.value end), 0) e_paybill,
             coalesce(sum(case when x.value > 0 then (x.n + x.b + x.c + x.j) * x.credit / x.value end), 0) e_credit,
             bool_or(x.imported) imported
        from sales x where x.location_id = g.loc and x.d = g.d and x.voided_at is null) sa
  )
  select jsonb_build_object(
    'month', m0, 'from', m0, 'to', m1, 'today', t, 'first_month', date_trunc('month', coalesce(v_first, t))::date,
    'generated_at', now(), 'tray', 30,
    'locations', (select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'short', l.short) order by l.sort) from locations l),
    'rows', coalesce((select jsonb_agg(to_jsonb(x) - 'sort' order by x.sort, x.d) from rows x), '[]'::jsonb),
    -- the store ledger: each raw material on each day it moved, as the inventory clerk's ledger lays it out
    'materials', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'per_tonne', m.per_tonne, 'bag_kg', m.bag_kg, 'active', m.active,
                     'open', (select coalesce(sum(case when x.kind = 'mill' then -x.kg else x.kg end), 0) from raw_moves x where x.material_id = m.id and x.voided_at is null and x.d < m0),
                     'close', (select coalesce(sum(case when x.kind = 'mill' then -x.kg else x.kg end), 0) from raw_moves x where x.material_id = m.id and x.voided_at is null and x.d <= m1))
                   order by m.sort, m.id), '[]') from raw_materials m),
    'ledger', (select coalesce(jsonb_agg(to_jsonb(q) order by q.d, q.sort, q.material_id), '[]') from (
        select x.d, x.material_id, m.sort,
               (select coalesce(sum(b.tonnes), 0) from mill_batches b where b.d = x.d and b.voided_at is null) tonnes,
               (select coalesce(sum(case when y.kind = 'mill' then -y.kg else y.kg end), 0) from raw_moves y
                 where y.material_id = x.material_id and y.voided_at is null and y.d < x.d) opening,
               coalesce(sum(x.kg) filter (where x.kind = 'in'), 0) purchase,
               coalesce(sum(x.kg) filter (where x.kind = 'mill'), 0) used,
               coalesce(sum(x.kg) filter (where x.kind = 'count'), 0) adjust
          from raw_moves x join raw_materials m on m.id = x.material_id
         where x.voided_at is null and x.d between m0 and m1
         group by x.d, x.material_id, m.sort) q),
    -- feed each day: milled, bought in, given to each house, and the eggs collected
    'feed', (select coalesce(jsonb_agg(to_jsonb(q) order by q.d), '[]') from (
        select x.d,
               (select coalesce(sum(f.kg), 0) from feed_moves f where f.d = x.d and f.voided_at is null and f.kind = 'in'
                   and exists (select 1 from mill_batches b where b.feed_move_id = f.id)) milled,
               (select coalesce(sum(f.kg), 0) from feed_moves f where f.d = x.d and f.voided_at is null and f.kind = 'in'
                   and not exists (select 1 from mill_batches b where b.feed_move_id = f.id)) bought,
               (select coalesce(sum(f.kg), 0) from feed_moves f where f.d = x.d and f.voided_at is null and f.kind = 'use') used,
               (select coalesce(jsonb_object_agg(h.house, h.kg), '{}'::jsonb) from (
                   select coalesce(f.house, 'Not given') house, sum(f.kg) kg from feed_moves f
                    where f.d = x.d and f.voided_at is null and f.kind = 'use' group by 1) h) houses,
               (select coalesce(sum(f.kg), 0) from feed_moves f where f.d = x.d and f.voided_at is null and f.kind = 'adjust') adjust,
               (select coalesce(sum(e.n + e.b + e.c + e.j), 0) from egg_collections e where e.d = x.d and e.voided_at is null) eggs
          from (select g::date d from generate_series(m0, m1, interval '1 day') g) x) q
         where q.milled > 0 or q.bought > 0 or q.used > 0 or q.adjust <> 0 or q.eggs > 0),
    'houses', (select coalesce(jsonb_agg(h.name order by h.sort), '[]') from houses h where h.active),
    'feed_open', (select coalesce(sum(kg), 0) from v_feed_lines where d < m0),
    'feed_bag_kg', (select bag_kg from settings where id = 1)
  ) into r;
  return r;
end $$;

create or replace function public._corrections_export(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'at', c.at, 'kind', c.kind, 'record_id', c.record_id, 'new_id', c.new_id,
           'd', c.d, 'location_id', c.location_id, 'reason', c.reason, 'removed', c.removed, 'old', c.old, 'new', c.new,
           'by', s.display_name, 'entered_by', e.display_name, 'reported_by', rp.display_name) order by c.d, c.at)
      from corrections c join staff s on s.id = c.corrected_by
      left join staff e on e.id::text = c.old->>'recorded_by'
      left join mistake_reports m on m.id = c.report_id left join staff rp on rp.id = m.staff_id
     where c.d >= coalesce(p_from, biz_today() - 62) and c.d <= coalesce(p_to, biz_today())), '[]'::jsonb);
end $$;

create or replace function public._farm_report_export(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t date := biz_today(); m0 date; m1 date;
begin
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

create or replace function public._report_data(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare m0 date := date_trunc('month', coalesce(p_month, biz_today()))::date;
        m1 date := (date_trunc('month', coalesce(p_month, biz_today())) + interval '1 month' - interval '1 day')::date;
begin
  -- kinds: the app adds each place's kind before building the file (the van's tab differs), so the server does too
  return jsonb_build_object('book', _month_book_export(m0), 'corrections', _corrections_export(m0, m1),
                            'farm', _farm_report_export(m0), 'kinds', (select jsonb_object_agg(id, kind) from locations));
end $$;

create or replace function public.report_link(p_month date default null, p_hours int default 6)
returns text language plpgsql stable security definer set search_path = public, extensions as $$
declare m text := to_char(date_trunc('month', coalesce(p_month, biz_today())), 'YYYY-MM');
        v_exp bigint := extract(epoch from now() + make_interval(hours => least(greatest(coalesce(p_hours, 6), 1), 48)))::bigint;
        k text := (select value from app_secrets where key = 'gateway_secret');
begin
  if k is null then raise exception 'The gateway secret is not set'; end if;
  return format('https://desert-pearl-poultry.vercel.app/api/report?m=%s&exp=%s&sig=%s', m, v_exp,
                encode(extensions.hmac(m || '.' || v_exp, k, 'sha256'), 'hex'));
end $$;

do $$
declare f text;
begin
  foreach f in array array['_month_book_export(date)', '_corrections_export(date, date)', '_farm_report_export(date)',
                           '_report_data(date)', 'report_link(date, int)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated, service_role', f);
  end loop;
end $$;
grant execute on function public._report_data(date) to service_role;
