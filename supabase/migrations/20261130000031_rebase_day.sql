-- 30 Nov 2026: _rebase_at() read the day a record was entered as UTC + 3 hours
-- in the session's time zone, which is only right when the session runs in UTC
-- (as Supabase does). It now reads the Nairobi day directly. Nothing else changes.
create or replace function public._rebase_at(p_loc text, p_d date, p_at timestamptz, p_close boolean, p_skip bigint[],
                                             dn int, db int, dc int, dj int)
returns void language plpgsql security definer set search_path = public as $$
declare v_live boolean := (p_at at time zone 'Africa/Nairobi')::date = p_d;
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
