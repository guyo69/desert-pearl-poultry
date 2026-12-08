// The detail behind a card (4 Dec 2026). Tapping a figure on the owner's and farm
// manager's screens opens its breakdown, which grows out of the card (ui/motion.ts):
// eggs by house, sales and cash by sales point, each account's last days, a place's
// day, a house's week. Read only; every figure comes from the dashboard.
import type { ReactNode } from 'react';
import { addDays, dlabel, eggs, kes, n0, pct, range, timeOf } from '../lib/format';
import { balance, cashDay, collected, damagedAtFarm, dayLedger, deaths, feedHouse, hensNow, houseAge, layRate, mix, produced, salesOn, stockNow, tot, waterOn, waterTrend } from '../lib/metrics';
import type { Dashboard } from '../lib/types';
import { LocDot } from '../ui/widgets';
import { canOpen } from '../ui/nav';

export interface Detail { title: string; body: ReactNode }
type Go = (tab: string) => void;
const last = (D: Dashboard, n: number) => range(addDays(D.today, -(n - 1)), D.today).reverse();
const dash = <span className="muted">–</span>;
const Kp = ({ l, v, s }: { l: string; v: ReactNode; s?: ReactNode }) => <div className="kpi"><div className="lbl">{l}</div><div className="val">{v}</div>{s != null && <div className="sub">{s}</div>}</div>;
const More = ({ go, tab, label }: { go: Go; tab: string; label: string }) => (canOpen(tab) ? <button className="btn alt" onClick={() => go(tab)}>{label}</button> : null);
const v0 = (x: number) => (x ? n0(x) : '–');

/** Eggs collected today, house by house, and the last 7 days. */
export function eggsDetail(D: Dashboard): Detail {
  const t = D.today, days = last(D, 7);
  return { title: 'Eggs collected', body: <div className="detail">
    <div className="kpis"><Kp l="Today" v={eggs(produced(D, [t]))} s={`${n0(hensNow(D))} hens`} /><Kp l="Lay rate today" v={pct(layRate(D, [t]))} s="days entered" /></div>
    <div><h4>Today by house</h4><div className="tblw"><table>
      <thead><tr><th>House</th><th>Hens</th><th>Normal</th><th>Cracked</th><th>Jumbo</th><th>Damaged</th><th>Lay</th></tr></thead>
      <tbody>{D.houses.map((h) => { const q = collected(D, [t], h.id); return <tr key={h.id}><td>{h.name}</td><td>{n0(hensNow(D, h.id))}</td>
        <td>{eggs(q.n + q.b)}</td><td>{q.c ? eggs(q.c) : '–'}</td><td>{q.j ? `${q.j} pc` : '–'}</td><td>{v0(damagedAtFarm(D, [t], h.id))}</td><td>{pct(layRate(D, [t], h.id))}</td></tr>; })}</tbody></table></div></div>
    <div><h4>Last 7 days</h4><div className="tblw"><table>
      <thead><tr><th>Day</th>{D.houses.map((h) => <th key={h.id}>{h.name}</th>)}<th>All</th><th>Lay</th></tr></thead>
      <tbody>{days.map((d) => <tr key={d}><td>{dlabel(d)}</td>{D.houses.map((h) => <td key={h.id}>{produced(D, [d], h.id) ? eggs(produced(D, [d], h.id)) : dash}</td>)}
        <td><b>{produced(D, [d]) ? eggs(produced(D, [d])) : dash}</b></td><td>{pct(layRate(D, [d]))}</td></tr>)}</tbody></table></div></div>
  </div> };
}

/** Lay rate by house: the last 7 days against the 7 before, and day by day. */
export function layDetail(D: Dashboard): Detail {
  const y = addDays(D.today, -1), w1 = range(addDays(D.today, -7), y), w0 = range(addDays(D.today, -14), addDays(D.today, -8));
  return { title: 'Lay rate', body: <div className="detail">
    <div className="tblw"><table>
      <thead><tr><th>House</th><th>Age</th><th>Last 7 days</th><th>7 days before</th><th>Change</th></tr></thead>
      <tbody>{D.houses.filter((h) => h.birds_at_start > 0).map((h) => { const a = layRate(D, w1, h.id), b = layRate(D, w0, h.id);
        return <tr key={h.id}><td>{h.name}</td><td>{houseAge(D, h)} wks</td><td>{pct(a)}</td><td>{pct(b)}</td>
          <td>{Number.isFinite(a) && Number.isFinite(b) ? `${a >= b ? '+' : '−'}${(Math.abs(a - b) * 100).toFixed(1)} pts` : '–'}</td></tr>; })}</tbody></table></div>
    <div><h4>Day by day</h4><div className="tblw"><table>
      <thead><tr><th>Day</th>{D.houses.filter((h) => h.birds_at_start > 0).map((h) => <th key={h.id}>{h.name}</th>)}<th>All</th></tr></thead>
      <tbody>{last(D, 14).map((d) => <tr key={d}><td>{dlabel(d)}</td>{D.houses.filter((h) => h.birds_at_start > 0).map((h) => <td key={h.id}>{pct(layRate(D, [d], h.id))}</td>)}<td><b>{pct(layRate(D, [d]))}</b></td></tr>)}</tbody></table></div></div>
    <p className="muted" style={{ margin: 0, fontSize: 13 }}>Only days with a collection entered count; a day nobody entered is missing, not a day with no eggs.</p>
  </div> };
}

