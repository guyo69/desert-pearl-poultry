-- 2 Dec 2026: feed goes to the production clerk; the farm manager corrects any
-- record; and starting stock, for differences from before the app.
--
-- 1. The inventory clerk issues feed to the production clerk, who feeds the
--    houses, not to a house (rpc_store 'feed_issue' asks for no house). The
--    production clerk still confirms what arrived. Older issues that named a
--    house keep it. The dashboard adds feed_pool: what reached the production
--    clerk since feed eaten began, less what the houses ate.
-- 2. The farm manager is trusted with every record (rpc_correct): any day (no
--    62-day limit), opening balances, and the farm store's records too (feed,
--    medicine, supplies, raw materials, milling, issue confirmations) and credit
--    payments. As before nothing is edited or deleted: the wrong record is
--    voided with the reason and the right one saved, and each change is kept in
--    corrections (before, after, reason, who, when). rpc_manager_changes(days)
--    lists them for the owner and the farm manager. The farm manager also sets
--    opening balances (rpc_opening_balances).
-- 3. Starting stock: when a count's difference is stock from before the app
--    (records that were never entered), the farm manager saves it as starting
--    stock, not a variance. stock_counts.base_* hold it, v_stock_moves counts it
--    as its own move, and adj_* (the variance in every report) leave it out.
--
-- Changed (needed for the above, said to the client first): rpc_store,
-- rpc_opening_balances, dashboard, rpc_correct, v_stock_moves. No data changes.

alter table public.stock_counts
  add column if not exists base_n int not null default 0,
  add column if not exists base_b int not null default 0,
  add column if not exists base_c int not null default 0,
  add column if not exists base_j int not null default 0,
  add column if not exists base_note text;
comment on column public.stock_counts.base_n is 'Starting stock set by the farm manager at this count: the part of the difference that is stock from before the app, not a variance (adj_* is the variance). Same for base_b, base_c, base_j.';

create or replace view public.v_stock_moves with (security_invoker = true) as
SELECT 'FARM'::text AS location_id,
    egg_collections.d,
    'coll'::text AS kind,
    egg_collections.n,
    egg_collections.c,
    egg_collections.j,
    egg_collections.b
   FROM egg_collections
  WHERE (egg_collections.voided_at IS NULL)
UNION ALL
 SELECT transfers.from_loc AS location_id,
    transfers.d,
    'out'::text AS kind,
    (- transfers.sent_n) AS n,
    (- transfers.sent_c) AS c,
    (- transfers.sent_j) AS j,
    (- transfers.sent_b) AS b
   FROM transfers
  WHERE (transfers.voided_at IS NULL)
UNION ALL
 SELECT transfers.to_loc AS location_id,
    transfers.received_d AS d,
    'recv'::text AS kind,
    transfers.recv_n AS n,
    transfers.recv_c AS c,
    transfers.recv_j AS j,
    COALESCE(transfers.recv_b, 0) AS b
   FROM transfers
  WHERE ((transfers.voided_at IS NULL) AND (transfers.status = 'received'::text))
UNION ALL
 SELECT sales.location_id,
    sales.d,
    'sold'::text AS kind,
    (- sales.n) AS n,
    (- sales.c) AS c,
    (- sales.j) AS j,
    (- sales.b) AS b
   FROM sales
  WHERE (sales.voided_at IS NULL)
UNION ALL
 SELECT breakages.location_id,
    breakages.d,
    'brk'::text AS kind,
    (-
        CASE
            WHEN (breakages.item = 'N'::text) THEN breakages.qty
            ELSE 0
        END) AS n,
    (-
        CASE
            WHEN (breakages.item = 'C'::text) THEN breakages.qty
            ELSE 0
        END) AS c,
    (-
        CASE
            WHEN (breakages.item = 'J'::text) THEN breakages.qty
            ELSE 0
        END) AS j,
    (-
        CASE
            WHEN (breakages.item = 'B'::text) THEN breakages.qty
            ELSE 0
        END) AS b
   FROM breakages
  WHERE ((breakages.voided_at IS NULL) AND (NOT breakages.transit))
UNION ALL
 SELECT stock_counts.location_id,
    stock_counts.d,
    'adj'::text AS kind,
    stock_counts.adj_n AS n,
    stock_counts.adj_c AS c,
    stock_counts.adj_j AS j,
    stock_counts.adj_b AS b
   FROM stock_counts
  WHERE (stock_counts.voided_at IS NULL)
UNION ALL
 SELECT stock_adj.location_id,
    stock_adj.d,
        CASE stock_adj.kind
            WHEN 'out'::text THEN 'issue'::text
            ELSE 'adj'::text
        END AS kind,
        CASE stock_adj.kind
            WHEN 'out'::text THEN (- stock_adj.n)
            ELSE stock_adj.n
        END AS n,
        CASE stock_adj.kind
            WHEN 'out'::text THEN (- stock_adj.c)
            ELSE stock_adj.c
        END AS c,
        CASE stock_adj.kind
            WHEN 'out'::text THEN (- stock_adj.j)
            ELSE stock_adj.j
        END AS j,
        CASE stock_adj.kind
            WHEN 'out'::text THEN (- stock_adj.b)
            ELSE stock_adj.b
        END AS b
   FROM stock_adj
  WHERE (stock_adj.voided_at IS NULL)
UNION ALL
 SELECT stock_counts.location_id,
    stock_counts.d,
    'base'::text AS kind,
    stock_counts.base_n AS n,
    stock_counts.base_c AS c,
    stock_counts.base_j AS j,
    stock_counts.base_b AS b
   FROM stock_counts
  WHERE ((stock_counts.voided_at IS NULL) AND ((stock_counts.base_n <> 0) OR (stock_counts.base_b <> 0) OR (stock_counts.base_c <> 0) OR (stock_counts.base_j <> 0)));

