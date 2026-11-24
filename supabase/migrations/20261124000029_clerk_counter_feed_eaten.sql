-- 24 Nov 2026: feed eaten, and the production clerk runs the farm counter.
--   1. Feed eaten: the production clerk (or the farm manager) records what the
--      birds in each house ate each day (feed_eaten, rpc_feed_eaten). It is not
--      a stock move: the store's issue to a house is still what leaves the feed
--      store. Feed left in a house is what the store issued to it since
--      settings.feed_eaten_from less what was recorded eaten. From that day,
--      completeness() expects feed eaten for every house, as it does eggs and
--      water; earlier days are not asked for it.
--   2. The production clerk is also the farm counter: sales, credit paid and the
--      counter's counts at the farm (location FARM). Three actions gain the
--      production clerk's role (section 4); the counts, cash, expenses and
--      sending eggs already allowed it. Reminders for the farm counter also
--      reach the production clerk (a trigger on notifications), and the
--      production clerk's day includes the farm counter (_my_day).
-- Existing records are not changed.

-- ---------------------------------------------------------------------
-- 1. Feed eaten
-- ---------------------------------------------------------------------
alter table public.settings add column if not exists feed_eaten_from date;
update public.settings set feed_eaten_from = biz_today() where id = 1 and feed_eaten_from is null;
comment on column public.settings.feed_eaten_from is 'First day feed eaten is expected for every house, and the start of feed left in each house.';

create table if not exists public.feed_eaten (
  id bigint generated always as identity primary key,
  d date not null,
  house_id text not null references public.houses(id),
  kg numeric not null check (kg > 0 and kg <= 5000),
  note text,
  recorded_at timestamptz not null default now(),
  recorded_by uuid references public.staff(id),
  voided_at timestamptz,
  voided_by uuid references public.staff(id),
  void_reason text
);
create index if not exists feed_eaten_d on public.feed_eaten (d, house_id);
alter table public.feed_eaten enable row level security;
revoke all on public.feed_eaten from public, anon, authenticated;
grant select on public.feed_eaten to authenticated;
grant all on public.feed_eaten to service_role;
drop policy if exists read_farm on public.feed_eaten;
create policy read_farm on public.feed_eaten for select to authenticated using ((select can_farm()));
drop trigger if exists zz_bump on public.feed_eaten;
create trigger zz_bump after insert or update or delete on public.feed_eaten for each statement execute function public._bump();
drop trigger if exists owner_view_only on public.feed_eaten;
create trigger owner_view_only before insert or update or delete on public.feed_eaten for each row execute function public._owner_view_only();