/** Sales today by sales point and how they were paid, and the last 7 days. */
export function salesDetail(D: Dashboard, open: (d: Detail) => void): Detail {
  const t = D.today, s = salesOn(D, [t]);
  return { title: 'Sales', body: <div className="detail">
    <div className="kpis"><Kp l="Today" v={kes(s.value)} s={`${n0(s.cnt)} sales · ${eggs(s.pcs)}`} /><Kp l="Yesterday" v={kes(salesOn(D, [addDays(t, -1)]).value)} /></div>
    <div><h4>Today by sales point</h4><div className="tblw"><table>
      <thead><tr><th>Sales point</th><th>Sales</th><th>Eggs</th><th>Cash</th><th>Till</th><th>Paybill</th><th>Credit</th></tr></thead>
      <tbody>{D.locations.map((l) => { const x = salesOn(D, [t], l.id); return <tr key={l.id} {...rowTap(() => open(placeDetail(D, l.id)))}>
        <td><LocDot id={l.id} />{l.short}</td><td><b>{v0(x.value)}</b></td><td>{x.pcs ? eggs(x.pcs) : '–'}</td><td>{v0(x.cash)}</td><td>{v0(x.till)}</td><td>{v0(x.paybill)}</td><td>{v0(x.credit)}</td></tr>; })}</tbody>
      <tfoot><tr><td>All</td><td>{n0(s.value)}</td><td>{eggs(s.pcs)}</td><td>{n0(s.cash)}</td><td>{n0(s.till)}</td><td>{n0(s.paybill)}</td><td>{v0(s.credit)}</td></tr></tfoot></table></div></div>
    <div><h4>Last 7 days</h4><div className="tblw"><table>
      <thead><tr><th>Day</th>{D.locations.map((l) => <th key={l.id}>{l.short}</th>)}<th>All</th></tr></thead>
      <tbody>{last(D, 7).map((d) => <tr key={d}><td>{dlabel(d)}</td>{D.locations.map((l) => <td key={l.id}>{v0(salesOn(D, [d], l.id).value)}</td>)}<td><b>{n0(salesOn(D, [d]).value)}</b></td></tr>)}</tbody></table></div></div>
  </div> };
}

/** Every account and what is in it: cash at each place, M-Pesa and bank. */
export function fundsDetail(D: Dashboard, open: (d: Detail) => void, go: Go): Detail {
  const cash = D.accounts.filter((a) => a.kind === 'cash'), other = D.accounts.filter((a) => a.kind !== 'cash');
  const cashT = cash.reduce((a, c) => a + balance(D, c.id), 0);
  return { title: 'Total funds', body: <div className="detail">
    <div className="kpis"><Kp l="All funds" v={kes(D.balances.reduce((a, b) => a + b.balance, 0))} /><Kp l="Cash at hand" v={kes(cashT)} s={`${cash.length} places`} /></div>
    <div className="tblw"><table>
      <thead><tr><th>Where</th><th>Now</th><th>In today</th><th>Out today</th></tr></thead>
      <tbody>{[...cash, ...other].map((a) => { const c = cashDay(D, a.id, D.today), inn = c.sales + c.creditPaid + c.moveIn + Math.max(0, c.variance) + c.opening,
        out = c.moveOut + c.fees + c.expenses + Math.max(0, -c.variance);
        return <tr key={a.id} {...rowTap(() => open(accountDetail(D, a.id)))}><td>{a.location_id ? <LocDot id={a.location_id} /> : null}{a.name}</td><td><b>{kes(balance(D, a.id))}</b></td><td>{v0(inn)}</td><td>{v0(out)}</td></tr>; })}</tbody></table></div>
    <div className="row-btns"><More go={go} tab="money" label="Open Money" /></div>
  </div> };
}

