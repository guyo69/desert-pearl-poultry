// Checks the dashboard arithmetic against data produced by the real database
// functions (tests/fixtures, exported from supabase/tests/02_demo_seed.sql).
import { describe, expect, it } from 'vitest';
import owner from './fixtures/owner.json';
import rayan from './fixtures/rayan.json';
import clerk from './fixtures/clerk.json';
import { addDays, eggs, range } from '../src/lib/format';
import {
  alertsFor, band, cashDay, dayLedger, feedHistory, feedInfo, intelligence, layRate, meterIntake, meterLitres, meterText, meterUnit, priceOf, salesOn, stockNow, tankInfo, tot, totalFunds, waterTrend,
} from '../src/lib/metrics';
import type { Dashboard } from '../src/lib/types';

const D = owner.dashboard as unknown as Dashboard;
const R = rayan.dashboard as unknown as Dashboard;
const C = clerk.dashboard as unknown as Dashboard;

describe('format', () => {
  it('shows eggs as trays and pieces', () => {
    expect(eggs(95)).toBe('3 tr 5 pc');
    expect(eggs(30)).toBe('1 tr');
    expect(eggs(7)).toBe('7 pc');
    expect(eggs(-31)).toBe('−1 tr 1 pc');
  });
  it('builds date ranges across months', () => {
    expect(range('2026-10-30', '2026-11-02')).toEqual(['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02']);
  });
});

describe('buffer bands', () => {
  it('uses the five agreed bands', () => {
    expect(band(1.2).key).toBe('full');
    expect(band(1).key).toBe('full');
    expect(band(0.8).key).toBe('good');
    expect(band(0.55).key).toBe('watch');
    expect(band(0.3).key).toBe('low');
    expect(band(0.1).key).toBe('none');
  });
  it('rates the feed store against the weekly buffer', () => {
    const f = feedInfo(D);
    expect(f.target).toBe(315);
    expect(f.level).toBeCloseTo(D.feed_stock / 315, 6);
    expect(f.bags).toBe(Math.ceil((315 - D.feed_stock) / 50));
  });
});

describe('stock sheet', () => {
  it('closes at the stock the database reports, for every location', () => {
    for (const l of D.locations) {
      const L = dayLedger(D, l.id, D.today);
      expect(L.close).toEqual(stockNow(D, l.id));
      const recomputed = tot(L.open) + tot(L.coll) + tot(L.recv) - tot(L.out) - tot(L.sold) - tot(L.brk) + tot(L.adj);
      expect(recomputed).toBe(tot(L.close));
    }
  });
  it('chains days: yesterday closing = today opening', () => {
    for (const l of D.locations) {
      const y = dayLedger(D, l.id, addDays(D.today, -1)), t = dayLedger(D, l.id, D.today);
      expect(y.close).toEqual(t.open);
    }
  });
});

describe('money', () => {
  it('reconciles each cash drawer: opening + movements = expected', () => {
    for (const a of D.accounts.filter((x) => x.kind === 'cash')) {
      const c = cashDay(D, a.id, D.today);
      const sum = c.open + c.sales + c.moveIn - c.moveOut - c.fees - c.expenses + c.variance + c.opening;
      expect(Math.round(sum)).toBe(Math.round(c.close));
    }
  });
  it('every sale is fully allocated to cash, Till and Paybill', () => {
    for (const s of D.sales_daily) expect(Math.round(s.cash + s.till + s.paybill)).toBe(Math.round(s.value));
  });
  it('total funds equals the sum of the money lines', () => {
    const lines = D.money_daily.reduce((a, r) => a + Number(r.amount), 0);
    expect(totalFunds(D)).toBeGreaterThan(0);
    expect(Math.round(lines)).toBe(Math.round(totalFunds(D)));   // all history is inside the 45-day window
  });
  it('prices trays, loose eggs, cracked and jumbo', () => {
    expect(priceOf(D, { n: 32, c: 0, j: 1 })).toBe(450 + 2 * 16 + 20);
    expect(priceOf(D, { n: 0, c: 30, j: 0 })).toBe(300);
  });
});

