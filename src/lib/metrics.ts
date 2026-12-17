// Everything the dashboards show is derived here from the dashboard payload.
// Pure functions: easy to test, no network.
import { addDays, daysBetween, dlabel, dshort, eggs, kes, n0, pct, range } from './format';
import type { Dashboard, House, Item, Q, Role, Sev, StockKind } from './types';
import { expectedLay, guideFits, realisticTarget } from './knowledge';

/** Grades staff record. Big eggs count as Normal (Big is kept only for older records). */
export const ITEMS: Item[] = ['N', 'J', 'C'];
export const ITEM_NAME: Record<Item, string> = { N: 'Normal eggs', B: 'Big eggs', J: 'Jumbo / double yolk', C: 'Cracked (sellable)' };
/** Grade keys in the order the paper books use. */
export const GRADES = [['n', 'Normal'], ['j', 'Jumbo / double yolk'], ['c', 'Cracked (sellable)']] as const;
export const Z = (): Q => ({ n: 0, b: 0, c: 0, j: 0 });
export const tot = (q: Q) => q.n + (q.b ?? 0) + q.c + q.j;
export const add = (a: Q, b: Q, k = 1): Q => ({ n: a.n + k * b.n, b: (a.b ?? 0) + k * (b.b ?? 0), c: a.c + k * b.c, j: a.j + k * b.j });
/** "3 tr normal · 1 tr big · 5 jumbo · 12 cracked" */
export const mix = (q: Q) => [q.n && `${eggs(q.n)} normal`, q.b && `${eggs(q.b)} big`, q.j && `${q.j} jumbo`, q.c && `${eggs(q.c)} cracked`].filter(Boolean).join(' · ') || 'none';
const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + (Number(f(x)) || 0), 0);

/* ---------------- buffer bands (feed & water tank) ---------------- */
export type BandKey = 'full' | 'good' | 'watch' | 'low' | 'none';
export interface Band { key: BandKey; min: number; label: string; color: string; sev: Sev | 'ok' }
export const BANDS: Band[] = [
  { key: 'full', min: 1, label: 'Full buffer', color: '--f-full', sev: 'ok' },
  { key: 'good', min: 0.75, label: 'Good', color: '--f-good', sev: 'ok' },
  { key: 'watch', min: 0.5, label: 'Watch', color: '--f-watch', sev: 'amber' },
  { key: 'low', min: 0.25, label: 'Low', color: '--f-low', sev: 'orange' },
  { key: 'none', min: -Infinity, label: 'No buffer', color: '--f-none', sev: 'red' },
];
export const band = (level: number) => BANDS.find((b) => level >= b.min)!;

/* ---------------- locations, accounts ---------------- */
export const locName = (D: Dashboard, id: string | null | undefined) => D.locations.find((l) => l.id === id)?.name ?? '';
export const locShort = (D: Dashboard, id: string | null | undefined) => D.locations.find((l) => l.id === id)?.short ?? '';
export const accName = (D: Dashboard, id: string) => D.accounts.find((a) => a.id === id)?.name ?? id;
export const cashAcc = (loc: string) => `CASH:${loc}`;
export const LOC_COLORS: Record<string, string> = { FARM: '--l-farm', VAN: '--l-van', TUALA: '--l-tuala', RAYAN: '--l-rayan', LUCKY: '--l-lucky' };
export const locColor = (id: string) => LOC_COLORS[id] ?? '--muted';
/** The owner views and sets up; staff enter the day's records. The database enforces the same rule. */
export const canEnter = (D: Dashboard) => D.me.role !== 'owner';
/** The mobile van: no opening or closing counts, ends each day empty. */
export const isVan = (D: Dashboard, loc: string | null | undefined) => D.locations.find((l) => l.id === loc)?.kind === 'van';
/** Where this person sells: an attendant's or the van's own place, or the farm counter for the production clerk (24 Nov 2026). */
export const counterOf = (D: Dashboard): string | null => D.me.role === 'pos' ? D.me.location_id
  : D.me.role === 'clerk' && D.locations.some((l) => l.id === 'FARM') ? 'FARM' : null;
/** Counts and cash are blind for the people at a counter: attendants, the van and the production clerk at the farm counter. */
export const countsBlind = (D: Dashboard) => D.me.role === 'pos' || D.me.role === 'clerk';
/** Feed per house per day: what the store issued and what was recorded eaten. */
export function feedHouse(D: Dashboard, day: string, house?: string) {
  const rows = (D.feed_houses ?? []).filter((r) => r.d === day && (!house || r.house_id === house));
  return { issued: rows.reduce((a, r) => a + +r.issued, 0), eaten: rows.reduce((a, r) => a + +r.eaten, 0) };
}
/** Feed left in a house: issued to it since feed eaten began, less what was eaten. Null when not known yet. */
export const feedLeft = (D: Dashboard, house: string): number | null => { const r = (D.feed_left ?? []).find((x) => x.house_id === house); return r ? +r.kg : null; };
/** Feed with the production clerk (2 Dec 2026): what reached them from the store since feed eaten began, less what the houses ate. Null when not known. */
export const feedWithClerk = (D: Dashboard): number | null => (D.feed_pool ? +D.feed_pool.received - +D.feed_pool.eaten : null);
/** ISO weekday of a YYYY-MM-DD date: 1 = Monday … 7 = Sunday. */
export const isoDow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() || 7;
/** A sales point's regular closing day (Sunday unless changed in the database). */
export const closedToday = (D: Dashboard, l: { closed_dow?: number[] | null }) => (l.closed_dow ?? []).includes(isoDow(D.today));

