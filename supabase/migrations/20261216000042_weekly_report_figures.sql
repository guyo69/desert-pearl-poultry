-- Weekly report figures (16 Dec 2026, v1.5.0). Approved by the client on 16 Dec 2026.
--   * weekly_facts returns every finding: the cut to five is gone, so cash shortfalls, stock count
--     differences, deliveries still on the way and unbanked cash reach the report. The app caps the
--     report after its own filtering (src/lib/report.ts).
--   * Feed per egg and water to feed use only the days with both entered, and feed eaten per house where
--     it is recorded (from settings.feed_eaten_from); before that, feed issued by the store (_feed_pairs).
--   * The feed store below zero follows the v1.4.1 rule on the server: no negative bags, no negative
--     percent and no order figure in the weekly findings, the store's morning reminder or the
--     "Feed used" refusal; they say the store needs a count.
--   * The first count of the feed store, or one made while the book is below zero, is the starting count
--     (feed_moves.starting, set by a trigger). The stored figures are unchanged: only the labels change.
--   * Unbanked cash is reported whether or not opening balances were entered (as the app's alerts).
--   * Week on week only against a week that was fully entered; lay rate against the farm's target only
--     when the target is realistic (under 97%), the app uses the breed guide otherwise.
-- Changed: weekly_facts, reminders (store and production clerk morning texts), dashboard (feed_count
-- gains `starting`), rpc_month_book and _month_book_export (feed rows gain `starting`, the same change in
-- both), rpc_feed (the refusal text when the book is below zero). No existing row is changed.

-- ---------------------------------------------------------------- the starting count
alter table public.feed_moves add column if not exists starting boolean;
comment on column public.feed_moves.starting is
  'A feed store count that starts the book (16 Dec 2026): the first count, or one made while the book was below zero. Its difference is not a gain or a loss.';

create or replace function public._feed_count_starting() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'adjust' and new.counted is not null and new.starting is null then
    -- the book before the count is what was counted less the difference
    new.starting := (new.counted - new.kg) < 0
      or not exists (select 1 from feed_moves f where f.kind = 'adjust' and f.counted is not null and f.voided_at is null and f.id <> new.id);
  end if;
  return new;
end $$;
revoke execute on function public._feed_count_starting() from public, anon, authenticated;
drop trigger if exists feed_count_starting on public.feed_moves;
create trigger feed_count_starting before insert on public.feed_moves for each row execute function public._feed_count_starting();

-- ---------------------------------------------------------------- feed against eggs or water, days with both
-- From settings.feed_eaten_from: feed eaten per house, on the house-days that also have eggs (or water).
-- Before it (or with no date set): feed issued by the store per day, on the days that also have eggs (or water).
-- basis: 'eaten', 'issued' or 'mixed'; null when no day has both.
create or replace function public._feed_pairs(p_from date, p_to date, p_with text)
returns table (feed_kg numeric, other numeric, days int, basis text)
language sql stable security definer set search_path = public as $$
  with st as (select feed_eaten_from ff from settings where id = 1),
  eat as (select e.d, e.house_id, sum(e.kg) kg from feed_eaten e where e.voided_at is null and e.d between p_from and p_to group by 1, 2),
  oth as (
    select f.d, f.house_id, sum(f.n + f.b + f.c + f.j + f.dmg)::numeric v from farm_daily2(p_from, p_to) f where p_with = 'eggs' group by 1, 2
    union all
    select w.d, w.house_id, sum(w.litres) from water_logs w
     where p_with = 'water' and w.kind = 'intake' and w.voided_at is null and w.d between p_from and p_to group by 1, 2),
  iss as (select m.d, sum(m.kg) kg from feed_moves m where m.kind = 'use' and m.voided_at is null and m.d between p_from and p_to group by 1),
  pairs as (
    select e.d, e.kg, o.v, 'eaten'::text src from eat e join oth o on o.d = e.d and o.house_id = e.house_id cross join st
     where st.ff is not null and e.d >= st.ff and e.kg > 0 and o.v > 0
    union all
    select i.d, i.kg, o.v, 'issued' from iss i join (select d, sum(v) v from oth group by d) o on o.d = i.d cross join st
     where (st.ff is null or i.d < st.ff) and i.kg > 0 and o.v > 0)
  select coalesce(sum(kg), 0), coalesce(sum(v), 0), count(distinct d)::int,
         case when bool_or(src = 'eaten') and bool_or(src = 'issued') then 'mixed'
              when bool_or(src = 'eaten') then 'eaten' when bool_or(src = 'issued') then 'issued' end
    from pairs
$$;
revoke execute on function public._feed_pairs(date, date, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- one-line changes to existing functions
-- Each is a single-line replacement in the live definition, so it composes with other changes to the
-- same function, and stops the migration if the line is not found.
do $$
declare
  fn text; d text; old text; new text;
  edits text[][] := array[
    -- the dashboard's last feed store count says whether it was the starting count
    array['public.dashboard(integer)',
          'f.counted, f.kg diff, s.display_name by_name',
          'f.counted, f.kg diff, f.starting, s.display_name by_name'],
    -- the monthly workbook's feed rows: the starting count inside the day's store adjustment (both twins alike)
    array['public.rpc_month_book(date)',
          'from feed_moves f where f.d = x.d and f.voided_at is null and f.kind = ''adjust'') adjust,',
          'from feed_moves f where f.d = x.d and f.voided_at is null and f.kind = ''adjust'') adjust, (select coalesce(sum(f.kg), 0) from feed_moves f where f.d = x.d and f.voided_at is null and f.kind = ''adjust'' and f.starting) starting,'],
    array['public._month_book_export(date)',
          'from feed_moves f where f.d = x.d and f.voided_at is null and f.kind = ''adjust'') adjust,',
          'from feed_moves f where f.d = x.d and f.voided_at is null and f.kind = ''adjust'') adjust, (select coalesce(sum(f.kg), 0) from feed_moves f where f.d = x.d and f.voided_at is null and f.kind = ''adjust'' and f.starting) starting,'],
    -- "Feed used" never answers with a negative store figure
    array['public.rpc_feed(text, numeric, text, text, numeric, numeric, text)',
          'if p_kind = ''use'' and p_kg > v_before then raise exception ''Only % kg of feed is in store'', trim_scale(round(v_before, 1)); end if;',
          'if p_kind = ''use'' and v_before < 0 then raise exception ''The feed store needs a count: more feed was given out than was ever recorded coming in. Count the feed store, then record this.''; end if; if p_kind = ''use'' and p_kg > v_before then raise exception ''Only % kg of feed is in store'', trim_scale(round(v_before, 1)); end if;']];
  i int;
begin
  for i in 1 .. array_length(edits, 1) loop
    fn := edits[i][1]; old := edits[i][2]; new := edits[i][3];
    d := pg_get_functiondef(fn::regprocedure);
    if position(new in d) > 0 then continue; end if;          -- already there
    if position(old in d) = 0 then raise exception 'Migration 42: % does not contain the line to change', fn; end if;
    execute replace(d, old, new);
  end loop;
end $$;

-- ---------------------------------------------------------------- the insight engine
create or replace function public.weekly_facts(p_from date, p_to date, p_role public.staff_role, p_loc text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  st settings; tf date; v_farm boolean; v_money boolean; v_outlets text[]; v_prov boolean;
  comp jsonb; prior jsonb; base jsonb; j_prod jsonb := null; j_feed jsonb := null; j_sales jsonb := null; j_dmg jsonb := null;
  j_counts jsonb := '[]'::jsonb; j_transit jsonb := '[]'::jsonb; j_money jsonb := null; ins jsonb := '[]'::jsonb;
  r record; v_txt text; v_n int; v_lab text; v_days int := p_to - p_from + 1;
  v_laid int; v_prior_laid int; v_stock numeric; v_lvl numeric; v_band text; v_used numeric; v_water numeric; v_ratio numeric;
  v_sales numeric; v_prior_sales numeric; v_tol numeric;
  v_need boolean; v_shown numeric; v_eaten numeric; pe record; pw record;
begin
  select * into st from settings where id = 1;
  tf := coalesce(st.tracking_from, p_from);
  v_farm := p_role in ('owner','manager','clerk');
  v_money := p_role in ('owner','manager');
  v_outlets := case when p_role in ('owner','manager') then array(select id from locations order by sort)
                    when p_role = 'pos' then array[p_loc] else '{}'::text[] end;
  v_tol := st.break_tol;

  -- completeness, and whether last week is a fair comparison
  comp := _completeness_span(p_from, p_to, v_farm, v_outlets);
  v_prov := coalesce((comp->>'low')::boolean, false);
  if p_from - 7 < tf then
    base := jsonb_build_object('comparable', false, 'reason', 'first_week');
  else
    prior := _completeness_span(p_from - 7, p_to - 7, v_farm, v_outlets);
    -- compare only with a week that was fully entered (16 Dec 2026, rule 8)
    base := jsonb_build_object('comparable', coalesce((prior->>'expected')::int, 0) > 0 and (prior->>'entered')::int >= (prior->>'expected')::int,
                               'reason', case when coalesce((prior->>'expected')::int, 0) > 0 and (prior->>'entered')::int >= (prior->>'expected')::int
                                              then 'ok' else 'prior_incomplete' end,
                               'prior_pct', prior->'pct');
  end if;
  base := base || jsonb_build_object('prior_from', p_from - 7, 'prior_to', p_to - 7);

  -- production, by house, on entered days only
  if v_farm then
    with f as (select * from farm_daily2(p_from, p_to)),
    hh as (
      select h.id, h.name, h.expected_lay, h.sort,
             coalesce(sum(f.n + f.b + f.c + f.j + f.dmg), 0)::int laid,
             coalesce(sum(f.hens) filter (where f.n + f.b + f.c + f.j + f.dmg > 0), 0)::int hen_days,
             count(*) filter (where f.n + f.b + f.c + f.j + f.dmg > 0)::int entered_days,
             coalesce(sum(f.deaths), 0)::int deaths,
             coalesce(max(f.hens - f.deaths) filter (where f.d = p_to), max(f.hens))::int hens
        from houses h left join f on f.house_id = h.id
       where h.active and h.birds_at_start > 0 group by h.id, h.name, h.expected_lay, h.sort)
    select jsonb_build_object(
      'laid', coalesce(sum(f2.n + f2.b + f2.c + f2.j + f2.dmg), 0), 'trays', round(coalesce(sum(f2.n + f2.b + f2.c + f2.j + f2.dmg), 0) / 30.0),
      'normal', coalesce(sum(f2.n), 0), 'big', coalesce(sum(f2.b), 0), 'jumbo', coalesce(sum(f2.j), 0),
      'cracked', coalesce(sum(f2.c), 0), 'damaged', coalesce(sum(f2.dmg), 0),
      'houses', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'laid', laid, 'entered_days', entered_days,
                   'lay_pct', case when hen_days > 0 then round(laid * 100.0 / hen_days, 1) end,
                   'expected_pct', round(expected_lay * 100, 1), 'target_set', expected_lay > 0 and expected_lay < 0.97,
                   'deaths', deaths, 'hens', hens) order by sort), '[]'::jsonb) from hh),
      'provisional', v_prov)
      into j_prod from f f2;
    v_laid := (j_prod->>'laid')::int;
    if (base->>'comparable')::boolean then
      select coalesce(sum(n + b + c + j + dmg), 0) into v_prior_laid from farm_daily2(p_from - 7, p_to - 7);
      j_prod := j_prod || jsonb_build_object('prior_laid', v_prior_laid, 'prior_trays', round(v_prior_laid / 30.0),
        'change_pct', case when v_prior_laid > 0 then round((v_laid - v_prior_laid) * 100.0 / v_prior_laid, 1) end);
    end if;
    -- deaths not confirmed (no record and no "no deaths" mark) on tracked days
    j_prod := j_prod || jsonb_build_object('deaths_unconfirmed', (
      select count(*) from houses h cross join generate_series(greatest(p_from, tf), p_to, interval '1 day') g(day)
       where h.active and h.birds_at_start > 0 and h.start_date <= g.day::date
         and not exists (select 1 from mortality m where m.house_id = h.id and m.d = g.day::date and m.voided_at is null)
         and not exists (select 1 from day_marks k where k.house_id = h.id and k.d = g.day::date and k.kind = 'no_deaths' and k.voided_at is null)));

    -- feed and water
    select coalesce(sum(kg), 0) into v_used from feed_moves where kind = 'use' and voided_at is null and d between p_from and p_to;
    select coalesce(sum(kg), 0) into v_eaten from feed_eaten where voided_at is null and d between p_from and p_to;
    select coalesce(sum(litres), 0) into v_water from water_logs where kind = 'intake' and voided_at is null and d between p_from and p_to;
    -- feed per egg and water to feed: only days with both entered, feed eaten per house where it is recorded (16 Dec 2026)
    select * into pe from _feed_pairs(p_from, p_to, 'eggs');
    select * into pw from _feed_pairs(p_from, p_to, 'water');
    v_ratio := pw.other / nullif(pw.feed_kg, 0);
    -- a store holds no less than nothing: below zero the book needs a count, not an order (16 Dec 2026, as the app since v1.4.1)
    v_stock := _feed_stock();
    v_need := v_stock < 0;
    v_shown := greatest(v_stock, 0);
    v_lvl := v_shown / nullif(st.feed_buffer_kg, 0);
    v_band := buffer_band(v_lvl);
    j_feed := jsonb_build_object('used_kg', round(v_used), 'used_bags', round(v_used / st.bag_kg, 1), 'eaten_kg', round(v_eaten), 'water_l', round(v_water),
      'ratio', round(v_ratio, 2), 'ratio_days', case when pw.days > 0 then pw.days end, 'ratio_basis', pw.basis,
      'ratio_min', st.water_ratio_min, 'ratio_max', st.water_ratio_max,
      'per_egg_g', round(pe.feed_kg * 1000 / nullif(pe.other, 0)), 'per_egg_days', case when pe.days > 0 then pe.days end, 'per_egg_basis', pe.basis,
      'stock_bags', round(v_shown / st.bag_kg), 'buffer_bags', round(st.feed_buffer_bags), 'level_pct', round(v_lvl * 100),
      'band', case when not v_need then band_label(v_band) end, 'needs_count', v_need,
      'gap_bags', case when v_need then round(-v_stock / st.bag_kg, 1) end,
      'order_bags', case when not v_need then ceil(greatest(st.feed_buffer_kg - v_shown, 0) / st.bag_kg) end);
  end if;

  -- sales per outlet, against the outlet's own last four weeks
  if cardinality(v_outlets) > 0 then
    with s as (select location_id, d, sum(value) v, sum(n + b + c + j) e from sales
                where voided_at is null and location_id = any (v_outlets) and d between p_from - 28 and p_to group by 1, 2),
    o as (
      select l.id, l.name, l.sort,
             coalesce(sum(s.v) filter (where s.d between p_from and p_to), 0) value,
             coalesce(sum(s.e) filter (where s.d between p_from and p_to), 0)::int eggs,
             count(*) filter (where s.d between p_from and p_to)::int trading_days,
             coalesce(sum(s.v) filter (where s.d between p_from - 28 and p_from - 1), 0) hist_value,
             count(*) filter (where s.d between p_from - 28 and p_from - 1)::int hist_days,
             coalesce(sum(s.v) filter (where s.d between p_from - 7 and p_to - 7), 0) prior_value
        from locations l left join s on s.location_id = l.id
       where l.id = any (v_outlets) group by l.id, l.name, l.sort)
    select jsonb_build_object(
      'total_value', round(coalesce(sum(value), 0)), 'total_eggs', coalesce(sum(eggs), 0), 'total_trays', round(coalesce(sum(eggs), 0) / 30.0),
      'prior_value', case when (base->>'comparable')::boolean then round(coalesce(sum(prior_value), 0)) end,
      'outlets', coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'value', round(value), 'eggs', eggs, 'trays', round(eggs / 30.0),
          'trading_days', trading_days,
          'per_day', case when trading_days > 0 then round(value / trading_days) end,
          'pattern_per_day', case when hist_days >= 6 then round(hist_value / hist_days) end, 'pattern_days', hist_days,
          'change_pct', case when hist_days >= 6 and trading_days >= 2 and hist_value > 0
                             then round(((value / trading_days) - (hist_value / hist_days)) * 100.0 / (hist_value / hist_days), 1) end)
          order by sort), '[]'::jsonb),
      'provisional', v_prov)
      into j_sales from o;
    v_sales := (j_sales->>'total_value')::numeric;
    if (base->>'comparable')::boolean and (j_sales->>'prior_value')::numeric > 0 then
      j_sales := j_sales || jsonb_build_object('change_pct', round((v_sales - (j_sales->>'prior_value')::numeric) * 100.0 / (j_sales->>'prior_value')::numeric, 1));
    end if;
  end if;

  -- damaged eggs by stage: at collection, in transit, at the outlets
  j_dmg := jsonb_build_object('tol_pct', v_tol,
    'collection', case when v_farm then jsonb_build_object('eggs', coalesce((j_prod->>'damaged')::int, 0),
      'pct', case when v_laid > 0 then round((j_prod->>'damaged')::int * 100.0 / v_laid, 1) end) end,
    'transit', (select jsonb_build_object('eggs', coalesce(sum(b.qty), 0)::int,
                 'sent', coalesce((select sum(t.sent_n + t.sent_b + t.sent_c + t.sent_j) from transfers t where t.voided_at is null
                                    and t.received_d between p_from and p_to and (v_farm and t.from_loc = 'FARM' or t.to_loc = any (v_outlets))), 0)::int)
                from breakages b join transfers t on t.id = b.transfer_id
               where b.voided_at is null and b.transit and b.d between p_from and p_to and (v_farm and t.from_loc = 'FARM' or t.to_loc = any (v_outlets))),
    'outlets', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'eggs', x.q, 'received', x.recv,
                  'pct', case when x.recv > 0 then round(x.q * 100.0 / x.recv, 1) end) order by l.sort), '[]'::jsonb)
                from locations l cross join lateral (select
                  coalesce((select sum(qty) from breakages b where b.location_id = l.id and not b.transit and b.voided_at is null and b.d between p_from and p_to), 0)::int q,
                  coalesce((select sum(recv_n + coalesce(recv_b, 0) + recv_c + recv_j) from transfers t where t.to_loc = l.id and t.status = 'received'
                              and t.voided_at is null and t.received_d between p_from and p_to), 0)
                  + coalesce((select sum(n + b + c + j) from stock_adj a where a.location_id = l.id and a.kind = 'in' and a.voided_at is null
                              and a.d between p_from and p_to), 0)::int recv) x
               where l.id = any (v_outlets) and x.q > 0));
  if j_dmg->'transit' is not null and (j_dmg->'transit'->>'sent')::int > 0 then
    j_dmg := jsonb_set(j_dmg, '{transit,pct}', to_jsonb(round((j_dmg->'transit'->>'eggs')::int * 100.0 / (j_dmg->'transit'->>'sent')::int, 1)));
  end if;

  -- stock count variances
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'counts', x.cnt, 'variance_eggs', x.net, 'abs_eggs', x.abs_,
           'abs_trays', round(x.abs_ / 30.0, 1)) order by l.sort), '[]'::jsonb) into j_counts
    from locations l cross join lateral (
      select count(*)::int cnt, coalesce(sum(adj_n + coalesce(adj_b, 0) + adj_c + adj_j), 0)::int net,
             coalesce(sum(abs(adj_n + coalesce(adj_b, 0) + adj_c + adj_j)), 0)::int abs_
        from stock_counts k where k.location_id = l.id and k.kind in ('open','close') and k.voided_at is null
         and k.recorded_by is not null and k.d between p_from and p_to) x
   where (l.id = any (v_outlets) or (v_farm and l.id = 'FARM')) and x.cnt > 0;

  -- deliveries still not confirmed at the end of the week
  select coalesce(jsonb_agg(jsonb_build_object('to', x.to_loc, 'name', x.name, 'count', x.cnt, 'eggs', x.eggs,
           'oldest', to_char(x.oldest, 'Dy FMDD Mon'))), '[]'::jsonb) into j_transit
    from (select t.to_loc, l.name, count(*)::int cnt, sum(t.sent_n + t.sent_b + t.sent_c + t.sent_j)::int eggs, min(t.d) oldest
            from transfers t join locations l on l.id = t.to_loc
           where t.status = 'in_transit' and t.voided_at is null and t.d < p_to
             and (t.to_loc = any (v_outlets) or (v_farm and t.from_loc = 'FARM'))
           group by t.to_loc, l.name) x;

  -- money: cash counts and unbanked cash (owner and manager only)
  if v_money then
    j_money := jsonb_build_object('cash_tol', st.cash_tol, 'unbanked_max', st.unbanked_max,
      'cash_counts', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'counts', x.cnt, 'total_diff', x.tot, 'max_abs', x.mx)), '[]'::jsonb)
                        from locations l cross join lateral (select count(*)::int cnt, round(coalesce(sum(diff), 0)) tot, round(coalesce(max(abs(diff)), 0)) mx
                                                               from cash_counts c where c.location_id = l.id and c.voided_at is null and c.d between p_from and p_to) x
                       where x.cnt > 0),
      'unbanked', (select coalesce(jsonb_agg(jsonb_build_object('id', a.location_id, 'name', l.name, 'balance', round(_balance(a.id))) order by l.sort), '[]'::jsonb)
                     from accounts a join locations l on l.id = a.location_id
                    where a.kind = 'cash' and _balance(a.id) > st.unbanked_max));
  end if;

  -- ------------------------------------------------------------------
  -- Insights, ranked: completeness, comparability, then anomalies.
  -- Each one names a place and a role and ends with an action.
  -- ------------------------------------------------------------------
  -- 1. completeness
  if (comp->>'expected')::int > 0 and jsonb_array_length(comp->'gaps') > 0 then
    select string_agg(format('%s on %s (%s)', g->>'where',
             case when jsonb_array_length(g->'days') <= 3 then (select string_agg(x, ', ') from jsonb_array_elements_text(g->'days') x)
                  else format('%s days', jsonb_array_length(g->'days')) end,
             (select string_agg(x, ', ') from jsonb_array_elements_text(g->'missing') x)), '; ')
      into v_txt from (select g from jsonb_array_elements(comp->'gaps') g limit 4) q;
    ins := ins || jsonb_build_object('kind', 'completeness', 'severity', case when v_prov then 'red' else 'amber' end, 'rank', 1,
      'where', (select string_agg(g->>'where', ', ') from (select g from jsonb_array_elements(comp->'gaps') g limit 4) q),
      'role', case when p_role = 'pos' then 'you' when p_role = 'clerk' then 'Production clerk' else 'Each outlet attendant and the production clerk' end,
      'numbers', jsonb_build_object('entered', comp->'entered', 'expected', comp->'expected', 'pct', comp->'pct', 'places', jsonb_array_length(comp->'gaps')),
      'action', 'Enter the previous day''s figures by 9am every day.',
      'text', format('%s%s of %s daily records were entered this week (%s%%). Missing: %s. Enter the previous day''s figures by 9am every day.',
                     case when v_prov then 'Only ' else '' end, comp->>'entered', comp->>'expected', comp->>'pct', v_txt));
  elsif (comp->>'tracked_days')::int = 0 then
    ins := ins || jsonb_build_object('kind', 'completeness', 'severity', 'amber', 'rank', 1, 'where', 'all places', 'role', 'Owner',
      'numbers', jsonb_build_object('tracked_days', 0),
      'action', 'Start entering daily figures so next week has a full record.',
      'text', 'No days in this week fall inside the tracking period, so there is nothing to compare yet. Start entering daily figures so next week has a full record.');
  end if;

  -- 2. comparability
  if not (base->>'comparable')::boolean then
    ins := ins || jsonb_build_object('kind', 'baseline', 'severity', 'info', 'rank', 2, 'where', 'this week', 'role', 'everyone',
      'numbers', jsonb_build_object(),
      'action', 'Keep entering every day so next week can be compared with this one.',
      'text', case base->>'reason'
        when 'first_week' then 'There is no full prior week yet, so treat this week as the baseline. Keep entering every day so next week can be compared with this one.'
        else 'Last week was not fully entered, so there is no fair comparison and this week is the baseline. Keep entering every day so next week can be compared with this one.' end);
  end if;

  -- 3. anomalies against the farm's own settings and history
  if v_farm then
    for r in select h from jsonb_array_elements(j_prod->'houses') h
              where (h->>'lay_pct') is not null and (h->>'target_set')::boolean
                and (h->>'expected_pct')::numeric - (h->>'lay_pct')::numeric > st.lay_drop_pts loop
      ins := ins || jsonb_build_object('kind', 'lay_rate', 'severity', 'orange', 'rank', 3, 'where', r.h->>'name', 'role', 'Farm manager',
        'numbers', jsonb_build_object('lay_pct', r.h->'lay_pct', 'expected_pct', r.h->'expected_pct', 'entered_days', r.h->'entered_days', 'laid', r.h->'laid'),
        'action', format('Farm manager: check water, feed and signs of disease in %s this week.', r.h->>'name'),
        'text', format('%s laid at %s%% against %s%% expected over %s entered days%s. Farm manager: check water, feed and signs of disease in %s this week.',
                       r.h->>'name', _num((r.h->>'lay_pct')::numeric), _num((r.h->>'expected_pct')::numeric), r.h->>'entered_days', '', r.h->>'name'));
    end loop;
    if (j_dmg->'collection'->>'pct')::numeric > v_tol then
      ins := ins || jsonb_build_object('kind', 'damaged_collection', 'severity', 'amber', 'rank', 4, 'where', 'Central Farm', 'role', 'Production clerk',
        'numbers', jsonb_build_object('eggs', j_dmg->'collection'->'eggs', 'pct', j_dmg->'collection'->'pct', 'tol_pct', v_tol),
        'action', 'Production clerk: check how eggs are collected and stacked in both houses.',
        'text', format('%s eggs were damaged at collection, %s%% of eggs laid, above the %s%% limit. Production clerk: check how eggs are collected and stacked in both houses.',
                       _num((j_dmg->'collection'->>'eggs')::numeric), _num((j_dmg->'collection'->>'pct')::numeric), _num(v_tol)));
    end if;
    if j_feed->>'ratio' is not null and ((j_feed->>'ratio')::numeric < st.water_ratio_min or (j_feed->>'ratio')::numeric > st.water_ratio_max) then
      ins := ins || jsonb_build_object('kind', 'water_feed', 'severity', 'amber', 'rank', 4, 'where', 'Central Farm', 'role', 'Production clerk',
        'numbers', jsonb_build_object('ratio', j_feed->'ratio', 'min', st.water_ratio_min, 'max', st.water_ratio_max,
                                      'days', j_feed->'ratio_days', 'basis', j_feed->'ratio_basis'),
        'action', 'Production clerk: check the drinkers and water lines, and that water and feed are both entered every day.',
        'text', format('Water to feed was %s litres per kg of feed %s on the %s %s with both entered, outside the normal %s to %s. Production clerk: check the drinkers and water lines, and that water and feed are both entered every day.',
                       j_feed->>'ratio', case when j_feed->>'ratio_basis' = 'issued' then 'issued' else 'eaten' end, j_feed->>'ratio_days',
                       case when (j_feed->>'ratio_days')::int = 1 then 'day' else 'days' end, st.water_ratio_min, st.water_ratio_max));
    end if;
    if v_need then
      ins := ins || jsonb_build_object('kind', 'feed_count', 'severity', 'amber', 'rank', 2, 'where', 'Central Farm', 'role', 'Inventory clerk',
        'numbers', jsonb_build_object('gap_bags', j_feed->'gap_bags', 'buffer_bags', j_feed->'buffer_bags'),
        'action', 'Inventory clerk: count the feed store once so the book starts from what is there.',
        'text', format('The feed store needs a count. The book shows %s more bags given out than ever recorded coming in, so it stops at 0 and no order figure is given. Inventory clerk: count the feed store once so the book starts from what is there.',
                       _num(round((j_feed->>'gap_bags')::numeric))));
    elsif band_rank(v_band) >= 3 then
      ins := ins || jsonb_build_object('kind', 'feed_buffer', 'severity', band_sev(v_band), 'rank', case when band_rank(v_band) >= 4 then 2 else 4 end,
        'where', 'Central Farm', 'role', 'Farm manager',
        'numbers', jsonb_build_object('stock_bags', j_feed->'stock_bags', 'buffer_bags', j_feed->'buffer_bags', 'level_pct', j_feed->'level_pct', 'order_bags', j_feed->'order_bags'),
        'action', format('Farm manager: order %s bags.', _num((j_feed->>'order_bags')::numeric)),
        'text', format('The feed store has %s bags, %s%% of the %s-bag weekly buffer. Farm manager: order %s bags.',
                       _num((j_feed->>'stock_bags')::numeric), j_feed->>'level_pct', _num((j_feed->>'buffer_bags')::numeric), _num((j_feed->>'order_bags')::numeric)));
    end if;
  end if;
  if (j_dmg->'transit'->>'pct')::numeric > v_tol then
    ins := ins || jsonb_build_object('kind', 'damaged_transit', 'severity', 'amber', 'rank', 4, 'where', 'deliveries', 'role', 'Farm manager',
      'numbers', jsonb_build_object('eggs', j_dmg->'transit'->'eggs', 'pct', j_dmg->'transit'->'pct', 'sent', j_dmg->'transit'->'sent', 'tol_pct', v_tol),
      'action', 'Farm manager: check packing and the van run for the deliveries that arrived short.',
      'text', format('%s eggs were damaged or missing on arrival, %s%% of %s sent, above the %s%% limit. Farm manager: check packing and the van run for the deliveries that arrived short.',
                     _num((j_dmg->'transit'->>'eggs')::numeric), _num((j_dmg->'transit'->>'pct')::numeric), _num((j_dmg->'transit'->>'sent')::numeric), _num(v_tol)));
  end if;
  for r in select o from jsonb_array_elements(j_dmg->'outlets') o where (o->>'pct')::numeric > v_tol loop
    ins := ins || jsonb_build_object('kind', 'damaged_outlet', 'severity', 'amber', 'rank', 4, 'where', r.o->>'name', 'role', _who(r.o->>'id'),
      'numbers', jsonb_build_object('eggs', r.o->'eggs', 'pct', r.o->'pct', 'received', r.o->'received', 'tol_pct', v_tol),
      'action', format('%s: check how trays are stored and handled.', _who(r.o->>'id')),
      'text', format('%s wrote off %s damaged eggs, %s%% of the %s it received, above the %s%% limit. %s: check how trays are stored and handled.',
                     r.o->>'name', _num((r.o->>'eggs')::numeric), _num((r.o->>'pct')::numeric), _num((r.o->>'received')::numeric), _num(v_tol), _who(r.o->>'id')));
  end loop;
  for r in select t from jsonb_array_elements(j_transit) t loop
    ins := ins || jsonb_build_object('kind', 'transit', 'severity', 'amber', 'rank', 3, 'where', r.t->>'name', 'role', _who(r.t->>'to'),
      'numbers', jsonb_build_object('count', r.t->'count', 'eggs', r.t->'eggs', 'oldest', r.t->'oldest'),
      'action', format('%s: count the delivery and confirm it in the app today.', _who(r.t->>'to')),
      'text', case when (r.t->>'count')::int = 1
        then format('The delivery of %s eggs to %s sent %s is still not confirmed. %s: count it and confirm it in the app today.',
                    _num((r.t->>'eggs')::numeric), r.t->>'name', r.t->>'oldest', _who(r.t->>'to'))
        else format('%s deliveries to %s are still not confirmed, the oldest sent %s. %s: count them and confirm them in the app today.',
                    r.t->>'count', r.t->>'name', r.t->>'oldest', _who(r.t->>'to')) end);
  end loop;
  for r in select o from jsonb_array_elements(j_sales->'outlets') o where (o->>'change_pct')::numeric <= -20 loop
    ins := ins || jsonb_build_object('kind', 'sales_pattern', 'severity', 'amber', 'rank', 4, 'where', r.o->>'name', 'role', 'Owner',
      'numbers', jsonb_build_object('per_day', r.o->'per_day', 'pattern_per_day', r.o->'pattern_per_day', 'change_pct', r.o->'change_pct',
                                    'drop_pct', abs((r.o->>'change_pct')::numeric), 'trading_days', r.o->'trading_days', 'pattern_days', r.o->'pattern_days'),
      'action', format('Owner: ask the %s what changed this week.', lower(_who(r.o->>'id'))),
      'text', format('%s sold KES %s a trading day over %s days, %s%% below its usual KES %s over the previous %s trading days%s. Owner: ask the %s what changed this week.',
                     r.o->>'name', _num((r.o->>'per_day')::numeric), r.o->>'trading_days', _num(abs((r.o->>'change_pct')::numeric)),
                     _num((r.o->>'pattern_per_day')::numeric), r.o->>'pattern_days',
                     '', case when _who(r.o->>'id') like '% attendant' then _who(r.o->>'id') else lower(_who(r.o->>'id')) end));
  end loop;
  for r in select c from jsonb_array_elements(j_counts) c where (c->>'abs_eggs')::int >= 30 loop
    ins := ins || jsonb_build_object('kind', 'count_variance', 'severity', 'amber', 'rank', 4, 'where', r.c->>'name', 'role', _who(r.c->>'id'),
      'numbers', jsonb_build_object('abs_eggs', r.c->'abs_eggs', 'abs_trays', r.c->'abs_trays', 'counts', r.c->'counts'),
      'action', format('%s: record damaged eggs, issues and sales as they happen so the count matches the book.', _who(r.c->>'id')),
      'text', format('Stock counts at %s were %s eggs (%s trays) off the book across %s %s. %s: record damaged eggs, issues and sales as they happen so the count matches the book.',
                     r.c->>'name', _num((r.c->>'abs_eggs')::numeric), _num((r.c->>'abs_trays')::numeric), r.c->>'counts',
                     case when (r.c->>'counts')::int = 1 then 'count' else 'counts' end, _who(r.c->>'id')));
  end loop;
  if v_money then
    for r in select c from jsonb_array_elements(j_money->'cash_counts') c where abs((c->>'total_diff')::numeric) >= st.cash_tol loop
      ins := ins || jsonb_build_object('kind', 'cash_variance', 'severity', 'orange', 'rank', 3, 'where', r.c->>'name', 'role', 'Owner',
        'numbers', jsonb_build_object('total_diff', r.c->'total_diff', 'counts', r.c->'counts', 'cash_tol', st.cash_tol),
        'action', format('Owner: go through the cash counts at %s with the attendant.', r.c->>'name'),
        'text', format('Cash counts at %s were KES %s %s across %s %s, beyond the KES %s tolerance. Owner: go through the cash counts at %s with the %s.',
                       r.c->>'name', _num(abs((r.c->>'total_diff')::numeric)), case when (r.c->>'total_diff')::numeric < 0 then 'short' else 'over' end,
                       r.c->>'counts', case when (r.c->>'counts')::int = 1 then 'count' else 'counts' end, _num(st.cash_tol), r.c->>'name',
                       lower(regexp_replace(_who(r.c->>'id'), '^.* attendant$', 'attendant'))));
    end loop;
    for r in select u from jsonb_array_elements(j_money->'unbanked') u loop
      ins := ins || jsonb_build_object('kind', 'unbanked', 'severity', 'amber', 'rank', 4, 'where', r.u->>'name', 'role', _who(r.u->>'id'),
        'numbers', jsonb_build_object('balance', r.u->'balance', 'unbanked_max', st.unbanked_max),
        'action', format('%s: bank the cash or move it to Paybill.', _who(r.u->>'id')),
        'text', format('KES %s cash is held at %s, above the KES %s limit. %s: bank the cash or move it to Paybill.',
                       _num((r.u->>'balance')::numeric), r.u->>'name', _num(st.unbanked_max), _who(r.u->>'id')));
    end loop;
  end if;

  -- rank: completeness, baseline, then by severity. Every finding is returned (16 Dec 2026): the app caps the
  -- report after its own filtering, so cash, stock and delivery findings are no longer cut here.
  select coalesce(jsonb_agg(x order by (x->>'rank')::int,
           case x->>'severity' when 'red' then 0 when 'orange' then 1 when 'amber' then 2 else 3 end, x->>'where'), '[]'::jsonb)
    into ins from jsonb_array_elements(ins) x;

  return jsonb_strip_nulls(jsonb_build_object(
    'period', jsonb_build_object('from', p_from, 'to', p_to, 'days', v_days,
                                 'label', format('%s to %s', to_char(p_from, 'Dy FMDD Mon'), to_char(p_to, 'Dy FMDD Mon'))),
    'scope', jsonb_build_object('role', p_role, 'location_id', p_loc, 'location', (select name from locations where id = p_loc),
                                'farm', v_farm, 'money', v_money,
                                'outlets', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by sort), '[]'::jsonb)
                                              from locations where id = any (v_outlets))),
    'completeness', comp, 'baseline', base, 'provisional', v_prov,
    'production', j_prod, 'feed', j_feed, 'sales', j_sales, 'damage', j_dmg, 'counts', j_counts, 'transit', j_transit, 'money', j_money,
    'thresholds', jsonb_build_object('lay_drop_pts', st.lay_drop_pts, 'break_tol', st.break_tol, 'cash_tol', st.cash_tol, 'unbanked_max', st.unbanked_max),
    'insights', ins));