describe('farm', () => {
  it('computes a plausible lay rate', () => {
    const w = range(addDays(D.today, -7), addDays(D.today, -1));
    const r = layRate(D, w);
    expect(r).toBeGreaterThan(0.7);
    expect(r).toBeLessThan(0.95);
  });
  it('tracks feed in store day by day', () => {
    const h = feedHistory(D, [D.today]);
    expect(h[0]).toBeCloseTo(D.feed_stock, 6);
  });
  it('spots the House B water drop', () => {
    const w = waterTrend(D, 'B');
    expect(w.change).toBeLessThan(-0.1);
    expect(alertsFor(D).some((a) => a.title.startsWith('House B drank'))).toBe(true);
  });
  it('reads the tank', () => {
    const t = tankInfo(D)!;
    expect(t.level).toBeCloseTo(t.litres / 1000, 6);
  });
});

describe('alerts by role', () => {
  it('owner sees feed, water, money and lay-rate alerts', () => {
    const titles = alertsFor(D).map((a) => a.title).join(' | ');
    expect(titles).toMatch(/Feed buffer/);
    expect(titles).toMatch(/lay rate down/);
    expect(titles).toMatch(/Cash short/);
    expect(titles).toMatch(/unbanked at Van/);
  });
  it('a shop attendant only sees their own location', () => {
    const A = alertsFor(R);
    expect(A.length).toBeGreaterThan(0);
    expect(A.every((a) => !a.loc || a.loc === 'RAYAN')).toBe(true);
    expect(A.some((a) => /Feed|water|Water/.test(a.title))).toBe(false);
  });
  it('the clerk gets farm alerts but not money alerts', () => {
    const A = alertsFor(C);
    expect(A.some((a) => /Feed buffer/.test(a.title))).toBe(true);
    expect(A.some((a) => /Cash|unbanked/.test(a.title))).toBe(false);
  });
});

describe('intelligence report', () => {
  it('names the struggling house and gives actions', () => {
    const I = intelligence(D);
    expect(I.lead).toMatch(/House B/);
    expect(I.findings.length).toBeGreaterThan(4);
    expect(I.actions.some((a) => /feed/i.test(a[1]))).toBe(true);
    expect(I.actions.some((a) => /House B/.test(a[1]))).toBe(true);
    expect(salesOn(D, I.W1).value).toBe(I.a.sales);
  });
});

describe('big and damaged eggs, issues', async () => {
  const { produced, mix } = await import('../src/lib/metrics');
  const B = JSON.parse(JSON.stringify(D)) as Dashboard;
  B.settings = { ...B.settings, tray_b: 510, pc_b: 18 };
  it('prices big eggs by tray and piece', () => {
    expect(priceOf(B, { n: 0, b: 32, c: 0, j: 0 })).toBe(546);
  });
  it('counts damaged at collection as production, not stock', () => {
    const day = B.today, before = produced(B, [day]);
    B.farm_daily = B.farm_daily.map((r) => (r.d === day ? { ...r, dmg: 5 } : r));
    expect(produced(B, [day])).toBe(before + 5 * B.farm_daily.filter((r) => r.d === day).length);
  });
  it('takes issued eggs out of the day sheet', () => {
    const loc = 'TUALA', day = B.today, L0 = dayLedger(B, loc, day);
    B.stock_daily = [...B.stock_daily, { location_id: loc, d: day, kind: 'issue', n: -60, b: 0, c: 0, j: 0 }];
    B.stock = B.stock.map((s) => (s.location_id === loc ? { ...s, n: s.n - 60 } : s));
    const L1 = dayLedger(B, loc, day);
    expect(L1.iss.n).toBe(60);
    expect(tot(L1.open)).toBe(tot(L0.open));
    expect(tot(L1.close)).toBe(tot(L0.close) - 60);
  });
  it('describes a mix of grades', () => {
    expect(mix({ n: 60, b: 31, c: 5, j: 2 })).toBe('2 tr normal · 1 tr 1 pc big · 2 jumbo · 5 pc cracked');
  });
});