-- p_rows: [{house, kg}], one or more houses; kg is what that house ate (added to anything already recorded that day)
create or replace function public.rpc_feed_eaten(p_rows jsonb, p_date date default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s staff := _require(array['manager','clerk']::staff_role[]);
  v_d date := _day(s, p_date);
  r jsonb; h houses; v_kg numeric; n int := 0; v_total numeric := 0;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'Enter the feed eaten for at least one house'; end if;
  if jsonb_array_length(p_rows) > 40 then raise exception 'Too many houses in one entry'; end if;
  perform _lock('feed_eaten');
  for r in select * from jsonb_array_elements(p_rows) loop
    v_kg := nullif(r->>'kg', '')::numeric;
    continue when v_kg is null or v_kg = 0;
    select * into h from houses where id = r->>'house';
    if h.id is null then raise exception 'Unknown house'; end if;
    if not h.active then raise exception '% is not in use', h.name; end if;
    if v_kg < 0 then raise exception 'Feed eaten cannot be below zero'; end if;
    if v_kg > 5000 then raise exception 'That is more than 5 tonnes for % in one entry. Check the figure', h.name; end if;
    insert into feed_eaten (d, house_id, kg, note, recorded_by) values (v_d, h.id, round(v_kg, 1), nullif(trim(left(p_note, 200)), ''), s.id);
    n := n + 1; v_total := v_total + round(v_kg, 1);
  end loop;
  if n = 0 then raise exception 'Enter the feed eaten for at least one house'; end if;
  return jsonb_build_object('houses', n, 'kg', v_total, 'd', v_d);
end $$;
revoke execute on function public.rpc_feed_eaten(jsonb, date, text) from public, anon;
grant execute on function public.rpc_feed_eaten(jsonb, date, text) to authenticated;

-- feed eaten can wait on a phone with no connection, like the other everyday entries
create or replace function public._queueable() returns text[]
language sql immutable as $$
  select array['rpc_collect_eggs','rpc_house_day','rpc_mark_day','rpc_water','rpc_mortality','rpc_confirm_issue',
               'rpc_dispatch_many','rpc_receive_delivery','rpc_issue_out','rpc_breakage','rpc_sale_with_credit',
               'rpc_credit_paid','rpc_shop_day','rpc_expense','rpc_move_money','rpc_count_stock','rpc_cash_count',
               'rpc_store','rpc_mill','rpc_feed_eaten']
$$;
revoke execute on function public._queueable() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2 and 3. Farm counter reminders reach the production clerk too
-- ---------------------------------------------------------------------
create or replace function public._farm_counter_to_clerk()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.location_id = 'FARM' and new.kind = 'reminder' and 'pos' = any (new.to_roles) and not ('clerk' = any (new.to_roles)) then
    new.to_roles := new.to_roles || 'clerk'::staff_role;
  end if;
  return new;
end $$;
revoke execute on function public._farm_counter_to_clerk() from public, anon, authenticated;
drop trigger if exists farm_counter_to_clerk on public.notifications;
create trigger farm_counter_to_clerk before insert on public.notifications for each row execute function public._farm_counter_to_clerk();

-- =====================================================================
-- 4. The production clerk sells at the farm counter. Three existing
--    actions only allowed the farm manager and attendants; each gets the
--    production clerk added to its roles and nothing else changes.
--    _check_loc() already limits the production clerk to the farm.
-- =====================================================================
create or replace function public.rpc_sale_with_credit(p_loc text, p_n int, p_j int, p_c int,
                                                       p_cash numeric, p_till numeric, p_paybill numeric, p_credit numeric,
                                                       p_customer text default null, p_value numeric default null, p_date date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s staff; v_d date; v_list numeric; v_value numeric; v_id bigint; v_cust text := nullif(trim(p_customer), '');
begin
  s := _require(array['manager','clerk','pos']::staff_role[]);
  perform _check_loc(s, p_loc);
  v_d := _day(s, p_date);
  p_n := coalesce(p_n,0); p_j := coalesce(p_j,0); p_c := coalesce(p_c,0);
  p_cash := coalesce(p_cash,0); p_till := coalesce(p_till,0); p_paybill := coalesce(p_paybill,0); p_credit := coalesce(p_credit,0);
  if least(p_n, p_j, p_c) < 0 or least(p_cash, p_till, p_paybill, p_credit) < 0 then raise exception 'Numbers cannot be negative'; end if;
  if p_n + p_j + p_c = 0 then raise exception 'Enter the eggs sold'; end if;
  if p_credit > 0 and v_cust is null then raise exception 'Enter the name of the customer who will pay later'; end if;
  if length(coalesce(v_cust, '')) > 80 then raise exception 'Customer name is too long'; end if;
  perform _lock('stock:' || p_loc);
  perform _check_have(p_loc, p_n, 0, p_c, p_j, case when v_d < biz_today() then v_d end);
  v_list := _price4(p_n, 0, p_c, p_j);
  v_value := coalesce(p_value, v_list);
  if v_value <= 0 then raise exception 'Enter the amount due'; end if;
  if p_cash + p_till + p_paybill + p_credit <> v_value then
    raise exception 'Payments (%) must equal the amount due (%)', _kes(p_cash + p_till + p_paybill + p_credit), _kes(v_value);
  end if;
  insert into sales (d, location_id, n, b, c, j, value, list_value, cash, till, paybill, credit, customer, recorded_by)
  values (v_d, p_loc, p_n, 0, p_c, p_j, v_value, v_list, p_cash, p_till, p_paybill, p_credit, v_cust, s.id) returning id into v_id;
  perform _rebase(p_loc, v_d, -p_n, 0, -p_c, -p_j);
  return jsonb_build_object('id', v_id, 'value', v_value, 'list_value', v_list, 'credit', p_credit);
end $$;

create or replace function public.rpc_credit_paid(p_loc text, p_customer text, p_amount numeric, p_method text,
                                                  p_date date default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s staff; v_d date; v_left numeric; v_owed numeric; o record; v_part numeric; v_cust text := nullif(trim(p_customer), '');
begin
  s := _require(array['manager','clerk','pos']::staff_role[]);
  perform _check_loc(s, p_loc);
  v_d := _day(s, p_date);
  if v_cust is null then raise exception 'Choose the customer who is paying'; end if;
  if p_method is null or p_method not in ('cash', 'till', 'paybill') then raise exception 'Choose how the customer paid'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter the amount paid'; end if;
  if length(coalesce(p_note, '')) > 200 then raise exception 'The note is too long'; end if;
  perform _lock('credit:' || p_loc);
  select coalesce(sum(x.owed), 0) into v_owed from _credit_open(p_loc, v_cust) x;
  if v_owed = 0 then raise exception '% has no credit to pay at this outlet', v_cust; end if;
  if p_amount > v_owed then raise exception '% owes %. Enter that amount or less', v_cust, _kes(v_owed); end if;
  v_left := p_amount;
  for o in select * from _credit_open(p_loc, v_cust) loop
    exit when v_left <= 0;
    v_part := least(v_left, o.owed);
    insert into credit_payments (d, sale_id, location_id, customer, amount, method, note, recorded_by)
    values (v_d, o.sale_id, p_loc, o.customer, v_part, p_method, nullif(trim(p_note), ''), s.id);
    v_left := v_left - v_part;
  end loop;
  return jsonb_build_object('paid', p_amount, 'still_owed', v_owed - p_amount, 'customer', v_cust);
end $$;

create or replace function public.rpc_record_sale(p_loc text, p_n int, p_b int, p_j int, p_c int,
                                                  p_cash numeric, p_till numeric, p_paybill numeric,
                                                  p_customer text default null, p_value numeric default null, p_date date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s staff; v_d date; v_list numeric; v_value numeric; v_id bigint;
begin
  s := _require(array['owner','manager','clerk','pos']::staff_role[]);
  perform _check_loc(s, p_loc);
  v_d := _day(s, p_date);
  p_n := coalesce(p_n,0); p_b := coalesce(p_b,0); p_j := coalesce(p_j,0); p_c := coalesce(p_c,0);
  p_cash := coalesce(p_cash,0); p_till := coalesce(p_till,0); p_paybill := coalesce(p_paybill,0);
  if least(p_n, p_b, p_j, p_c) < 0 or least(p_cash, p_till, p_paybill) < 0 then raise exception 'Numbers cannot be negative'; end if;
  if p_n + p_b + p_j + p_c = 0 then raise exception 'Enter the eggs sold'; end if;
  perform _lock('stock:' || p_loc);
  perform _check_have(p_loc, p_n, p_b, p_c, p_j, case when v_d < biz_today() then v_d end);
  v_list := _price4(p_n, p_b, p_c, p_j);
  v_value := coalesce(p_value, v_list);
  if v_value <= 0 then raise exception 'Enter the amount the customer paid'; end if;
  if p_cash + p_till + p_paybill <> v_value then
    raise exception 'Payments (%) must equal the amount due (%)', _kes(p_cash + p_till + p_paybill), _kes(v_value);
  end if;
  insert into sales (d, location_id, n, b, c, j, value, list_value, cash, till, paybill, customer, recorded_by)
  values (v_d, p_loc, p_n, p_b, p_c, p_j, v_value, v_list, p_cash, p_till, p_paybill, nullif(trim(p_customer), ''), s.id) returning id into v_id;
  perform _rebase(p_loc, v_d, -p_n, -p_b, -p_c, -p_j);
  return jsonb_build_object('id', v_id, 'value', v_value, 'list_value', v_list);
end $$;


-- =====================================================================
-- 5. Read functions with feed eaten (latest versions, one addition each)
-- =====================================================================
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
      'expected', case when c.closed then '[]'::jsonb else jsonb_build_array('sales', 'opening count', 'closing count') end,
      'missing', case when c.closed then '[]'::jsonb else to_jsonb(array_remove(array[
        case when not exists (select 1 from sales s where s.location_id = l.id and s.d = p_day and s.voided_at is null) then 'sales' end,
        case when not exists (select 1 from stock_counts k where k.location_id = l.id and k.d = p_day and k.kind = 'open' and k.voided_at is null) then 'opening count' end,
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

create or replace function public.dashboard(p_days int default 45)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare t date := biz_today(); f date := biz_today() - greatest(least(p_days, 400), 7); r jsonb; v_me jsonb;
begin
  v_me := _me_json();  -- raises AUTH_* unless this session is fully signed in
  select jsonb_build_object(
    'today', t, 'from', f, 'server_time', now(), 'version', (select last_value from data_change_seq),
    'me', v_me,
    'settings', (select to_jsonb(s) - 'push_url' from settings s where id = 1),
    'locations', (select coalesce(jsonb_agg(to_jsonb(l) order by l.sort), '[]') from locations l),
    'accounts', (select coalesce(jsonb_agg(to_jsonb(a) order by a.sort), '[]') from accounts a),
    'houses', (select coalesce(jsonb_agg(to_jsonb(h) order by h.sort), '[]') from houses h where h.active),
    'medicines', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'category', m.category, 'unit', m.unit, 'reorder', m.reorder,
                         'active', m.active, 'stock', coalesce(v.qty, 0)) order by m.category, m.name), '[]')
                    from medicines m left join v_med_stock v on v.medicine_id = m.id where can_farm()),
    'schedule', (select coalesce(jsonb_agg(to_jsonb(x) order by x.due), '[]') from schedule x where not x.cancelled and (x.due >= t - 14 or not x.done)),
    'staff', _staff_list(),
    'stock', (select coalesce(jsonb_agg(to_jsonb(v)), '[]') from v_stock v),
    'stock_daily', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
        select location_id, d, kind, sum(n)::int n, sum(b)::int b, sum(c)::int c, sum(j)::int j from v_stock_moves where d >= f group by 1, 2, 3) x),
    'balances', (select coalesce(jsonb_agg(to_jsonb(v)), '[]') from v_balances v),
    'money_daily', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
        select account_id, d, kind, sum(amount) amount from v_money_lines where d >= f group by 1, 2, 3) x),
    'sales_daily', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
        select location_id, d, count(*)::int cnt, sum(value) value, sum(coalesce(list_value, value)) list_value,
               sum(cash) cash, sum(till) till, sum(paybill) paybill, sum(credit) credit,
               sum(n)::int n, sum(b)::int b, sum(c)::int c, sum(j)::int j, bool_or(imported) imported
          from sales where voided_at is null and d >= f group by 1, 2) x),
    'breakage_daily', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
        select location_id, d, transit, sum(qty)::int qty from breakages where voided_at is null and d >= f group by 1, 2, 3) x),
    'received_daily', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
        select to_loc location_id, received_d d, sum(sent_n + sent_b + sent_c + sent_j)::int sent, sum(recv_n + coalesce(recv_b,0) + recv_c + recv_j)::int recv
          from transfers where voided_at is null and status = 'received' and received_d >= f group by 1, 2) x),
    'farm_daily', case when can_farm() or is_mgmt() then (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from farm_daily2(f, t) x) else '[]'::jsonb end,
    'feed_daily', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (select d, kind, sum(kg) kg from v_feed_lines where d >= f group by 1, 2) x),
    'feed_stock', (select coalesce(sum(kg), 0) from v_feed_lines),
    -- per house per day: feed the store issued to it, and what the production clerk recorded the birds ate
    'feed_houses', case when can_farm() or is_mgmt() then (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
        select d, house_id, sum(issued) issued, sum(eaten) eaten from (
          select fm.d, fm.house_id, fm.kg issued, 0::numeric eaten from feed_moves fm
           where fm.kind = 'use' and fm.house_id is not null and fm.voided_at is null and fm.d >= f
          union all
          select e.d, e.house_id, 0, e.kg from feed_eaten e where e.voided_at is null and e.d >= f) u
         group by 1, 2) x) else '[]'::jsonb end,
    'feed_left', case when can_farm() or is_mgmt() then (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
        select house_id, sum(issued) - sum(eaten) kg from (
          select fm.house_id, fm.kg issued, 0::numeric eaten from feed_moves fm, settings st
           where st.id = 1 and fm.kind = 'use' and fm.house_id is not null and fm.voided_at is null and fm.d >= st.feed_eaten_from
          union all
          select e.house_id, 0, e.kg from feed_eaten e where e.voided_at is null) u
         group by 1) x) else '[]'::jsonb end,
    'water_daily', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
        select d, house_id, sum(litres) litres from water_logs where kind = 'intake' and voided_at is null and d >= f group by 1, 2) x),
    -- litres: the level now (last reading less water drunk since); reading: what the tank showed
    'tank', (select jsonb_build_object('litres', greatest(x.litres - x.drunk, 0), 'reading', x.litres, 'drunk_since', x.drunk,
                                       'recorded_at', x.recorded_at, 'd', x.d)
               from (select r.litres, r.recorded_at, r.d,
                            coalesce((select sum(w.litres) from water_logs w
                                       where w.kind = 'intake' and w.voided_at is null
                                         and (w.d > r.d or (w.d = r.d and w.recorded_at > r.recorded_at))), 0) drunk
                       from (select litres, recorded_at, d from water_logs where kind = 'tank' and voided_at is null
                              order by d desc, recorded_at desc, id desc limit 1) r) x),
    'tank_daily', (select coalesce(jsonb_agg(to_jsonb(x) order by x.d), '[]') from (
        select distinct on (d) d, litres from water_logs where kind = 'tank' and voided_at is null and d >= f order by d, recorded_at desc, id desc) x),
    'transit', (select coalesce(jsonb_agg(to_jsonb(x) order by x.recorded_at), '[]') from transfers x where status = 'in_transit' and voided_at is null),
    'counts_today', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from stock_counts x where d = t and voided_at is null),
    'cash_counts_today', (select coalesce(jsonb_agg(to_jsonb(x) order by x.recorded_at), '[]') from cash_counts x where d = t and voided_at is null),
    -- who still owes, by outlet and customer (the outlet's own only, for the person on duty)
    'credits', (select coalesce(jsonb_agg(to_jsonb(x) order by x.owed desc, x.customer), '[]') from (
        select o.location_id, (array_agg(o.customer order by o.d desc, o.id desc))[1] customer, sum(o.owed) owed,
               min(o.d) since, count(*)::int sales,
               (select max(p.d) from credit_payments p where p.voided_at is null and p.location_id = o.location_id
                   and lower(trim(p.customer)) = o.ckey) last_paid
          from (select s.id, s.d, s.location_id, s.customer, lower(trim(s.customer)) ckey,
                       s.credit - coalesce((select sum(p.amount) from credit_payments p where p.sale_id = s.id and p.voided_at is null), 0) owed
                  from sales s where s.voided_at is null and s.credit > 0) o
         where o.owed > 0
         group by o.location_id, o.ckey) x),
    -- the farm store: other supplies, and issues waiting for the production clerk
    'supplies', case when can_farm() then (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'category', x.category, 'unit', x.unit,
                         'reorder', x.reorder, 'active', x.active, 'stock', coalesce(v.qty, 0)) order by x.category, x.name), '[]')
                    from supplies x left join v_supply_stock v on v.supply_id = x.id) else '[]'::jsonb end,
    'store_pending', case when can_farm() then (select coalesce(jsonb_agg(to_jsonb(q) order by q.recorded_at), '[]') from (
        select 'feed' kind, f.id, f.d, f.recorded_at, f.house, f.house_id, 'Feed' what, f.kg qty, 'kg' unit, s.display_name by_name
          from feed_moves f left join staff s on s.id = f.recorded_by
         where f.need_confirm and f.voided_at is null and not exists (select 1 from issue_confirms c where c.kind = 'feed' and c.move_id = f.id and c.voided_at is null)
        union all
        select 'med', x.id, x.d, x.recorded_at, x.house, x.house_id, m.name, x.qty, m.unit, s.display_name
          from med_moves x join medicines m on m.id = x.medicine_id left join staff s on s.id = x.recorded_by
         where x.need_confirm and x.voided_at is null and not exists (select 1 from issue_confirms c where c.kind = 'med' and c.move_id = x.id and c.voided_at is null)) q)
      else '[]'::jsonb end,
    -- the feed mill: raw materials with the recipe and what is in the store, and the tonnes milled each day
    'raw', case when can_farm() then (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'per_tonne', m.per_tonne, 'bag_kg', m.bag_kg,
                         'active', m.active, 'sort', m.sort, 'stock', coalesce(v.kg, 0)) order by m.sort, m.id), '[]')
                    from raw_materials m left join v_raw_stock v on v.material_id = m.id) else '[]'::jsonb end,
    'mill_daily', case when can_farm() then (select coalesce(jsonb_agg(to_jsonb(x) order by x.d), '[]') from (
        select d, sum(tonnes) tonnes, count(*)::int batches from mill_batches where voided_at is null and d >= f group by d) x) else '[]'::jsonb end,
    -- every flock, the one in each house now and the earlier ones
    'flocks', case when can_farm() then (select coalesce(jsonb_agg(to_jsonb(x) - 'voided_by' - 'void_reason' order by x.placed_on desc, x.id desc), '[]')
                from flocks x where x.voided_at is null) else '[]'::jsonb end,
    'notifications', (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]') from (
        select n.*, exists (select 1 from notification_reads r where r.notification_id = n.id and r.staff_id = auth.uid()) as read
          from notifications n where n.created_at > now() - interval '14 days' order by n.created_at desc limit 50) x)
  ) into r;
  return r;