/* ---------------- stock ---------------- */
export function stockNow(D: Dashboard, loc: string): Q {
  const r = D.stock.find((s) => s.location_id === loc);
  return r ? { n: r.n, b: r.b ?? 0, c: r.c, j: r.j } : Z();
}
export interface Ledger { open: Q; coll: Q; recv: Q; out: Q; iss: Q; sold: Q; brk: Q; adj: Q; close: Q }
/** Opening → closing stock sheet for one location and day. Moves out are returned as positive numbers. */
export function dayLedger(D: Dashboard, loc: string, day: string): Ledger {
  const rows = D.stock_daily.filter((r) => r.location_id === loc);
  const after = rows.filter((r) => r.d >= day).reduce((a, r) => add(a, r), Z());
  const open = add(stockNow(D, loc), after, -1);
  const k = (kind: StockKind, sign = 1) => rows.filter((r) => r.d === day && r.kind === kind).reduce((a, r) => add(a, r, sign), Z());
  const L = { open, coll: k('coll'), recv: k('recv'), out: k('out', -1), iss: k('issue', -1), sold: k('sold', -1), brk: k('brk', -1), adj: k('adj') };
  const close = add(add(add(add(add(add(add(L.open, L.coll), L.recv), L.out, -1), L.iss, -1), L.sold, -1), L.brk, -1), L.adj);
  return { ...L, close };
}

/* ---------------- money ---------------- */
export const balance = (D: Dashboard, acc: string) => D.balances.find((b) => b.account_id === acc)?.balance ?? 0;
export const totalFunds = (D: Dashboard) => sum(D.balances, (b) => b.balance);
export function cashDay(D: Dashboard, acc: string, day: string) {
  const rows = D.money_daily.filter((r) => r.account_id === acc);
  const after = sum(rows.filter((r) => r.d >= day), (r) => r.amount);
  const k = (kind: string) => sum(rows.filter((r) => r.d === day && r.kind === kind), (r) => r.amount);
  const open = balance(D, acc) - after;
  return { open, sales: k('sale'), creditPaid: k('credit_paid'), moveIn: k('move_in'), moveOut: -k('move_out'), fees: -k('fee'), expenses: -k('expense'),
           variance: k('variance'), opening: k('opening'), close: balance(D, acc) - sum(rows.filter((r) => r.d > day), (r) => r.amount) };
}
export function salesOn(D: Dashboard, days: string[], loc?: string) {
  const set = new Set(days);
  const rows = D.sales_daily.filter((r) => set.has(r.d) && (!loc || r.location_id === loc));
  return { value: sum(rows, (r) => r.value), cash: sum(rows, (r) => r.cash), till: sum(rows, (r) => r.till), paybill: sum(rows, (r) => r.paybill),
           credit: sum(rows, (r) => r.credit ?? Math.max(0, r.value - r.cash - r.till - r.paybill)),
           list: sum(rows, (r) => r.list_value ?? r.value),
           cnt: sum(rows, (r) => r.cnt), pcs: sum(rows, (r) => tot(r)), q: { n: sum(rows, (r) => r.n), b: sum(rows, (r) => r.b ?? 0), c: sum(rows, (r) => r.c), j: sum(rows, (r) => r.j) } };
}
export function priceOf(D: Dashboard, q: Q) {
  const s = D.settings;
  const b = q.b ?? 0;
  return Math.round(Math.floor(q.n / 30) * s.tray_n + (q.n % 30) * s.pc_n + Math.floor(b / 30) * (s.tray_b ?? 0) + (b % 30) * (s.pc_b ?? 0)
    + Math.floor(q.c / 30) * s.tray_c + (q.c % 30) * (s.pc_c ?? s.tray_c / 30) + q.j * s.pc_j);
}

/* ---------------- feed ---------------- */
export function feedUsed(D: Dashboard, days: string[]) {
  const set = new Set(days);
  return -sum(D.feed_daily.filter((r) => r.kind === 'use' && set.has(r.d)), (r) => r.kg);
}
/**
 * The feed buffer. A store cannot hold less than nothing, so the buffer stops at
 * 0 bags and 0% (16 Dec 2026). When the book has gone below zero, more feed was
 * given out than was ever recorded coming in (no starting count, deliveries not
 * entered): `gapBags` says by how much, `needsCount` is true, and no order figure
 * or days left are given until the store is counted. `book` keeps the true book
 * figure, which the store count compares with.
 */
export function feedInfo(D: Dashboard) {
  const s = D.settings, book = D.feed_stock, stock = Math.max(0, book), target = s.feed_buffer_kg, level = stock / target, b = band(level);
  const gap = Math.max(0, -book), needsCount = gap > 0;
  const last7 = range(addDays(D.today, -7), addDays(D.today, -1));
  const used7 = feedUsed(D, last7);
  const daily = used7 > 0 ? used7 / 7 : target / 7;
  const cover = needsCount ? NaN : stock / daily;
  const shortKg = Math.max(0, target - stock), bags = needsCount ? 0 : Math.ceil(shortKg / s.bag_kg);
  const toNone = Math.max(0, (stock - 0.25 * target) / daily);
  return { stock, book, gap, gapBags: gap / s.bag_kg, needsCount, target, level, band: b, daily, cover, shortKg, bags, noneDate: addDays(D.today, Math.floor(toNone)), usedToday: feedUsed(D, [D.today]), estimated: used7 <= 0,
           stockBags: stock / s.bag_kg, targetBags: s.feed_buffer_bags ?? target / s.bag_kg, dailyBags: daily / s.bag_kg };
}
/**
 * A feed store count that starts the book (16 Dec 2026): the server marks it (feed_moves.starting); an
 * older server is read from the figures, a count made while the book was below zero.
 */