/** Cash at hand, place by place: what each holds, cash sales today, money moved and the last count. */
export function cashDetail(D: Dashboard, open: (d: Detail) => void): Detail {
  const cash = D.accounts.filter((a) => a.kind === 'cash');
  return { title: 'Cash at hand', body: <div className="detail">
    <div className="kpis"><Kp l="Cash at hand" v={kes(cash.reduce((a, c) => a + balance(D, c.id), 0))} s="all places" /><Kp l="Cash sales today" v={kes(salesOn(D, [D.today]).cash)} /></div>
    <div className="tblw"><table>
      <thead><tr><th>Place</th><th>Cash now</th><th>Cash sales today</th><th>Moved out today</th><th>Spent today</th><th>Last count today</th></tr></thead>
      <tbody>{cash.map((a) => { const c = cashDay(D, a.id, D.today), cc = D.cash_counts_today.filter((x) => `CASH:${x.location_id}` === a.id).pop();
        return <tr key={a.id} {...rowTap(() => open(accountDetail(D, a.id)))}><td>{a.location_id && <LocDot id={a.location_id} />}{D.locations.find((l) => l.id === a.location_id)?.short ?? a.name}</td>
          <td><b>{kes(balance(D, a.id))}</b></td><td>{v0(c.sales)}</td><td>{v0(c.moveOut)}</td><td>{v0(c.expenses)}</td>
          <td>{cc ? <span className={`chip ${cc.diff ? 'sev-orange' : 'sev-ok'}`}>{cc.diff ? kes(cc.diff) : `Matched ${timeOf(cc.recorded_at)}`}</span> : '–'}</td></tr>; })}</tbody></table></div>
    <p className="muted" style={{ margin: 0, fontSize: 13 }}>Tap a place to see its cash day by day.</p>
  </div> };
}

/** One account, day by day for the last 14 days. */
export function accountDetail(D: Dashboard, acc: string): Detail {
  const a = D.accounts.find((x) => x.id === acc);
  const name = a?.kind === 'cash' ? `Cash at ${D.locations.find((l) => l.id === a.location_id)?.name ?? a.name}` : a?.name ?? acc;
  const rows = last(D, 14).map((d) => ({ d, c: cashDay(D, acc, d) }));
  return { title: name, body: <div className="detail">
    <div className="kpis"><Kp l="Now" v={kes(balance(D, acc))} /><Kp l="In 14 days" v={kes(rows.reduce((s, r) => s + r.c.sales + r.c.creditPaid, 0))} s="from sales and credit paid" /></div>
    <div className="tblw"><table>
      <thead><tr><th>Day</th><th>Opening</th><th>Sales</th><th>Credit paid</th><th>Moved in</th><th>Moved out</th><th>Spent</th><th>Charges</th><th>Count</th><th>Closing</th></tr></thead>
      <tbody>{rows.map(({ d, c }) => <tr key={d}><td>{dlabel(d)}</td><td>{n0(c.open)}</td><td>{v0(c.sales)}</td><td>{v0(c.creditPaid)}</td><td>{v0(c.moveIn)}</td>
        <td>{v0(c.moveOut)}</td><td>{v0(c.expenses)}</td><td>{v0(c.fees)}</td><td>{v0(c.variance + c.opening)}</td><td><b>{n0(c.close)}</b></td></tr>)}</tbody></table></div>
  </div> };
}

/** A sales point (or the farm, or the van) today: stock, the day's movement, sales, cash and deliveries on the way. */
export function placeDetail(D: Dashboard, loc: string): Detail {
  const l = D.locations.find((x) => x.id === loc), st = stockNow(D, loc), L = dayLedger(D, loc, D.today), s = salesOn(D, [D.today], loc);
  const it = D.transit.filter((x) => x.to_loc === loc), cc = D.cash_counts_today.filter((x) => x.location_id === loc).pop();
  const owed = (D.credits ?? []).filter((c) => c.location_id === loc);
  const row = (label: string, q: { n: number; b: number; c: number; j: number }) => tot(q) ? <tr key={label}><td>{label}</td><td>{mix(q)}</td><td>{n0(tot(q))}</td></tr> : null;
  return { title: l?.name ?? loc, body: <div className="detail">
    <div className="kpis"><Kp l="Stock now" v={eggs(tot(st))} s={mix(st)} /><Kp l="Sales today" v={kes(s.value)} s={`${n0(s.cnt)} sales`} />
      <Kp l="Cash at hand" v={kes(balance(D, `CASH:${loc}`))} s={cc ? (cc.diff ? `Counted, ${kes(cc.diff)} off` : 'Counted, matched') : 'Not counted today'} />
      <Kp l="On the way here" v={it.length ? eggs(it.reduce((a, x) => a + x.sent_n + (x.sent_b ?? 0) + x.sent_c + x.sent_j, 0)) : 'None'} s={it.length ? `${it.length} deliver${it.length === 1 ? 'y' : 'ies'}` : undefined} /></div>
    <div><h4>Today's eggs</h4><div className="tblw"><table>
      <thead><tr><th></th><th>Grades</th><th>Pieces</th></tr></thead>
      <tbody>{[row('Opening', L.open), row('Collected', L.coll), row('Arrived', L.recv), row('Sent', L.out), row('Given away', L.iss), row('Sold', L.sold), row('Damaged', L.brk), row('Count difference', L.adj)]}
        <tr><td><b>On hand</b></td><td>{mix(L.close)}</td><td><b>{n0(tot(L.close))}</b></td></tr></tbody></table></div></div>
    {s.value > 0 && <div><h4>Paid by</h4><div className="tblw"><table><tbody>
      {([['Cash', s.cash], ['M-Pesa Till', s.till], ['M-Pesa Paybill', s.paybill], ['Credit', s.credit]] as [string, number][]).filter(([, v]) => v).map(([k, v]) => <tr key={k}><td>{k}</td><td>{kes(v)}</td></tr>)}</tbody></table></div></div>}
    {owed.length > 0 && <div><h4>Customers who owe</h4><div className="tblw"><table><tbody>
      {owed.map((c) => <tr key={c.customer}><td>{c.customer}</td><td>{kes(c.owed)}</td><td className="muted">since {dlabel(c.since)}</td></tr>)}</tbody></table></div></div>}
  </div> };
}

