// The farm's own report, tab for tab (1 Dec 2026). The client keeps a workbook
// of six tabs; the monthly workbook opens with the same six, laid out and
// styled the same way, with the same formulas:
//   Combined Summary, Location Breakdown, Outlet Sales & Revenue,
//   Cracked Pricing & Valuation, Transfers & Reconciliation, House Flock & Production.
// Days covered by the client's own sheets (paper_rows) show those sheets
// exactly as written, notes included. Every other day comes from the app's
// records, and its notes only say what the records say. Nothing is estimated.
import { type BookRow, type MonthBook, dayLine } from './monthBook';
import { type Cell, type Chart, type Sheet, type Val, R, col } from './xlsx';

export interface PaperRow {
  source: string; from: string; to: string; tab: string; section: number; seq: number;
  d: string | null; loc: string | null; house: string | null; cells: Val[];
}
export interface XferRow { id: number; d: string; from: string; to: string; sent: number; status: string; received_d: string | null; recv: number | null; recv_dmg: number | null; note: string | null }
export interface CrackedRow { d: string; loc: string; eggs: number; value: number | null; mixed: number }
export interface HouseDay {
  d: string; house: string; name: string; sort: number; hens: number | null; placed_on: string | null; age_weeks: number | null;
  dead_before: number; deaths: number; n: number | null; b: number | null; j: number | null; c: number | null; dmg: number | null;
  feed_kg: number | null; water_l: number | null;
}
export interface FarmReport {
  from: string; to: string;
  prices: { tray_c: number | null; farm_tray_c: number | null };
  paper: PaperRow[]; transfers: XferRow[]; cracked: CrackedRow[]; houses: HouseDay[];
  deaths: { house: string; d: string; birds: number }[];
}

export const TABS = ['Combined Summary', 'Location Breakdown', 'Outlet Sales & Revenue', 'Cracked Pricing & Valuation', 'Transfers & Reconciliation', 'House Flock & Production'];
const TRAY = 30;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 17/11/2026, as the client writes dates */
export const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
/** 17–21 Nov 2026 (or 28 Nov–3 Dec 2026) */
export function span(a: string, b: string): string {
  const da = +a.slice(8, 10), db = +b.slice(8, 10), ma = MON[+a.slice(5, 7) - 1], mb = MON[+b.slice(5, 7) - 1];
  if (a === b) return `${da} ${mb} ${b.slice(0, 4)}`;
  if (a.slice(0, 7) === b.slice(0, 7)) return `${da}–${db} ${mb} ${b.slice(0, 4)}`;
  return a.slice(0, 4) === b.slice(0, 4) ? `${da} ${ma}–${db} ${mb} ${b.slice(0, 4)}` : `${da} ${ma} ${a.slice(0, 4)}–${db} ${mb} ${b.slice(0, 4)}`;
}
const q = (sheet: string) => `'${sheet.replace(/'/g, "''")}'`;
const tl = (eggs: number) => { const t = Math.floor(Math.round(eggs) / TRAY); return `${t}t ${Math.round(eggs) - t * TRAY}p`; };
const num = (v: Val | undefined): number => (typeof v === 'number' ? v : 0);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);

type Row = (Cell | null)[];
const c = (v: Val | undefined, s: number): Cell => ({ v: v ?? null, s: s as Cell['s'] });
const f = (formula: string, v: Val, s: number): Cell => ({ f: formula, v, s: s as Cell['s'] });
const heads = (hs: string[]): Row => hs.map((h) => c(h, R.head));

/** One location's day as the Location Breakdown shows it: trays and loose eggs, as the farm writes them. */
interface Line {
  d: string; loc: string; label: string; paper: boolean;
  opsT: number | null; opsE: number; inT: number | null; inE: number; sales: number; out: number; dmg: number;
  closeT: number | null; closeE: number | null; note: string;
  /** a figure the sheet left to a formula: the van's opening (yesterday's closing) */
  opsFromPrev?: boolean;
}