export const isStartingCount = (x: { starting?: boolean | null; counted: number | string; diff?: number | string; kg?: number | string }) =>
  x.starting != null ? !!x.starting : +x.counted - +(x.diff ?? x.kg ?? 0) < 0;
/** One sentence for every place that shows the feed store while it needs a count. */
export const feedCountNote = (f: ReturnType<typeof feedInfo>) =>
  `The book shows ${n0(f.gapBags)} more bags given out than ever recorded coming in, so it stops at 0. Count the feed store once so the buffer starts from what is there.`;
/* ---------------- the feed mill ---------------- */
/**
 * The raw material store against the recipe: how many tonnes of feed it can
 * mill now, which material runs out first, and how many days that lasts at the
 * recent milling rate (the last 7 days, else the last 30, else 5 tonnes a day).
 */
export function millInfo(D: Dashboard) {
  const mats = (D.raw ?? []).filter((m) => m.active).sort((a, b) => a.sort - b.sort || a.id - b.id);
  const used = mats.filter((m) => Number(m.per_tonne) > 0);
  const recipeKg = sum(mats, (m) => m.per_tonne);
  const each = used.map((m) => ({ ...m, tonnes: Math.max(0, Number(m.stock)) / Number(m.per_tonne) }));
  const limit = each.length ? each.reduce((a, b) => (b.tonnes < a.tonnes ? b : a)) : null;
  const milled = (n: number) => sum((D.mill_daily ?? []).filter((x) => x.d >= addDays(D.today, -n) && x.d < D.today), (x) => x.tonnes);
  const t7 = milled(7), t30 = milled(30);
  const rate = t7 > 0 ? t7 / 7 : t30 > 0 ? t30 / 30 : 0;
  const biggest = Math.max(0, ...(D.mill_daily ?? []).filter((x) => x.d >= addDays(D.today, -30)).map((x) => Number(x.tonnes)));
  const batch = biggest > 0 ? biggest : 5;
  const cap = limit ? limit.tonnes : 0;
  return {
    mats, each, limit, cap, recipeKg, recipeOk: Math.abs(recipeKg - 1000) < 0.001, rate, batch, t7,
    todayTonnes: sum((D.mill_daily ?? []).filter((x) => x.d === D.today), (x) => x.tonnes),
    days: rate > 0 ? cap / rate : null, started: mats.some((m) => Number(m.stock) !== 0) || (D.mill_daily ?? []).length > 0,
  };
}
/** kg of each raw material a milling of `tonnes` takes, and any shortfall. */
export function millNeeds(D: Dashboard, tonnes: number) {
  return millInfo(D).each.map((m) => ({ ...m, need: m.per_tonne * tonnes, short: Math.max(0, m.per_tonne * tonnes - Math.max(0, m.stock)) }));
}

/** Feed in store at the end of each day. */
export function feedHistory(D: Dashboard, days: string[]) {
  return days.map((day) => Math.max(0, D.feed_stock - sum(D.feed_daily.filter((r) => r.d > day), (r) => r.kg)));   // a store never holds less than nothing
}

/* ---------------- water ---------------- */
export function waterOn(D: Dashboard, days: string[], house?: string) {
  const set = new Set(days);
  return sum(D.water_daily.filter((r) => set.has(r.d) && (!house || r.house_id === house)), (r) => r.litres);
}
/**
 * The water tank: the last reading less the water drunk since (3 Nov 2026).
 * Since 16 Dec 2026 the level stops at 100% (a reading above the tank's size is
 * refused), and when the water drunk since the last reading is as much as the
 * reading or more, the tank was almost certainly refilled without a reading:
 * `needsReading` is true and no level, days left or litres to fill are given until
 * the tank is read (as the feed card's "Needs a count").
 */
export function tankInfo(D: Dashboard) {
  const cap = D.settings.tank_capacity_l;
  if (!D.tank) return null;
  const reading = +(D.tank.reading ?? D.tank.litres), drunk = +(D.tank.drunk_since ?? 0);
  const needsReading = drunk > 0 && drunk >= reading;
  const litres = needsReading ? 0 : Math.min(cap, Math.max(0, +D.tank.litres));
  const level = litres / cap, last7 = range(addDays(D.today, -7), addDays(D.today, -1));
  const daily = waterOn(D, last7) / 7;
  return { litres, reading, drunk, needsReading, readOn: D.tank.d,
           cap, level, band: band(level), at: D.tank.recorded_at, daily, cover: !needsReading && daily > 0 ? litres / daily : null };
}
/** The tank's state in a few words, for search and the report: "Tank at 46%" or "Read the tank". */
export const tankLine = (t: NonNullable<ReturnType<typeof tankInfo>>) => (t.needsReading ? 'Read the tank' : `Tank at ${pct(t.level, 0)}`);
/** Why the tank needs reading, in one sentence (16 Dec 2026). */
export const tankReadNote = (t: NonNullable<ReturnType<typeof tankInfo>>) =>
  `${n0(t.drunk)} L drunk since the last reading of ${n0(t.reading)} L on ${dlabel(t.readOn)}, so the tank was probably refilled. Read the tank and record the level.`;

/* ---------------- water meters (16 Dec 2026) ---------------- */
/** What a house's meter shows: cubic metres (the farm's meters, the default) or litres. */
export const meterUnit = (D: Dashboard, house: unknown): 'm3' | 'l' => (D.houses.find((h) => h.id === house)?.meter_unit === 'l' ? 'l' : 'm3');
export const meterSuffix = (u: 'm3' | 'l') => (u === 'l' ? 'L' : 'm³');
export const meterLitres = (u: 'm3' | 'l', amount: number) => Math.round(amount * (u === 'l' ? 1 : 1000) * 1000) / 1000;
/** A reading as it shows on the meter: "1,886.5 m³", "13,400 L". */
export const meterText = (reading: number, u: 'm3' | 'l') => `${(+reading).toLocaleString('en-KE', { maximumFractionDigits: 3 })} ${meterSuffix(u)}`;
/** Water a bird drinks a day, in ml, outside which a meter reading is asked about again before saving. */
export const WATER_ML = { min: 50, max: 600 };
/**
 * What a new meter reading means: the litres since the house's last reading, the days
 * they cover (at least one) and the ml a bird a day; `odd` when that is below 50 ml or
 * above 600 ml. Null with no last reading, a lower reading or a day before the last reading.
 */
