-- Reminders that arrive (15 Dec 2026, v1.4.0).
-- Every reminder sent to a phone is recorded with a one-time code; the phone
-- reports the code back when the reminder arrives. Each phone also says
-- whether reminders are on, off, blocked or need the Home Screen. From that the
-- owner's Staff list shows who gets reminders, and a phone that stopped
-- getting them is told so on Home.
-- New tables and functions only: no existing row, rpc_* or sign-in function changes.

create table public.push_sends (
  id bigint generated always as identity primary key,
  staff_id uuid not null references public.staff(id) on delete cascade,
  subscription_id bigint references public.push_subscriptions(id) on delete set null,
  notification_id bigint,
  token_hash text not null,                 -- sha256 of the one-time code; the code itself is only in the push
  sent_at timestamptz not null default now(),
  accepted boolean,                          -- the phone's push service took it
  status_code int,
  received_at timestamptz                    -- the phone reported it
);
create index push_sends_sub on public.push_sends (subscription_id, sent_at desc);
create index push_sends_staff on public.push_sends (staff_id, sent_at desc);
alter table public.push_sends enable row level security;
revoke all on public.push_sends from public, anon, authenticated;
grant all on public.push_sends to service_role;

create table public.push_phones (
  staff_id uuid not null references public.staff(id) on delete cascade,
  phone text not null check (phone ~ '^[A-Za-z0-9_-]{8,40}$'),   -- a random name the phone keeps for itself
  state text not null check (state in ('on', 'off', 'blocked', 'install', 'unsupported')),
  device text,
  subscription_id bigint references public.push_subscriptions(id) on delete set null,
  first_seen timestamptz not null default now(),   -- receipts are counted from here (older app versions sent none)
  seen_at timestamptz not null default now(),
  primary key (staff_id, phone)
);
alter table public.push_phones enable row level security;
revoke all on public.push_phones from public, anon, authenticated;
grant all on public.push_phones to service_role;

-- A phone is not reaching when the last three reminders its push service accepted,
-- each older than 15 minutes and sent after the phone first reported, all went without a receipt.
create or replace function public._push_not_reaching(p_sub bigint, p_since timestamptz)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select count(*) = 3 and bool_and(received_at is null)
      from (select received_at from push_sends
             where subscription_id = p_sub and accepted and sent_at >= p_since
               and sent_at < now() - interval '15 minutes'
             order by sent_at desc limit 3) last3), false)
$$;
revoke all on function public._push_not_reaching(bigint, timestamptz) from public, anon, authenticated;
grant execute on function public._push_not_reaching(bigint, timestamptz) to service_role;

-- The phone says how reminders stand on it (once a day, from Home).
create or replace function public.rpc_push_state(p_phone text, p_state text, p_device text default null, p_endpoint text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s staff; v_sub bigint; v_first timestamptz;
begin
  s := _require(array['owner','manager','clerk','store','pos']::staff_role[]);
  if p_phone is null or p_phone !~ '^[A-Za-z0-9_-]{8,40}$' then raise exception 'Unknown phone.'; end if;
  if p_state is null or p_state not in ('on', 'off', 'blocked', 'install', 'unsupported') then raise exception 'Unknown reminders state.'; end if;
  if p_endpoint is not null then
    select id into v_sub from push_subscriptions where endpoint = p_endpoint and staff_id = s.id;
  end if;
  insert into push_phones as x (staff_id, phone, state, device, subscription_id)
  values (s.id, p_phone, p_state, nullif(left(regexp_replace(coalesce(p_device, ''), '[^A-Za-z0-9 ._-]', '', 'g'), 30), ''), v_sub)
  on conflict (staff_id, phone) do update
    set state = excluded.state, device = excluded.device, subscription_id = excluded.subscription_id, seen_at = now()
  returning first_seen into v_first;
  return jsonb_build_object('not_reaching', v_sub is not null and _push_not_reaching(v_sub, v_first));
end $$;
revoke all on function public.rpc_push_state(text, text, text, text) from public, anon;
grant execute on function public.rpc_push_state(text, text, text, text) to authenticated;
