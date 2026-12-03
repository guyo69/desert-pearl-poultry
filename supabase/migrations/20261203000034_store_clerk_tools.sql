-- 3 Dec 2026: the inventory clerk's and the production clerk's own tools, and the
-- farm manager working in their screens (asked for by the client).
--   * Bags of any size: feed received, issued and counted are entered as lines of
--     bags with the kg in each bag, plus any loose kg (_bag_lines). feed_moves.lines
--     keeps the lines as entered.
--   * Feed store count (rpc_store 'feed_count', inventory clerk and farm manager,
--     whenever they count): what is in the store. The difference from the book is a
--     feed adjustment (feed_moves kind 'adjust', counted = the kg counted). The owner
--     and farm manager are told when it differs.
--   * Raw material count on one form (rpc_raw_count): every material counted at once.
--   * Medicine to the production clerk: rpc_store 'med_issue' with no house issues to
--     the production clerk, who confirms what arrived. clerk_meds keeps what the
--     production clerk gave each house ('give') and his counts ('count'). His
--     medicine is what reached him from the store less what he gave, plus count
--     differences. rpc_clerk_med(action, p, date).
--   * Water meters: each house has its own meter. water_readings keeps each reading in
--     litres; the litres drunk since the reading before are a water intake
--     (water_logs.reading_id), so every report, the tank and the days complete keep
--     working. The first reading of a meter (or of a new meter) starts it.
--     rpc_water_meter(house, reading, new_meter, note, date). _meter_relink keeps the
--     intakes equal to the differences when a reading is entered for an earlier day
--     or corrected.
--   * Deaths with several causes in one entry: rpc_deaths(house, rows, date).
--   * Sending eggs on an earlier day (farm manager): rpc_send_eggs(from, items, note,
--     date). Several destinations in one entry already go through rpc_dispatch_many.
--   * Corrections: meter readings ('meter') and the production clerk's medicine
--     ('cmed'); a feed store count is corrected by what was counted.
-- Changed (said to the client first): rpc_store, dashboard, activity, rpc_correct,
-- _rebase_store, _record_table, _queueable. No existing data changes.

-- ---------------------------------------------------------------- feed in bags of any size, and feed counts
alter table public.feed_moves add column if not exists counted numeric check (counted is null or counted >= 0);
alter table public.feed_moves add column if not exists lines jsonb check (lines is null or jsonb_typeof(lines) = 'array');
comment on column public.feed_moves.counted is 'Kg counted in the store, for an adjustment made by a store count (3 Dec 2026).';
comment on column public.feed_moves.lines is 'The bags as entered: [{bags, kg_per_bag}] and {loose_kg} (3 Dec 2026).';

-- Lines of bags with the kg in each bag, plus loose kg: the total kg, the bags and the lines as kept.
create or replace function public._bag_lines(p jsonb, out o_kg numeric, out o_bags numeric, out o_lines jsonb)
language plpgsql immutable set search_path = public as $$
declare it jsonb; b numeric; k numeric; i int := 0; v_loose numeric;
begin
  o_kg := 0; o_bags := 0; o_lines := '[]'::jsonb;
  if jsonb_typeof(p->'lines') is distinct from 'array' then raise exception 'Enter the bags'; end if;
  if jsonb_array_length(p->'lines') > 12 then raise exception 'Too many lines in one entry'; end if;
  for it in select * from jsonb_array_elements(p->'lines') loop
    i := i + 1;
    b := case when it->>'bags' ~ '^\d{1,5}(\.\d{1,2})?$' then (it->>'bags')::numeric end;
    k := case when it->>'kg_per_bag' ~ '^\d{1,3}(\.\d{1,2})?$' then (it->>'kg_per_bag')::numeric end;
    if coalesce(b, 0) <= 0 then raise exception 'Enter the number of bags on line %', i; end if;
    if coalesce(k, 0) <= 0 or k > 200 then raise exception 'Enter the kg in each bag on line % (up to 200 kg)', i; end if;
    o_kg := o_kg + b * k; o_bags := o_bags + b;
    o_lines := o_lines || jsonb_build_array(jsonb_build_object('bags', b, 'kg_per_bag', k));
  end loop;
  v_loose := case when coalesce(p->>'loose_kg', '') = '' then 0
                  when p->>'loose_kg' ~ '^\d{1,6}(\.\d{1,2})?$' then (p->>'loose_kg')::numeric end;
  if v_loose is null then raise exception 'Enter the loose kg as a number'; end if;
  if v_loose > 0 then o_kg := o_kg + v_loose; o_lines := o_lines || jsonb_build_array(jsonb_build_object('loose_kg', v_loose)); end if;