export function meterIntake(D: Dashboard, house: string, reading: number, day: string) {
  const m = (D.meters ?? []).find((x) => x.house_id === house);
  if (!m || !Number.isFinite(reading) || reading < +m.reading || day < m.d) return null;
  const litres = meterLitres(meterUnit(D, house), reading - +m.reading);
  const days = Math.max(1, daysBetween(m.d, day)), hens = hensNow(D, house);
  const ml = hens > 0 ? (litres * 1000) / days / hens : null;
  return { litres, days, ml, odd: ml != null && (ml < WATER_ML.min || ml > WATER_ML.max) };
}
/** Yesterday's intake for a house against its average over the 7 days before. */
export function waterTrend(D: Dashboard, house: string) {
  const y = addDays(D.today, -1);
  const prior = range(addDays(y, -7), addDays(y, -1)).map((d) => waterOn(D, [d], house)).filter((v) => v > 0);
  const avg = prior.length ? prior.reduce((a, b) => a + b, 0) / prior.length : 0;
  const yest = waterOn(D, [y], house);
  return { yesterday: yest, avg, days: prior.length, change: avg ? yest / avg - 1 : 0, today: waterOn(D, [D.today], house) };
}
/**
 * Feed set against eggs or water on the days that have both entered (16 Dec 2026, v1.5.0). From
 * settings.feed_eaten_from it is feed eaten per house, on the house-days that also have eggs (or water);
 * before that, feed issued by the store per day, on the days that also have eggs (or water). The same
 * rule as the server's _feed_pairs. `days` is how many days were used, `of` how many were asked for.
 */
export function feedPairs(D: Dashboard, days: string[], other: 'eggs' | 'water') {
  const from = D.settings.feed_eaten_from ?? null;
  const houses = [...new Set([...D.houses.map((h) => h.id), ...(D.feed_houses ?? []).map((r) => r.house_id)])];
  let feed = 0, with_ = 0, eaten = false, issued = false;
  const used = new Set<string>();
  const of = (d: string, h?: string) => (other === 'eggs' ? produced(D, [d], h) : waterOn(D, [d], h));
  for (const d of days) {
    if (from && d >= from) {
      for (const h of houses) {
        const e = feedHouse(D, d, h).eaten, o = of(d, h);
        if (e > 0 && o > 0) { feed += e; with_ += o; used.add(d); eaten = true; }
      }
    } else {
      const f = feedUsed(D, [d]), o = of(d);
      if (f > 0 && o > 0) { feed += f; with_ += o; used.add(d); issued = true; }
    }
  }
  return { feed, other: with_, days: used.size, of: days.length, basis: eaten && issued ? 'mixed' as const : eaten ? 'eaten' as const : issued ? 'issued' as const : null };
}
/** Litres of water per kg of feed, on the days with both entered (feedPairs). Null when no day has both. */
export function waterFeedRatio(D: Dashboard, days: string[]) {
  const p = feedPairs(D, days, 'water');
  return p.feed > 0 && p.other > 0 ? p.other / p.feed : null;
}
/** "on the 5 days with both feed and eggs entered", when not every day was used; '' when every day was. */
export const pairDays = (p: { days: number; of: number }, what: string) =>
  p.days && p.days < p.of ? `on the ${p.days} day${p.days === 1 ? '' : 's'} with both ${what} entered` : '';

/* ---------------- flock ---------------- */
export function collected(D: Dashboard, days: string[], house?: string): Q {
  const set = new Set(days);
  return D.farm_daily.filter((r) => set.has(r.d) && (!house || r.house_id === house)).reduce((a, r) => add(a, r), Z());
}
/** Damaged / broken eggs found at collection: laid, but never in stock. */
export function damagedAtFarm(D: Dashboard, days: string[], house?: string) {
  const set = new Set(days);
  return sum(D.farm_daily.filter((r) => set.has(r.d) && (!house || r.house_id === house)), (r) => r.dmg ?? 0);
}
/** Everything laid: stock grades plus damaged. */
export const produced = (D: Dashboard, days: string[], house?: string) => tot(collected(D, days, house)) + damagedAtFarm(D, days, house);
export function layRate(D: Dashboard, days: string[], house?: string) {
  const set = new Set(days);
  // only days with a collection entered: a day nobody entered is missing, not a day of no eggs
  const rows = D.farm_daily.filter((r) => set.has(r.d) && (!house || r.house_id === house) && tot(r) + (r.dmg ?? 0) > 0);
  const hens = sum(rows, (r) => r.hens);
  return hens ? sum(rows, (r) => tot(r) + (r.dmg ?? 0)) / hens : NaN;
}
export function hensNow(D: Dashboard, house?: string) {
  return sum(D.houses.filter((h) => !house || h.id === house), (h) => {
    const r = D.farm_daily.find((x) => x.house_id === h.id && x.d === D.today);
    return r ? r.hens - r.deaths : h.birds_at_start;
  });
}
export const houseAge = (D: Dashboard, h: { start_date: string; age_weeks_at_start: number }) =>
  Math.floor(h.age_weeks_at_start + daysBetween(h.start_date, D.today) / 7);
