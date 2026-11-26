-- 26 Nov 2026: correcting a mistake in data entry.
-- Replaces the 2 Nov rule "no corrections from the app". A correction never
-- edits or deletes a record: the wrong record is marked corrected (voided, with
-- the reason) and the right one is saved in its place for the same day and
-- place, in one step. Stock counts after that day are kept true (_rebase), so
-- stock, money, the reports and the monthly workbook all follow.
--   * rpc_report_mistake(kind, id, what): anyone signed in reports a mistake in
--     a record they can see. The farm manager gets a reminder.
--   * rpc_mistakes(open_only): the farm manager and owner see every report;
--     everyone else sees their own.
--   * rpc_correct(kind, id, reason, new, request): the farm manager only, up to
--     62 days back. new = the right figures, or {"remove": true} when the
--     record should not exist at all.
--   * rpc_mistake_close(id, answer): the farm manager answers a report with no
--     change.
--   * rpc_corrections(from, to): the log of corrections (owner and farm
--     manager), also used for the Corrections tab of the monthly workbook.
-- New only: no existing function or data changes.

create table if not exists public.mistake_reports (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  staff_id uuid not null references public.staff(id),
  kind text not null,
  record_id bigint not null,
  d date,
  location_id text,
  what text not null,
  status text not null default 'open' check (status in ('open', 'corrected', 'no_change')),
  handled_by uuid references public.staff(id),
  handled_at timestamptz,
  answer text
);
create index if not exists mistake_reports_open on public.mistake_reports (status, at desc);
create index if not exists mistake_reports_staff on public.mistake_reports (staff_id, at desc);

create table if not exists public.corrections (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null,
  record_id bigint not null,
  new_id bigint,
  d date not null,
  location_id text,
  reason text not null,
  removed boolean not null default false,
  old jsonb not null,
  new jsonb,
  corrected_by uuid not null references public.staff(id),
  report_id bigint references public.mistake_reports(id)
);
create index if not exists corrections_d on public.corrections (d);

