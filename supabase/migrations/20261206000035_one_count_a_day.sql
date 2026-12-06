-- 6 Dec 2026: one stock check a day, at closing (agreed with the client).
--   * The day opens with yesterday's closing count. The opening count is no longer
--     asked for, so it is no longer expected in the days complete or the reminders
--     (completeness), and the sales points get no morning reminder to count
--     (reminders). Opening counts already entered stay as they are.
--   * rpc_count_trail: the day and kind of every egg count and cash count, so the
--     activity log can say "Since the last count on Thu 3 Dec" when a day was missed.
--     Only the places a person may see, as the read_loc policies on the counts.
-- Changed (said to the client first): completeness, reminders. No existing rpc_* or auth function changes; rpc_count_trail is new.
-- No existing data changes.

create or replace function public.completeness(p_day date)
returns jsonb language sql stable security definer set search_path = public as $$
  with st as (select * from settings where id = 1),
  hs as (select * from houses h where h.active and h.birds_at_start > 0 and h.start_date <= p_day),
  house_items as (
    select jsonb_build_object(
      'scope', 'house', 'id', h.id, 'name', h.name, 'location_id', 'FARM', 'roles', jsonb_build_array('clerk', 'manager'),
      'expected', case when p_day >= coalesce((select feed_eaten_from from st), p_day + 1) then jsonb_build_array('eggs', 'water', 'feed eaten') else jsonb_build_array('eggs', 'water') end,
      'missing', to_jsonb(array_remove(array[
        case when not exists (select 1 from egg_collections e where e.house_id = h.id and e.d = p_day and e.voided_at is null) then 'eggs' end,
        case when not exists (select 1 from water_logs w where w.house_id = h.id and w.d = p_day and w.kind = 'intake' and w.voided_at is null) then 'water' end,
        case when p_day >= coalesce((select feed_eaten_from from st), p_day + 1)
              and not exists (select 1 from feed_eaten x where x.house_id = h.id and x.d = p_day and x.voided_at is null) then 'feed eaten' end
      ], null)),
      'deaths', case
        when exists (select 1 from mortality m where m.house_id = h.id and m.d = p_day and m.voided_at is null) then 'recorded'
        when exists (select 1 from day_marks k where k.house_id = h.id and k.d = p_day and k.kind = 'no_deaths' and k.voided_at is null) then 'none'
        else 'unconfirmed' end) j, h.sort
    from hs h),
  farm_item as (
    select jsonb_build_object(
      'scope', 'farm', 'id', 'FEED', 'name', 'Central Farm feed', 'location_id', 'FARM', 'roles', jsonb_build_array('clerk', 'store', 'manager'),
      'expected', jsonb_build_array('feed'),
      'missing', case when exists (select 1 from feed_moves f where f.d = p_day and f.kind = 'use' and f.voided_at is null)
                      then '[]'::jsonb else jsonb_build_array('feed') end) j
    where exists (select 1 from hs)),
  outlet_items as (
    select jsonb_build_object(
      'scope', 'outlet', 'id', l.id, 'name', l.name, 'location_id', l.id, 'roles', jsonb_build_array('pos'),
      'closed', c.closed, 'closed_why', c.why, 'mobile', false,
      'expected', case when c.closed then '[]'::jsonb else jsonb_build_array('sales', 'closing count') end,
      'missing', case when c.closed then '[]'::jsonb else to_jsonb(array_remove(array[
        case when not exists (select 1 from sales s where s.location_id = l.id and s.d = p_day and s.voided_at is null) then 'sales' end,
        case when not exists (select 1 from stock_counts k where k.location_id = l.id and k.d = p_day and k.kind = 'close' and k.voided_at is null) then 'closing count' end
      ], null)) end) j, l.sort
    from locations l
    cross join lateral (select
      extract(isodow from p_day)::int = any (l.closed_dow)
        or exists (select 1 from day_marks k where k.location_id = l.id and k.d = p_day and k.kind = 'closed' and k.voided_at is null) as closed,
      case when extract(isodow from p_day)::int = any (l.closed_dow) then 'regular closed day'
           when exists (select 1 from day_marks k where k.location_id = l.id and k.d = p_day and k.kind = 'closed' and k.voided_at is null) then 'marked closed' end as why) c
    where l.kind <> 'van'),
  van_items as (
    select jsonb_build_object(
      'scope', 'outlet', 'id', l.id, 'name', l.name, 'location_id', l.id, 'roles', jsonb_build_array('pos'),
      'closed', not v.moved, 'closed_why', case when not v.moved then 'not on the road' end, 'mobile', true, 'on_board', v.left_eggs,
      'expected', case when v.moved then jsonb_build_array('empty van at day end') else '[]'::jsonb end,
      'missing', case when v.moved and v.left_eggs > 0 then jsonb_build_array('eggs left on the van') else '[]'::jsonb end) j, l.sort
    from locations l
    cross join lateral (select
      exists (select 1 from v_stock_moves m where m.location_id = l.id and m.d = p_day) as moved,
      (select coalesce(sum(m.n + m.b + m.c + m.j), 0) from v_stock_moves m where m.location_id = l.id and m.d <= p_day)::int as left_eggs) v
    where l.kind = 'van')
  select jsonb_build_object('day', p_day, 'label', to_char(p_day, 'Dy DD Mon'),
    'tracked', p_day >= coalesce((select tracking_from from st), p_day),
    'items', coalesce((select jsonb_agg(j order by g, s) from (
        select j, 0 as g, sort as s from house_items
        union all select j, 1, 0 from farm_item
        union all select j, 2, sort from outlet_items
        union all select j, 2, sort from van_items) x), '[]'::jsonb))