/** Every house with birds has eggs and water entered on each of these days (rule 8: compare only with a fully entered week). */
export function fullyEntered(D: Dashboard, days: string[]) {
  const houses = D.houses.filter((h) => h.active !== false && h.birds_at_start > 0);
  return houses.length > 0 && days.every((d) => houses.every((h) => h.start_date > d || (produced(D, [d], h.id) > 0 && waterOn(D, [d], h.id) > 0)));
}
/**
 * Expected lay for this flock (16 Dec 2026, v1.5.0): the farm's own target when it is realistic, else the
 * breed guide for the flock's age (a target of 97% or more counts as not set). Null for a breed the guide
 * does not fit and no realistic target. Used everywhere an expected lay rate shows.
 */
export function expectedFor(D: Dashboard, h: House): { rate: number; basis: 'target' | 'guide'; beyond: boolean } | null {
  if (realisticTarget(Number(h.expected_lay))) return { rate: Number(h.expected_lay), basis: 'target', beyond: false };
  if (guideFits(h.breed) === 'no') return null;
  const g = expectedLay(houseAge(D, h));
  return { rate: g.rate, basis: 'guide', beyond: g.beyond };
}
export const deaths = (D: Dashboard, days: string[], house?: string) => {
  const set = new Set(days);
  return sum(D.farm_daily.filter((r) => set.has(r.d) && (!house || r.house_id === house)), (r) => r.deaths);
};

/* ---------------- breakage ---------------- */
export function outletLoss(D: Dashboard, days: string[]) {
  const set = new Set(days);
  return D.locations.map((l) => {
    const loss = sum(D.breakage_daily.filter((r) => r.location_id === l.id && set.has(r.d)), (r) => r.qty);
    const base = l.id === 'FARM' ? produced(D, days) : sum(D.received_daily.filter((r) => r.location_id === l.id && set.has(r.d)), (r) => r.sent);
    return { loc: l.id, loss, base, rate: base ? loss / base : 0, sales: salesOn(D, days, l.id) };
  });
}

/* ---------------- live alerts ---------------- */
export interface Alert { sev: Sev; icon: string; title: string; body: string; to: Role[]; loc?: string }
const SEVR: Record<Sev, number> = { red: 0, orange: 1, amber: 2, info: 3 };
const bandSev = (b: Band): Sev => (b.sev === 'ok' ? 'info' : b.sev);