end $$;
revoke execute on function public.dashboard(int) from public, anon;
grant execute on function public.dashboard(int) to authenticated, service_role;

create or replace function public.activity(p_limit int default 60, p_before timestamptz default null,
                                           p_loc text default null, p_kind text default null, p_cursor jsonb default null)
returns table (kind text, id bigint, d date, recorded_at timestamptz, by_name text, by_role public.staff_role,
               location_id text, voided boolean, data jsonb)
language plpgsql stable security invoker set search_path = public as $$
declare c_d date := (p_cursor->>'d')::date; c_at timestamptz := (p_cursor->>'at')::timestamptz;
        c_k text := p_cursor->>'k'; c_id bigint := (p_cursor->>'id')::bigint;
begin
  perform _me_json();
  return query
  with a as (
    select 'collect'::text k, x.id, x.d, x.recorded_at, x.recorded_by, 'FARM'::text loc, x.voided_at is not null v, to_jsonb(x) j from egg_collections x
    union all select 'mort', x.id, x.d, x.recorded_at, x.recorded_by, 'FARM', x.voided_at is not null, to_jsonb(x) from mortality x
    union all select 'feed', x.id, x.d, x.recorded_at, x.recorded_by, 'FARM', x.voided_at is not null, to_jsonb(x) from feed_moves x
               where not exists (select 1 from mill_batches b where b.feed_move_id = x.id)   -- milled feed shows as the milling
    union all select 'water', x.id, x.d, x.recorded_at, x.recorded_by, 'FARM', x.voided_at is not null, to_jsonb(x) from water_logs x
    union all select 'med', x.id, x.d, x.recorded_at, x.recorded_by, 'FARM', x.voided_at is not null,
                     to_jsonb(x) || jsonb_build_object('medicine', m.name, 'unit', m.unit) from med_moves x join medicines m on m.id = x.medicine_id
    union all select 'xfer', x.id, x.d, x.recorded_at, x.recorded_by, x.from_loc, x.voided_at is not null, to_jsonb(x) from transfers x
    union all select 'sale', x.id, x.d, x.recorded_at, x.recorded_by, x.location_id, x.voided_at is not null, to_jsonb(x) from sales x
    union all select 'brk', x.id, x.d, x.recorded_at, x.recorded_by, x.location_id, x.voided_at is not null, to_jsonb(x) from breakages x
    union all select 'count', x.id, x.d, x.recorded_at, x.recorded_by, x.location_id, x.voided_at is not null, to_jsonb(x) from stock_counts x
    union all select 'issue', x.id, x.d, x.recorded_at, x.recorded_by, x.location_id, x.voided_at is not null, to_jsonb(x) from stock_adj x
    union all select 'money', x.id, x.d, x.recorded_at, x.recorded_by, null, x.voided_at is not null, to_jsonb(x) from money_moves x
    union all select 'cash', x.id, x.d, x.recorded_at, x.recorded_by, x.location_id, x.voided_at is not null, to_jsonb(x) from cash_counts x
    union all select 'credit', x.id, x.d, x.recorded_at, x.recorded_by, x.location_id, x.voided_at is not null, to_jsonb(x) from credit_payments x
    union all select 'supply', x.id, x.d, x.recorded_at, x.recorded_by, 'FARM', x.voided_at is not null,
                     to_jsonb(x) || jsonb_build_object('item', i.name, 'unit', i.unit) from supply_moves x join supplies i on i.id = x.supply_id
    union all select 'confirm', x.id, x.d, x.recorded_at, x.recorded_by, 'FARM', x.voided_at is not null,
                     to_jsonb(x) || coalesce((select jsonb_build_object('house', f.house, 'what', 'feed', 'unit', 'kg') from feed_moves f where x.kind = 'feed' and f.id = x.move_id),
                                             (select jsonb_build_object('house', mm.house, 'what', md.name, 'unit', md.unit) from med_moves mm join medicines md on md.id = mm.medicine_id
                                               where x.kind = 'med' and mm.id = x.move_id), '{}'::jsonb)
      from issue_confirms x
    union all select 'raw', x.id, x.d, x.recorded_at, x.recorded_by, 'FARM', x.voided_at is not null,
                     to_jsonb(x) || jsonb_build_object('material', m.name, 'bag_kg', m.bag_kg) from raw_moves x join raw_materials m on m.id = x.material_id
               where x.kind <> 'mill'                                                   -- what milling used is in the milling record
    union all select 'flock', x.id, x.placed_on, x.recorded_at, x.recorded_by, 'FARM', x.voided_at is not null,
                     to_jsonb(x) || jsonb_build_object('house', h.name) from flocks x join houses h on h.id = x.house_id
               where x.recorded_by is not null                                         -- not the flocks carried over from the house list
    union all select 'mill', x.id, x.d, x.recorded_at, x.recorded_by, 'FARM', x.voided_at is not null,
                     to_jsonb(x) || jsonb_build_object('bags', (select f.bags from feed_moves f where f.id = x.feed_move_id)) from mill_batches x
    union all select 'eaten', x.id, x.d, x.recorded_at, x.recorded_by, 'FARM', x.voided_at is not null,
                     to_jsonb(x) || jsonb_build_object('house', h.name) from feed_eaten x join houses h on h.id = x.house_id
  )
  select a.k, a.id, a.d, a.recorded_at, s.display_name, s.role, a.loc, a.v, a.j
    from a left join staff s on s.id = a.recorded_by
   where (p_before is null or a.recorded_at < p_before)
     and (p_cursor is null or (a.d, a.recorded_at, a.k, a.id) < (c_d, c_at, c_k, c_id))
     and (p_kind is null or a.k = p_kind)
     and (p_loc is null or a.loc = p_loc
          or (a.k = 'xfer' and a.j->>'to_loc' = p_loc)
          or (a.k = 'money' and (a.j->>'from_acc' = 'CASH:' || p_loc or a.j->>'to_acc' = 'CASH:' || p_loc)))
   order by a.d desc, a.recorded_at desc, a.k desc, a.id desc
   limit least(greatest(p_limit, 1), 500);
