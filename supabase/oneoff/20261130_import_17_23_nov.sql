-- 30 Nov 2026: enters the farm's own workbook for 17-23 Nov 2026
-- ("Tuala_Farm_Complete_Stock_Payments_and_Flock_17-23_Nov_2026-v22_fixed_1.xlsx").
-- ONE-OFF: run once in the SQL editor. It is not a migration. All or nothing:
-- if anything fails, nothing is saved. It refuses to run a second time.
--
-- Recorded under the farm manager's account. Sales are marked as imported, so
-- they show in the monthly workbook but do not add to the cash, M-Pesa or
-- paybill balances (that money was handled before the app).
-- Nothing already in the app is changed. Days from 25 Nov are left as entered.
--
-- How the sheets were read
--   Farm (George) -> Central Farm; Tuala Shop (Ahroba) -> Tuala Egg Shop;
--   Lucky Summer (Abdihakim) -> Lucky Summer; Fedha (Guyo) -> Rayan Fedha;
--   Mobile -> Mobile Van Unit; House I -> House A; House II -> House B.
--   1 tray = 30 eggs. M-Pesa is entered as M-Pesa (till), paybill as paybill.
--   Opening and closing stock: entered as counts, as written. The app works
--     out the difference from its own book, as it does for any count.
--   Farm closing stock is the good stock; cracked eggs at the farm are kept
--     apart, as the sheet says, so they stay as the books have them.
--   House sheets: normals, big, jumbo, cracks and damages as graded.
--   Cracked trays sold at the shops: where the sheet's sales figure left them
--     out, they are taken from that day's damaged figure, so each day still
--     closes on the sheet's own closing stock.
--   Fedha cracked trays on 17-19 Nov were reported at KSh 0, so they are
--     entered as sold for KSh 0.
--
-- Left out, because the sheets do not say
--   Lucky Summer 17 Nov: paybill KSh 76,670 with no stock sheet.
--   Farm 17 and 22 Nov: no house sheets. The farm's figures (449 and 441
--     trays) go in as eggs taken in at the farm, not under a house.
--   Farm sales 17-20 Nov (4, 5, 2 trays and 55 eggs): no payment given. Entered
--     as eggs out, no sale, so the stock is right and no money is guessed.
--   Fedha 21 Nov: 56 trays sold, payment split pending. Same as above.
--   Farm 23 Nov: 1,187 trays sent out with no destination. Same as above.
--   Mobile 21 Nov: 1 tray damaged with nothing on board. Not entered.
--   22 Nov deaths: no sheet (the bird counts suggest 3 in House A, 4 in B).
--   Feed eaten (775 kg House A, 1,375 kg House B a day): not entered. The app
--     counts feed left in each house from 25 Nov, and older feed eaten would
--     take it below zero.
begin;

do $$
begin
  if exists (select 1 from sales where d between '2026-11-17' and '2026-11-23' and voided_at is null)
     or exists (select 1 from stock_counts where d between '2026-11-17' and '2026-11-23' and voided_at is null)
     or exists (select 1 from egg_collections where d between '2026-11-17' and '2026-11-23' and voided_at is null)
     or exists (select 1 from transfers where d between '2026-11-17' and '2026-11-23' and voided_at is null) then
    raise exception 'There are already records for 17-23 Nov. This import has been run, or someone entered those days. Nothing was changed.';
  end if;
  if not exists (select 1 from staff where role = 'manager' and active) then
    raise exception 'No active farm manager account to record this under';
  end if;
end $$;

create function pg_temp.who() returns uuid language sql stable as
$$ select id from staff where role = 'manager' and active order by created_at limit 1 $$;

-- a count: p_eggs is the stock written on the sheet. At the farm it is the
-- good stock and the cracked eggs stay as the books have them.
create function pg_temp.cnt(p_loc text, p_d date, p_kind text, p_eggs int) returns void language plpgsql as $$
declare bn int; bb int; bc int; bj int; cc int;
begin
  select coalesce(sum(n), 0), coalesce(sum(b), 0), coalesce(sum(c), 0), coalesce(sum(j), 0) into bn, bb, bc, bj
    from v_stock_moves where location_id = p_loc and (d < p_d or (p_kind = 'close' and d = p_d));
  cc := case when p_loc = 'FARM' then greatest(bc, 0) else 0 end;
  insert into stock_counts (d, recorded_by, location_id, kind, cnt_n, cnt_b, cnt_c, cnt_j, adj_n, adj_b, adj_c, adj_j)
  values (p_d, pg_temp.who(), p_loc, p_kind, p_eggs, 0, cc, 0, p_eggs - bn, -bb, cc - bc, -bj);