export function alerts(D: Dashboard): Alert[] {
  const A: Alert[] = [], s = D.settings, y = addDays(D.today, -1);
  const farmReady = D.houses.some((h) => h.birds_at_start > 0);
  // feed
  const f = feedInfo(D);
  if (farmReady && f.needsCount) A.push({ sev: 'amber', icon: 'count', to: ['owner', 'manager', 'store'],
    title: 'Feed store needs a count', body: feedCountNote(f) });
  else if (farmReady && f.level < 1) A.push({ sev: bandSev(f.band), icon: 'sack', to: ['owner', 'manager', 'clerk', 'store'],
    title: `Feed buffer: ${f.band.label} (${pct(f.level, 0)})`,
    body: `${n0(f.stockBags)} bags in store against a ${n0(f.targetBags)}-bag weekly buffer. About ${f.cover.toFixed(1)} days left. Order ${n0(f.bags)} bag${f.bags === 1 ? '' : 's'}.` });
  // the last feed store count, for two days, when it differed from the book (3 Dec 2026)
  const fc = D.feed_count;
  // a starting count (16 Dec 2026): the first count, or one made while the book was below zero, starts the book; it is not a gain
  if (fc && isStartingCount(fc) && fc.d >= addDays(D.today, -1)) A.push({ sev: 'info', icon: 'count', to: ['owner', 'manager'],
    title: 'Feed store: starting count',
    body: `${fc.by_name ?? 'The store'} counted ${n0(+fc.counted)} kg ${fc.d === D.today ? 'today' : 'yesterday'}. The feed book starts from this count, so it is not a gain or a loss.` });
  else if (fc && Math.abs(+fc.diff) >= 1 && fc.d >= addDays(D.today, -1)) A.push({ sev: 'amber', icon: 'count', to: ['owner', 'manager'],
    title: `Feed store count: ${n0(Math.abs(+fc.diff))} kg ${+fc.diff < 0 ? 'less' : 'more'} than the book`,
    body: `${fc.by_name ?? 'The store'} counted ${n0(+fc.counted)} kg ${fc.d === D.today ? 'today' : 'yesterday'}. The book now follows the count. Correct the count under Activity if it was wrong.` });
  // medicine given beyond what reached the production clerk from the store
  const shortMeds = (D.clerk_meds ?? []).filter((m) => +m.stock < 0);
  if (shortMeds.length) A.push({ sev: 'amber', icon: 'syringe', to: ['owner', 'manager'],
    title: 'More medicine given than the production clerk received',
    body: `${shortMeds.map((m) => `${m.name} ${n0(+m.stock)} ${m.unit}`).join(', ')}. Check the store's issues and what was confirmed, or ask him to count his medicine.` });
  // water tank
  const t = tankInfo(D);
  if (t && t.needsReading) A.push({ sev: 'amber', icon: 'tank', to: ['owner', 'manager', 'clerk'], title: 'Read the tank', body: tankReadNote(t) });
  else if (t && t.level < 0.75) A.push({ sev: bandSev(t.band), icon: 'drop', to: ['owner', 'manager', 'clerk'],
    title: `Water tank ${pct(t.level, 0)} (${t.band.label})`, body: `${n0(t.litres)} of ${n0(t.cap)} L${t.cover != null ? `, about ${t.cover.toFixed(1)} days of drinking water` : ''}. Refill and record the new level.` });
  // water intake per house
  for (const h of D.houses) {
    const w = waterTrend(D, h.id);
    if (w.days >= 3 && w.yesterday === 0) A.push({ sev: 'amber', icon: 'drop', to: ['manager', 'clerk'], title: `No water intake recorded for ${h.name} yesterday`, body: 'Record the litres drunk so a drop can be spotted early.' });
    else if (w.days >= 3 && w.change < -s.water_drop_pct / 100) A.push({ sev: 'orange', icon: 'drop', to: ['owner', 'manager', 'clerk'],
      title: `${h.name} drank ${pct(-w.change, 0)} less water yesterday`, body: `${n0(w.yesterday)} L against a 7-day average of ${n0(w.avg)} L. Water intake often drops before egg output does: check drinkers, lines and the birds.` });
  }
  const ratio = waterFeedRatio(D, [y]);
  if (ratio != null && (ratio < s.water_ratio_min || ratio > s.water_ratio_max)) A.push({ sev: 'amber', icon: 'drop', to: ['owner', 'manager'],
    title: `Water to feed ratio ${ratio.toFixed(2)} : 1 yesterday`, body: `Normal range is ${s.water_ratio_min} to ${s.water_ratio_max} litres per kg of feed.` });
  // lay rate drop
  for (const h of D.houses) {
    const r3 = layRate(D, range(addDays(D.today, -3), y), h.id), r7 = layRate(D, range(addDays(D.today, -10), addDays(D.today, -4)), h.id);
    if (Number.isFinite(r3) && Number.isFinite(r7) && (r7 - r3) * 100 > s.lay_drop_pts) A.push({ sev: 'orange', icon: 'pulse', to: ['owner', 'manager'],
      title: `${h.name} lay rate down ${((r7 - r3) * 100).toFixed(1)} pts`, body: `Last 3 days ${pct(r3)} against ${pct(r7)} the week before. Check water, feed intake and signs of disease.` });
  }
  // medicines and schedule
  for (const m of D.medicines.filter((x) => x.active && x.stock <= x.reorder)) A.push({ sev: m.stock <= m.reorder / 2 ? 'orange' : 'amber', icon: 'syringe', to: ['owner', 'manager', 'store'],
    title: `${m.name} low`, body: `${n0(m.stock)} ${m.unit} left. Reorder level is ${n0(m.reorder)} ${m.unit}.` });
  for (const x of (D.supplies ?? []).filter((v) => v.active && v.stock <= v.reorder)) A.push({ sev: 'amber', icon: 'box', to: ['owner', 'manager', 'store'],
    title: `${x.name} low`, body: `${n0(x.stock)} ${x.unit} left. Reorder level is ${n0(x.reorder)} ${x.unit}.` });
  // store issues waiting for the production clerk
  const pend = D.store_pending ?? [];
  if (pend.length) A.push({ sev: pend.some((x) => x.d < D.today) ? 'amber' : 'info', icon: 'check', to: ['clerk', 'manager'],
    title: `${pend.length} store issue${pend.length === 1 ? '' : 's'} to confirm`, body: 'Confirm what each house received from the store, so any shortfall shows straight away.' });
  for (const e of D.schedule.filter((x) => !x.done)) {
    const n = daysBetween(D.today, e.due);
    if (n < 0) A.push({ sev: 'amber', icon: 'clock', to: ['manager', 'clerk'], title: `Overdue: ${e.task}`, body: `${e.house}, was due ${dlabel(e.due)}. Mark it done when finished.` });
    else if (n <= 3) A.push({ sev: 'info', icon: 'clock', to: ['manager', 'clerk'], title: `${e.task} due ${n === 0 ? 'today' : `in ${n} day${n > 1 ? 's' : ''}`}`, body: `${e.house}, ${dlabel(e.due)}.` });
  }
  // deliveries and counts
  for (const x of D.transit) A.push({ sev: 'info', icon: 'truck', loc: x.to_loc, to: ['owner', 'manager', 'pos'],
    title: `Delivery to ${locShort(D, x.to_loc)} not yet confirmed`, body: `${eggs(x.sent_n + (x.sent_b ?? 0) + x.sent_c + x.sent_j)} sent from ${locShort(D, x.from_loc)} on ${dlabel(x.d)}.` });
  // no opening count alert: the day opens with yesterday's closing count (6 Dec 2026)
  // money
  const wk = range(addDays(D.today, -7), D.today);
  for (const v of D.money_daily.filter((r) => r.kind === 'variance' && wk.includes(r.d) && Math.abs(r.amount) >= s.cash_tol)) A.push({ sev: 'orange', icon: 'cash', to: ['owner'],
    title: `Cash ${v.amount < 0 ? 'short' : 'over'} ${kes(Math.abs(v.amount))} at ${accName(D, v.account_id).replace('Cash · ', '')}`, body: `Cash count on ${dlabel(v.d)} did not match the expected cash.` });
  for (const a of D.accounts.filter((x) => x.kind === 'cash')) {
    const b = balance(D, a.id);
    if (b > s.unbanked_max) A.push({ sev: 'amber', icon: 'wallet', loc: a.location_id ?? undefined, to: ['owner', 'pos'],
      title: `${kes(b)} cash unbanked at ${locShort(D, a.location_id)}`, body: `Above the ${kes(s.unbanked_max)} limit. Bank it or move it to Paybill.` });
  }
  // breakage
  for (const o of outletLoss(D, range(addDays(D.today, -7), y))) if (o.base > 0 && o.rate * 100 > s.break_tol) A.push({ sev: 'amber', icon: 'crack', loc: o.loc, to: ['owner', 'manager'],
    title: `Breakage ${pct(o.rate)} at ${locShort(D, o.loc)} this week`, body: `${eggs(o.loss)} lost of ${eggs(o.base)}. Tolerance is ${s.break_tol}%.` });
  return A.sort((a, b) => SEVR[a.sev] - SEVR[b.sev]);
}
/** Alerts for the signed-in person: their role, and for sales points only their own location. */
export function alertsFor(D: Dashboard): Alert[] {
  const me = D.me;
  // the production clerk also runs the farm counter: its outlet alerts reach them too
  return alerts(D).filter((a) => (a.to.includes(me.role) || (me.role === 'clerk' && a.to.includes('pos') && a.loc === 'FARM'))
    && (me.role !== 'pos' || !a.loc || a.loc === me.location_id));
}