end $$;
revoke execute on function public.activity(int, timestamptz, text, text, jsonb) from public, anon;
grant execute on function public.activity(int, timestamptz, text, text, jsonb) to authenticated, service_role;

-- the production clerk's day also takes in the farm counter
create or replace function public._my_day(p_role public.staff_role, p_loc text, c jsonb)
returns jsonb language sql immutable set search_path = public as $$
  with mine as (
    select i from jsonb_array_elements(coalesce(c->'items', '[]'::jsonb)) i
     where case p_role when 'pos' then i->>'scope' = 'outlet' and i->>'id' = p_loc
                       when 'clerk' then i->>'scope' = 'house' or (i->>'scope' = 'outlet' and i->>'id' = 'FARM')
                       when 'store' then i->>'scope' = 'farm'
                       else false end),
  opn as (select i from mine where not coalesce((i->>'closed')::boolean, false)),
  miss as (select i->>'name' as name, i->'missing' as list,
                  regexp_replace((select string_agg(x, ', ') from jsonb_array_elements_text(i->'missing') x), ', ([^,]*)$', ' and \1') as what
             from opn where jsonb_array_length(coalesce(i->'missing', '[]'::jsonb)) > 0)
  select jsonb_build_object(
    'state', case when not exists (select 1 from mine) then 'none'
                  when not exists (select 1 from opn) then 'closed'
                  when exists (select 1 from miss) then 'missed'
                  else 'done' end,
    'missing', case p_role
      when 'clerk' then coalesce((select jsonb_agg(format('%s for %s', what, name)) from miss), '[]'::jsonb)
      when 'store' then case when exists (select 1 from miss) then '["feed issued to the houses"]'::jsonb else '[]'::jsonb end
      else coalesce((select jsonb_agg(x) from miss, jsonb_array_elements(list) x), '[]'::jsonb) end)
$$;
revoke execute on function public._my_day(public.staff_role, text, jsonb) from public, anon, authenticated;