end $$;


-- ---------------------------------------------------------------- the reminders
create or replace function public.reminders(p_slot text)
returns int language plpgsql security definer set search_path = public as $$
declare t date := biz_today(); l record; n int := 0; v_id bigint; v_txt text; v_left int; v_low text; v_pend int;
        v_open int; v_closed int; v_not text; v_sales numeric; v_farm text;
        v_usual numeric; v_cap numeric; v_lim text; v_book numeric;
begin
  if p_slot = 'morning' then
    -- sales points: no morning reminder; the day opens with yesterday's closing count (6 Dec 2026)
    -- the van: start of the day
    for l in select * from locations where kind = 'van' loop
      continue when _closed_on(l.id, t);
      v_pend := (select count(*) from transfers x where x.to_loc = l.id and x.status = 'in_transit' and x.voided_at is null);
      v_id := _notify_once(format('rem:morning:%s:%s', t, l.id), 'info', 'Good morning: start the van''s day',
        case when v_pend > 0 then format('%s load%s waiting for you. Receive %s before you set off. The van ends the day empty.', v_pend, case when v_pend > 1 then 's are' else ' is' end, case when v_pend > 1 then 'them' else 'it' end)
             else 'Receive your load before you set off. The van ends the day empty.' end,
        array['pos']::staff_role[], l.id, 'reminder');
      if v_id is not null then n := n + 1; end if;
    end loop;
    -- production clerk: the tank and water, if the tank is not read yet
    if exists (select 1 from houses where active and birds_at_start > 0)
       and not exists (select 1 from water_logs w where w.kind = 'tank' and w.d = t and w.voided_at is null) then
      v_id := _notify_once(format('rem:morning:%s:clerk', t), 'info', 'Good morning: read the water tank',
        'Record the tank level, then the water each house drinks. Confirm the feed and medicine the store issues to you.', array['clerk']::staff_role[], 'FARM', 'reminder');
      if v_id is not null then n := n + 1; end if;
    end if;
    -- inventory clerk: only when something is low, still unconfirmed, or the feed store needs a count.
    -- Below zero the feed book is not low: it needs a count (16 Dec 2026), and no figure is given.
    v_book := _feed_stock();
    select string_agg(x, ', ') into v_low from (
      select m.name x from medicines m join v_med_stock v on v.medicine_id = m.id where m.active and v.qty <= m.reorder
      union all select s.name from supplies s join v_supply_stock v on v.supply_id = s.id where s.active and v.qty <= s.reorder
      union all select 'Feed' where v_book >= 0 and v_book < (select feed_buffer_kg * 0.5 from settings where id = 1)) q;
    v_pend := (select count(*) from feed_moves f where f.need_confirm and f.voided_at is null and f.d < t
                and not exists (select 1 from issue_confirms c where c.kind = 'feed' and c.move_id = f.id and c.voided_at is null))
            + (select count(*) from med_moves x where x.need_confirm and x.voided_at is null and x.d < t
                and not exists (select 1 from issue_confirms c where c.kind = 'med' and c.move_id = x.id and c.voided_at is null));
    -- the feed mill: can the raw materials make a usual batch (the biggest in the last 30 days, else 5 tonnes)?
    if exists (select 1 from raw_moves where voided_at is null) then
      v_usual := coalesce((select max(tonnes) from mill_batches where voided_at is null and d >= t - 30), 5);
      select greatest(coalesce(v.kg, 0), 0) / m.per_tonne, m.name into v_cap, v_lim
        from raw_materials m left join v_raw_stock v on v.material_id = m.id
       where m.active and m.per_tonne > 0 order by coalesce(v.kg, 0) / m.per_tonne, m.sort limit 1;
      if v_cap is not null and v_cap < v_usual then
        v_low := concat_ws(', ', v_low, format('%s (enough to mill %s tonnes, a usual batch is %s)', v_lim, trim(to_char(floor(v_cap * 10) / 10, 'FM990.0')), trim(to_char(v_usual, 'FM990.##'))));
      end if;
    end if;
    if v_low is not null or v_pend > 0 or v_book < 0 then
      v_id := _notify_once(format('rem:morning:%s:store', t), 'info', 'Store check',
        concat_ws(' ', case when v_book < 0 then 'The feed store needs a count: more feed was given out than was ever recorded coming in. Count the feed store today so the book starts from what is there.' end,
                       case when v_low is not null then format('Running low: %s. Tell the farm manager.', v_low) end,
                       case when v_pend > 0 then format('%s issue%s from earlier days not yet confirmed by the production clerk.', v_pend, case when v_pend > 1 then 's' else '' end) end),
        array['store']::staff_role[], 'FARM', 'reminder');
      if v_id is not null then n := n + 1; end if;
    end if;

  elsif p_slot = 'evening' then
    -- sales points: close the day
    for l in select * from locations where kind <> 'van' order by sort loop
      continue when _closed_on(l.id, t);
      continue when exists (select 1 from stock_counts c where c.location_id = l.id and c.d = t and c.kind = 'close' and c.voided_at is null);
      v_id := _notify_once(format('rem:evening:%s:%s', t, l.id), 'info', format('%s: close the day', l.short),
        'Count the eggs left and the cash, and check every sale is recorded.', array['pos']::staff_role[], l.id, 'reminder');
      if v_id is not null then n := n + 1; end if;
    end loop;
    -- the van: eggs still on board
    for l in select * from locations where kind = 'van' loop
      v_left := (select coalesce(sum(m.n + m.b + m.c + m.j), 0) from v_stock_moves m where m.location_id = l.id)::int;
      continue when v_left <= 0;
      v_id := _notify_once(format('rem:evening:%s:%s', t, l.id), 'info', format('%s still on the van', _eggs(v_left)),
        'Drop them at the farm or an outlet with Drop off what is left. Then bank or send the cash.', array['pos']::staff_role[], l.id, 'reminder');
      if v_id is not null then n := n + 1; end if;
    end loop;
    -- production clerk: eggs or water still missing today
    select string_agg(format('%s (%s)', h.name, array_to_string(array_remove(array[
             case when not exists (select 1 from egg_collections e where e.house_id = h.id and e.d = t and e.voided_at is null) then 'eggs' end,
             case when not exists (select 1 from water_logs w where w.house_id = h.id and w.d = t and w.kind = 'intake' and w.voided_at is null) then 'water' end], null), ' and ')), ', ' order by h.sort)
      into v_farm
      from houses h where h.active and h.birds_at_start > 0 and h.start_date <= t
       and (not exists (select 1 from egg_collections e where e.house_id = h.id and e.d = t and e.voided_at is null)
            or not exists (select 1 from water_logs w where w.house_id = h.id and w.d = t and w.kind = 'intake' and w.voided_at is null));
    if v_farm is not null then
      v_id := _notify_once(format('rem:evening:%s:clerk', t), 'info', 'Farm records still to enter today',
        format('Not recorded yet: %s.', v_farm), array['clerk']::staff_role[], 'FARM', 'reminder');
      if v_id is not null then n := n + 1; end if;
    end if;

  elsif p_slot = 'close' then
    -- owner and farm manager: the day's close, in one notification
    select count(*) filter (where not _closed_on(o.id, t)),
           count(*) filter (where not _closed_on(o.id, t) and exists (select 1 from stock_counts c where c.location_id = o.id and c.d = t and c.kind = 'close' and c.voided_at is null)),
           string_agg(o.short, ', ' order by o.sort) filter (where not _closed_on(o.id, t)
             and not exists (select 1 from stock_counts c where c.location_id = o.id and c.d = t and c.kind = 'close' and c.voided_at is null))
      into v_open, v_closed, v_not
      from locations o where o.kind <> 'van';
    v_sales := (select coalesce(sum(value), 0) from sales where d = t and voided_at is null);
    v_left := (select coalesce(sum(m.n + m.b + m.c + m.j), 0) from v_stock_moves m join locations o on o.id = m.location_id where o.kind = 'van')::int;
    v_txt := concat_ws(' ', format('Sales today %s.', _kes(v_sales)),
                            case when v_not is not null then format('Not closed yet: %s.', v_not) end,
                            case when v_left > 0 then format('%s still on the van.', _eggs(v_left)) end);
    v_id := _notify_once(format('close:%s', t), 'info',
      case when v_open = 0 then 'Today''s close: all outlets closed for the day' else format('Today''s close: %s of %s outlets closed', v_closed, v_open) end,
      v_txt, array['owner','manager']::staff_role[], null, 'day_close');
    if v_id is not null then n := n + 1; end if;
  else
    raise exception 'Unknown reminder slot';
  end if;
  return n;
end $$;
revoke execute on function public.reminders(text) from public, anon, authenticated;
grant execute on function public.reminders(text) to service_role;