/* ---------------- weekly intelligence ---------------- */
export function weekMetrics(D: Dashboard, days: string[]) {
  const col = collected(D, days), e = produced(D, days), feed = feedUsed(D, days), water = waterOn(D, days);
  // feed per egg, cost per tray and water per kg of feed: only days with both entered, feed eaten where recorded (16 Dec 2026)
  const pe = feedPairs(D, days, 'eggs'), pw = feedPairs(D, days, 'water');
  const sales = salesOn(D, days);
  const set = new Set(days);
  const brk = sum(D.breakage_daily.filter((r) => set.has(r.d)), (r) => r.qty);
  const kgPrice = D.settings.bag_price / D.settings.bag_kg;
  const cv = sum(D.money_daily.filter((r) => r.kind === 'variance' && set.has(r.d)), (r) => r.amount);
  const hens = sum(D.farm_daily.filter((r) => set.has(r.d)), (r) => r.hens) / Math.max(days.length, 1);
  return {
    eggs: e, lay: layRate(D, days), feed, water,
    gpe: pe.other && pe.feed ? (pe.feed * 1000) / pe.other : NaN, costTray: pe.other && pe.feed ? (pe.feed / pe.other) * 30 * kgPrice : NaN, perEggPairs: pe,
    waterPerBird: hens ? water / hens / days.length : NaN, ratio: pw.feed && pw.other ? pw.other / pw.feed : NaN, ratioPairs: pw,
    sales: sales.value, pcsSold: sales.pcs, perEgg: sales.pcs ? sales.value / sales.pcs : NaN, cracked: e ? col.c / e : NaN,
    brk, mort: deaths(D, days), cv, mix: sales,
  };
}