end $$;
revoke execute on function public._bag_lines(jsonb) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.rpc_store(p_action text, p jsonb, p_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s staff; v_d date; st settings; h houses; m medicines; x supplies; c record; v_qty numeric; v_stock numeric; v_id bigint;
        v_note text := nullif(trim(coalesce(p->>'note', '')), ''); v_new boolean := false; bl record;
begin
  s := _require(array['manager','store']::staff_role[]);
  v_d := _day(s, p_date);
  select * into st from settings where id = 1;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save'; end if;
  if length(coalesce(v_note, '')) > 200 then raise exception 'The note is too long'; end if;
  -- medicine goes to the production clerk (3 Dec 2026); an older entry that names a house still issues to it
  if p_action = 'med_issue' and nullif(p->>'house', '') is not null then
    select * into h from houses where id = p->>'house' and active;
    if h.id is null then raise exception 'Choose the house'; end if;
  end if;
  case p_action
  when 'feed_in' then
    -- bags of each size (3 Dec 2026): lines of bags with the kg in each; older entries give bags and one bag size
    if p ? 'lines' then
      select * into bl from _bag_lines(p);
      v_qty := bl.o_kg;
    else
      v_qty := coalesce((p->>'bags')::numeric, 0) * coalesce((p->>'kg_per_bag')::numeric, st.bag_kg);
      select null::numeric o_kg, (p->>'bags')::numeric o_bags, null::jsonb o_lines into bl;
    end if;
    if v_qty <= 0 then raise exception 'Enter the bags received'; end if;
    perform _lock('feed');
    insert into feed_moves (d, kind, kg, bags, lines, note, recorded_by)
    values (v_d, 'in', v_qty, bl.o_bags, bl.o_lines, coalesce(v_note, 'Received into the store'), s.id) returning id into v_id;
    return jsonb_build_object('id', v_id, 'stock', _feed_stock());
  when 'feed_issue' then
    if p ? 'lines' then
      select * into bl from _bag_lines(p);
      v_qty := bl.o_kg;
    else
      v_qty := (p->>'kg')::numeric;
      select null::numeric o_kg, null::numeric o_bags, null::jsonb o_lines into bl;
    end if;
    if coalesce(v_qty, 0) <= 0 then raise exception 'Enter the feed issued'; end if;
    perform _lock('feed');
    v_stock := _feed_stock();
    -- to the production clerk, who feeds the houses (2 Dec 2026): no house
    insert into feed_moves (d, kind, kg, bags, lines, house, house_id, note, need_confirm, recorded_by)
    values (v_d, 'use', v_qty, bl.o_bags, bl.o_lines, 'Production clerk', null, coalesce(v_note, 'Issued from the store'), true, s.id) returning id into v_id;
    if v_stock - v_qty < 0 then
      perform _notify('red', 'Feed store book is below zero',
        format('%s kg was issued to the production clerk but the store book shows %s kg. Record feed deliveries so the book is right.', round(v_qty), round(v_stock)),
        array['owner','manager','store']::staff_role[], 'FARM', 'feed');
    end if;
    return jsonb_build_object('id', v_id, 'stock', v_stock - v_qty);
  when 'feed_count' then
    -- what is in the feed store, whenever it is counted (3 Dec 2026); the difference from the book is an adjustment
    select * into bl from _bag_lines(p);
    v_qty := bl.o_kg;
    perform _lock('feed');
    v_stock := _feed_stock();
    insert into feed_moves (d, kind, kg, bags, lines, counted, note, recorded_by)
    values (v_d, 'adjust', v_qty - v_stock, bl.o_bags, bl.o_lines, v_qty, coalesce(v_note, 'Store count'), s.id) returning id into v_id;
    if abs(v_qty - v_stock) >= 1 then
      perform _notify('amber', format('Feed store count is %s kg %s than the book', to_char(round(abs(v_qty - v_stock)), 'FM999,999,990'),
                                      case when v_qty < v_stock then 'less' else 'more' end),
        format('%s counted %s kg on %s; the book showed %s kg.%s', s.display_name, to_char(round(v_qty), 'FM999,999,990'), to_char(v_d, 'FMDD Mon'),
               to_char(round(v_stock), 'FM999,999,990'), coalesce(' Note: ' || v_note, '')),
        array['owner','manager']::staff_role[], 'FARM', 'feed');
    end if;
    return jsonb_build_object('id', v_id, 'counted', v_qty, 'difference', v_qty - v_stock);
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
    values (v_d, m.id, 'use', v_qty, coalesce(h.name, 'Production clerk'), h.id, v_note, true, s.id) returning id into v_id;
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

-- ---------------------------------------------------------------- the raw material store counted on one form
create or replace function public.rpc_raw_count(p_rows jsonb, p_note text default null, p_date date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s staff; v_d date; it jsonb; m raw_materials; v_kg numeric; v_book numeric; v_seen bigint[] := '{}'; v_out jsonb := '[]'::jsonb;
        v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  s := _require(array['manager','store']::staff_role[]);
  v_d := _day(s, p_date);
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'Enter what you counted'; end if;
  if jsonb_array_length(p_rows) > 60 then raise exception 'Too many lines in one entry'; end if;
  if length(coalesce(v_note, '')) > 200 then raise exception 'The note is too long'; end if;
  perform _lock('mill');
  for it in select * from jsonb_array_elements(p_rows) loop
    select * into m from raw_materials where id = case when it->>'material' ~ '^\d{1,12}$' then (it->>'material')::bigint end;
    if m.id is null then raise exception 'Unknown raw material'; end if;
    if m.id = any (v_seen) then raise exception '% is counted twice', m.name; end if;
    v_seen := v_seen || m.id;
    v_kg := case when it->>'counted_kg' ~ '^\d{1,7}(\.\d{1,2})?$' then (it->>'counted_kg')::numeric end;
    if v_kg is null then raise exception 'Enter what you counted of %', m.name; end if;
    select kg into v_book from v_raw_stock where material_id = m.id;
    v_book := coalesce(v_book, 0);
    insert into raw_moves (d, material_id, kind, kg, counted, note, recorded_by) values (v_d, m.id, 'count', v_kg - v_book, v_kg, v_note, s.id);
    v_out := v_out || jsonb_build_array(jsonb_build_object('material', m.id, 'name', m.name, 'counted', v_kg, 'difference', v_kg - v_book));
  end loop;
  return jsonb_build_object('rows', v_out, 'differ', (select count(*) from jsonb_array_elements(v_out) x where abs((x->>'difference')::numeric) >= 0.5));
end $$;
revoke execute on function public.rpc_raw_count(jsonb, text, date) from public, anon;
grant execute on function public.rpc_raw_count(jsonb, text, date) to authenticated;

-- ---------------------------------------------------------------- medicine with the production clerk
create table if not exists public.clerk_meds (
  id bigint generated always as identity primary key,
  d date not null default biz_today(),
  recorded_at timestamptz not null default now(),
  recorded_by uuid references public.staff(id),
  voided_at timestamptz,
  voided_by uuid references public.staff(id),
  void_reason text,
  medicine_id bigint not null references public.medicines(id),
  kind text not null check (kind in ('give', 'count')),
  house_id text references public.houses(id),
  qty numeric not null,                  -- give: what was given; count: the difference from the book
  counted numeric check (counted is null or counted >= 0),
  purpose text check (length(purpose) <= 80),
  note text check (length(note) <= 200),
  check (kind = 'count' or (qty > 0 and house_id is not null)),
  check (kind = 'give' or counted is not null)
);
create index if not exists clerk_meds_med on public.clerk_meds (medicine_id, d) where voided_at is null;
create index if not exists clerk_meds_recorded_at on public.clerk_meds (recorded_at);
comment on table public.clerk_meds is 'Medicine the production clerk gave each house, and his counts of what he has (3 Dec 2026).';
alter table public.clerk_meds enable row level security;
revoke all on public.clerk_meds from public, anon, authenticated;
grant select on public.clerk_meds to authenticated;
grant all on public.clerk_meds to service_role;
drop policy if exists read_farm on public.clerk_meds;
create policy read_farm on public.clerk_meds for select to authenticated using ((select can_farm()));
drop trigger if exists zz_bump on public.clerk_meds;
create trigger zz_bump after insert or update or delete on public.clerk_meds for each statement execute function public._bump();
drop trigger if exists owner_view_only on public.clerk_meds;
create trigger owner_view_only before insert or update or delete on public.clerk_meds for each row execute function public._owner_view_only();

-- What the production clerk has of a medicine: what reached him from the store (the quantity
-- confirmed, or issued while not yet confirmed), less what he gave the houses, plus count differences.
create or replace function public._clerk_med_stock(p_medicine bigint)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce((select sum(coalesce(ic.received, x.qty)) from med_moves x
                     left join issue_confirms ic on ic.kind = 'med' and ic.move_id = x.id and ic.voided_at is null
                    where x.medicine_id = p_medicine and x.kind = 'use' and x.need_confirm and x.house_id is null and x.voided_at is null), 0)
       - coalesce((select sum(c.qty) from clerk_meds c where c.medicine_id = p_medicine and c.kind = 'give' and c.voided_at is null), 0)
       + coalesce((select sum(c.qty) from clerk_meds c where c.medicine_id = p_medicine and c.kind = 'count' and c.voided_at is null), 0)
$$;
revoke execute on function public._clerk_med_stock(bigint) from public, anon, authenticated;

create or replace function public.rpc_clerk_med(p_action text, p jsonb, p_date date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s staff; v_d date; m medicines; h houses; it jsonb; v_qty numeric; v_have numeric; v_id bigint;
        v_seen bigint[] := '{}'; v_out jsonb := '[]'::jsonb; v_differ text[] := '{}';
        v_note text := nullif(trim(coalesce(p->>'note', '')), '');
begin
  s := _require(array['manager','clerk']::staff_role[]);
  v_d := _day(s, p_date);
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Nothing to save'; end if;
  if length(coalesce(v_note, '')) > 200 then raise exception 'The note is too long'; end if;
  case p_action
  when 'give' then
    select * into m from medicines where id = case when p->>'medicine' ~ '^\d{1,12}$' then (p->>'medicine')::bigint end;
    if m.id is null then raise exception 'Choose the medicine'; end if;
    select * into h from houses where id = p->>'house' and active;
    if h.id is null then raise exception 'Choose the house'; end if;
    v_qty := case when p->>'qty' ~ '^\d{1,7}(\.\d{1,3})?$' then (p->>'qty')::numeric end;
    if coalesce(v_qty, 0) <= 0 then raise exception 'Enter the quantity given'; end if;
    perform _lock('cmed:' || m.id);
    v_have := _clerk_med_stock(m.id);
    insert into clerk_meds (d, medicine_id, kind, house_id, qty, purpose, note, recorded_by)
    values (v_d, m.id, 'give', h.id, v_qty, left(nullif(trim(coalesce(p->>'purpose', '')), ''), 80), v_note, s.id) returning id into v_id;
    if v_qty > v_have then
      perform _notify('amber', format('More %s given than the production clerk had', m.name),
        format('%s %s given to %s; %s %s was on record with the production clerk. Check the store''s issues and what was confirmed.',
               v_qty, m.unit, h.name, greatest(v_have, 0), m.unit),
        array['owner','manager']::staff_role[], 'FARM', 'medicine');
    end if;
    return jsonb_build_object('id', v_id, 'name', m.name, 'unit', m.unit, 'left', v_have - v_qty);
  when 'count' then
    if jsonb_typeof(p->'rows') is distinct from 'array' or jsonb_array_length(p->'rows') = 0 then raise exception 'Enter what you counted'; end if;
    if jsonb_array_length(p->'rows') > 100 then raise exception 'Too many lines in one entry'; end if;
    for it in select * from jsonb_array_elements(p->'rows') loop
      select * into m from medicines where id = case when it->>'medicine' ~ '^\d{1,12}$' then (it->>'medicine')::bigint end;
      if m.id is null then raise exception 'Unknown medicine'; end if;
      if m.id = any (v_seen) then raise exception '% is counted twice', m.name; end if;
      v_seen := v_seen || m.id;
      v_qty := case when it->>'counted' ~ '^\d{1,7}(\.\d{1,3})?$' then (it->>'counted')::numeric end;
      if v_qty is null then raise exception 'Enter what you counted of %', m.name; end if;
      perform _lock('cmed:' || m.id);
      v_have := _clerk_med_stock(m.id);
      insert into clerk_meds (d, medicine_id, kind, qty, counted, note, recorded_by)
      values (v_d, m.id, 'count', v_qty - v_have, v_qty, v_note, s.id);
      v_out := v_out || jsonb_build_array(jsonb_build_object('medicine', m.id, 'name', m.name, 'unit', m.unit, 'counted', v_qty, 'difference', v_qty - v_have));
      if v_qty <> v_have then v_differ := v_differ || format('%s %s%s %s', m.name, case when v_qty > v_have then '+' else '' end, v_qty - v_have, m.unit); end if;
    end loop;
    if cardinality(v_differ) > 0 then
      perform _notify('amber', 'The production clerk''s medicine count differs',
        format('%s counted on %s: %s.%s', s.display_name, to_char(v_d, 'DD Mon'), array_to_string(v_differ, ', '), coalesce(' Note: ' || v_note, '')),
        array['owner','manager']::staff_role[], 'FARM', 'medicine');
    end if;
    return jsonb_build_object('rows', v_out, 'differ', cardinality(v_differ));
  else
    raise exception 'Unknown medicine record';
  end case;
end $$;
revoke execute on function public.rpc_clerk_med(text, jsonb, date) from public, anon;
grant execute on function public.rpc_clerk_med(text, jsonb, date) to authenticated;

-- ---------------------------------------------------------------- water meters
create table if not exists public.water_readings (
  id bigint generated always as identity primary key,
  d date not null default biz_today(),
  recorded_at timestamptz not null default now(),
  recorded_by uuid references public.staff(id),
  voided_at timestamptz,
  voided_by uuid references public.staff(id),
  void_reason text,
  house_id text not null references public.houses(id),
  reading numeric not null check (reading >= 0 and reading < 10000000000),
  new_meter boolean not null default false,   -- a new or reset meter: the reading starts it again
  note text check (length(note) <= 200)
);
create index if not exists water_readings_house on public.water_readings (house_id, d, recorded_at) where voided_at is null;
create index if not exists water_readings_recorded_at on public.water_readings (recorded_at);
comment on table public.water_readings is 'Each house''s water meter, read in litres (3 Dec 2026). The litres since the reading before are a water intake (water_logs.reading_id).';
alter table public.water_readings enable row level security;
revoke all on public.water_readings from public, anon, authenticated;
grant select on public.water_readings to authenticated;
grant all on public.water_readings to service_role;
drop policy if exists read_farm on public.water_readings;
create policy read_farm on public.water_readings for select to authenticated using ((select can_farm()));
drop trigger if exists zz_bump on public.water_readings;
create trigger zz_bump after insert or update or delete on public.water_readings for each statement execute function public._bump();
drop trigger if exists owner_view_only on public.water_readings;
create trigger owner_view_only before insert or update or delete on public.water_readings for each row execute function public._owner_view_only();

alter table public.water_logs add column if not exists reading_id bigint references public.water_readings(id);
create index if not exists water_logs_reading on public.water_logs (reading_id) where reading_id is not null;
comment on column public.water_logs.reading_id is 'The meter reading this intake was worked out from (3 Dec 2026).';

-- The intakes of a house's meter follow its readings: each reading's intake is the litres since
-- the reading before (none for the first reading or a new meter). An intake that no longer matches
-- is marked corrected and the right one saved; nothing is edited or deleted.
create or replace function public._meter_relink(p_house text, p_by uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare r record; v_prev numeric; v_want numeric; w water_logs; v_keep boolean;
begin
  update water_logs x set voided_at = now(), voided_by = p_by, void_reason = p_reason
   where x.reading_id is not null and x.voided_at is null and x.house_id = p_house
     and exists (select 1 from water_readings y where y.id = x.reading_id and y.voided_at is not null);
  v_prev := null;
  for r in select * from water_readings where house_id = p_house and voided_at is null order by d, recorded_at, id loop
    v_want := case when r.new_meter or v_prev is null then null else greatest(r.reading - v_prev, 0) end;
    w := null;
    select * into w from water_logs where reading_id = r.id and voided_at is null order by id desc limit 1;
    v_keep := w.id is not null and v_want is not null and w.litres = v_want and w.d = r.d;
    if w.id is not null and not v_keep then
      update water_logs set voided_at = now(), voided_by = p_by, void_reason = p_reason where reading_id = r.id and voided_at is null;
    end if;
    if v_want is not null and not v_keep then
      insert into water_logs (d, kind, house_id, litres, note, recorded_by, reading_id)
      values (r.d, 'intake', p_house, v_want, 'From the meter', p_by, r.id);
    end if;
    v_prev := r.reading;
  end loop;
end $$;
revoke execute on function public._meter_relink(text, uuid, text) from public, anon, authenticated;

create or replace function public.rpc_water_meter(p_house text, p_reading numeric, p_new_meter boolean default false, p_note text default null, p_date date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s staff; v_d date; h houses; v_prev water_readings; v_next water_readings; v_id bigint; v_l numeric;
begin
  s := _require(array['manager','clerk']::staff_role[]);
  v_d := _day(s, p_date);
  select * into h from houses where id = p_house and active;
  if h.id is null then raise exception 'Choose the house'; end if;
  if p_reading is null or p_reading < 0 or p_reading >= 10000000000 then raise exception 'Enter the meter reading in litres'; end if;
  if length(coalesce(p_note, '')) > 200 then raise exception 'The note is too long'; end if;
  perform _lock('water');
  -- a reading for an earlier day stands at the end of that day
  select * into v_prev from water_readings x where x.house_id = h.id and x.voided_at is null and x.d <= v_d
   order by x.d desc, x.recorded_at desc, x.id desc limit 1;
  select * into v_next from water_readings x where x.house_id = h.id and x.voided_at is null and x.d > v_d
   order by x.d, x.recorded_at, x.id limit 1;
  if not coalesce(p_new_meter, false) and v_prev.id is not null and p_reading < v_prev.reading then
    raise exception 'The last reading for % was % L on %. A meter only goes up: check the reading, or say the meter is new or was reset',
      h.name, to_char(v_prev.reading, 'FM999,999,999,990'), to_char(v_prev.d, 'FMDD Mon');
  end if;
  if v_next.id is not null and not v_next.new_meter and p_reading > v_next.reading then
    raise exception 'The next reading for % is % L on %. This reading cannot be higher',
      h.name, to_char(v_next.reading, 'FM999,999,999,990'), to_char(v_next.d, 'FMDD Mon');
  end if;
  insert into water_readings (d, house_id, reading, new_meter, note, recorded_by)
  values (v_d, h.id, p_reading, coalesce(p_new_meter, false), nullif(trim(coalesce(p_note, '')), ''), s.id) returning id into v_id;
  perform _meter_relink(h.id, s.id, case when v_next.id is not null then 'A meter reading for an earlier day was entered' else 'Meter reading' end);
  select litres into v_l from water_logs where reading_id = v_id and voided_at is null order by id desc limit 1;
  return jsonb_build_object('id', v_id, 'litres', v_l, 'started', v_l is null, 'prev', v_prev.reading, 'prev_d', v_prev.d);
end $$;
revoke execute on function public.rpc_water_meter(text, numeric, boolean, text, date) from public, anon;
grant execute on function public.rpc_water_meter(text, numeric, boolean, text, date) to authenticated;

-- ---------------------------------------------------------------- deaths with several causes in one entry
create or replace function public.rpc_deaths(p_house text, p_rows jsonb, p_date date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s staff; v_d date; h houses; it jsonb; v_n int; v_total int := 0; v_ids bigint[] := '{}'; v_id bigint;
        v_cause text; v_causes text[] := '{}'; v_parts text[] := '{}';
begin
  s := _require(array['owner','manager','clerk']::staff_role[]);
  v_d := _day(s, p_date);
  select * into h from houses where id = p_house;
  if h.id is null then raise exception 'Choose the house'; end if;
  if h.start_date is not null and v_d < h.start_date then raise exception '% was not stocked on that day', h.name; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'Enter the birds that died'; end if;
  if jsonb_array_length(p_rows) > 12 then raise exception 'Too many lines in one entry'; end if;
  for it in select * from jsonb_array_elements(p_rows) loop
    v_cause := coalesce(nullif(left(trim(coalesce(it->>'cause', '')), 60), ''), 'Unknown');
    v_n := case when it->>'birds' ~ '^\d{1,6}$' then (it->>'birds')::int end;
    if coalesce(v_n, 0) <= 0 then raise exception 'Enter the birds that died of %', lower(v_cause); end if;
    if v_cause = any (v_causes) then raise exception '% is entered twice', v_cause; end if;
    v_causes := v_causes || v_cause;
    insert into mortality (d, house_id, birds, cause, recorded_by) values (v_d, h.id, v_n, v_cause, s.id) returning id into v_id;
    v_ids := v_ids || v_id; v_total := v_total + v_n; v_parts := v_parts || format('%s %s', v_n, lower(v_cause));
  end loop;
  if v_total >= 3 or 'Disease suspected' = any (v_causes) then
    perform _notify('orange', format('%s bird%s died in %s', v_total, case when v_total > 1 then 's' else '' end, h.name),
                    format('Causes: %s.', array_to_string(v_parts, ', ')), array['owner','manager']::staff_role[], 'FARM', 'mortality');
  end if;
  return jsonb_build_object('ids', to_jsonb(v_ids), 'birds', v_total, 'date', v_d);
end $$;
revoke execute on function public.rpc_deaths(text, jsonb, date) from public, anon;
grant execute on function public.rpc_deaths(text, jsonb, date) to authenticated;

-- ---------------------------------------------------------------- sending eggs on an earlier day
-- As rpc_dispatch_many, with the day: the farm manager enters a skipped day. Stock is checked as
-- it stood that day, and the next count after it keeps what was counted.
create or replace function public.rpc_send_eggs(p_from text, p_items jsonb, p_note text default null, p_date date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s staff; v_d date; it jsonb; v_to text; v_seen text[] := '{}'; e record;
        tn int := 0; tb int := 0; tc int := 0; tj int := 0; v_id bigint; v_ids bigint[] := '{}';
begin
  s := _require(array['owner','manager','clerk','pos']::staff_role[]);
  perform _check_loc(s, p_from);
  v_d := _day(s, p_date);
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Enter what you are sending'; end if;
  if jsonb_array_length(p_items) > 10 then raise exception 'Too many destinations in one entry'; end if;
  if length(coalesce(p_note, '')) > 200 then raise exception 'The note is too long'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_to := it->>'to';
    if v_to is null or not exists (select 1 from locations where id = v_to) then raise exception 'Unknown destination'; end if;
    if v_to = p_from then raise exception 'Choose a different destination'; end if;
    if v_to = any (v_seen) then raise exception 'Each outlet can appear only once'; end if;
    v_seen := v_seen || v_to;
    e := _grades(it);
    tn := tn + e.n; tb := tb + e.b; tc := tc + e.c; tj := tj + e.j;
  end loop;
  if tn + tb + tc + tj = 0 then raise exception 'Enter what you are sending'; end if;
  perform _lock('stock:' || p_from);
  begin
    perform _check_have(p_from, tn, tb, tc, tj, case when v_d < biz_today() then v_d end);
  exception when others then
    raise exception '% (sending % in total)', sqlerrm, _eggs(tn + tb + tc + tj);
  end;
  for it in select * from jsonb_array_elements(p_items) loop
    e := _grades(it);
    if e.n + e.b + e.c + e.j > 0 then
      insert into transfers (d, from_loc, to_loc, sent_n, sent_b, sent_c, sent_j, note, recorded_by)
      values (v_d, p_from, it->>'to', e.n, e.b, e.c, e.j, p_note, s.id) returning id into v_id;
      v_ids := v_ids || v_id;
      perform _notify('info', format('Delivery on the way from %s', _loc_short(p_from)),
                      format('%s sent%s. Confirm the count when it arrives.', _eggs(e.n + e.b + e.c + e.j),
                             case when v_d < biz_today() then ' on ' || to_char(v_d, 'FMDD Mon') else '' end),
                      array['pos']::staff_role[], it->>'to', 'transfer');
    end if;
  end loop;
  perform _rebase(p_from, v_d, -tn, -tb, -tc, -tj);
  return jsonb_build_object('ids', to_jsonb(v_ids), 'outlets', cardinality(v_ids), 'n', tn, 'b', tb, 'c', tc, 'j', tj, 'date', v_d);
end $$;
revoke execute on function public.rpc_send_eggs(text, jsonb, text, date) from public, anon;
grant execute on function public.rpc_send_eggs(text, jsonb, text, date) to authenticated;

-- ---------------------------------------------------------------- changed functions
CREATE OR REPLACE FUNCTION public._rebase_store(p_what text, p_item bigint, p_d date, p_at timestamp with time zone, p_skip bigint, p_delta numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  elsif p_what = 'cmed' then
    update clerk_meds set qty = qty - p_delta where id = (select x.id from clerk_meds x where x.medicine_id = p_item and x.kind = 'count' and x.voided_at is null
      and x.id is distinct from p_skip and (x.d > p_d or (x.d = p_d and x.recorded_at > p_at)) order by x.d, x.recorded_at, x.id limit 1);
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public._record_table(p_kind text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select case p_kind
    when 'collect' then 'egg_collections' when 'mort' then 'mortality' when 'feed' then 'feed_moves' when 'water' then 'water_logs'
    when 'med' then 'med_moves' when 'xfer' then 'transfers' when 'sale' then 'sales' when 'brk' then 'breakages'
    when 'count' then 'stock_counts' when 'issue' then 'stock_adj' when 'money' then 'money_moves' when 'cash' then 'cash_counts'
    when 'credit' then 'credit_payments' when 'supply' then 'supply_moves' when 'confirm' then 'issue_confirms'
    when 'raw' then 'raw_moves' when 'mill' then 'mill_batches' when 'eaten' then 'feed_eaten'
    when 'meter' then 'water_readings' when 'cmed' then 'clerk_meds' end
$function$;

create or replace function public._queueable()
returns text[] language sql immutable as $$
  select array['rpc_collect_eggs','rpc_house_day','rpc_mark_day','rpc_water','rpc_mortality','rpc_confirm_issue',
               'rpc_dispatch_many','rpc_receive_delivery','rpc_issue_out','rpc_breakage','rpc_sale_with_credit',
               'rpc_credit_paid','rpc_shop_day','rpc_expense','rpc_move_money','rpc_count_stock','rpc_cash_count',
               'rpc_store','rpc_mill','rpc_feed_eaten',
               'rpc_water_meter','rpc_deaths','rpc_clerk_med','rpc_raw_count']
$$;

CREATE OR REPLACE FUNCTION public.rpc_correct(p_kind text, p_id bigint, p_reason text, p_new jsonb, p_report bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
                                  'feed','med','supply','raw','mill','confirm','credit','meter','cmed') then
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
  if p_kind = 'water' and o->>'reading_id' is not null then raise exception 'This came from a water meter reading. Correct the reading instead'; end if;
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
  if p_kind = 'meter' then perform _lock('water'); end if;
  if p_kind = 'cmed' then perform _lock('cmed:' || (o->>'medicine_id')); end if;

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
      if o->>'kind' = 'adjust' and o->>'counted' is not null then
        -- a store count (3 Dec 2026): the manager enters what was really counted; the difference from the book moves with it
        if _amt(n, 'counted', -1) < 0 then raise exception 'Enter the kg counted'; end if;
        q_new := q_old + _amt(n, 'counted') - (o->>'counted')::numeric;
      elsif o->>'kind' = 'adjust' then
        q_new := case when n->>'kg' ~ '^-?\d{1,7}(\.\d{1,2})?$' then (n->>'kg')::numeric end;
        if coalesce(q_new, 0) = 0 then raise exception 'Enter the kg, or choose Remove it'; end if;
      else
        q_new := _amt(n, 'kg');
        if q_new <= 0 then raise exception 'Enter the kg, or choose Remove it'; end if;
      end if;
      insert into feed_moves (d, kind, kg, bags, lines, counted, cost, house, house_id, note, money_move_id, need_confirm, recorded_by)
      values (v_d, o->>'kind', q_new, case when q_new = q_old then (o->>'bags')::numeric end, case when q_new = q_old then o->'lines' end,
              case when o->>'counted' is not null then _amt(n, 'counted') end, (o->>'cost')::numeric, o->>'house', o->>'house_id',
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
    when 'meter' then
      -- a water meter reading (3 Dec 2026): it stays where the old reading stood; the intakes follow the readings
      q_new := _amt(n, 'reading', -1);
      if q_new < 0 then raise exception 'Enter the meter reading in litres'; end if;
      select x.reading into q_old from water_readings x where x.house_id = o->>'house_id' and x.voided_at is null and (x.d, x.recorded_at) < (v_d, v_at)
       order by x.d desc, x.recorded_at desc, x.id desc limit 1;
      if q_old is not null and q_new < q_old and not coalesce((n->>'new_meter')::boolean, (o->>'new_meter')::boolean, false) then
        raise exception 'The reading before it was % L. A meter only goes up', to_char(q_old, 'FM999,999,999,990');
      end if;
      select x.reading, x.new_meter into r from water_readings x where x.house_id = o->>'house_id' and x.voided_at is null and (x.d, x.recorded_at) > (v_d, v_at)
       order by x.d, x.recorded_at, x.id limit 1;
      if r.reading is not null and not r.new_meter and q_new > r.reading then
        raise exception 'The reading after it was % L. This reading cannot be higher', to_char(r.reading, 'FM999,999,999,990');
      end if;
      insert into water_readings (d, recorded_at, house_id, reading, new_meter, note, recorded_by)
      values (v_d, v_at, o->>'house_id', q_new, coalesce((n->>'new_meter')::boolean, (o->>'new_meter')::boolean, false),
              coalesce(nullif(trim(n->>'note'), ''), o->>'note'), s.id) returning id into v_new;
    when 'cmed' then
      -- the production clerk's medicine (3 Dec 2026): given to a house, or his count
      q_old := (o->>'qty')::numeric;
      if o->>'kind' = 'count' then
        if _amt(n, 'counted', -1) < 0 then raise exception 'Enter what was counted'; end if;
        q_new := q_old + _amt(n, 'counted') - coalesce((o->>'counted')::numeric, 0);
        insert into clerk_meds (d, medicine_id, kind, qty, counted, note, recorded_by)
        values (v_d, (o->>'medicine_id')::bigint, 'count', q_new, _amt(n, 'counted'), o->>'note', s.id) returning id into v_new;
      else
        q_new := _amt(n, 'qty');
        if q_new <= 0 then raise exception 'Enter the quantity, or choose Remove it'; end if;
        if nullif(n->>'house', '') is not null and not exists (select 1 from houses where id = n->>'house') then raise exception 'Choose the house'; end if;
        insert into clerk_meds (d, medicine_id, kind, house_id, qty, purpose, note, recorded_by)
        values (v_d, (o->>'medicine_id')::bigint, 'give', coalesce(nullif(n->>'house', ''), o->>'house_id'), q_new,
                coalesce(nullif(trim(n->>'purpose'), ''), o->>'purpose'), coalesce(nullif(trim(n->>'note'), ''), o->>'note'), s.id) returning id into v_new;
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
    when 'meter' then
      perform _meter_relink(o->>'house_id', s.id, 'Meter reading corrected: ' || v_reason);
    when 'cmed' then
      perform _rebase_store('cmed', (o->>'medicine_id')::bigint, v_d, v_at, v_new,
        case when o->>'kind' = 'count' then (case when v_remove then -q_old else q_new - q_old end)
             else -((case when v_remove then 0 else q_new end) - q_old) end);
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
end $function$;

CREATE OR REPLACE FUNCTION public.activity(p_limit integer DEFAULT 60, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_loc text DEFAULT NULL::text, p_kind text DEFAULT NULL::text, p_cursor jsonb DEFAULT NULL::jsonb)
 RETURNS TABLE(kind text, id bigint, d date, recorded_at timestamp with time zone, by_name text, by_role staff_role, location_id text, voided boolean, data jsonb)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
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
               where x.reading_id is null                                               -- water from a meter shows as the reading
    union all select 'meter', x.id, x.d, x.recorded_at, x.recorded_by, 'FARM', x.voided_at is not null,
                     to_jsonb(x) || jsonb_build_object('house', h.name,
                       'litres', (select w.litres from water_logs w where w.reading_id = x.id order by (w.voided_at is null) desc, w.id desc limit 1))
      from water_readings x join houses h on h.id = x.house_id
    union all select 'cmed', x.id, x.d, x.recorded_at, x.recorded_by, 'FARM', x.voided_at is not null,
                     to_jsonb(x) || jsonb_build_object('medicine', m.name, 'unit', m.unit, 'house', h.name)
      from clerk_meds x join medicines m on m.id = x.medicine_id left join houses h on h.id = x.house_id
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
end $function$;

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
  -- 3 Dec 2026: medicine with the production clerk, each house's water meter, the last feed store count
  r := r || jsonb_build_object(
    'clerk_meds', case when can_farm() then (select coalesce(jsonb_agg(to_jsonb(q) order by q.name), '[]') from (
        select m.id medicine_id, m.name, m.unit, m.category, coalesce(i.received, 0) received, coalesce(i.waiting, 0) waiting,
               coalesce(g.given, 0) given, coalesce(g.adjust, 0) adjust,
               coalesce(i.received, 0) - coalesce(g.given, 0) + coalesce(g.adjust, 0) stock, g.counted_on
          from medicines m
          left join lateral (select sum(coalesce(ic.received, x.qty)) received, sum(x.qty) filter (where ic.id is null) waiting
                               from med_moves x left join issue_confirms ic on ic.kind = 'med' and ic.move_id = x.id and ic.voided_at is null
                              where x.medicine_id = m.id and x.kind = 'use' and x.need_confirm and x.house_id is null and x.voided_at is null) i on true
          left join lateral (select sum(c.qty) filter (where c.kind = 'give') given, sum(c.qty) filter (where c.kind = 'count') adjust,
                                    max(c.d) filter (where c.kind = 'count') counted_on
                               from clerk_meds c where c.medicine_id = m.id and c.voided_at is null) g on true
         where i.received is not null or g.given is not null or g.adjust is not null) q) else '[]'::jsonb end,
    'meters', case when can_farm() then (select coalesce(jsonb_agg(to_jsonb(q)), '[]') from (
        select distinct on (x.house_id) x.house_id, x.id, x.d, x.recorded_at, x.reading, x.new_meter
          from water_readings x where x.voided_at is null order by x.house_id, x.d desc, x.recorded_at desc, x.id desc) q) else '[]'::jsonb end,
    'feed_count', case when can_farm() then (select to_jsonb(q) from (
        select f.id, f.d, f.recorded_at, f.counted, f.kg diff, s.display_name by_name
          from feed_moves f left join staff s on s.id = f.recorded_by
         where f.kind = 'adjust' and f.counted is not null and f.voided_at is null order by f.d desc, f.recorded_at desc, f.id desc limit 1) q) end);
  return r;
end $function$;
