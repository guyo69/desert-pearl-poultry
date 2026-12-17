-- Water meters in cubic metres, and the tank's size (16 Dec 2026, v1.5.0).
-- Approved by the client on 16 Dec 2026, including the changes to the existing
-- functions below.
--
-- The farm's water meters show cubic metres (House A read 1883 on 5 Dec when its new
-- meter was fitted, then 1886.5, 1894 and so on), but every reading was taken as
-- litres, so 3.5 m3 drunk became 3.5 L. Hand entries before the meters were about
-- 3,400 L a day per house.
--
--   * houses.meter_unit: 'm3' (the default, these meters) or 'l'.
--   * _meter_relink: the intake is the difference from the reading before times 1000
--     for 'm3', times 1 for 'l'.
--   * rpc_water_meter: same signature and answer ('litres' is still litres); its
--     messages give readings in the house's unit ("The last reading for House A was
--     1,905 m³ on 14 Dec").
--   * Every house with readings is re-linked once, below. Readings are not changed;
--     the intakes worked out from them are voided and saved again by _meter_relink,
--     the way the app already corrects them (nothing is edited or deleted).
--   * rpc_water: a tank reading above settings.tank_capacity_l is refused with
--     "The tank holds 12,000 L. Check the reading." (the real size in the text).
--
-- Everything else here is new. It can be run twice: the second run changes nothing.

-- ---------------------------------------------------------------- the meter's unit
alter table public.houses add column if not exists meter_unit text not null default 'm3';
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.houses'::regclass and conname = 'houses_meter_unit_check') then
    alter table public.houses add constraint houses_meter_unit_check check (meter_unit in ('l', 'm3'));
  end if;
end $$;
comment on column public.houses.meter_unit is 'What the house''s water meter shows: m3 (cubic metres, x 1000 litres) or l (litres) (16 Dec 2026).';

-- A meter reading as people read it: "1,886.5 m³" or "13,400 L" (16 Dec 2026).
create or replace function public._meter_text(p_reading numeric, p_unit text)
returns text language sql immutable set search_path = public as $$
  select rtrim(rtrim(to_char(p_reading, 'FM999,999,999,990.999'), '0'), '.')
      || case when p_unit = 'l' then ' L' else ' m³' end