export interface Finding { sev: Sev | 'ok'; title: string; text: string }
export function intelligence(D: Dashboard) {
  const y = addDays(D.today, -1), W1 = range(addDays(D.today, -7), y), W0 = range(addDays(D.today, -14), addDays(D.today, -8));
  const a = weekMetrics(D, W1), b = weekMetrics(D, W0), f = feedInfo(D), t = tankInfo(D), s = D.settings;
  const houses = D.houses.map((h) => ({ h, r3: layRate(D, range(addDays(D.today, -3), y), h.id), r1: layRate(D, W1, h.id), r0: layRate(D, W0, h.id), w: waterTrend(D, h.id) }));
  const exp = (h: House) => expectedFor(D, h)?.rate ?? NaN;
  const worst = houses.filter((x) => Number.isFinite(x.r3) && Number.isFinite(exp(x.h))).sort((p, q) => (p.r3 - exp(p.h)) - (q.r3 - exp(q.h)))[0];
  const o1 = outletLoss(D, W1), o0 = outletLoss(D, W0);
  const outlets = o1.map((o, i) => ({ ...o, prev: o0[i].sales.value, chg: o0[i].sales.value ? o.sales.value / o0[i].sales.value - 1 : 0 }));
  const byValue = outlets.slice().sort((p, q) => q.sales.value - p.sales.value);
  const fall = outlets.filter((o) => o.prev > 0).sort((p, q) => p.chg - q.chg)[0];
  const brk = outlets.filter((o) => o.base > 0).sort((p, q) => q.rate - p.rate)[0];
  const unb = D.accounts.filter((x) => x.kind === 'cash').map((x) => ({ loc: x.location_id!, bal: balance(D, x.id) })).sort((p, q) => q.bal - p.bal)[0];
  const lowMeds = D.medicines.filter((m) => m.active && m.stock <= m.reorder);
  const due = D.schedule.filter((e) => !e.done && daysBetween(D.today, e.due) >= -7 && daysBetween(D.today, e.due) <= 7);
  const margin = a.perEgg * 30 - a.costTray;
  const chg = (x: number, z: number) => (z ? `${x >= z ? '+' : '−'}${Math.abs((x / z - 1) * 100).toFixed(1)}%` : '–');
  // a day with no water entry is missing, not a drop in drinking (16 Dec 2026)
  const waterDrop = houses.filter((x) => x.w.days >= 3 && x.w.yesterday > 0 && x.w.change < -s.water_drop_pct / 100);

  const lead = [
    a.eggs ? `Egg output ${a.eggs >= b.eggs ? 'rose' : 'fell'} ${chg(a.eggs, b.eggs).replace(/^[+−]/, '')} week on week to ${n0(a.eggs / 30)} trays, with the flock laying at ${pct(a.lay)}.` : 'No egg collections were recorded last week.',
    worst && worst.r3 < exp(worst.h) - 0.03 ? `${worst.h.name} is the concern: ${pct(worst.r3)} over the last three days against about ${pct(exp(worst.h), 0)} expected for its age.` : '',
    `Sales came to ${kes(a.sales)} (${chg(a.sales, b.sales)}).`,
    f.needsCount ? 'The feed store needs a count before its days left can be given.' : `Feed covers ${f.cover.toFixed(1)} days${f.level < 1 ? `; it falls below the 25% reserve around ${dlabel(f.noneDate)} unless ${f.bags} bags are ordered` : ''}.`,
    waterDrop.length ? `Water intake dropped in ${waterDrop.map((x) => x.h.name).join(' and ')}.` : '',
  ].filter(Boolean).join(' ');

  const findings: Finding[] = [];
  if (worst) findings.push({
    sev: worst.r3 < exp(worst.h) - 0.04 ? 'orange' : 'ok', title: `${worst.h.name}: lay rate ${pct(worst.r3)}`,
    text: `Two weeks ago ${pct(worst.r0)}, last week ${pct(worst.r1)}, last three days ${pct(worst.r3)}. Expected for ${houseAge(D, worst.h)}-week hens is about ${pct(exp(worst.h), 0)}.${worst.w.days >= 3 ? ` Water yesterday ${n0(worst.w.yesterday)} L against ${n0(worst.w.avg)} L average.` : ''}`,
  });
  findings.push({ sev: f.needsCount ? 'amber' : f.band.sev, title: f.needsCount ? 'Feed store needs a count' : `Feed buffer at ${pct(f.level, 0)} (${f.band.label})`,
    text: `${f.needsCount ? `${feedCountNote(f)} The farm uses ${f.dailyBags.toFixed(1)} bags a day.` : `${n0(f.stockBags)} bags in store, using ${f.dailyBags.toFixed(1)} bags a day.`}${f.bags ? ` Order ${f.bags} bags (${kes(f.bags * s.bag_price)}) by ${dlabel(addDays(D.today, Math.max(0, Math.floor(f.cover) - 2)))}.` : ''} Feed cost per tray is ${Number.isFinite(a.costTray) ? kes(a.costTray) : 'not yet known'}${Number.isFinite(margin) ? `, leaving ${kes(margin)} per tray before labour and transport` : ''}.` });
  findings.push({ sev: waterDrop.length ? 'orange' : t && t.needsReading ? 'amber' : t && t.level < 0.5 ? t.band.sev : 'ok', title: `Water: ${n0(a.water)} L drunk last week`,
    text: `${Number.isFinite(a.ratio) ? `${a.ratio.toFixed(2)} litres per kg of feed (normal ${s.water_ratio_min}–${s.water_ratio_max}). ` : ''}${Number.isFinite(a.waterPerBird) ? `${(a.waterPerBird * 1000).toFixed(0)} ml per bird per day. ` : ''}${t ? (t.needsReading ? 'The tank needs a reading: more water was drunk than the last reading.' : `Tank at ${pct(t.level, 0)}.`) : 'No tank reading yet.'}` });
  if (brk) findings.push({ sev: brk.rate * 100 > s.break_tol ? 'amber' : 'ok', title: `${locName(D, brk.loc)} loses the most eggs`,
    text: `${brk.loss} pieces lost last week, ${pct(brk.rate)} of what it received. Tolerance is ${s.break_tol}%.` });
  if (fall && byValue[0]) findings.push({ sev: fall.chg < -0.05 ? 'amber' : 'ok', title: `${locName(D, fall.loc)} sales ${fall.chg < 0 ? 'down' : 'up'} ${Math.abs(fall.chg * 100).toFixed(1)}%`,
    text: `${kes(fall.sales.value)} last week against ${kes(fall.prev)}. ${locName(D, byValue[0].loc)} sold the most: ${kes(byValue[0].sales.value)}${a.sales ? `, ${pct(byValue[0].sales.value / a.sales, 0)} of the total` : ''}.` });
  if (unb) findings.push({ sev: unb.bal > s.unbanked_max ? 'amber' : 'ok', title: `${kes(unb.bal)} cash held at ${locName(D, unb.loc)}`,
    text: `${unb.bal > s.unbanked_max ? 'Above' : 'Within'} the ${kes(s.unbanked_max)} unbanked limit. Cash count variance last week: ${kes(a.cv)}.${a.sales ? ` Cash ${pct(a.mix.cash / a.sales, 0)}, Till ${pct(a.mix.till / a.sales, 0)}, Paybill ${pct(a.mix.paybill / a.sales, 0)} of sales.` : ''}` });
  findings.push({ sev: lowMeds.length ? 'amber' : 'ok', title: `Flock health: ${due.length} task${due.length === 1 ? '' : 's'} due`,
    text: `${due.map((e) => `${e.task} (${e.house}, ${dshort(e.due)})`).join('; ') || 'Nothing scheduled this week'}. ${lowMeds.map((m) => `${m.name} is below reorder level`).join('; ')}${lowMeds.length ? '.' : ''} ${a.mort} bird${a.mort === 1 ? '' : 's'} died last week.` });

  const actions: [string, string, string][] = [];
  if (f.bags) actions.push([f.level < 0.5 ? 'High' : 'Medium', `Order ${f.bags} bags of layers feed`, 'Farm Manager']);
  if (worst && worst.r3 < exp(worst.h) - 0.04) actions.push(['High', `Investigate ${worst.h.name} lay rate; vet visit if it does not recover`, 'Farm Manager']);
  for (const x of waterDrop) actions.push(['High', `Check drinkers and water lines in ${x.h.name}`, 'Production Clerk']);
  if (t && t.level < 0.5) actions.push(['High', 'Refill the water tank', 'Production Clerk']);
  if (unb && unb.bal > s.unbanked_max) actions.push(['Medium', `Bank cash held at ${locShort(D, unb.loc)}`, 'Sales point']);
  if (brk && brk.rate * 100 > s.break_tol) actions.push(['Medium', `Review egg handling for ${locShort(D, brk.loc)}`, 'Farm Manager']);
  for (const m of lowMeds) actions.push(['Medium', `Restock ${m.name}`, 'Production Clerk']);

  return { W1, W0, a, b, lead, findings, actions, outlets, houses };
}