end $$;

create function pg_temp.sale(p_loc text, p_d date, p_n int, p_c int, p_cash numeric, p_till numeric, p_paybill numeric) returns void language sql as $$
  insert into sales (d, recorded_by, location_id, n, c, value, cash, till, paybill, imported)
  values (p_d, pg_temp.who(), p_loc, p_n, p_c, p_cash + p_till + p_paybill, p_cash, p_till, p_paybill, true) $$;

create function pg_temp.xfer(p_from text, p_to text, p_d date, p_eggs int, p_recv date, p_note text) returns void language sql as $$
  insert into transfers (d, recorded_by, from_loc, to_loc, sent_n, status, received_at, received_d, received_by, recv_n, recv_c, recv_j, recv_b, note)
  values (p_d, pg_temp.who(), p_from, p_to, p_eggs, 'received', now(), p_recv, pg_temp.who(), p_eggs, 0, 0, 0, p_note) $$;

create function pg_temp.brk(p_loc text, p_d date, p_eggs int, p_reason text) returns void language sql as $$
  insert into breakages (d, recorded_by, location_id, item, qty, reason) values (p_d, pg_temp.who(), p_loc, 'N', p_eggs, p_reason) $$;

create function pg_temp.adj(p_loc text, p_d date, p_kind text, p_eggs int, p_party text) returns void language sql as $$
  insert into stock_adj (d, recorded_by, location_id, kind, n, party, note, imported)
  values (p_d, pg_temp.who(), p_loc, p_kind, p_eggs, p_party, 'From the farm workbook for 17-23 Nov', true) $$;

create function pg_temp.house(p_d date, p_h text, p_n int, p_b int, p_j int, p_c int, p_dmg int, p_dead int, p_water int) returns void language sql as $$
  insert into egg_collections (d, recorded_by, house_id, n, b, j, c, dmg) values (p_d, pg_temp.who(), p_h, p_n, p_b, p_j, p_c, p_dmg);
  insert into mortality (d, recorded_by, house_id, birds) values (p_d, pg_temp.who(), p_h, p_dead);
  insert into water_logs (d, recorded_by, kind, house_id, litres, note) values (p_d, pg_temp.who(), 'intake', p_h, p_water, 'From the farm workbook for 17-23 Nov') $$;

-- ---------------------------------------------------------------- 17 Nov
select pg_temp.cnt('FARM',  '2026-11-17', 'open', 458*30 + 25);
select pg_temp.cnt('TUALA', '2026-11-17', 'open', 485*30);
select pg_temp.cnt('RAYAN', '2026-11-17', 'open', 56*30 + 15);
select pg_temp.adj('FARM',  '2026-11-17', 'in',  449*30, 'Farm collection (no house sheet for this day)');
select pg_temp.adj('FARM',  '2026-11-17', 'out', 4*30, 'Farm sale (payment not in the sheet)');
select pg_temp.sale('TUALA', '2026-11-17', 84*30, 0, 20208, 0, 15386);
select pg_temp.sale('TUALA', '2026-11-17', 0, 30, 60, 0, 240);
select pg_temp.brk('TUALA', '2026-11-17', 30, 'Damaged (farm workbook)');
select pg_temp.sale('RAYAN', '2026-11-17', 1665, 0, 2210, 20865, 0);           -- 55.5 trays
select pg_temp.sale('RAYAN', '2026-11-17', 0, 30, 0, 0, 0);                    -- cracked, reported at KSh 0
select pg_temp.brk('RAYAN', '2026-11-17', 30, 'Damaged (farm workbook)');
select pg_temp.cnt('FARM',  '2026-11-17', 'close', 903*30 + 25);
select pg_temp.cnt('TUALA', '2026-11-17', 'close', 399*30);
select pg_temp.cnt('RAYAN', '2026-11-17', 'close', 0);