describe('closing days and lay rate', () => {
  it('knows the ISO weekday and the regular closing day', async () => {
    const { isoDow, closedToday } = await import('../src/lib/metrics');
    expect(isoDow('2026-11-01')).toBe(7); // Sunday
    expect(isoDow('2026-11-02')).toBe(1); // Monday
    const D = { today: '2026-11-01' } as never;
    expect(closedToday(D, { closed_dow: [7] })).toBe(true);
    expect(closedToday(D, { closed_dow: [] })).toBe(false);
    expect(closedToday(D, {})).toBe(false);
  });
});

describe('the feed buffer stops at 0 (16 Dec 2026)', () => {
  const minus = (D0: Dashboard, kg: number): Dashboard => ({ ...D0, feed_stock: kg });
  it('never shows less than nothing, and asks for a count instead of an order', () => {
    const DD = minus(D, -35525);
    const f = feedInfo(DD);
    expect(f.stock).toBe(0);
    expect(f.stockBags).toBe(0);
    expect(f.level).toBe(0);
    expect(f.book).toBe(-35525);
    expect(f.needsCount).toBe(true);
    expect(Math.round(f.gapBags)).toBe(711);
    expect(f.bags).toBe(0);
    const a = alertsFor(DD).find((x) => /feed/i.test(x.title));
    expect(a?.title).toBe('Feed store needs a count');
    expect(a?.body).not.toMatch(/-\d|Order/);
    const r = intelligence(DD);
    expect(JSON.stringify(r)).not.toMatch(/-\d+ bags|-\d+%|Order \d+ bags/);
    for (const v of feedHistory(DD, range(addDays(DD.today, -6), DD.today))) expect(v).toBeGreaterThanOrEqual(0);
  });
  it('a store with feed works as before', () => {
    const f = feedInfo(minus(D, 7875));
    expect(f.needsCount).toBe(false);
    expect(f.stock).toBe(7875);
    expect(f.level).toBeCloseTo(7875 / f.target, 9);
    expect(f.bags).toBe(Math.ceil(Math.max(0, f.target - 7875) / D.settings.bag_kg));
  });
});

describe('the water tank (16 Dec 2026)', () => {
  const withTank = (tank: Dashboard['tank'], cap = 12000) => ({ ...D, settings: { ...D.settings, tank_capacity_l: cap }, tank }) as Dashboard;
  it('needs a reading when as much was drunk since the last reading as it held, or more', () => {
    const T = withTank({ litres: 0, reading: 9000, drunk_since: 9000, recorded_at: '2026-10-28T06:45:00+03:00', d: '2026-10-28' });
    const t = tankInfo(T)!;
    expect(t.needsReading).toBe(true);
    expect(t.cover).toBeNull();
    expect(t.level).toBe(0);
    const more = tankInfo(withTank({ litres: 0, reading: 9000, drunk_since: 14000, recorded_at: '2026-10-28T06:45:00+03:00', d: '2026-10-28' }))!;
    expect(more.needsReading).toBe(true);
    expect(more.drunk).toBe(14000);
  });
  it('says Read the tank (amber) instead of a red 0%', () => {
    const T = withTank({ litres: 0, reading: 9000, drunk_since: 10500, recorded_at: '2026-10-28T06:45:00+03:00', d: '2026-10-28' });
    const A = alertsFor(T).filter((a) => /tank/i.test(a.title));
    expect(A).toHaveLength(1);
    expect(A[0].title).toBe('Read the tank');
    expect(A[0].sev).toBe('amber');
    expect(A[0].body).toMatch(/10,500 L drunk since the last reading of 9,000 L on Wed 28 Oct, so the tank was probably refilled/);
    expect(intelligence(T).findings.find((f) => f.title.startsWith('Water'))!.text).toMatch(/The tank needs a reading/);
  });
  it('shows the level while less was drunk than the reading', () => {
    const t = tankInfo(withTank({ litres: 5500, reading: 9000, drunk_since: 3500, recorded_at: '2026-10-29T06:45:00+03:00', d: '2026-10-29' }))!;
    expect(t.needsReading).toBe(false);
    expect(t.litres).toBe(5500);
    expect(t.level).toBeCloseTo(5500 / 12000, 6);
    expect(alertsFor(withTank({ litres: 5500, reading: 9000, drunk_since: 3500, recorded_at: '2026-10-29T06:45:00+03:00', d: '2026-10-29' }))
      .some((a) => a.title === 'Water tank 46% (Low)')).toBe(true);
  });
  it('an empty tank read as empty is still 0%, not Read the tank', () => {
    const t = tankInfo(withTank({ litres: 0, reading: 0, drunk_since: 0, recorded_at: '2026-10-29T06:45:00+03:00', d: '2026-10-29' }))!;
    expect(t.needsReading).toBe(false);
    expect(t.level).toBe(0);
  });
  it('stops at 100%', () => {
    const t = tankInfo(withTank({ litres: 21000, reading: 21000, drunk_since: 0, recorded_at: '2026-10-29T06:45:00+03:00', d: '2026-10-29' }))!;
    expect(t.level).toBe(1);
    expect(t.litres).toBe(12000);
    expect(t.band.label).toBe('Full buffer');
  });
});