/** A house: its flock, and the last 7 days of eggs, deaths, water and feed eaten. */
export function houseDetail(D: Dashboard, id: string): Detail {
  const h = D.houses.find((x) => x.id === id);
  if (!h) return { title: 'House', body: null };
  const hens = hensNow(D, id), w = waterTrend(D, id);
  return { title: h.name, body: <div className="detail">
    <div className="kpis"><Kp l="Hens" v={n0(hens)} s={`${houseAge(D, h)} weeks old${h.breed ? ` · ${h.breed}` : ''}`} />
      <Kp l="Lay rate, 7 days" v={pct(layRate(D, range(addDays(D.today, -7), addDays(D.today, -1)), id))} />
      <Kp l="Water yesterday" v={`${n0(w.yesterday)} L`} s={hens ? `${n0((w.yesterday / hens) * 1000)} ml a bird` : undefined} />
      <Kp l="Deaths, 7 days" v={n0(deaths(D, range(addDays(D.today, -6), D.today), id))} /></div>
    <div className="tblw"><table>
      <thead><tr><th>Day</th><th>Eggs</th><th>Lay</th><th>Deaths</th><th>Water</th><th>Feed eaten</th></tr></thead>
      <tbody>{last(D, 7).map((d) => { const e = produced(D, [d], id), f = feedHouse(D, d, id).eaten; return <tr key={d}><td>{dlabel(d)}</td>
        <td>{e ? eggs(e) : dash}</td><td>{pct(layRate(D, [d], id))}</td><td>{v0(deaths(D, [d], id))}</td><td>{waterOn(D, [d], id) ? `${n0(waterOn(D, [d], id))} L` : dash}</td>
        <td>{f ? `${n0(f)} kg` : dash}</td></tr>; })}</tbody></table></div>
  </div> };
}

/** Water drunk by house: yesterday, the usual, and a week day by day. */
export function waterDetail(D: Dashboard, go: Go): Detail {
  return { title: 'Water drunk', body: <div className="detail">
    <div className="tblw"><table>
      <thead><tr><th>House</th><th>Yesterday</th><th>Usual</th><th>A bird</th><th>Today so far</th></tr></thead>
      <tbody>{D.houses.map((h) => { const w = waterTrend(D, h.id), hens = hensNow(D, h.id); return <tr key={h.id}><td>{h.name}</td><td>{n0(w.yesterday)} L</td>
        <td>{w.avg ? `${n0(w.avg)} L` : '–'}</td><td>{hens && w.yesterday ? `${n0((w.yesterday / hens) * 1000)} ml` : '–'}</td><td>{n0(w.today)} L</td></tr>; })}</tbody></table></div>
    <div className="tblw"><table>
      <thead><tr><th>Day</th>{D.houses.map((h) => <th key={h.id}>{h.name}</th>)}<th>All</th></tr></thead>
      <tbody>{last(D, 7).map((d) => <tr key={d}><td>{dlabel(d)}</td>{D.houses.map((h) => <td key={h.id}>{v0(waterOn(D, [d], h.id))}</td>)}<td><b>{v0(waterOn(D, [d]))}</b></td></tr>)}</tbody></table></div>
    <div className="row-btns"><More go={go} tab="water" label="Open Water" /></div>
  </div> };
}

/** A table row that opens a detail (inside a detail, or on a screen). */
export function rowTap(onOpen: () => void) {
  return { className: 'tap', tabIndex: 0, role: 'button', onClick: onOpen,
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } } };
}