-- ---------------------------------------------------------------- 18 Nov
select pg_temp.cnt('FARM',  '2026-11-18', 'open', 903*30 + 25);
select pg_temp.cnt('TUALA', '2026-11-18', 'open', 399*30);
select pg_temp.cnt('LUCKY', '2026-11-18', 'open', 833*30);
select pg_temp.cnt('RAYAN', '2026-11-18', 'open', 0);
select pg_temp.house('2026-11-18', 'A', 4670, 220, 10, 30, 21, 4, 3500);
select pg_temp.house('2026-11-18', 'B', 8358, 267, 12, 61, 46, 4, 3500);
select pg_temp.xfer('FARM',  'TUALA', '2026-11-18', 501*30, '2026-11-18', 'Farm dispatch (farm workbook)');
select pg_temp.xfer('FARM',  'LUCKY', '2026-11-18', 400*30, '2026-11-18', 'Farm dispatch (farm workbook)');
select pg_temp.xfer('LUCKY', 'VAN',   '2026-11-18', 580*30, '2026-11-18', 'Mobile batch 1 (farm workbook)');
select pg_temp.xfer('TUALA', 'VAN',   '2026-11-18', 311*30, '2026-11-18', 'Mobile batch 2 (farm workbook)');
select pg_temp.xfer('VAN',   'RAYAN', '2026-11-18', 142*30, '2026-11-18', 'From the Lucky Summer batch (farm workbook)');
select pg_temp.xfer('VAN',   'RAYAN', '2026-11-18', 162*30, '2026-11-19', 'From the Tuala batch, received 19 Nov (farm workbook)');
select pg_temp.adj('FARM',  '2026-11-18', 'out', 5*30, 'Farm sale (payment not in the sheet)');
select pg_temp.sale('TUALA', '2026-11-18', 543*30, 0, 169330, 0, 53300);
select pg_temp.sale('TUALA', '2026-11-18', 0, 4*30, 1200, 0, 0);
select pg_temp.brk('TUALA', '2026-11-18', 2*30, 'Damaged (6 trays on the sheet, 4 of them sold as cracked)');
select pg_temp.sale('LUCKY', '2026-11-18', 49*30, 0, 0, 0, 19500);
select pg_temp.sale('RAYAN', '2026-11-18', 140*30, 0, 0, 59005, 0);
select pg_temp.sale('RAYAN', '2026-11-18', 0, 84, 0, 0, 0);                    -- 2.8 trays cracked, reported at KSh 0
select pg_temp.brk('RAYAN', '2026-11-18', 2*30, 'Damaged (farm workbook)');
select pg_temp.sale('VAN',   '2026-11-18', 433*30, 0, 118860, 63000, 0);       -- Lucky Summer batch
select pg_temp.sale('VAN',   '2026-11-18', 145*30, 0, 44100, 16800, 0);        -- Tuala batch
select pg_temp.brk('VAN',   '2026-11-18', 9*30, 'Broken: 5 trays Lucky Summer batch, 4 trays Tuala batch');
select pg_temp.cnt('FARM',  '2026-11-18', 'close', 448*30 + 10);
select pg_temp.cnt('TUALA', '2026-11-18', 'close', 40*30);
select pg_temp.cnt('LUCKY', '2026-11-18', 'close', 602*30);
select pg_temp.cnt('RAYAN', '2026-11-18', 'close', 0);