describe('water meters in m³ (16 Dec 2026)', () => {
  const M = (unit?: 'm3' | 'l', reading = 1883, d = '2026-10-28') => ({
    ...D, houses: D.houses.map((h) => ({ ...h, meter_unit: unit })),
    meters: [{ house_id: 'A', id: 1, d, recorded_at: `${d}T18:00:00+03:00`, reading, new_meter: false }],
  }) as Dashboard;
  it('reads m³ by default and litres where set', () => {
    expect(meterUnit(M(), 'A')).toBe('m3');
    expect(meterUnit(M('l'), 'A')).toBe('l');
    expect(meterLitres('m3', 3.5)).toBe(3500);
    expect(meterLitres('m3', 1900.3 - 1897.1)).toBe(3200);
    expect(meterLitres('l', 3.5)).toBe(3.5);
    expect(meterText(1886.5, 'm3')).toBe('1,886.5 m³');
    expect(meterText(13400, 'l')).toBe('13,400 L');
  });
  it('works out litres and ml a bird a day from a reading', () => {
    const hens = D.farm_daily.find((x) => x.house_id === 'A' && x.d === D.today);
    const n = hens ? hens.hens - hens.deaths : D.houses.find((h) => h.id === 'A')!.birds_at_start;
    const x = meterIntake(M('m3', 1883), 'A', 1883.05, D.today)!;   // 50 L in a day
    expect(x.litres).toBe(50);
    expect(x.days).toBe(1);
    expect(x.ml).toBeCloseTo(50000 / n, 6);
    expect(x.odd).toBe(50000 / n < 50 || 50000 / n > 600);
  });
  it('asks again below 50 ml or above 600 ml a bird a day', () => {
    expect(meterIntake(M('m3'), 'A', 1883.001, D.today)!.odd).toBe(true);            // 1 L for the house
    expect(meterIntake(M('m3'), 'A', 1890, D.today)!.odd).toBe(true);                // 7,000 L for a few hundred hens
    expect(meterIntake(M('l', 1000), 'A', 1001, D.today)!.odd).toBe(true);           // a litre meter: 1 L
    // spread over the days since the last reading
    const x = meterIntake(M('l', 1000, '2026-10-26'), 'A', 1000 + 3 * 200 * 0.05 * 10, D.today)!;
    expect(x.days).toBe(3);
  });
  it('has nothing to say with no last reading, a lower reading or an earlier day', () => {
    expect(meterIntake({ ...D, meters: [] } as Dashboard, 'A', 10, D.today)).toBeNull();
    expect(meterIntake(M(), 'A', 1800, D.today)).toBeNull();
    expect(meterIntake(M(), 'A', 1890, '2026-10-20')).toBeNull();
  });
});