CREATE OR REPLACE FUNCTION public.rpc_store(p_action text, p jsonb, p_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s staff; v_d date; st settings; h houses; m medicines; x supplies; c record; v_qty numeric; v_stock numeric; v_id bigint;
        v_note text := nullif(trim(coalesce(p->>'note', '')), ''); v_new boolean := false;
begin
  s := _require(array['manager','store']::staff_role[]);
  v_d := _day(s, p_date);
  select * into st from settings where id = 1;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save'; end if;
  if length(coalesce(v_note, '')) > 200 then raise exception 'The note is too long'; end if;
  if p_action = 'med_issue' then
    select * into h from houses where id = p->>'house' and active;
    if h.id is null then raise exception 'Choose the house'; end if;
  end if;
  case p_action
  when 'feed_in' then
    v_qty := coalesce((p->>'bags')::numeric, 0) * coalesce((p->>'kg_per_bag')::numeric, st.bag_kg);
    if v_qty <= 0 then raise exception 'Enter the bags received'; end if;
    perform _lock('feed');
    insert into feed_moves (d, kind, kg, bags, note, recorded_by)
    values (v_d, 'in', v_qty, (p->>'bags')::numeric, coalesce(v_note, 'Received into the store'), s.id) returning id into v_id;
    return jsonb_build_object('id', v_id, 'stock', _feed_stock());
  when 'feed_issue' then
    v_qty := (p->>'kg')::numeric;
    if coalesce(v_qty, 0) <= 0 then raise exception 'Enter the feed issued'; end if;
    perform _lock('feed');
    v_stock := _feed_stock();
    -- to the production clerk, who feeds the houses (2 Dec 2026): no house
    insert into feed_moves (d, kind, kg, house, house_id, note, need_confirm, recorded_by)
    values (v_d, 'use', v_qty, 'Production clerk', null, coalesce(v_note, 'Issued from the store'), true, s.id) returning id into v_id;
    if v_stock - v_qty < 0 then
      perform _notify('red', 'Feed store book is below zero',
        format('%s kg was issued to the production clerk but the store book shows %s kg. Record feed deliveries so the book is right.', round(v_qty), round(v_stock)),
        array['owner','manager','store']::staff_role[], 'FARM', 'feed');
    end if;
    return jsonb_build_object('id', v_id, 'stock', v_stock - v_qty);
  when 'med_in' then
    select * into m from medicines where id = (p->>'medicine')::bigint;
    if m.id is null then raise exception 'Unknown medicine'; end if;
    v_qty := (p->>'qty')::numeric;
    if coalesce(v_qty, 0) <= 0 then raise exception 'Enter the quantity received'; end if;
    insert into med_moves (d, medicine_id, kind, qty, note, recorded_by) values (v_d, m.id, 'in', v_qty, v_note, s.id) returning id into v_id;
    return jsonb_build_object('id', v_id, 'name', m.name, 'unit', m.unit, 'stock', (select qty from v_med_stock where medicine_id = m.id));
  when 'med_new' then
    c := _med_clean(p->>'name', p->>'category', p->>'unit');
    v_qty := (p->>'qty')::numeric;
    if coalesce(v_qty, 0) <= 0 then raise exception 'Enter the quantity received'; end if;
    if coalesce((p->>'reorder')::numeric, 0) < 0 then raise exception 'The reorder level cannot be negative'; end if;
    perform _lock('med:new:' || lower(c.o_name));
    select * into m from medicines where lower(name) = lower(c.o_name);
    if m.id is null then
      insert into medicines (name, category, unit, reorder, active, created_by)
      values (c.o_name, c.o_category, c.o_unit, coalesce((p->>'reorder')::numeric, 0), true, s.id) returning * into m;
      v_new := true;
      perform _notify('info', format('New medicine added: %s', m.name),
        format('%s added %s (%s) on delivery of %s %s.', s.display_name, m.name, m.category, v_qty, m.unit),
        array['owner','manager']::staff_role[], 'FARM', 'medicine');
    elsif not m.active then
      update medicines set active = true where id = m.id returning * into m;
    end if;
    insert into med_moves (d, medicine_id, kind, qty, note, recorded_by) values (v_d, m.id, 'in', v_qty, v_note, s.id) returning id into v_id;
    return jsonb_build_object('id', m.id, 'name', m.name, 'unit', m.unit, 'created', v_new, 'stock', (select qty from v_med_stock where medicine_id = m.id));
  when 'med_issue' then
    select * into m from medicines where id = (p->>'medicine')::bigint;
    if m.id is null then raise exception 'Unknown medicine'; end if;
    v_qty := (p->>'qty')::numeric;
    if coalesce(v_qty, 0) <= 0 then raise exception 'Enter the quantity issued'; end if;
    perform _lock('med:' || m.id);
    select qty into v_stock from v_med_stock where medicine_id = m.id;
    if v_qty > v_stock then raise exception 'Only % % in the store', v_stock, m.unit; end if;
    insert into med_moves (d, medicine_id, kind, qty, house, house_id, note, need_confirm, recorded_by)
    values (v_d, m.id, 'use', v_qty, h.name, h.id, v_note, true, s.id) returning id into v_id;
    if v_stock - v_qty <= m.reorder and v_stock > m.reorder then
      perform _notify('amber', format('%s below reorder level', m.name), format('%s %s left. Reorder level is %s.', v_stock - v_qty, m.unit, m.reorder),
                      array['owner','manager','store']::staff_role[], 'FARM', 'medicine');
    end if;
    return jsonb_build_object('id', v_id, 'stock', v_stock - v_qty, 'unit', m.unit);
  when 'supply_new' then
    c := _med_clean(p->>'name', coalesce(nullif(trim(coalesce(p->>'category', '')), ''), 'Other'), p->>'unit');
    if coalesce((p->>'reorder')::numeric, 0) < 0 then raise exception 'The reorder level cannot be negative'; end if;
    perform _lock('supply:new:' || lower(c.o_name));
    select * into x from supplies where lower(name) = lower(c.o_name);
    if x.id is null then
      insert into supplies (name, category, unit, reorder, created_by)
      values (c.o_name, c.o_category, c.o_unit, coalesce((p->>'reorder')::numeric, 0), s.id) returning * into x;
      v_new := true;
    elsif not x.active then
      update supplies set active = true where id = x.id returning * into x;
    end if;
    if coalesce((p->>'qty')::numeric, 0) > 0 then
      insert into supply_moves (d, supply_id, kind, qty, note, recorded_by) values (v_d, x.id, 'in', (p->>'qty')::numeric, v_note, s.id);
    end if;
    return jsonb_build_object('id', x.id, 'name', x.name, 'unit', x.unit, 'created', v_new, 'stock', (select qty from v_supply_stock where supply_id = x.id));
  when 'supply_in', 'supply_out' then
    select * into x from supplies where id = (p->>'supply')::bigint;
    if x.id is null then raise exception 'Unknown supply'; end if;
    v_qty := (p->>'qty')::numeric;
    if coalesce(v_qty, 0) <= 0 then raise exception 'Enter the quantity'; end if;
    perform _lock('supply:' || x.id);
    select qty into v_stock from v_supply_stock where supply_id = x.id;
    if p_action = 'supply_out' then
      if v_qty > v_stock then raise exception 'Only % % in the store', v_stock, x.unit; end if;
      if nullif(trim(coalesce(p->>'purpose', '')), '') is null then raise exception 'Say what it was issued for'; end if;
    end if;
    insert into supply_moves (d, supply_id, kind, qty, purpose, note, recorded_by)
    values (v_d, x.id, case when p_action = 'supply_in' then 'in' else 'out' end, v_qty,
            case when p_action = 'supply_out' then left(trim(p->>'purpose'), 80) end, v_note, s.id) returning id into v_id;
    v_stock := v_stock + case when p_action = 'supply_in' then v_qty else -v_qty end;
    if p_action = 'supply_out' and v_stock <= x.reorder and v_stock + v_qty > x.reorder then
      perform _notify('amber', format('%s below reorder level', x.name), format('%s %s left. Reorder level is %s.', v_stock, x.unit, x.reorder),
                      array['owner','manager','store']::staff_role[], 'FARM', 'supply');
    end if;
    return jsonb_build_object('id', v_id, 'stock', v_stock, 'unit', x.unit);
  else
    raise exception 'Unknown store record';
  end case;
end $function$;
revoke execute on function public.rpc_store(text, jsonb, date) from public, anon;
grant execute on function public.rpc_store(text, jsonb, date) to authenticated;

CREATE OR REPLACE FUNCTION public.rpc_opening_balances(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s staff; k text; v jsonb; v_cur numeric; v_feed numeric;
begin
  s := _require(array['owner','manager']::staff_role[]);
  for k, v in select * from jsonb_each(coalesce(p->'stock', '{}')) loop
    perform _do_count4(s, k, 'opening_balance', coalesce((v->>'n')::int, 0), coalesce((v->>'b')::int, 0),
                       coalesce((v->>'j')::int, 0), coalesce((v->>'c')::int, 0), biz_today());
  end loop;
  for k, v in select * from jsonb_each(coalesce(p->'money', '{}')) loop
    if not exists (select 1 from accounts where id = k) then raise exception 'Unknown account %', k; end if;
    perform _lock('acc:' || k);
    v_cur := _balance(k);
    if (v #>> '{}')::numeric <> v_cur then
      insert into money_moves (kind, to_acc, amount, note, recorded_by) values ('opening', k, (v #>> '{}')::numeric - v_cur, 'Opening balance', s.id);
    end if;
  end loop;
  if p ? 'feed_kg' then
    perform _lock('feed');
    v_feed := _feed_stock();
    if (p->>'feed_kg')::numeric <> v_feed then
      insert into feed_moves (kind, kg, note, recorded_by) values ('adjust', (p->>'feed_kg')::numeric - v_feed, 'Opening balance', s.id);
    end if;
  end if;
  if p ? 'tank_l' then
    insert into water_logs (kind, litres, note, recorded_by) values ('tank', (p->>'tank_l')::numeric, 'Opening balance', s.id);
  end if;
  for k, v in select * from jsonb_each(coalesce(p->'medicines', '{}')) loop
    select qty into v_cur from v_med_stock where medicine_id = k::bigint;
    if (v #>> '{}')::numeric <> v_cur then
      insert into med_moves (medicine_id, kind, qty, note, recorded_by) values (k::bigint, 'adjust', (v #>> '{}')::numeric - v_cur, 'Opening balance', s.id);
    end if;
  end loop;
  update settings set go_live = coalesce(go_live, biz_today()) where id = 1;
  return jsonb_build_object('ok', true);
end $function$;
revoke execute on function public.rpc_opening_balances(jsonb) from public, anon;
grant execute on function public.rpc_opening_balances(jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.dashboard(p_days integer DEFAULT 45)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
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
    -- feed with the production clerk (2 Dec 2026): what reached them from the store since feed eaten began
    -- (the quantity confirmed, or issued while not yet confirmed), less what the houses ate since
    'feed_pool', case when can_farm() or is_mgmt() then (select jsonb_build_object('from', st.feed_eaten_from,
        'received', coalesce((select sum(coalesce(ic.received, fm.kg)) from feed_moves fm
                                left join issue_confirms ic on ic.kind = 'feed' and ic.move_id = fm.id and ic.voided_at is null
                               where fm.kind = 'use' and fm.voided_at is null and fm.d >= st.feed_eaten_from), 0),
        'eaten', coalesce((select sum(e.kg) from feed_eaten e where e.voided_at is null and e.d >= st.feed_eaten_from), 0),
        'issued_today', coalesce((select sum(fm.kg) from feed_moves fm where fm.kind = 'use' and fm.voided_at is null and fm.d = t), 0),
        'waiting', coalesce((select sum(fm.kg) from feed_moves fm where fm.kind = 'use' and fm.need_confirm and fm.voided_at is null
                               and not exists (select 1 from issue_confirms ic where ic.kind = 'feed' and ic.move_id = fm.id and ic.voided_at is null)), 0))
      from settings st where st.id = 1 and st.feed_eaten_from is not null) end,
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
end $function$;
revoke execute on function public.dashboard(int) from public, anon;
grant execute on function public.dashboard(int) to authenticated, service_role;

-- the farm store has no egg counts: a change to an earlier record moves the next count
-- or opening balance after it, so what was counted then stays what was counted
create or replace function public._rebase_store(p_what text, p_item bigint, p_d date, p_at timestamptz, p_skip bigint, p_delta numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(p_delta, 0) = 0 then return; end if;
  if p_what = 'feed' then
    update feed_moves set kg = kg - p_delta where id = (select x.id from feed_moves x where x.kind = 'adjust' and x.voided_at is null
      and x.id is distinct from p_skip and (x.d > p_d or (x.d = p_d and x.recorded_at > p_at)) order by x.d, x.recorded_at, x.id limit 1);
  elsif p_what = 'med' then
    update med_moves set qty = qty - p_delta where id = (select x.id from med_moves x where x.medicine_id = p_item and x.kind = 'adjust' and x.voided_at is null
      and x.id is distinct from p_skip and (x.d > p_d or (x.d = p_d and x.recorded_at > p_at)) order by x.d, x.recorded_at, x.id limit 1);
  elsif p_what = 'raw' then
    update raw_moves set kg = kg - p_delta where id = (select x.id from raw_moves x where x.material_id = p_item and x.kind = 'count' and x.voided_at is null
      and x.id is distinct from p_skip and (x.d > p_d or (x.d = p_d and x.recorded_at > p_at)) order by x.d, x.recorded_at, x.id limit 1);
  end if;
end $$;
revoke execute on function public._rebase_store(text, bigint, date, timestamptz, bigint, numeric) from public, anon, authenticated;

create or replace function public.rpc_correct(p_kind text, p_id bigint, p_reason text, p_new jsonb, p_report bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s staff := _require(array['manager']::staff_role[]);
  t text := _record_table(p_kind);
  o jsonb; v_d date; v_at timestamptz; v_loc text; v_reason text := left(trim(coalesce(p_reason, '')), 300);
  v_remove boolean := coalesce((p_new->>'remove')::boolean, false);
  n jsonb := coalesce(p_new, '{}'::jsonb);
  v_new bigint; v_cid bigint; v_diff numeric; v_value numeric; v_cust text;
  -- the farm store (2 Dec 2026): kg or quantity before and after, and the sign of the record on the store's book
  q_old numeric := 0; q_new numeric := 0; v_sign int := 1; v_starting boolean := coalesce((p_new->>'starting')::boolean, false); r record;
  -- old and new egg quantities (normal, big, cracked, jumbo), and the received ones for a delivery
  o_n int := 0; o_b int := 0; o_c int := 0; o_j int := 0; e_n int := 0; e_c int := 0; e_j int := 0;
  r_n int := 0; r_c int := 0; r_j int := 0; or_n int := 0; or_b int := 0; or_c int := 0; or_j int := 0; dmg int := 0; v_short int; v_item text; v_qty int;
begin
  if t is null or p_kind not in ('sale','count','cash','collect','mort','water','eaten','brk','issue','xfer','money',
                                  'feed','med','supply','raw','mill','confirm','credit') then
    raise exception 'This kind of record cannot be corrected here';
  end if;
  if v_reason = '' then raise exception 'Give the reason for the correction'; end if;
  o := _record(p_kind, p_id);
  if o is null then raise exception 'Record not found'; end if;
  if o->>'voided_at' is not null then raise exception 'This record was already corrected'; end if;
  v_d := (o->>'d')::date; v_at := (o->>'recorded_at')::timestamptz;
  v_loc := _record_loc(p_kind, o);
  -- the farm manager corrects any record, any day (2 Dec 2026); a few belong to another record
  if p_kind = 'feed' and exists (select 1 from mill_batches b where b.feed_move_id = p_id) then
    raise exception 'This feed came from a milling. Correct the milling instead';
  end if;
  if p_kind = 'raw' and o->>'kind' = 'mill' then raise exception 'This is what a milling used. Correct the milling instead'; end if;
  if p_kind in ('mill', 'credit') and not v_remove then
    raise exception 'This record can only be removed. Remove it, then enter it again with the right figures';
  end if;
  if v_starting and p_kind <> 'count' then raise exception 'Only a stock count can set the starting stock'; end if;
  if p_kind = 'brk' and (o->>'transit')::boolean then raise exception 'Eggs lost on the way are corrected with the delivery'; end if;
  if p_kind = 'money' and o->>'kind' not in ('expense', 'move') then raise exception 'Only expenses and money moved can be corrected'; end if;
  if p_kind = 'sale' and exists (select 1 from credit_payments cp where cp.sale_id = p_id and cp.voided_at is null) then
    raise exception 'The customer has already paid against this credit sale, so it cannot be corrected here';
  end if;
  if p_report is not null and not exists (select 1 from mistake_reports where id = p_report and status = 'open') then
    raise exception 'That report is already answered';
  end if;
  if v_loc is not null and p_kind in ('sale','count','brk','issue','collect','xfer') then perform _lock('stock:' || v_loc); end if;
  if p_kind in ('feed', 'mill') then perform _lock('feed'); end if;

  -- 1. the wrong record is marked corrected, with whatever hangs on it
  execute format('update public.%I set voided_at = now(), voided_by = $1, void_reason = $2 where id = $3 and voided_at is null', t)
    using s.id, 'Corrected: ' || v_reason, p_id;
  if p_kind = 'xfer' then
    update breakages set voided_at = now(), voided_by = s.id, void_reason = 'Delivery corrected: ' || v_reason where transfer_id = p_id and voided_at is null;
  elsif p_kind = 'cash' then
    update money_moves set voided_at = now(), voided_by = s.id, void_reason = 'Cash count corrected: ' || v_reason where cash_count_id = p_id and voided_at is null;
  elsif p_kind in ('feed', 'med') then
    -- an issue's confirmation goes with it; the corrected issue is confirmed again
    update issue_confirms set voided_at = now(), voided_by = s.id, void_reason = 'Issue corrected: ' || v_reason
     where kind = p_kind and move_id = p_id and voided_at is null;
  elsif p_kind = 'mill' then
    -- a milling's materials used and the feed it made go with it
    update raw_moves set voided_at = now(), voided_by = s.id, void_reason = 'Milling corrected: ' || v_reason where batch_id = p_id and voided_at is null;
    update feed_moves set voided_at = now(), voided_by = s.id, void_reason = 'Milling corrected: ' || v_reason where id = (o->>'feed_move_id')::bigint and voided_at is null;
  end if;

  -- the old quantities
  if p_kind in ('sale', 'collect', 'issue') then
    o_n := (o->>'n')::int; o_b := coalesce((o->>'b')::int, 0); o_c := (o->>'c')::int; o_j := (o->>'j')::int;
  elsif p_kind = 'count' then
    o_n := (o->>'cnt_n')::int; o_b := coalesce((o->>'cnt_b')::int, 0); o_c := (o->>'cnt_c')::int; o_j := (o->>'cnt_j')::int;
  elsif p_kind = 'xfer' then
    o_n := (o->>'sent_n')::int; o_b := coalesce((o->>'sent_b')::int, 0); o_c := (o->>'sent_c')::int; o_j := (o->>'sent_j')::int;
    if o->>'status' = 'received' then
      or_n := (o->>'recv_n')::int; or_b := coalesce((o->>'recv_b')::int, 0); or_c := (o->>'recv_c')::int; or_j := (o->>'recv_j')::int;
    end if;
  end if;
  -- the new quantities (big eggs count as normal)
  if not v_remove and p_kind in ('sale', 'collect', 'issue', 'count', 'xfer') then
    if p_kind = 'xfer' then
      e_n := _int(n, 'sent_n', o_n + o_b); e_c := _int(n, 'sent_c', o_c); e_j := _int(n, 'sent_j', o_j);
    else
      e_n := _int(n, 'n'); e_c := _int(n, 'c'); e_j := _int(n, 'j');
    end if;
    if least(e_n, e_c, e_j) < 0 then raise exception 'Numbers cannot be negative'; end if;
    if p_kind <> 'count' and e_n + e_c + e_j = 0 and p_kind <> 'collect' then raise exception 'Enter the eggs, or choose Remove it'; end if;
  end if;

  -- 2. the right record, for the same day and place
  if not v_remove then
    case p_kind
    when 'sale' then
      v_value := _amt(n, 'cash') + _amt(n, 'till') + _amt(n, 'paybill') + _amt(n, 'credit');
      if least(_amt(n, 'cash'), _amt(n, 'till'), _amt(n, 'paybill'), _amt(n, 'credit')) < 0 then raise exception 'Amounts cannot be negative'; end if;
      if v_value <= 0 then raise exception 'Enter how the customer paid'; end if;
      v_cust := nullif(trim(coalesce(n->>'customer', o->>'customer', '')), '');
      if _amt(n, 'credit') > 0 and v_cust is null then raise exception 'Enter the name of the customer who will pay later'; end if;
      insert into sales (d, location_id, n, b, c, j, value, list_value, cash, till, paybill, credit, customer, recorded_by)
      values (v_d, v_loc, e_n, 0, e_c, e_j, v_value, _price4(e_n, 0, e_c, e_j), _amt(n, 'cash'), _amt(n, 'till'), _amt(n, 'paybill'),
              _amt(n, 'credit'), left(v_cust, 80), s.id) returning id into v_new;
    when 'count' then
      -- the book at the count stays what it was: new adjustment = old adjustment + what the count changed by.
      -- Starting stock (2 Dec 2026): the difference is stock from before the app, not a loss. It moves from the
      -- adjustment (the variance) to the starting stock; the stock book is the same either way.
      insert into stock_counts (d, location_id, kind, cnt_n, cnt_b, cnt_c, cnt_j, adj_n, adj_b, adj_c, adj_j,
                                base_n, base_b, base_c, base_j, base_note, recorded_by)
      select v_d, v_loc, o->>'kind', e_n, 0, e_c, e_j,
             case when v_starting then 0 else a_n end, case when v_starting then 0 else a_b end,
             case when v_starting then 0 else a_c end, case when v_starting then 0 else a_j end,
             bn + case when v_starting then a_n else 0 end, bb + case when v_starting then a_b else 0 end,
             bc + case when v_starting then a_c else 0 end, bj + case when v_starting then a_j else 0 end,
             case when v_starting then v_reason else o->>'base_note' end, s.id
        from (select (o->>'adj_n')::int + e_n - o_n a_n, (o->>'adj_b')::int - o_b a_b, (o->>'adj_c')::int + e_c - o_c a_c, (o->>'adj_j')::int + e_j - o_j a_j,
                     coalesce((o->>'base_n')::int, 0) bn, coalesce((o->>'base_b')::int, 0) bb, coalesce((o->>'base_c')::int, 0) bc, coalesce((o->>'base_j')::int, 0) bj) a
      returning id into v_new;
    when 'cash' then
      if _amt(n, 'counted', -1) < 0 then raise exception 'Enter the cash counted'; end if;
      v_diff := _amt(n, 'counted') - (o->>'expected')::numeric;
      insert into cash_counts (d, location_id, counted, expected, diff, recorded_by)
      values (v_d, v_loc, _amt(n, 'counted'), (o->>'expected')::numeric, v_diff, s.id) returning id into v_new;
      if v_diff <> 0 then
        insert into money_moves (d, kind, to_acc, amount, note, cash_count_id, recorded_by)
        values (v_d, 'variance', 'CASH:' || v_loc, v_diff, 'Cash count variance', v_new, s.id);
      end if;
    when 'collect' then
      dmg := _int(n, 'dmg');
      if dmg < 0 then raise exception 'Numbers cannot be negative'; end if;
      if e_n + e_c + e_j + dmg = 0 then raise exception 'Enter the eggs collected, or choose Remove it'; end if;
      insert into egg_collections (d, house_id, n, b, j, c, dmg, recorded_by)
      values (v_d, o->>'house_id', e_n, 0, e_j, e_c, dmg, s.id) returning id into v_new;
    when 'mort' then
      if _int(n, 'birds') <= 0 then raise exception 'Enter the number of birds'; end if;
      insert into mortality (d, house_id, birds, cause, recorded_by)
      values (v_d, o->>'house_id', _int(n, 'birds'), coalesce(nullif(trim(n->>'cause'), ''), o->>'cause', 'Unknown'), s.id) returning id into v_new;
    when 'water' then
      if _amt(n, 'litres', -1) < 0 or (o->>'kind' = 'intake' and _amt(n, 'litres') = 0) then raise exception 'Enter the litres'; end if;
      if o->>'kind' = 'tank' and _amt(n, 'litres') > (select tank_capacity_l from settings where id = 1) then raise exception 'That is more than the tank holds'; end if;
      insert into water_logs (d, kind, house_id, litres, note, recorded_by)
      values (v_d, o->>'kind', o->>'house_id', _amt(n, 'litres'), o->>'note', s.id) returning id into v_new;
    when 'eaten' then
      if _amt(n, 'kg', -1) <= 0 or _amt(n, 'kg') > 5000 then raise exception 'Enter the feed eaten in kg'; end if;
      insert into feed_eaten (d, house_id, kg, note, recorded_by)
      values (v_d, o->>'house_id', round(_amt(n, 'kg'), 1), o->>'note', s.id) returning id into v_new;
    when 'brk' then
      v_item := coalesce(nullif(n->>'item', ''), o->>'item'); v_qty := _int(n, 'qty');
      if v_item not in ('N', 'C', 'J') then raise exception 'Choose the kind of egg'; end if;
      if v_qty <= 0 then raise exception 'Enter the number of eggs, or choose Remove it'; end if;
      insert into breakages (d, location_id, item, qty, reason, recorded_by)
      values (v_d, v_loc, v_item, v_qty, coalesce(nullif(trim(n->>'reason'), ''), o->>'reason'), s.id) returning id into v_new;
    when 'issue' then
      insert into stock_adj (d, location_id, kind, n, b, c, j, party, note, recorded_by)
      values (v_d, v_loc, o->>'kind', e_n, 0, e_c, e_j, coalesce(nullif(trim(n->>'party'), ''), o->>'party'), o->>'note', s.id) returning id into v_new;
    when 'xfer' then
      insert into transfers (d, from_loc, to_loc, sent_n, sent_b, sent_c, sent_j, note, recorded_by)
      values (v_d, o->>'from_loc', o->>'to_loc', e_n, 0, e_c, e_j, o->>'note', s.id) returning id into v_new;
      if o->>'status' = 'received' then
        r_n := _int(n, 'recv_n', or_n + or_b); r_c := _int(n, 'recv_c', or_c); r_j := _int(n, 'recv_j', or_j);
        dmg := _int(n, 'recv_dmg', coalesce((o->>'recv_dmg')::int, 0));
        if least(r_n, r_c, r_j, dmg) < 0 then raise exception 'Numbers cannot be negative'; end if;
        if r_n > e_n or r_c > e_c or r_j > e_j then raise exception 'More cannot arrive than was sent'; end if;
        v_short := (e_n + e_c + e_j) - (r_n + r_c + r_j);
        if dmg > v_short then raise exception 'Damaged eggs are more than the eggs that did not arrive in good condition'; end if;
        update transfers set status = 'received', received_at = (o->>'received_at')::timestamptz, received_d = (o->>'received_d')::date,
                             received_by = s.id, recv_n = r_n, recv_b = 0, recv_c = r_c, recv_j = r_j, recv_dmg = dmg where id = v_new;
        insert into breakages (d, location_id, item, qty, reason, transit, transfer_id, recorded_by)
        select (o->>'received_d')::date, o->>'to_loc', i.item, i.q,
               case when dmg = 0 then 'Missing on arrival' when dmg = v_short then 'Damaged on arrival' else 'Damaged or missing on arrival' end,
               true, v_new, s.id
          from (values ('N', e_n - r_n), ('C', e_c - r_c), ('J', e_j - r_j)) as i(item, q) where i.q > 0;
      end if;
    when 'money' then
      if _amt(n, 'amount', -1) <= 0 then raise exception 'Enter the amount'; end if;
      if o->>'kind' = 'expense' then
        insert into money_moves (d, kind, from_acc, amount, category, note, recorded_by)
        values (v_d, 'expense', o->>'from_acc', _amt(n, 'amount'), coalesce(nullif(trim(n->>'category'), ''), o->>'category'),
                coalesce(nullif(trim(n->>'note'), ''), o->>'note'), s.id) returning id into v_new;
      else
        if _amt(n, 'fee', 0) < 0 then raise exception 'Charges cannot be negative'; end if;
        insert into money_moves (d, kind, from_acc, to_acc, amount, fee, ref, note, recorded_by)
        values (v_d, 'move', o->>'from_acc', o->>'to_acc', _amt(n, 'amount'), _amt(n, 'fee', coalesce((o->>'fee')::numeric, 0)),
                coalesce(nullif(trim(n->>'ref'), ''), o->>'ref'), o->>'note', s.id) returning id into v_new;
      end if;
    when 'feed' then
      q_old := (o->>'kg')::numeric;
      if o->>'kind' = 'adjust' then
        q_new := case when n->>'kg' ~ '^-?\d{1,7}(\.\d{1,2})?$' then (n->>'kg')::numeric end;
        if coalesce(q_new, 0) = 0 then raise exception 'Enter the kg, or choose Remove it'; end if;
      else
        q_new := _amt(n, 'kg');
        if q_new <= 0 then raise exception 'Enter the kg, or choose Remove it'; end if;
      end if;
      insert into feed_moves (d, kind, kg, bags, cost, house, house_id, note, money_move_id, need_confirm, recorded_by)
      values (v_d, o->>'kind', q_new, case when q_new = q_old then (o->>'bags')::numeric end, (o->>'cost')::numeric, o->>'house', o->>'house_id',
              coalesce(nullif(trim(n->>'note'), ''), o->>'note'), (o->>'money_move_id')::bigint, coalesce((o->>'need_confirm')::boolean, false), s.id)
      returning id into v_new;
    when 'med' then
      q_old := (o->>'qty')::numeric;
      if o->>'kind' = 'adjust' then
        q_new := case when n->>'qty' ~ '^-?\d{1,7}(\.\d{1,2})?$' then (n->>'qty')::numeric end;
        if coalesce(q_new, 0) = 0 then raise exception 'Enter the quantity, or choose Remove it'; end if;
      else
        q_new := _amt(n, 'qty');
        if q_new <= 0 then raise exception 'Enter the quantity, or choose Remove it'; end if;
      end if;
      insert into med_moves (d, medicine_id, kind, qty, house, house_id, note, need_confirm, recorded_by)
      values (v_d, (o->>'medicine_id')::bigint, o->>'kind', q_new, o->>'house', o->>'house_id', coalesce(nullif(trim(n->>'note'), ''), o->>'note'),
              coalesce((o->>'need_confirm')::boolean, false), s.id) returning id into v_new;
    when 'supply' then
      q_new := _amt(n, 'qty');
      if q_new <= 0 then raise exception 'Enter the quantity, or choose Remove it'; end if;
      insert into supply_moves (d, supply_id, kind, qty, purpose, note, recorded_by)
      values (v_d, (o->>'supply_id')::bigint, o->>'kind', q_new, coalesce(nullif(trim(n->>'purpose'), ''), o->>'purpose'),
              coalesce(nullif(trim(n->>'note'), ''), o->>'note'), s.id) returning id into v_new;
    when 'raw' then
      q_old := (o->>'kg')::numeric;
      if o->>'kind' = 'count' then
        -- a count: the manager enters what was really counted; the difference from the book moves with it
        if _amt(n, 'counted', -1) < 0 then raise exception 'Enter the kg counted'; end if;
        q_new := q_old + _amt(n, 'counted') - coalesce((o->>'counted')::numeric, 0);
        insert into raw_moves (d, material_id, kind, kg, counted, note, recorded_by)
        values (v_d, (o->>'material_id')::bigint, 'count', q_new, _amt(n, 'counted'), o->>'note', s.id) returning id into v_new;
      else
        q_new := _amt(n, 'kg');
        if q_new <= 0 then raise exception 'Enter the kg, or choose Remove it'; end if;
        insert into raw_moves (d, material_id, kind, kg, note, recorded_by)
        values (v_d, (o->>'material_id')::bigint, o->>'kind', q_new, coalesce(nullif(trim(n->>'note'), ''), o->>'note'), s.id) returning id into v_new;
      end if;
    when 'confirm' then
      q_new := _amt(n, 'received', -1);
      if q_new < 0 then raise exception 'Enter what arrived'; end if;
      if q_new > (o->>'issued')::numeric then raise exception 'More cannot arrive than was issued'; end if;
      insert into issue_confirms (d, kind, move_id, issued, received, note, recorded_by)
      values (v_d, o->>'kind', (o->>'move_id')::bigint, (o->>'issued')::numeric, q_new, o->>'note', s.id) returning id into v_new;
    else null;
    end case;
  end if;

  -- 3. counts after the record stay true: the change in eggs moves the next count's adjustment
  case p_kind
    when 'sale' then perform _rebase_at(v_loc, v_d, v_at, false, null, o_n - e_n, o_b, o_c - e_c, o_j - e_j);
    when 'collect' then perform _rebase_at('FARM', v_d, v_at, false, null, e_n - o_n, -o_b, e_c - o_c, e_j - o_j);
    when 'issue' then
      if o->>'kind' = 'out' then perform _rebase_at(v_loc, v_d, v_at, false, null, o_n - e_n, o_b, o_c - e_c, o_j - e_j);
      else perform _rebase_at(v_loc, v_d, v_at, false, null, e_n - o_n, -o_b, e_c - o_c, e_j - o_j); end if;
    when 'count' then
      if v_remove then
        -- the count and any starting stock set at it go; the next count takes both
        perform _rebase_at(v_loc, v_d, v_at, o->>'kind' = 'close', array[p_id],
          -(o->>'adj_n')::int - coalesce((o->>'base_n')::int, 0), -(o->>'adj_b')::int - coalesce((o->>'base_b')::int, 0),
          -(o->>'adj_c')::int - coalesce((o->>'base_c')::int, 0), -(o->>'adj_j')::int - coalesce((o->>'base_j')::int, 0));
      else
        perform _rebase_at(v_loc, v_d, v_at, o->>'kind' = 'close', array[p_id, v_new], e_n - o_n, -o_b, e_c - o_c, e_j - o_j);
      end if;
    when 'brk' then
      v_qty := case when v_remove then 0 else v_qty end;
      perform _rebase_at(v_loc, v_d, v_at, false, null,
        (case when o->>'item' = 'N' then (o->>'qty')::int else 0 end) - (case when v_item = 'N' then v_qty else 0 end), 0,
        (case when o->>'item' = 'C' then (o->>'qty')::int else 0 end) - (case when v_item = 'C' then v_qty else 0 end),
        (case when o->>'item' = 'J' then (o->>'qty')::int else 0 end) - (case when v_item = 'J' then v_qty else 0 end));
    when 'xfer' then
      perform _rebase_at(o->>'from_loc', v_d, v_at, false, null, o_n - e_n, o_b, o_c - e_c, o_j - e_j);
      if o->>'status' = 'received' then
        perform _rebase_at(o->>'to_loc', (o->>'received_d')::date, (o->>'received_at')::timestamptz, false, null,
                           r_n - or_n, -or_b, r_c - or_c, r_j - or_j);
      end if;
    -- the farm store: the next count or opening balance after the record keeps what was counted
    when 'feed' then
      v_sign := case when o->>'kind' = 'use' then -1 else 1 end;
      perform _rebase_store('feed', null, v_d, v_at, v_new, v_sign * ((case when v_remove then 0 else q_new end) - q_old));
    when 'med' then
      v_sign := case when o->>'kind' = 'use' then -1 else 1 end;
      perform _rebase_store('med', (o->>'medicine_id')::bigint, v_d, v_at, v_new, v_sign * ((case when v_remove then 0 else q_new end) - q_old));
    when 'raw' then
      perform _rebase_store('raw', (o->>'material_id')::bigint, v_d, v_at, v_new,
        case when v_remove then -q_old else q_new - q_old end);
    when 'mill' then
      for r in select material_id, kg from raw_moves where batch_id = p_id and voided_by = s.id and void_reason = 'Milling corrected: ' || v_reason loop
        perform _rebase_store('raw', r.material_id, v_d, v_at, null, r.kg);
      end loop;
      perform _rebase_store('feed', null, v_d, v_at, null, -(select kg from feed_moves where id = (o->>'feed_move_id')::bigint));
    else null;
  end case;

  insert into corrections (kind, record_id, new_id, d, location_id, reason, removed, old, new, corrected_by, report_id)
  values (p_kind, p_id, v_new, v_d, v_loc, v_reason, v_remove, o, case when v_new is not null then _record(p_kind, v_new) end, s.id, p_report)
  returning id into v_cid;
  if p_report is not null then
    update mistake_reports set status = 'corrected', handled_by = s.id, handled_at = now(), answer = v_reason where id = p_report;
  end if;
  return jsonb_build_object('id', v_cid, 'new_id', v_new, 'removed', v_remove, 'd', v_d);
end $$;
revoke execute on function public.rpc_correct(text, bigint, text, jsonb, bigint) from public, anon;
grant execute on function public.rpc_correct(text, bigint, text, jsonb, bigint) to authenticated;

-- every change the farm manager made, newest first (owner and farm manager)
create or replace function public.rpc_manager_changes(p_days int default 30)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform _require(array['owner','manager']::staff_role[]);
  return coalesce((select jsonb_agg(x order by (x->>'at') desc) from (
    select jsonb_build_object('id', c.id, 'at', c.at, 'kind', c.kind, 'record_id', c.record_id, 'new_id', c.new_id,
             'd', c.d, 'location_id', c.location_id, 'reason', c.reason, 'removed', c.removed, 'old', c.old, 'new', c.new,
             'by', s.display_name, 'entered_by', e.display_name, 'reported_by', rp.display_name) x
      from corrections c join staff s on s.id = c.corrected_by
      left join staff e on e.id::text = c.old->>'recorded_by'
      left join mistake_reports m on m.id = c.report_id left join staff rp on rp.id = m.staff_id
     where c.at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 400)))
     order by c.at desc limit 300) q), '[]'::jsonb);
end $$;
revoke execute on function public.rpc_manager_changes(int) from public, anon;
grant execute on function public.rpc_manager_changes(int) to authenticated;

-- rpc_corrections (the workbook's Corrections tab) by the day of the record: any day now, not only the last 62
create or replace function public.rpc_corrections(p_from date default null, p_to date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform _require(array['owner','manager']::staff_role[]);
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'at', c.at, 'kind', c.kind, 'record_id', c.record_id, 'new_id', c.new_id,
           'd', c.d, 'location_id', c.location_id, 'reason', c.reason, 'removed', c.removed, 'old', c.old, 'new', c.new,
           'by', s.display_name, 'entered_by', e.display_name, 'reported_by', rp.display_name) order by c.d, c.at)
      from corrections c join staff s on s.id = c.corrected_by
      left join staff e on e.id::text = c.old->>'recorded_by'
      left join mistake_reports m on m.id = c.report_id left join staff rp on rp.id = m.staff_id
     where c.d >= coalesce(p_from, biz_today() - 62) and c.d <= coalesce(p_to, biz_today())), '[]'::jsonb);
end $$;
revoke execute on function public.rpc_corrections(date, date) from public, anon;
grant execute on function public.rpc_corrections(date, date) to authenticated;