-- ---------------------------------------------------------------- 19 Nov
select pg_temp.cnt('FARM',  '2026-11-19', 'open', 448*30 + 10);
select pg_temp.cnt('TUALA', '2026-11-19', 'open', 40*30);
select pg_temp.cnt('LUCKY', '2026-11-19', 'open', 602*30);
select pg_temp.cnt('RAYAN', '2026-11-19', 'open', 0);
select pg_temp.house('2026-11-19', 'A', 4688, 184, 3, 36, 21, 4, 3400);
select pg_temp.house('2026-11-19', 'B', 8380, 230, 25, 56, 38, 2, 3400);
select pg_temp.xfer('FARM',  'TUALA', '2026-11-19', 788*30, '2026-11-19', 'Driver Sam (farm workbook)');
select pg_temp.adj('FARM',  '2026-11-19', 'out', 2*30, 'Farm sale (payment not in the sheet)');
select pg_temp.brk('FARM',  '2026-11-19', 30, 'Kit');
select pg_temp.sale('TUALA', '2026-11-19', 39*30, 0, 8056, 0, 8904);
select pg_temp.sale('TUALA', '2026-11-19', 0, 30, 300, 0, 0);
select pg_temp.brk('TUALA', '2026-11-19', 3*30, 'Damaged (farm workbook)');
select pg_temp.sale('LUCKY', '2026-11-19', 160*30, 0, 0, 0, 65500);
select pg_temp.brk('LUCKY', '2026-11-19', 2*30, 'Damaged (farm workbook)');
select pg_temp.sale('RAYAN', '2026-11-19', 72*30, 0, 440, 29845, 0);
select pg_temp.sale('RAYAN', '2026-11-19', 0, 30, 0, 0, 0);                    -- cracked, reported at KSh 0
select pg_temp.brk('RAYAN', '2026-11-19', 30, 'Damaged (farm workbook)');
select pg_temp.cnt('FARM',  '2026-11-19', 'close', 106*30 + 22);
select pg_temp.cnt('TUALA', '2026-11-19', 'close', 785*30);
select pg_temp.cnt('LUCKY', '2026-11-19', 'close', 439*30 + 16);
select pg_temp.cnt('RAYAN', '2026-11-19', 'close', 89*30);

-- ---------------------------------------------------------------- 20 Nov
select pg_temp.cnt('FARM',  '2026-11-20', 'open', 106*30 + 22);
select pg_temp.cnt('TUALA', '2026-11-20', 'open', 785*30);
select pg_temp.cnt('LUCKY', '2026-11-20', 'open', 439*30 + 16);
select pg_temp.cnt('RAYAN', '2026-11-20', 'open', 89*30);
select pg_temp.house('2026-11-20', 'A', 4635, 225, 11, 35, 29, 3, 3400);
select pg_temp.house('2026-11-20', 'B', 8315, 278, 20, 61, 41, 4, 3400);
select pg_temp.xfer('TUALA', 'VAN',   '2026-11-20', 340*30, '2026-11-20', 'Outlet issue to Mobile (farm workbook)');
select pg_temp.xfer('LUCKY', 'VAN',   '2026-11-20', 268*30, '2026-11-20', 'Mobile batch (farm workbook)');
select pg_temp.xfer('VAN',   'LUCKY', '2026-11-20', 288*30, '2026-11-20', 'From the Tuala batch (farm workbook)');
select pg_temp.adj('FARM',  '2026-11-20', 'out', 55, 'Farm sale (payment not in the sheet)');
select pg_temp.sale('TUALA', '2026-11-20', 45*30, 0, 5051, 0, 13893);
select pg_temp.sale('TUALA', '2026-11-20', 0, 30, 300, 0, 0);
select pg_temp.brk('TUALA', '2026-11-20', 30, 'Damaged (2 trays on the sheet, 1 of them sold as cracked)');
select pg_temp.sale('RAYAN', '2026-11-20', 31*30, 0, 2250, 10630, 0);
select pg_temp.sale('RAYAN', '2026-11-20', 0, 30, 300, 0, 0);
select pg_temp.sale('VAN',   '2026-11-20', 50*30, 0, 0, 21000, 0);             -- Tuala batch
select pg_temp.sale('VAN',   '2026-11-20', 263*30, 0, 110460, 0, 0);           -- Lucky Summer batch
select pg_temp.brk('VAN',   '2026-11-20', 7*30, 'Broken: 2 trays Tuala batch, 5 trays Lucky Summer batch');
select pg_temp.cnt('FARM',  '2026-11-20', 'close', 552*30 + 10);
select pg_temp.cnt('TUALA', '2026-11-20', 'close', 398*30);
select pg_temp.cnt('LUCKY', '2026-11-20', 'close', 459*30);
select pg_temp.cnt('RAYAN', '2026-11-20', 'close', 57*30);