describe('weekly report figures (16 Dec 2026)', async () => {
  const M = await import('../src/lib/metrics');
  const clone = (): Dashboard => JSON.parse(JSON.stringify(D));
  const y = addDays(D.today, -1), d2 = addDays(D.today, -2), d3 = addDays(D.today, -3);
  it('sets feed eaten per house against eggs on the house-days with both, and issued feed before feed eaten began', () => {
    const X = clone();
    X.settings = { ...X.settings, feed_eaten_from: d2 };
    X.feed_houses = [{ d: d2, house_id: 'A', issued: 0, eaten: 60 }, { d: y, house_id: 'A', issued: 0, eaten: 70 }, { d: y, house_id: 'B', issued: 0, eaten: 50 }];
    X.farm_daily = X.farm_daily.map((r) => (r.d === y && r.house_id === 'B' ? { ...r, n: 0, b: 0, c: 0, j: 0, dmg: 0 } : r));   // House B's eggs not entered yesterday
    const p = M.feedPairs(X, [d3, d2, y], 'eggs');
    const issued3 = -X.feed_daily.filter((r) => r.d === d3 && r.kind === 'use').reduce((t, r) => t + r.kg, 0);
    expect(p.feed).toBe(issued3 + 60 + 70);
    expect(p.other).toBe(M.produced(X, [d3]) + M.produced(X, [d2], 'A') + M.produced(X, [y], 'A'));
    expect(p.days).toBe(3);
    expect(p.basis).toBe('mixed');
    const w = M.weekMetrics(X, [d3, d2, y]);
    expect(w.gpe).toBeCloseTo((p.feed * 1000) / p.other, 6);
    expect(M.pairDays({ days: 5, of: 7 }, 'feed and eggs')).toBe('on the 5 days with both feed and eggs entered');
    expect(M.pairDays({ days: 7, of: 7 }, 'feed and eggs')).toBe('');
  });
  it('works out water to feed only on days with both', () => {
    const X = clone();
    X.water_daily = X.water_daily.filter((r) => r.d !== y);
    const r = M.waterFeedRatio(X, [d2, y])!;
    const f2 = -X.feed_daily.filter((x) => x.d === d2 && x.kind === 'use').reduce((t, x) => t + x.kg, 0);
    expect(r).toBeCloseTo(M.waterOn(X, [d2]) / f2, 6);
    expect(M.waterFeedRatio(X, [y])).toBeNull();
  });
  it('does not read a day with no water entry as a drop in drinking', () => {
    const X = clone();
    X.water_daily = X.water_daily.filter((r) => r.d !== y);
    const I = M.intelligence(X);
    expect(I.lead).not.toMatch(/Water intake dropped/);
    expect(I.actions.some((a) => /drinkers/.test(a[1]))).toBe(false);
    expect(M.alertsFor(X).some((a) => /drank .* less water/.test(a.title))).toBe(false);
  });
  it('expects the breed guide when the target is 97% or more', () => {
    const X = clone();
    const h = { ...X.houses[0], expected_lay: 1 };
    const e = M.expectedFor(X, h)!;
    expect(e.basis).toBe('guide');
    expect(e.rate).toBeGreaterThan(0.5);
    expect(e.rate).toBeLessThan(0.97);
    expect(M.expectedFor(X, { ...h, expected_lay: 0.85 })).toEqual({ rate: 0.85, basis: 'target', beyond: false });
    expect(M.expectedFor(X, { ...h, breed: 'Kienyeji' })).toBeNull();
  });
  it('labels the starting count and does not call it a gain', () => {
    const X = clone();
    X.feed_count = { id: 1, d: X.today, recorded_at: `${X.today}T08:00:00Z`, counted: 30000, diff: 65525, starting: true, by_name: 'Store' };
    const a = M.alertsFor(X).filter((x) => /Feed store/.test(x.title));
    expect(a.map((x) => x.title)).toContain('Feed store: starting count');
    expect(JSON.stringify(a)).not.toMatch(/more than the book/);
    // an older server: worked out from the figures (the book was below zero before the count)
    expect(M.isStartingCount({ counted: 30000, diff: 65525 })).toBe(true);
    expect(M.isStartingCount({ counted: 30000, diff: -50 })).toBe(false);
    expect(M.isStartingCount({ counted: 30000, diff: 65525, starting: false })).toBe(false);
  });
  it('compares lay with the week before only when that week was fully entered', () => {
    const X = clone();
    const w0 = range(addDays(X.today, -14), addDays(X.today, -8));
    const full = M.fullyEntered(X, w0);
    X.farm_daily = X.farm_daily.map((r) => (r.d === w0[2] && r.house_id === 'A' ? { ...r, n: 0, b: 0, c: 0, j: 0, dmg: 0 } : r));
    expect(M.fullyEntered(X, w0)).toBe(false);
    expect(typeof full).toBe('boolean');
  });
});