$$;
revoke execute on function public.completeness(date) from public, anon, authenticated;


create or replace function public.reminders(p_slot text)
returns int language plpgsql security definer set search_path = public as $$
declare t date := biz_today(); l record; n int := 0; v_id bigint; v_txt text; v_left int; v_low text; v_pend int;
        v_open int; v_closed int; v_not text; v_sales numeric; v_farm text;
        v_usual numeric; v_cap numeric; v_lim text;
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
        'Record the tank level, then the water each house drinks. Confirm the feed the store issues as it reaches each house.', array['clerk']::staff_role[], 'FARM', 'reminder');
      if v_id is not null then n := n + 1; end if;
    end if;
    -- inventory clerk: only when something is low or still unconfirmed
    select string_agg(x, ', ') into v_low from (
      select m.name x from medicines m join v_med_stock v on v.medicine_id = m.id where m.active and v.qty <= m.reorder
      union all select s.name from supplies s join v_supply_stock v on v.supply_id = s.id where s.active and v.qty <= s.reorder
      union all select 'Feed' where (select coalesce(sum(kg), 0) from v_feed_lines) < (select feed_buffer_kg * 0.5 from settings where id = 1)) q;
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
    if v_low is not null or v_pend > 0 then
      v_id := _notify_once(format('rem:morning:%s:store', t), 'info', 'Store check',
        concat_ws(' ', case when v_low is not null then format('Running low: %s. Tell the farm manager.', v_low) end,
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

create or replace function public.rpc_count_trail(p_days int default 120)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform _require(array['owner','manager','clerk','store','pos']::staff_role[]);
  return coalesce((select jsonb_agg(t order by t.loc, t.at) from (
      select 'count' as k, x.id, x.location_id as loc, x.d, x.kind, x.recorded_at as at
        from stock_counts x where x.voided_at is null and x.d >= current_date - p_days and (is_mgmt() or x.location_id = me_loc())
      union all
      select 'cash', x.id, x.location_id, x.d, null, x.recorded_at
        from cash_counts x where x.voided_at is null and x.d >= current_date - p_days and (is_mgmt() or x.location_id = me_loc())) t), '[]'::jsonb);
end $$;
revoke execute on function public.rpc_count_trail(int) from public, anon;
grant execute on function public.rpc_count_trail(int) to authenticated, service_role;