-- ---------------------------------------------------------------- 21 Nov
select pg_temp.cnt('FARM',  '2026-11-21', 'open', 552*30 + 10);
select pg_temp.cnt('TUALA', '2026-11-21', 'open', 398*30);
select pg_temp.cnt('LUCKY', '2026-11-21', 'open', 459*30);
select pg_temp.cnt('RAYAN', '2026-11-21', 'open', 57*30);
select pg_temp.house('2026-11-21', 'A', 4660, 140, 0, 34, 21, 4, 3400);
select pg_temp.house('2026-11-21', 'B', 8270, 220, 18, 51, 35, 2, 3400);
select pg_temp.xfer('FARM',  'TUALA', '2026-11-21', 538*30, '2026-11-21', 'Farm dispatch (farm workbook)');
select pg_temp.sale('FARM',  '2026-11-21', 5*30 + 17, 0, 860, 0, 1540);
select pg_temp.sale('FARM',  '2026-11-21', 0, 2*30 + 8, 0, 0, 478);
select pg_temp.brk('FARM',  '2026-11-21', 30, 'Damaged (farm workbook)');
select pg_temp.sale('TUALA', '2026-11-21', 100*30, 0, 27300, 0, 14700);
select pg_temp.sale('TUALA', '2026-11-21', 0, 21, 220, 0, 0);                  -- 0.7 tray cracked
select pg_temp.brk('TUALA', '2026-11-21', 99, 'Damaged (4 trays on the sheet, 0.7 tray of them sold as cracked)');
select pg_temp.sale('LUCKY', '2026-11-21', 195*30, 0, 0, 0, 79950);
select pg_temp.brk('LUCKY', '2026-11-21', 4*30, 'Damaged (farm workbook)');
select pg_temp.adj('RAYAN', '2026-11-21', 'out', 56*30, 'Sold, payment split pending (not in the sheet)');
select pg_temp.cnt('FARM',  '2026-11-21', 'close', 450*30 + 23);
select pg_temp.cnt('TUALA', '2026-11-21', 'close', 832*30);
select pg_temp.cnt('LUCKY', '2026-11-21', 'close', 260*30);
select pg_temp.cnt('RAYAN', '2026-11-21', 'close', 0);

-- ---------------------------------------------------------------- 22 Nov (farm only)
select pg_temp.cnt('FARM',  '2026-11-22', 'open', 450*30 + 23);
select pg_temp.adj('FARM',  '2026-11-22', 'in', 441*30, 'Farm collection (no house sheet for this day)');
select pg_temp.cnt('FARM',  '2026-11-22', 'close', 891*30 + 23);

-- ---------------------------------------------------------------- 23 Nov (farm only)
select pg_temp.cnt('FARM',  '2026-11-23', 'open', 891*30 + 23);
select pg_temp.house('2026-11-23', 'A', 4520, 220, 12, 25, 31, 2, 3500);
select pg_temp.house('2026-11-23', 'B', 8280, 180, 18, 54, 37, 4, 3500);
select pg_temp.adj('FARM',  '2026-11-23', 'out', 1187*30, 'Sent out, where to is not in the sheet');
select pg_temp.sale('FARM',  '2026-11-23', 0, 24, 100, 70, 0);
select pg_temp.brk('FARM',  '2026-11-23', 10, 'Kit');
select pg_temp.cnt('FARM',  '2026-11-23', 'close', 144*30 + 13);

-- the counts already in the app from 24 Nov were made against an empty book.
-- Stop if this import leaves stock in the book there, so they are never changed.
do $$
declare r record;
begin
  for r in select l.id, l.name, (select coalesce(sum(v.n + v.b + v.c + v.j), 0) from v_stock_moves v where v.location_id = l.id and v.d <= '2026-11-23') eggs
             from locations l where exists (select 1 from stock_counts c where c.location_id = l.id and c.d > '2026-11-23' and c.voided_at is null) loop
    if r.eggs <> 0 then
      raise exception '% would start 24 Nov with % eggs in the book, which would change its later counts. Nothing was saved.', r.name, r.eggs;
    end if;
  end loop;
end $$;

-- what went in
select l.name as "Location",
       (select count(*) from stock_counts c where c.location_id = l.id and c.d between '2026-11-17' and '2026-11-23') as "Counts",
       (select count(*) from sales s where s.location_id = l.id and s.d between '2026-11-17' and '2026-11-23') as "Sales",
       (select coalesce(sum(value), 0) from sales s where s.location_id = l.id and s.d between '2026-11-17' and '2026-11-23') as "Sales KSh",
       (select round(coalesce(sum(v.n + v.b + v.c + v.j), 0) / 30.0, 2) from v_stock_moves v where v.location_id = l.id and v.d <= '2026-11-23') as "Trays in the book on 23 Nov"
  from locations l order by l.sort;

commit;