$$;
revoke execute on function public._meter_text(numeric, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- intakes from the readings
-- The intakes of a house's meter follow its readings: each reading's intake is the litres since
-- the reading before (none for the first reading or a new meter): the difference times 1000 for a
-- meter in cubic metres, times 1 for one in litres (16 Dec 2026). An intake that no longer matches
-- is marked corrected and the right one saved; nothing is edited or deleted.
create or replace function public._meter_relink(p_house text, p_by uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare r record; v_prev numeric; v_want numeric; w water_logs; v_keep boolean; v_f numeric;
begin
  select case when h.meter_unit = 'l' then 1 else 1000 end into v_f from houses h where h.id = p_house;
  v_f := coalesce(v_f, 1000);
  update water_logs x set voided_at = now(), voided_by = p_by, void_reason = p_reason
   where x.reading_id is not null and x.voided_at is null and x.house_id = p_house
     and exists (select 1 from water_readings y where y.id = x.reading_id and y.voided_at is not null);
  v_prev := null;
  for r in select * from water_readings where house_id = p_house and voided_at is null order by d, recorded_at, id loop
    v_want := case when r.new_meter or v_prev is null then null else greatest(r.reading - v_prev, 0) * v_f end;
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

-- ---------------------------------------------------------------- a meter reading
create or replace function public.rpc_water_meter(p_house text, p_reading numeric, p_new_meter boolean default false, p_note text default null, p_date date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s staff; v_d date; h houses; v_prev water_readings; v_next water_readings; v_id bigint; v_l numeric;
begin
  s := _require(array['manager','clerk']::staff_role[]);
  v_d := _day(s, p_date);
  select * into h from houses where id = p_house and active;
  if h.id is null then raise exception 'Choose the house'; end if;
  if p_reading is null or p_reading < 0 or p_reading >= 10000000000 then
    raise exception 'Enter the meter reading as shown on the meter, in %', case when h.meter_unit = 'l' then 'litres' else 'm³' end;
  end if;
  if length(coalesce(p_note, '')) > 200 then raise exception 'The note is too long'; end if;
  perform _lock('water');
  -- a reading for an earlier day stands at the end of that day
  select * into v_prev from water_readings x where x.house_id = h.id and x.voided_at is null and x.d <= v_d
   order by x.d desc, x.recorded_at desc, x.id desc limit 1;
  select * into v_next from water_readings x where x.house_id = h.id and x.voided_at is null and x.d > v_d
   order by x.d, x.recorded_at, x.id limit 1;
  if not coalesce(p_new_meter, false) and v_prev.id is not null and p_reading < v_prev.reading then
    raise exception 'The last reading for % was % on %. A meter only goes up: check the reading, or say the meter is new or was reset',
      h.name, _meter_text(v_prev.reading, h.meter_unit), to_char(v_prev.d, 'FMDD Mon');
  end if;
  if v_next.id is not null and not v_next.new_meter and p_reading > v_next.reading then
    raise exception 'The next reading for % is % on %. This reading cannot be higher',
      h.name, _meter_text(v_next.reading, h.meter_unit), to_char(v_next.d, 'FMDD Mon');
  end if;
  insert into water_readings (d, house_id, reading, new_meter, note, recorded_by)
  values (v_d, h.id, p_reading, coalesce(p_new_meter, false), nullif(trim(coalesce(p_note, '')), ''), s.id) returning id into v_id;
  perform _meter_relink(h.id, s.id, case when v_next.id is not null then 'A meter reading for an earlier day was entered' else 'Meter reading' end);
  select litres into v_l from water_logs where reading_id = v_id and voided_at is null order by id desc limit 1;
  return jsonb_build_object('id', v_id, 'litres', v_l, 'started', v_l is null, 'prev', v_prev.reading, 'prev_d', v_prev.d);
end $$;
revoke execute on function public.rpc_water_meter(text, numeric, boolean, text, date) from public, anon;
grant execute on function public.rpc_water_meter(text, numeric, boolean, text, date) to authenticated;

-- ---------------------------------------------------------------- the tank: no more than it holds
create or replace function public.rpc_water(p_kind text, p_litres numeric, p_house text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s staff; st settings; v_prev numeric; b0 text; b1 text; v_notified boolean := false;
begin
  s := _require(array['owner','manager','clerk']::staff_role[]);
  select * into st from settings where id = 1;
  if p_kind not in ('intake','tank') then raise exception 'Unknown water record'; end if;
  if p_litres is null or p_litres < 0 then raise exception 'Enter the litres'; end if;
  if p_kind = 'intake' then
    if not exists (select 1 from houses where id = p_house and active) then raise exception 'Choose the house'; end if;
    if p_litres = 0 then raise exception 'Enter the litres the birds drank'; end if;
  else
    if p_litres > st.tank_capacity_l then
      raise exception 'The tank holds % L. Check the reading.', to_char(st.tank_capacity_l, 'FM999,999,999,990');
    end if;
  end if;
  perform _lock('water');
  v_prev := _tank();
  insert into water_logs (kind, house_id, litres, note, recorded_by)
  values (p_kind, case when p_kind = 'intake' then p_house end, p_litres, p_note, s.id);
  if p_kind = 'tank' then
    b0 := buffer_band(coalesce(v_prev, st.tank_capacity_l) / st.tank_capacity_l);
    b1 := buffer_band(p_litres / st.tank_capacity_l);
    if band_rank(b1) > band_rank(b0) and band_rank(b1) >= 3 then
      v_notified := true;
      perform _notify(band_sev(b1), format('Water tank at %s%% (%s)', round(p_litres / st.tank_capacity_l * 100), band_label(b1)),
        format('%s of %s litres left. Refill the tank.', round(p_litres), round(st.tank_capacity_l)),
        array['owner','manager','clerk']::staff_role[], 'FARM', 'water');
    end if;
    return jsonb_build_object('litres', p_litres, 'level', p_litres / st.tank_capacity_l, 'band', b1,
                              'band_label', band_label(b1), 'notified', v_notified);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- the readings so far, once
-- Each house with readings is re-linked by the person who took its latest reading. The readings
-- stay as they are; the intakes worked out as litres are voided with this reason and saved
-- again in litres from cubic metres.
do $$
declare h record;
begin
  for h in select distinct on (r.house_id) r.house_id, r.recorded_by
             from water_readings r
            order by r.house_id, (r.voided_at is null) desc, r.d desc, r.recorded_at desc, r.id desc loop
    perform public._meter_relink(h.house_id, h.recorded_by, 'Meter readings are in cubic metres (16 Dec 2026)');
  end loop;
end $$;
