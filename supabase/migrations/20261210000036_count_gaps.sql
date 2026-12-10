-- Gaps behind a count (10 Dec 2026).
--
-- When a count differs from the book while days since the last count have nothing entered,
-- the difference is not a loss yet: it is days not entered. rpc_count_gaps says which days
-- and what is missing on each, so the app can show "Gaps" with an explanation instead of a
-- large "Short" figure.
--
--   rpc_count_gaps(p_items jsonb) -> jsonb
--     p_items: [{ "k": "count" | "cash", "id": 123 }]   a count from the activity log
--          or  [{ "k": "count" | "cash", "loc": "TUALA" }] the latest count at a place (just saved)
--     returns: [{ k, id, loc, d, since, days: [{ day, label, missing: [{ name, what: [..] }] }] }]
--
-- Only what moves eggs and cash counts as a gap here: egg collections (the farm's houses)
-- and sales (every sales point). The window is the days after the count before this one
-- at the same place, up to and including this count's day (at most 31 days), from the day
-- tracking started. Field staff may ask only about their own place, like rpc_count_trail.
-- New function only. No existing rpc_* or auth function changes. No data changes.

create or replace function public.rpc_count_gaps(p_items jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  it jsonb; v_k text; v_id bigint; v_loc text; v_d date; v_at timestamptz;
  v_prev date; v_from date; v_track date; dd date; c jsonb; v_days jsonb; v_miss jsonb;
  r jsonb := '[]'::jsonb;
begin
  perform _require(array['owner','manager','clerk','store','pos']::staff_role[]);
  if jsonb_typeof(p_items) <> 'array' then raise exception 'Send a list of counts'; end if;
  if jsonb_array_length(p_items) > 60 then raise exception 'Too many counts at once'; end if;
  select tracking_from into v_track from settings where id = 1;

  for it in select * from jsonb_array_elements(p_items) loop
    v_k := it->>'k'; v_id := null; v_loc := null; v_d := null; v_at := null;
    if v_k = 'count' then
      if it ? 'id' then
        select x.id, x.location_id, x.d, x.recorded_at into v_id, v_loc, v_d, v_at
          from stock_counts x where x.id = (it->>'id')::bigint and x.voided_at is null;
      else
        select x.id, x.location_id, x.d, x.recorded_at into v_id, v_loc, v_d, v_at
          from stock_counts x where x.location_id = it->>'loc' and x.voided_at is null and x.kind <> 'opening_balance'
          order by x.recorded_at desc limit 1;
      end if;
    elsif v_k = 'cash' then
      if it ? 'id' then
        select x.id, x.location_id, x.d, x.recorded_at into v_id, v_loc, v_d, v_at
          from cash_counts x where x.id = (it->>'id')::bigint and x.voided_at is null;
      else
        select x.id, x.location_id, x.d, x.recorded_at into v_id, v_loc, v_d, v_at
          from cash_counts x where x.location_id = it->>'loc' and x.voided_at is null
          order by x.recorded_at desc limit 1;
      end if;
    else
      continue;
    end if;
    -- unknown, corrected, or a place this person may not see: left out
    if v_id is null or not (is_mgmt() or v_loc = me_loc()) then continue; end if;

    -- the count before this one at the same place
    if v_k = 'count' then
      select max(x.d) into v_prev from stock_counts x
        where x.location_id = v_loc and x.voided_at is null and x.recorded_at < v_at;
    else
      select max(x.d) into v_prev from cash_counts x
        where x.location_id = v_loc and x.voided_at is null and x.recorded_at < v_at;
    end if;

    v_from := greatest(coalesce(v_prev + 1, v_d - 30), v_d - 30, coalesce(v_track, v_d - 30));
    v_days := '[]'::jsonb;
    if v_from <= v_d then
      for dd in select generate_series(v_from, v_d, interval '1 day')::date loop
        c := completeness(dd);
        select coalesce(jsonb_agg(jsonb_build_object('name', i->>'name', 'what', w.what)), '[]'::jsonb) into v_miss
          from jsonb_array_elements(c->'items') i
          cross join lateral (select jsonb_agg(m) as what from jsonb_array_elements_text(i->'missing') m
                               where m in ('eggs', 'sales')) w
         where i->>'location_id' = v_loc and w.what is not null;
        if jsonb_array_length(v_miss) > 0 then
          v_days := v_days || jsonb_build_object('day', dd, 'label', c->>'label', 'missing', v_miss);
        end if;
      end loop;
    end if;

    r := r || jsonb_build_object('k', v_k, 'id', v_id, 'loc', v_loc, 'd', v_d, 'since', v_prev, 'days', v_days);
  end loop;
  return r;
end $$;

revoke execute on function public.rpc_count_gaps(jsonb) from public, anon;
grant execute on function public.rpc_count_gaps(jsonb) to authenticated, service_role;