do $$ declare t text; begin
  foreach t in array array['mistake_reports', 'corrections'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop trigger if exists zz_bump on public.%I', t);
    execute format('create trigger zz_bump after insert or update or delete on public.%I for each statement execute function public._bump()', t);
  end loop;
end $$;

-- the table behind each kind of record in the activity log
create or replace function public._record_table(p_kind text) returns text
language sql immutable set search_path = public as $$
  select case p_kind
    when 'collect' then 'egg_collections' when 'mort' then 'mortality' when 'feed' then 'feed_moves' when 'water' then 'water_logs'
    when 'med' then 'med_moves' when 'xfer' then 'transfers' when 'sale' then 'sales' when 'brk' then 'breakages'
    when 'count' then 'stock_counts' when 'issue' then 'stock_adj' when 'money' then 'money_moves' when 'cash' then 'cash_counts'
    when 'credit' then 'credit_payments' when 'supply' then 'supply_moves' when 'confirm' then 'issue_confirms'
    when 'raw' then 'raw_moves' when 'mill' then 'mill_batches' when 'eaten' then 'feed_eaten' end
$$;
revoke execute on function public._record_table(text) from public, anon, authenticated;

-- one record as json, or null
create or replace function public._record(p_kind text, p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare t text := _record_table(p_kind); r jsonb;
begin
  if t is null then return null; end if;
  execute format('select to_jsonb(x) from public.%I x where x.id = $1', t) into r using p_id;
  return r;
end $$;
revoke execute on function public._record(text, bigint) from public, anon, authenticated;

-- where a record belongs: its outlet, or the farm
create or replace function public._record_loc(p_kind text, r jsonb) returns text
language sql immutable set search_path = public as $$
  select case
    when p_kind = 'xfer' then r->>'to_loc'
    when p_kind = 'money' then substring(coalesce(r->>'from_acc', r->>'to_acc', '') from '^CASH:(.+)$')
    when r ? 'location_id' then r->>'location_id'
    else 'FARM' end
$$;
revoke execute on function public._record_loc(text, jsonb) from public, anon, authenticated;

create or replace function public.rpc_report_mistake(p_kind text, p_id bigint, p_what text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s staff := _require(array['owner','manager','clerk','store','pos']::staff_role[]);
  r jsonb := _record(p_kind, p_id);
  v_loc text; v_id bigint; v_what text := left(trim(coalesce(p_what, '')), 400);
begin
  if r is null then raise exception 'Record not found'; end if;
  if r->>'voided_at' is not null then raise exception 'This record was already corrected'; end if;
  if v_what = '' then raise exception 'Say what is wrong and what the right figure is'; end if;
  v_loc := _record_loc(p_kind, r);
  if s.role not in ('owner', 'manager')
     and (r->>'recorded_by') is distinct from s.id::text
     and v_loc is distinct from s.location_id
     and not (p_kind = 'xfer' and r->>'from_loc' = s.location_id) then
    raise exception 'You can only report records from your own place' using errcode = '42501';
  end if;
  if exists (select 1 from mistake_reports where kind = p_kind and record_id = p_id and status = 'open') then
    raise exception 'A mistake in this record is already reported. The farm manager will look at it';
  end if;
  if (select count(*) from mistake_reports where staff_id = s.id and status = 'open') >= 20 then
    raise exception 'You have 20 reports waiting. Ask the farm manager to look at them first';
  end if;
  insert into mistake_reports (staff_id, kind, record_id, d, location_id, what)
  values (s.id, p_kind, p_id, (r->>'d')::date, v_loc, v_what) returning id into v_id;
  perform _notify_once(format('mistake:%s', v_id), 'info', format('Mistake reported by %s', s.display_name),
    format('%s. Open Alerts, Mistakes reported, to correct it.', v_what), array['manager']::staff_role[], v_loc, 'reminder');
  return jsonb_build_object('id', v_id);
end $$;
revoke execute on function public.rpc_report_mistake(text, bigint, text) from public, anon;
grant execute on function public.rpc_report_mistake(text, bigint, text) to authenticated;

create or replace function public.rpc_mistakes(p_open_only boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s staff := _require(array['owner','manager','clerk','store','pos']::staff_role[]);
begin
  return coalesce((select jsonb_agg(x order by (x->>'status') = 'open' desc, x->>'at' desc) from (
    select jsonb_build_object('id', m.id, 'at', m.at, 'kind', m.kind, 'record_id', m.record_id, 'd', m.d, 'location_id', m.location_id,
             'what', m.what, 'status', m.status, 'answer', m.answer, 'handled_at', m.handled_at,
             'by', p.display_name, 'by_role', p.role, 'handled_by', h.display_name, 'record', _record(m.kind, m.record_id)) x
      from mistake_reports m join staff p on p.id = m.staff_id left join staff h on h.id = m.handled_by
     where (s.role in ('owner', 'manager') or m.staff_id = s.id)
       and (m.status = 'open' or (not p_open_only and m.at > now() - interval '30 days'))
     order by m.at desc limit 100) q), '[]'::jsonb);
end $$;
revoke execute on function public.rpc_mistakes(boolean) from public, anon;
grant execute on function public.rpc_mistakes(boolean) to authenticated;

create or replace function public.rpc_mistake_close(p_id bigint, p_answer text)
returns void language plpgsql security definer set search_path = public as $$
declare s staff := _require(array['manager']::staff_role[]);
begin
  if coalesce(trim(p_answer), '') = '' then raise exception 'Say why no change is needed'; end if;
  update mistake_reports set status = 'no_change', handled_by = s.id, handled_at = now(), answer = left(trim(p_answer), 400)
   where id = p_id and status = 'open';
  if not found then raise exception 'This report is already answered'; end if;
end $$;
revoke execute on function public.rpc_mistake_close(bigint, text) from public, anon;
grant execute on function public.rpc_mistake_close(bigint, text) to authenticated;

create or replace function public._int(p jsonb, k text, def int default 0) returns int
language sql immutable set search_path = public as $$
  select case when p->>k ~ '^\d{1,7}$' then (p->>k)::int when p ? k and coalesce(p->>k, '') <> '' then -1 else def end
$$;
create or replace function public._amt(p jsonb, k text, def numeric default 0) returns numeric
language sql immutable set search_path = public as $$
  select case when p->>k ~ '^\d{1,10}(\.\d{1,2})?$' then (p->>k)::numeric when p ? k and coalesce(p->>k, '') <> '' then -1 else def end
$$;
revoke execute on function public._int(jsonb, text, int), public._amt(jsonb, text, numeric) from public, anon, authenticated;

-- Keeps counts true when a record changes: the movement of +dn.. at the place a
-- record stood moves the first count after it by -dn.. (as _rebase does for an
-- entry made for an earlier day). A record entered on its own day stood where it
-- was entered; one entered later for an earlier day stood before that day's
-- closing count. Today's counts are included, unlike _rebase.
create or replace function public._rebase_at(p_loc text, p_d date, p_at timestamptz, p_close boolean, p_skip bigint[],
                                             dn int, db int, dc int, dj int)
returns void language plpgsql security definer set search_path = public as $$
declare v_live boolean := (p_at + interval '3 hours')::date = p_d;
begin
  if p_loc is null or (dn = 0 and db = 0 and dc = 0 and dj = 0) then return; end if;
  update stock_counts set adj_n = adj_n - dn, adj_b = adj_b - db, adj_c = adj_c - dc, adj_j = adj_j - dj
   where id = (select x.id from stock_counts x
                where x.location_id = p_loc and x.voided_at is null and not (x.id = any (coalesce(p_skip, '{}')))
                  and (x.d > p_d or (x.d = p_d and (case when v_live then x.recorded_at > p_at else x.kind = 'close' and not p_close end)))
                order by x.d, case x.kind when 'open' then 0 when 'opening_balance' then 0 else 1 end, x.recorded_at
                limit 1);
end $$;
revoke execute on function public._rebase_at(text, date, timestamptz, boolean, bigint[], int, int, int, int) from public, anon, authenticated;

create or replace function public.rpc_correct(p_kind text, p_id bigint, p_reason text, p_new jsonb, p_report bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  s staff := _require(array['manager']::staff_role[]);
  t text := _record_table(p_kind);
  o jsonb; v_d date; v_at timestamptz; v_loc text; v_reason text := left(trim(coalesce(p_reason, '')), 300);
  v_remove boolean := coalesce((p_new->>'remove')::boolean, false);
  n jsonb := coalesce(p_new, '{}'::jsonb);
  v_new bigint; v_cid bigint; v_diff numeric; v_value numeric; v_cust text;
  -- old and new egg quantities (normal, big, cracked, jumbo), and the received ones for a delivery
  o_n int := 0; o_b int := 0; o_c int := 0; o_j int := 0; e_n int := 0; e_c int := 0; e_j int := 0;
  r_n int := 0; r_c int := 0; r_j int := 0; or_n int := 0; or_b int := 0; or_c int := 0; or_j int := 0; dmg int := 0; v_short int; v_item text; v_qty int;
begin
  if t is null or p_kind not in ('sale','count','cash','collect','mort','water','eaten','brk','issue','xfer','money') then
    raise exception 'This kind of record cannot be corrected here';
  end if;
  if v_reason = '' then raise exception 'Give the reason for the correction'; end if;
  o := _record(p_kind, p_id);
  if o is null then raise exception 'Record not found'; end if;
  if o->>'voided_at' is not null then raise exception 'This record was already corrected'; end if;
  v_d := (o->>'d')::date; v_at := (o->>'recorded_at')::timestamptz;
  if v_d < biz_today() - 62 then raise exception 'Records can be corrected up to 62 days back'; end if;
  v_loc := _record_loc(p_kind, o);
  if p_kind = 'count' and o->>'kind' = 'opening_balance' then raise exception 'Opening balances are set by the owner under Settings'; end if;
  if p_kind = 'brk' and (o->>'transit')::boolean then raise exception 'Eggs lost on the way are corrected with the delivery'; end if;
  if p_kind = 'money' and o->>'kind' not in ('expense', 'move') then raise exception 'Only expenses and money moved can be corrected'; end if;
  if p_kind = 'sale' and exists (select 1 from credit_payments cp where cp.sale_id = p_id and cp.voided_at is null) then
    raise exception 'The customer has already paid against this credit sale, so it cannot be corrected here';
  end if;
  if p_report is not null and not exists (select 1 from mistake_reports where id = p_report and status = 'open') then
    raise exception 'That report is already answered';
  end if;
  if v_loc is not null and p_kind in ('sale','count','brk','issue','collect','xfer') then perform _lock('stock:' || v_loc); end if;

  -- 1. the wrong record is marked corrected, with whatever hangs on it
  execute format('update public.%I set voided_at = now(), voided_by = $1, void_reason = $2 where id = $3 and voided_at is null', t)
    using s.id, 'Corrected: ' || v_reason, p_id;
  if p_kind = 'xfer' then
    update breakages set voided_at = now(), voided_by = s.id, void_reason = 'Delivery corrected: ' || v_reason where transfer_id = p_id and voided_at is null;
  elsif p_kind = 'cash' then
    update money_moves set voided_at = now(), voided_by = s.id, void_reason = 'Cash count corrected: ' || v_reason where cash_count_id = p_id and voided_at is null;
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
      -- the book at the count stays what it was: new adjustment = old adjustment + what the count changed by
      insert into stock_counts (d, location_id, kind, cnt_n, cnt_b, cnt_c, cnt_j, adj_n, adj_b, adj_c, adj_j, recorded_by)
      values (v_d, v_loc, o->>'kind', e_n, 0, e_c, e_j,
              (o->>'adj_n')::int + e_n - o_n, (o->>'adj_b')::int - o_b, (o->>'adj_c')::int + e_c - o_c, (o->>'adj_j')::int + e_j - o_j, s.id)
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
        perform _rebase_at(v_loc, v_d, v_at, o->>'kind' = 'close', array[p_id], -(o->>'adj_n')::int, -(o->>'adj_b')::int, -(o->>'adj_c')::int, -(o->>'adj_j')::int);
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