export function farmSheets(b: MonthBook, r: FarmReport): Sheet[] {
  const locs = b.locations;
  const byId = new Map(locs.map((l) => [l.id, l]));
  const paper = r.paper ?? [];
  // days the client's own sheets cover: those come from the sheets as written
  const covered = (d: string | null) => !!d && paper.some((p) => p.from <= d && d <= p.to);
  const P = (tab: string, section: number) => paper.filter((p) => p.tab === tab && p.section === section).sort((x, y) => x.seq - y.seq);
  const fc = r.prices?.farm_tray_c ?? r.prices?.tray_c ?? 0, oc = r.prices?.tray_c ?? 0;

  // ---- names: the client's own for each place, where their sheets give one
  const heading = new Map<string, string>(), rowLabel = new Map<string, string>(), shortLabel = new Map<string, string>();
  for (const p of P('breakdown', 0)) if (p.loc) heading.set(p.loc, String(p.cells[0] ?? '').replace(/^\d+\.\s*/, ''));
  for (const p of P('breakdown', 1)) if (p.loc && !rowLabel.has(p.loc)) rowLabel.set(p.loc, String(p.cells[1] ?? ''));
  for (const p of P('combined', 2)) if (p.loc) shortLabel.set(p.loc, String(p.cells[0] ?? ''));
  const nameOf = (id: string) => byId.get(id)?.name ?? id;
  const lbl = (id: string) => rowLabel.get(id) ?? nameOf(id);
  const shortOf = (id: string) => shortLabel.get(id) ?? nameOf(id);
  const isFarm = (id: string) => byId.get(id)?.kind === 'farm' || id === 'FARM';
  const isVan = (id: string) => byId.get(id)?.kind === 'van' || id === 'VAN';
  // place order: as on the client's sheets, then the rest as in the app
  const order = [...new Set([...P('breakdown', 0).map((p) => p.loc!).filter(Boolean), ...locs.map((l) => l.id)])].filter((id) => byId.has(id));

  // ---- every location's days
  const vanIn = (d: string) => r.transfers.filter((x) => x.to === 'VAN' && x.status === 'received' && x.received_d === d).reduce((a, x) => a + (x.recv ?? 0), 0);
  const lines = new Map<string, Line[]>(order.map((id) => [id, []]));
  for (const p of P('breakdown', 1)) {
    if (!p.loc || !p.d || !lines.has(p.loc)) continue;
    const v = p.cells;
    lines.get(p.loc)!.push({
      d: p.d, loc: p.loc, label: String(v[1] ?? lbl(p.loc)), paper: true,
      opsT: typeof v[2] === 'number' ? v[2] : null, opsE: num(v[3]), opsFromPrev: v[2] == null,
      // the van's receipts were a formula on the sheet: the trays it received that day
      inT: typeof v[4] === 'number' ? v[4] : (isVan(p.loc) ? vanIn(p.d) / TRAY : 0), inE: num(v[5]),
      sales: num(v[6]), out: num(v[7]), dmg: num(v[8]),
      closeT: typeof v[9] === 'number' ? v[9] : null, closeE: typeof v[10] === 'number' ? v[10] : null, note: String(v[13] ?? ''),
    });
  }
  const rowsOf = (id: string) => b.rows.filter((x) => x.loc === id && !covered(x.d));
  // today stays out of every tab until the place closes the day (16 Dec 2026, v1.5.0): the Summary, the outlet tabs,
  // the Location Breakdown and Outlet Sales & Revenue then agree (the van has no counts, so its day is always in)
  const filled = (x: BookRow) => dayLine(x, b.today, TRAY, isVan(x.loc)).state === 'filled';
  const stillOpen = (loc: string, d: string) => b.rows.some((x) => x.loc === loc && x.d === d && dayLine(x, b.today, TRAY, isVan(loc)).state === 'waiting');
  for (const id of order) {
    for (const x of rowsOf(id)) {
      const dl = dayLine(x, b.today, TRAY, isVan(id));
      if (dl.state !== 'filled') continue;
      lines.get(id)!.push(appLine(x, id, lbl(id), isVan(id), dl.notes));
    }
    lines.get(id)!.sort((p1, p2) => p1.d.localeCompare(p2.d));
  }
  const active = order.filter((id) => lines.get(id)!.length);

  // ---- Location Breakdown (built first: the Combined Summary points at it)
  const LB = TABS[1];
  const lb: Row[] = [];
  const allDays = [...new Set(active.flatMap((id) => lines.get(id)!.map((l) => l.d)))].sort();
  // the summary's day rows: on days the client's sheets cover, the days their summary lists
  const sumDays = allDays.filter((d) => !covered(d) || P('combined', 1).some((p) => p.d === d));
  const lbSpan = sumDays.length ? span(sumDays[0], sumDays[sumDays.length - 1]) : '';
  lb.push([c(`STOCK BREAKDOWN BY LOCATION & MOBILE (${lbSpan.toUpperCase()})`, R.title)]);
  lb.push([c(`Cracked price benchmark: KSh ${oc}/tray on outlets, KSh ${fc}/tray at farm. 1 Tray = 30 Eggs.`, R.sub)]);
  const at = new Map<string, number>();          // `${loc}|${d}` -> 1-based row on the Location Breakdown
  const block = new Map<string, [number, number]>();
  const lbHeights: Record<number, number> = {};
  active.forEach((id, i) => {
    lb.push([]);
    lb.push([c(`${i + 1}. ${heading.get(id) ?? nameOf(id)}`, R.sect)]);
    lb.push(heads(['Date', 'Location / Channel', 'Ops (Trays)', 'Ops (Eggs)', 'Received / Produced (Trays)', 'Received / Produced (Eggs)', 'Sales (Trays)',
      'Transfers Out / Issued (Trays)', 'Damaged / Loss / Kit (Trays)', 'Reported Closing (Trays)', 'Reported Closing (Eggs)', 'Expected Closing (Trays)', 'Variance (Trays)', 'Notes']));
    lbHeights[lb.length] = 26;
    const first = lb.length + 1;
    let prevClose: number | null = null, prevRow = 0;
    for (const l of lines.get(id)!) {
      const n = lb.length + 1;
      const ops = l.opsFromPrev && prevRow ? f(`J${prevRow}`, prevClose, R.n2) : c(l.opsT ?? 0, R.n2);
      const opsV = l.opsFromPrev ? (prevClose ?? 0) : (l.opsT ?? 0);
      const exp = opsV + l.opsE / TRAY + (l.inT ?? 0) + l.inE / TRAY - l.sales - l.out - l.dmg;
      const closed = l.closeT != null;
      lb.push([c(ddmm(l.d), R.text), c(l.label, R.text), ops, c(l.opsE, R.n2), c(l.inT ?? 0, R.n2), c(l.inE, R.n2), c(l.sales, isFarm(id) ? R.n00 : R.n2),
        c(l.out, R.n2), c(l.dmg, R.n2), closed ? c(l.closeT, R.n2) : c(null, R.n2), closed ? c(l.closeE ?? 0, R.n2) : c(null, R.n2),
        f(`C${n}+(D${n}/30)+E${n}+(F${n}/30)-G${n}-H${n}-I${n}`, exp, R.n00),
        closed ? f(`(J${n}+(K${n}/30))-L${n}`, l.closeT! + (l.closeE ?? 0) / TRAY - exp, R.n00) : c(null, R.n00), c(l.note, R.note)]);
      lbHeights[n] = 22;
      at.set(`${id}|${l.d}`, n);
      prevClose = l.closeT; prevRow = n;
    }
    const last = lb.length;
    block.set(id, [first, last]);
    const sum = (k: number, s: number) => f(`SUM(${col(k)}${first}:${col(k)}${last})`, lines.get(id)!.reduce((a, l) => a + [0, 0, 0, 0, l.inT ?? 0, l.inE, l.sales, l.out, l.dmg][k], 0), s);
    lb.push([c('Total', R.totText), c(null, R.totText), c(null, R.totText), c(null, R.totText), sum(4, R.tot2), sum(5, R.tot2), sum(6, isFarm(id) ? R.tot00 : R.tot2),
      sum(7, R.tot2), sum(8, R.tot2), c(null, R.totText), c(null, R.totText), c(null, R.totText), c(null, R.totText), c(null, R.totText)]);
    lbHeights[lb.length] = 22;
  });
  const lineAt = (id: string, d: string) => lines.get(id)!.find((l) => l.d === d);
  const opsVal = (id: string, d: string) => {
    const ls = lines.get(id)!, i = ls.findIndex((l) => l.d === d), l = ls[i];
    return l.opsFromPrev ? (i > 0 ? ls[i - 1].closeT ?? 0 : 0) : (l.opsT ?? 0);
  };

  // ---- Outlet Sales & Revenue (built before the summary, which points at it)
  const OS = TABS[2];
  const os: Row[] = [];
  const salesPaper = P('sales', 1);
  const salesLines: { d: string; loc: string; cells: Val[]; paper: boolean }[] = salesPaper.filter((p) => p.loc).map((p) => ({ d: p.d!, loc: p.loc!, cells: p.cells, paper: true }));
  for (const id of order) for (const x of rowsOf(id)) {
    if (!x.sales || !filled(x)) continue;
    salesLines.push({ d: x.d, loc: id, paper: false, cells: [ddmm(x.d), shortOf(id), x.sold / TRAY, x.cash, x.till, x.paybill, x.credit, null,
      `${x.sales} sale${x.sales === 1 ? '' : 's'} entered in the app${x.value === 0 ? ', no money taken' : ''}${x.imported ? ' (from the paper book)' : ''}`] });
  }
  const osSpan = lbSpan;
  os.push([c(`FARM, OUTLET & MOBILE PAYMENT MODES & REVENUE RECONCILIATION (${osSpan.toUpperCase()})`, R.title)]);
  os.push([c('Includes recorded collections across Farm, outlets & Mobile plus cracked-egg valuation.', R.sub)]);
  os.push([]);
  os.push([c(`1. Daily Payment Mode Breakdown by Channel (${osSpan})`, R.sect)]);
  os.push(heads(['Date', 'Outlet / Channel', 'Recorded Sales (Trays)', 'Cash (KSh)', 'M-Pesa (KSh)', 'Paybill (KSh)', 'Credit (KSh)', 'Recorded Collections (KSh)', 'Notes / Payment Audit']));
  const osHeights: Record<number, number> = { [os.length]: 26 };
  const sFirst = os.length + 1;
  const sRows = new Map<string, number[]>();
  for (const s of salesLines) {
    const n = os.length + 1, v = s.cells;
    os.push([c(v[0], R.text), c(v[1], R.text), c(num(v[2]), R.n00), c(num(v[3]), R.n0), c(num(v[4]), R.n0), c(num(v[5]), R.n0), c(num(v[6]), R.n0),
      f(`D${n}+E${n}+F${n}+G${n}`, num(v[3]) + num(v[4]) + num(v[5]) + num(v[6]), R.n0), c(v[8], R.note)]);
    osHeights[n] = 22;
    sRows.set(s.loc, [...(sRows.get(s.loc) ?? []), n]);
  }
  const sLast = os.length;
  const colSum = (k: number) => salesLines.reduce((a, s) => a + (k === 7 ? num(s.cells[3]) + num(s.cells[4]) + num(s.cells[5]) + num(s.cells[6]) : num(s.cells[k])), 0);
  os.push([c('Total', R.totText), c(null, R.totText), ...[2, 3, 4, 5, 6, 7].map((k) => f(`SUM(${col(k)}${sFirst}:${col(k)}${sLast})`, colSum(k), k === 2 ? R.tot00 : R.tot0)), c(null, R.totText)]);
  os.push([]);
  os.push([c('2. Cumulative Collections by Channel & Payment Mode', R.sect)]);
  os.push(heads(['Outlet / Channel', 'Cash (KSh)', 'M-Pesa (KSh)', 'Paybill (KSh)', 'Credit (KSh)', 'Recorded Collections (KSh)', 'Share of Total (%)']));
  osHeights[os.length] = 26;
  // channel labels: the client's, while every sale of that place is from their sheets
  const chanOrder = [...new Set([...P('sales', 2).map((p) => p.loc!).filter(Boolean), ...order])].filter((id) => sRows.has(id));
  const chanLabel = (id: string, tab: 'sales' | 'combined', section: number) => {
    const p = P(tab, section).find((x) => x.loc === id);
    const ds = salesLines.filter((s) => s.loc === id).map((s) => s.d).sort();
    if (p && salesLines.filter((s) => s.loc === id).every((s) => s.paper)) return String(p.cells[0]);
    const base = shortOf(id);
    return ds.length ? `${base} (${span(ds[0], ds[ds.length - 1]).replace(/ \d{4}$/, '')})` : base;
  };
  const cFirst = os.length + 1, cTotal = cFirst + chanOrder.length;
  const chanAt = new Map<string, number>();
  const grand = colSum(7);
  for (const id of chanOrder) {
    const n = os.length + 1, rows = sRows.get(id)!;
    const s = (k: number) => f(`${rows.map((x) => `${col(k)}${x}`).join('+')}`, rows.reduce((a, x) => a + num((os[x - 1][k] as Cell).v), 0), R.n0);
    const tot = rows.reduce((a, x) => a + num((os[x - 1][7] as Cell).v), 0);
    os.push([c(chanLabel(id, 'sales', 2), R.text), s(3), s(4), s(5), s(6), s(7), f(`F${n}/$F$${cTotal}`, grand ? tot / grand : 0, R.pct)]);
    osHeights[n] = 22;
    chanAt.set(id, n);
  }
  const chanSum = (k: number) => chanOrder.reduce((a, id) => a + num((os[chanAt.get(id)! - 1][k] as Cell).v), 0);
  os.push([c('Total', R.totText), ...[1, 2, 3, 4, 5].map((k) => f(`SUM(${col(k)}${cFirst}:${col(k)}${cTotal - 1})`, chanSum(k), R.tot0)),
    f(`SUM(G${cFirst}:G${cTotal - 1})`, grand ? 1 : 0, R.totText)]);
  const osCharts: Chart[] = chanOrder.length ? [{
    kind: 'stacked', title: `Collections by Channel & Payment Mode (${osSpan})`, catTitle: 'Outlet / Channel', valTitle: 'KSh',
    cats: { col: 0, rows: [cFirst - 1, cTotal - 2], labels: chanOrder.map((id) => String((os[chanAt.get(id)! - 1][0] as Cell).v)) },
    series: [1, 2, 3, 4].map((k) => ({ nameAt: [cFirst - 2, k] as [number, number], name: ['Cash (KSh)', 'M-Pesa (KSh)', 'Paybill (KSh)', 'Credit (KSh)'][k - 1], col: k,
      values: chanOrder.map((id) => num((os[chanAt.get(id)! - 1][k] as Cell).v)) })),
    at: [cTotal + 3, 0], size: [18, 10],
  }] : [];

  // ---- Combined Summary
  const cs: Row[] = [];
  const farmDays = (lines.get('FARM') ?? []).map((l) => l.d);
  const lastDay = allDays[allDays.length - 1] ?? b.to;
  cs.push([c('TUALA FARM: CONSOLIDATED EGG STOCK AND PAYMENT SUMMARY', R.title)]);
  cs.push([c(`Period: ${allDays.length ? ddmm(allDays[0]) : ''} – ${ddmm(lastDay)}${farmDays.length ? ` (Farm updated through ${ddmm(farmDays[farmDays.length - 1])})` : ''} | Cracked Rate: KSh ${oc}/tray (Outlets) & KSh ${fc}/tray (Farm).`, R.sub)]);
  cs.push([]);
  cs.push([c('1. Daily Combined Stock Totals (Trays): Places that entered that day', R.sect)]);
  cs.push(heads(['Date (places that entered that day)', 'Total Opening (Trays)', 'Opening Loose (Eggs)', 'Farm Produced (Trays)', 'Shop / Mobile Receipts (Trays)', 'Total Sales (Trays)',
    'Transfers Out (Trays)', 'Damaged / Loss / Kit (Trays)', 'Total Closing (Trays)', 'Closing Loose (Eggs)']));
  const csHeights: Record<number, number> = { [cs.length]: 26 };
  const dFirst = cs.length + 1;
  const ref = (k: string, ids: string[], d: string, val: (id: string) => number, s: number) => {
    const refs = ids.map((id) => `${q(LB)}!${k}${at.get(`${id}|${d}`)}`);
    return refs.length ? f(refs.join('+'), ids.reduce((a, id) => a + val(id), 0), s) : c(0, s);
  };
  /** the day's closing total, blank when any place that day has no closing count (a missing count is not 0) */
  const closeRef = (k: string, ids: string[], d: string, val: (id: string) => number) =>
    ids.length && ids.every((id) => lineAt(id, d)!.closeT != null) ? ref(k, ids, d, val, R.n2) : c(null, R.n2);
  for (const d of sumDays) {
    const ids = active.filter((id) => at.has(`${id}|${d}`));
    const farm = ids.filter(isFarm), rest = ids.filter((id) => !isFarm(id));
    const p = P('combined', 1).find((x) => x.d === d);
    const label = p ? String(p.cells[0]) : `${ddmm(d)} (${ids.map(shortOf).join(', ')})`;
    const L = (id: string) => lineAt(id, d)!;
    cs.push([c(label, R.text),
      ref('C', ids, d, (id) => opsVal(id, d), R.n2), ref('D', ids, d, (id) => L(id).opsE, R.n2),
      ref('E', farm, d, (id) => L(id).inT ?? 0, R.n2), ref('E', rest, d, (id) => L(id).inT ?? 0, R.n2),
      ref('G', ids, d, (id) => L(id).sales, R.n00), ref('H', ids, d, (id) => L(id).out, R.n2), ref('I', ids, d, (id) => L(id).dmg, R.n2),
      closeRef('J', ids, d, (id) => L(id).closeT ?? 0), closeRef('K', ids, d, (id) => L(id).closeE ?? 0)]);
    csHeights[cs.length] = 22;
  }
  const dLast = cs.length;
  const dsum = (k: number) => f(`SUM(${col(k)}${dFirst}:${col(k)}${dLast})`, cs.slice(dFirst - 1, dLast).reduce((a, x) => a + num((x[k] as Cell).v), 0), k === 5 ? R.tot00 : R.tot2);
  cs.push([c('Total', R.totText), c(null, R.totText), c(null, R.totText), dsum(3), dsum(4), dsum(5), dsum(6), dsum(7), c(null, R.totText), c(null, R.totText)]);
  // in place of the blank row, so every row below keeps its place (16 Dec 2026, v1.5.0)
  cs.push([c('Each day adds up only the places that entered that day, named after the date. Places with nothing entered, and eggs on the way between places, are not in these totals. A closing total is blank when a place that day has no closing count.', R.sub)]);
  const sumSpan = lbSpan;
  cs.push([c(`2. Cumulative Stock Summary by Location & Mobile (${sumSpan})`, R.sect)]);
  cs.push(heads(['Location / Channel', 'Manager / Notes', 'Starting Ops (Trays)', 'Total Produced / Received (Trays)', 'Total Sales (Trays)',
    'Total Transfers Out (Trays)', 'Damaged / Loss / Kit (Trays)', 'Latest Closing Stock']));
  csHeights[cs.length] = 26;
  const lFirst = cs.length + 1;
  const locRows = new Map<string, number>();
  for (const id of active) {
    const ls = lines.get(id)!, [first, last] = block.get(id)!, p = P('combined', 2).find((x) => x.loc === id);
    const allPaper = ls.every((l) => l.paper), app = ls.filter((l) => !l.paper);
    const appNote = app.length ? `App records: ${span(app[0].d, app[app.length - 1].d)}` : '';
    const note = p ? (allPaper ? String(p.cells[1] ?? '') : `${p.cells[1] ?? ''}; ${appNote}`) : appNote;
    const lastL = ls[ls.length - 1];
    const latest = lastL.paper && p && allPaper ? String(p.cells[7] ?? '')
      : lastL.closeT != null ? `${tl(lastL.closeT * TRAY + (lastL.closeE ?? 0))} (${ddmm(lastL.d).slice(0, 5)})` : `No closing count (${ddmm(lastL.d).slice(0, 5)})`;
    const sumv = (k: 'inT' | 'sales' | 'out' | 'dmg') => ls.reduce((a, l) => a + (l[k] ?? 0), 0);
    cs.push([c(p ? String(p.cells[0]) : shortOf(id), R.text), c(note, R.text), f(`${q(LB)}!C${first}`, ls[0].opsFromPrev ? 0 : ls[0].opsT ?? 0, R.n2),
      f(`SUM(${q(LB)}!E${first}:E${last})`, sumv('inT'), R.n2), f(`SUM(${q(LB)}!G${first}:G${last})`, sumv('sales'), R.n00),
      f(`SUM(${q(LB)}!H${first}:H${last})`, sumv('out'), R.n2), f(`SUM(${q(LB)}!I${first}:I${last})`, sumv('dmg'), R.n2), c(latest, R.note)]);
    csHeights[cs.length] = 22;
    locRows.set(id, cs.length);
  }
  const lLast = cs.length;
  const lsum = (k: number) => f(`SUM(${col(k)}${lFirst}:${col(k)}${lLast})`, cs.slice(lFirst - 1, lLast).reduce((a, x) => a + num((x[k] as Cell).v), 0), k === 4 ? R.tot00 : R.tot2);
  cs.push([c('Total', R.totText), c(null, R.totText), c(null, R.totText), lsum(3), lsum(4), lsum(5), lsum(6), c(null, R.totText)]);
  cs.push([]);
  cs.push([c(`3. Consolidated Collections by Channel & Payment Mode (${sumSpan})`, R.sect)]);
  cs.push(heads(['Payment Channel', 'Cash (KSh)', 'M-Pesa (KSh)', 'Paybill (KSh)', 'Credit (KSh)', 'Total Collections (KSh)', 'Share of Collections (%)']));
  csHeights[cs.length] = 26;
  const mOrder = [...new Set([...P('combined', 3).map((p) => p.loc!).filter(Boolean), ...chanOrder])].filter((id) => chanAt.has(id));
  const mFirst = cs.length + 1, mTotal = mFirst + mOrder.length;
  for (const id of mOrder) {
    const n = cs.length + 1, src = chanAt.get(id)!;
    const v = (k: number) => num((os[src - 1][k] as Cell).v);
    cs.push([c(chanLabel(id, 'combined', 3), R.text), ...[1, 2, 3, 4, 5].map((k) => f(`${q(OS)}!${col(k)}${src}`, v(k), R.n0)), f(`F${n}/$F$${mTotal}`, grand ? v(5) / grand : 0, R.pct)]);
    csHeights[n] = 22;
  }
  cs.push([c('Total', R.totText), ...[1, 2, 3, 4, 5].map((k) => f(`SUM(${col(k)}${mFirst}:${col(k)}${mTotal - 1})`, cs.slice(mFirst - 1, mTotal - 1).reduce((a, x) => a + num((x[k] as Cell).v), 0), R.tot0)),
    f(`SUM(G${mFirst}:G${mTotal - 1})`, grand ? 1 : 0, R.totText)]);
  const csCharts: Chart[] = active.length ? [{
    kind: 'clustered', title: `Cumulative Sales vs. Receipts/Production by Location & Mobile (${sumSpan.replace(/ \d{4}$/, '')})`, catTitle: 'Location / Channel', valTitle: 'Trays',
    cats: { col: 0, rows: [lFirst - 1, lLast - 1], labels: active.map((id) => String((cs[locRows.get(id)! - 1][0] as Cell).v)) },
    series: [3, 4].map((k) => ({ nameAt: [lFirst - 2, k] as [number, number], name: k === 3 ? 'Total Produced / Received (Trays)' : 'Total Sales (Trays)', col: k,
      values: active.map((id) => num((cs[locRows.get(id)! - 1][k] as Cell).v)) })),
    at: [mTotal + 3, 0], size: [19, 10],
  }] : [];

  // ---- Cracked Pricing & Valuation
  const cr: Row[] = [];
  cr.push([c(`CRACKED EGG PRICING RULES & VALUATION (OUTLETS @ KSH ${oc} | FARM @ KSH ${fc})`, R.title)]);
  cr.push([c(`Applies KSh ${oc}/tray for outlet cracked eggs and KSh ${fc}/tray for farm cracked eggs (1 tray = 30 eggs).`, R.sub)]);
  cr.push([]);
  cr.push([c('1. Cracked Egg Pricing Benchmark', R.sect)]);
  cr.push(heads(['Location Tier', 'Cracked Price per Tray (KSh)', 'Implied Price per Egg (KSh)', 'Application Rule']));
  const crHeights: Record<number, number> = { [cr.length]: 26 };
  const shops = [...new Set([...chanOrder, ...order])].filter((id) => byId.get(id)?.kind === 'shop' || (!isFarm(id) && !isVan(id) && byId.has(id))).map(shortOf);
  cr.push([c(`Outlets (${shops.join(', ')})`, R.text), c(oc, R.n0), f('B6/30', oc / TRAY, R.n00), c('Used for cracked trays sold/reported at outlets', R.note)]);
  cr.push([c(lbl('FARM'), R.text), c(fc, R.n0), f('B7/30', fc / TRAY, R.n00), c('Used for cracked trays at the farm', R.note)]);
  crHeights[6] = 22; crHeights[7] = 22;
  cr.push([]);
  cr.push([c('2. Cracked Egg Valuation Across Recorded Entries', R.sect)]);
  cr.push(heads(['Date', 'Location / Outlet', 'Tier', 'Cracked Trays', 'Unit Price (KSh/Tr)', 'Expected Cracked Value (KSh)', 'Reported Cracked Value in Msg/Form (KSh)', 'Unrecorded / Difference (KSh)', 'Notes']));
  crHeights[cr.length] = 26;
  const kFirst = cr.length + 1;
  // rep: what was taken for the cracked eggs; null when they were sold inside a sale with other eggs, so it is not known
  const crRows: { tier: string; trays: number; rep: number | null; cells: Val[] }[] = P('cracked', 2).map((p) => ({ tier: String(p.cells[2]), trays: num(p.cells[3]), rep: num(p.cells[6]), cells: p.cells }));
  for (const x of r.cracked.filter((y) => !covered(y.d) && !stillOpen(y.loc, y.d))) {
    const tier = isFarm(x.loc) ? 'Farm' : 'Outlet';
    crRows.push({ tier, trays: x.eggs / TRAY, rep: x.mixed ? null : x.value ?? 0, cells: [ddmm(x.d), shortOf(x.loc), tier, x.eggs / TRAY, null, null, null, null,
      x.mixed ? `${x.eggs} cracked eggs, sold in ${x.mixed} sale${x.mixed === 1 ? '' : 's'} together with other eggs, so the price of the cracked eggs alone is not recorded` : `${x.eggs} cracked eggs sold, as entered in the app`] });
  }
  for (const x of crRows) {
    const n = cr.length + 1, price = x.tier === 'Farm' ? fc : oc;
    cr.push([c(x.cells[0], R.text), c(x.cells[1], R.text), c(x.cells[2], R.note), c(x.trays, R.n00), f(x.tier === 'Farm' ? '$B$7' : '$B$6', price, R.n0),
      f(`D${n}*E${n}`, x.trays * price, R.n0), c(x.rep, R.n0), x.rep == null ? c(null, R.n0) : f(`F${n}-G${n}`, x.trays * price - x.rep, R.n0), c(x.cells[8], R.note)]);
    crHeights[n] = 22;
  }
  const kLast = cr.length;
  const kSum = (k: number, v: number, s: number) => f(`SUM(${col(k)}${kFirst}:${col(k)}${kLast})`, v, s);
  cr.push([c('Total', R.totText), c(null, R.totText), c(null, R.totText), kSum(3, crRows.reduce((a, x) => a + x.trays, 0), R.tot00), c(null, R.totText),
    kSum(5, crRows.reduce((a, x) => a + x.trays * (x.tier === 'Farm' ? fc : oc), 0), R.tot0), kSum(6, crRows.reduce((a, x) => a + (x.rep ?? 0), 0), R.tot0),
    kSum(7, crRows.reduce((a, x) => a + (x.rep == null ? 0 : x.trays * (x.tier === 'Farm' ? fc : oc) - x.rep), 0), R.tot0), c(null, R.totText)]);

  // ---- Transfers & Reconciliation
  const tr: Row[] = [];
  tr.push([c('TRANSFER LOG & ARITHMETIC RECONCILIATION NOTES', R.title)]);
  tr.push([c('Verification of Farm-to-Shop dispatches, Mobile transfers, Mobile-to-Fedha deliveries, cracked pricing, and variances.', R.sub)]);
  tr.push([]);
  tr.push([c('1. Stock Transfers & Mobile Allocation Log', R.sect)]);
  tr.push(heads(['Transfer Date', 'From', 'To', 'Driver / Channel', 'Transferred (Trays)', 'Received / Logged (Trays)', 'Receipt Date', 'Status']));
  const trHeights: Record<number, number> = { [tr.length]: 26 };
  const tFirst = tr.length + 1;
  const tRows: Val[][] = P('transfers', 1).map((p) => p.cells);
  for (const x of r.transfers.filter((y) => !covered(y.d))) {
    const got = x.status === 'received';
    tRows.push([ddmm(x.d), lbl(x.from), lbl(x.to), x.note ?? '', x.sent / TRAY, got ? (x.recv ?? 0) / TRAY : null, got && x.received_d ? ddmm(x.received_d) : '',
      !got ? 'In transit' : x.recv === x.sent ? 'Received in full' : `Received ${tl(x.recv ?? 0)} of ${tl(x.sent)}${x.recv_dmg ? `; ${x.recv_dmg} eggs damaged on arrival` : ''}`]);
  }
  for (const v of tRows) {
    tr.push([c(v[0], R.text), c(v[1], R.text), c(v[2], R.note), c(v[3], R.note), c(num(v[4]), R.n2), v[5] == null ? c(null, R.n2) : c(num(v[5]), R.n2), c(v[6], R.note), c(v[7], R.note)]);
    trHeights[tr.length] = 22;
  }
  const tLast = tr.length;
  tr.push([c('Total', R.totText), c(null, R.totText), c(null, R.totText), c(null, R.totText),
    f(`SUM(E${tFirst}:E${tLast})`, tRows.reduce((a, v) => a + num(v[4]), 0), R.tot2), f(`SUM(F${tFirst}:F${tLast})`, tRows.reduce((a, v) => a + num(v[5]), 0), R.tot2),
    c(null, R.totText), c(null, R.totText)]);
  tr.push([]);
  tr.push([c('2. Stock, Pricing & Payment Variance Audit Log', R.sect)]);
  tr.push(heads(['Date', 'Location / Channel', 'Manager / Notes', 'Reported Value', 'Expected / Benchmark', 'Variance', 'Explanation']));
  trHeights[tr.length] = 26;
  const audit: Val[][] = P('transfers', 2).map((p) => p.cells);
  // from the app: each closing count that differs from what the day's records add up to
  for (const id of active) {
    for (const l of lines.get(id)!.filter((x) => !x.paper && x.closeT != null && !isVan(id))) {
      const opsE = opsVal(id, l.d) * TRAY + l.opsE, inE = (l.inT ?? 0) * TRAY + l.inE;
      const exp = opsE + inE - (l.sales + l.out + l.dmg) * TRAY, rep = l.closeT! * TRAY + (l.closeE ?? 0), diff = Math.round(rep - exp);
      if (diff === 0) continue;
      audit.push([ddmm(l.d), `${shortOf(id)} Stock Check`, '', tl(rep), tl(exp), `${diff > 0 ? '+' : ''}${diff} eggs (${diff > 0 ? '+' : ''}${(diff / TRAY).toFixed(2)}tr)`,
        `${tl(opsE)} open + ${tl(inE)} in - ${tl((l.sales) * TRAY)} sold - ${tl(l.out * TRAY)} out - ${tl(l.dmg * TRAY)} damaged = ${tl(exp)} expected vs ${tl(rep)} counted`]);
    }
  }
  for (const v of audit) { tr.push([c(v[0], R.text), c(v[1], R.text), c(v[2], R.note), c(v[3], R.note), c(v[4], R.note), c(v[5], R.note), c(v[6], R.note)]); trHeights[tr.length] = 22; }

  // ---- House Flock & Production
  const hs: Row[] = [];
  const hp = paper.filter((p) => p.tab === 'house').sort((x, y) => x.seq - y.seq);
  const houseLabel = new Map<string, string>();
  for (const p of hp) if (p.house) houseLabel.set(p.house, String(p.cells[1]));
  const appHouse = r.houses.filter((x) => !covered(x.d));
  const hDays = [...new Set([...hp.map((p) => p.d!), ...appHouse.map((x) => x.d)])].sort();
  hs.push([c(`POULTRY HOUSE FLOCK, FEED, WATER & EGG GRADING (${hDays.length ? span(hDays[0], hDays[hDays.length - 1]).toUpperCase() : ''})`, R.title)]);
  const hNames = [...new Set([...hp.map((p) => String(p.cells[1])), ...appHouse.map((x) => houseLabel.get(x.house) ?? x.name)])];
  hs.push([c(`${appHouse.length ? 'House records' : 'Farm sheets'} for ${hNames.join(' and ')} through ${hDays.length ? ddmm(hDays[hDays.length - 1]) : ''} (1 tray = 30 eggs; farm cracked rate KSh ${fc}/tray).`, R.sub)]);
  const hHeights: Record<number, number> = {};
  // birds: carried on from the client's last closing count for the house, less deaths entered since; else from the flock placed
  const birdsAt = (h: HouseDay) => {
    const last = hp.filter((p) => p.section === 1 && p.house === h.house && p.d! < h.d).pop();
    if (last) {
      const since = r.deaths.filter((m) => m.house === h.house && m.d > last.d! && m.d < h.d).reduce((a, m) => a + m.birds, 0);
      return num(last.cells[3]) - num(last.cells[4]) - since;
    }
    return h.hens != null ? h.hens - h.dead_before : null;
  };
  type Sec = { kind: 1 | 2; d: string; rows: Val[][] };
  const secs: Sec[] = [];
  for (const p of hp) {
    const s = secs.find((x) => x.kind === p.section && x.d === p.d);
    if (s) s.rows.push(p.cells); else secs.push({ kind: p.section as 1 | 2, d: p.d!, rows: [p.cells] });
  }
  for (const d of [...new Set(appHouse.map((x) => x.d))].sort()) {
    const hsd = appHouse.filter((x) => x.d === d).sort((x, y) => x.sort - y.sort);
    secs.push({ kind: 1, d, rows: hsd.map((h) => [ddmm(d), houseLabel.get(h.house) ?? h.name,
      h.age_weeks != null && h.placed_on ? Math.round(h.age_weeks * 7) + daysBetween(h.placed_on, d) : null, birdsAt(h), h.deaths, null,
      (h.n ?? 0) + (h.b ?? 0) + (h.j ?? 0) + (h.c ?? 0) + (h.dmg ?? 0), null, null, h.feed_kg, h.water_l]) });
    secs.push({ kind: 2, d, rows: hsd.map((h) => [ddmm(d), houseLabel.get(h.house) ?? h.name, h.n ?? 0, h.b ?? 0, h.j ?? 0, h.c ?? 0, h.dmg ?? 0]) });
  }
  secs.forEach((s, i) => {
    hs.push([]);
    hs.push([c(`${i + 1}. ${s.kind === 1 ? 'Bird Stock, Laying %, Feed & Water' : 'Egg Grading Breakdown'}, ${ddmm(s.d)}`, R.sect)]);
    if (s.kind === 1) {
      hs.push(heads(['Date', 'House', 'Age (Days)', 'Opening Birds (OPS)', 'Mortality (MORT)', 'Closing Birds (CLS)', 'Eggs Produced (PRO, pcs)', 'Eggs Produced (Trays)', 'Laying % (PRO/OPS)', 'Feed (kg)', 'Water (L)']));
      hHeights[hs.length] = 26;
      const a = hs.length + 1;
      for (const v of s.rows) {
        const n = hs.length + 1, ops = v[3] == null ? null : num(v[3]), pro = num(v[6]);
        hs.push([c(v[0], R.text), c(v[1], R.text), c(v[2], R.n2), c(ops, R.n2), c(num(v[4]), R.n2), ops == null ? c(null, R.n2) : f(`D${n}-E${n}`, ops - num(v[4]), R.n2), c(pro, R.n2),
          f(`G${n}/30`, pro / TRAY, R.n00), ops ? f(`G${n}/D${n}`, pro / ops, R.pct) : c(null, R.pct), c(v[9] ?? null, R.n2), c(v[10] ?? null, R.n2)]);
        hHeights[n] = 22;
      }
      const z = hs.length, S = (k: number) => s.rows.reduce((acc, v) => acc + num(v[k]), 0);
      const ops = S(3), pro = S(6);
      hs.push([c('Total', R.totText), c(null, R.totText), c(null, R.totText), f(`SUM(D${a}:D${z})`, ops, R.tot2), f(`SUM(E${a}:E${z})`, S(4), R.tot2),
        f(`SUM(F${a}:F${z})`, ops - S(4), R.tot2), f(`SUM(G${a}:G${z})`, pro, R.tot2), f(`SUM(H${a}:H${z})`, pro / TRAY, R.tot00),
        f(`G${z + 1}/D${z + 1}`, ops ? pro / ops : 0, R.totPct), f(`SUM(J${a}:J${z})`, S(9), R.tot2), f(`SUM(K${a}:K${z})`, S(10), R.tot2)]);
    } else {
      hs.push(heads(['Date', 'House', 'Normals (pcs)', 'Big (pcs)', 'Jumbo (pcs)', 'Cracks (pcs)', 'Damages (pcs)', 'Total Graded (pcs)', 'Total Trays (30/tr)', `Cracked Value @ KSh ${fc}/tr`]));
      hHeights[hs.length] = 26;
      const a = hs.length + 1;
      for (const v of s.rows) {
        const n = hs.length + 1, tot = [2, 3, 4, 5, 6].reduce((acc, k) => acc + num(v[k]), 0);
        hs.push([c(v[0], R.text), c(v[1], R.text), ...[2, 3, 4, 5, 6].map((k) => c(num(v[k]), R.n2)), f(`SUM(C${n}:G${n})`, tot, R.n2),
          f(`H${n}/30`, tot / TRAY, R.n00), f(`(F${n}/30)*${fc}`, (num(v[5]) / TRAY) * fc, R.n00)]);
        hHeights[n] = 22;
      }
      const z = hs.length, S = (k: number) => s.rows.reduce((acc, v) => acc + num(v[k]), 0), tot = [2, 3, 4, 5, 6].reduce((acc, k) => acc + S(k), 0);
      hs.push([c('Total', R.totText), c(null, R.totText), ...[2, 3, 4, 5, 6].map((k) => f(`SUM(${col(k)}${a}:${col(k)}${z})`, S(k), R.tot2)),
        f(`SUM(H${a}:H${z})`, tot, R.tot2), f(`SUM(I${a}:I${z})`, tot / TRAY, R.tot00), f(`SUM(J${a}:J${z})`, (S(5) / TRAY) * fc, R.tot00)]);
    }
  });

  return [
    { name: TABS[0], rows: cs, widths: [56, 56, 24, 37, 34, 31, 32, 36, 25, 24], freeze: 'A6', heights: csHeights, charts: csCharts },
    { name: TABS[1], rows: lb, widths: [33, 28, 15, 14, 31, 30, 17, 34, 32, 28, 27, 28, 20, 56], freeze: 'A6', heights: lbHeights },
    { name: TABS[2], rows: os, widths: [56, 24, 26, 17, 16, 30, 22, 30, 56], freeze: 'A6', heights: osHeights, charts: osCharts },
    { name: TABS[3], rows: cr, widths: [52, 32, 31, 51, 23, 32, 44, 33, 56], freeze: 'A6', heights: crHeights },
    { name: TABS[4], rows: tr, widths: [50, 33, 28, 56, 56, 29, 56, 56], freeze: 'A6', heights: trHeights },
    { name: TABS[5], rows: hs, widths: [54, 13, 17, 23, 20, 23, 28, 25, 23, 30, 14], freeze: 'A6', heights: hHeights },
  ];
}

/** A day from the app's records, in the farm's trays and loose eggs. */
function appLine(x: BookRow, id: string, label: string, van: boolean, notes: string[]): Line {
  const split = (eggs: number) => { const e = Math.round(eggs), t = Math.floor(e / TRAY); return [t, e - t * TRAY] as const; };
  const ops = van ? x.book_open : x.open_cnt ?? x.prev_close ?? x.book_open;
  const inn = x.recv_xfer + x.collected + x.taken_in;
  const close = van ? ops + inn - x.sold - x.sent - x.issued - x.broken : x.close_cnt;
  const [oT, oE] = split(ops), [iT, iE] = split(inn);
  const cl = close == null ? null : split(close);
  return {
    d: x.d, loc: id, label, paper: false, opsT: oT, opsE: oE, inT: iT, inE: iE,
    sales: x.sold / TRAY, out: (x.sent + x.issued) / TRAY, dmg: x.broken / TRAY,
    closeT: cl ? cl[0] : null, closeE: cl ? cl[1] : null, note: ['Entered in the app', ...notes].join('; '),
  };
}
