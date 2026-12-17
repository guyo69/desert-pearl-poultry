import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { expectedLay, guideFits, realisticTarget, weeklyMortality } from '../src/lib/knowledge';
import { buildWeekReport } from '../src/lib/report';
import type { WeeklyReport } from '../src/lib/api';

describe('the knowledge base', () => {
  it('follows the breed guide by age, and projects past 100 weeks', () => {
    expect(expectedLay(30).rate).toBeCloseTo(0.933, 3);
    expect(expectedLay(80).rate).toBeCloseTo(0.797, 3);
    expect(expectedLay(82.5).rate).toBeCloseTo((79.7 + 77.6) / 200, 3);
    const old = expectedLay(110);
    expect(old.beyond).toBe(true);
    expect(old.rate).toBeCloseTo(0.662, 2);        // 70.8 less 0.46 a week for 10 weeks
  });
  it('knows which breeds the guide fits', () => {
    expect(guideFits('ISA Brown')).toBe('yes');
    expect(guideFits(null)).toBe('assumed');
    expect(guideFits('Kenbro')).toBe('no');
  });
  it('treats a 100% target as not set', () => {
    expect(realisticTarget(1)).toBe(false);
    expect(realisticTarget(0.85)).toBe(true);
    expect(weeklyMortality(95)).toBeGreaterThan(weeklyMortality(30));
  });
});

describe('the weekly report', () => {
  const D = JSON.parse(fs.readFileSync(new URL('./fixtures/owner.json', import.meta.url), 'utf8')).dashboard;
  const R: WeeklyReport = {
    period: { from: '2026-10-28', to: '2026-11-03', label: 'Wed 28 Oct to Tue 03 Nov' }, baseline: { comparable: false, reason: 'first_week' }, provisional: true,
    completeness: { pct: 11, entered: 8, expected: 73, gaps: [{ where: 'House A', days: ['Sat 31 Oct'], missing: ['eggs', 'water'] }] } as any,
    insights: [
      { kind: 'completeness', severity: 'red', where: 'x', role: 'x', action: 'x', text: 'Every figure in this email is provisional.' },
      { kind: 'lay_rate', severity: 'orange', where: 'House A', role: 'x', action: 'x', text: 'House A laid (provisional)' },
      { kind: 'water_feed', severity: 'amber', where: 'Central Farm', role: 'Production clerk', action: 'x', text: 'x', numbers: { ratio: 0.44, min: 1.6, max: 2.5 } } as any,
    ],
  };
  const W = buildWeekReport(D, R);
  const all = JSON.stringify(W);
  it('reads as a report: no provisional labels, no email, no em dashes', () => {
    expect(all).not.toMatch(/provisional/i);
    expect(all).not.toMatch(/email/i);
    expect(all).not.toMatch(/—/);
    expect(all).not.toMatch(/n\/a/i);
  });
  it('puts records first and reports what was not entered once', () => {
    expect(W.findings[0].area).toBe('Records');
    expect(W.findings[0].title).toBe('8 of 73 daily records entered (11%)');
    expect(W.coverage?.gaps[0].where).toBe('House A');
  });
  it('never leaves an empty list in a sentence ("Not entered: .")', () => {
    for (const gaps of [[], [{ where: 'House B', days: [], missing: [] }], [{ where: 'House B', days: ['Mon 2 Nov'], missing: [] }]]) {
      const X = buildWeekReport(D, { ...R, completeness: { pct: 40, entered: 4, expected: 10, gaps } as any });
      const text = X.findings[0].text;
      expect(text).not.toMatch(/: \./);
      expect(text).not.toMatch(/\(\s*,|,\s*\)|\(\)/);
      expect(JSON.stringify(X)).not.toMatch(/Not entered: \./);
    }
    expect(W.findings[0].text).toContain('Not entered: House A (eggs, water, 1 day).');
  });
  it('judges each flock against its age and flags a 100% target', () => {
    expect(W.flocks.length).toBeGreaterThan(0);
    expect(W.flocks.every((r) => r.guide == null || (r.guide > 0 && r.guide < 1))).toBe(true);
    if (D.houses.some((h: any) => h.expected_lay >= 0.97)) expect(W.findings.some((x) => x.area === 'Setup')).toBe(true);
    expect(W.findings.some((x) => x.title.startsWith('Water to feed ratio 0.44'))).toBe(true);
  });
  it('has a short summary and a stated basis for comparison', () => {
    expect(W.summary.length).toBeLessThanOrEqual(4);
    expect(W.reason).toMatch(/baseline/);
  });
});

describe('the weekly report keeps every kind of finding (16 Dec 2026)', () => {
  const D = JSON.parse(fs.readFileSync(new URL('./fixtures/owner.json', import.meta.url), 'utf8')).dashboard;
  const ins = (kind: string, severity: string, where: string, numbers: Record<string, unknown>, role = 'Owner') => ({ kind, severity, where, role, action: 'x', text: 'x', numbers }) as any;
  const R: WeeklyReport = {
    period: { from: '2026-10-22', to: '2026-10-28', label: 'Thu 22 Oct to Wed 28 Oct' }, baseline: { comparable: false, reason: 'prior_incomplete' },
    completeness: { pct: 100, entered: 40, expected: 40, gaps: [] } as any,
    insights: [
      ins('completeness', 'amber', 'x', {}), ins('baseline', 'info', 'this week', {}), ins('lay_rate', 'orange', 'House A', { lay_pct: 73, expected_pct: 100 }),
      ins('feed_count', 'amber', 'Central Farm', { gap_bags: 710.5, buffer_bags: 315 }, 'Inventory clerk'),
      ins('cash_variance', 'orange', 'Central Farm', { total_diff: -1785, counts: 6, cash_tol: 150 }),
      ins('cash_variance', 'orange', 'Rayan Fedha', { total_diff: -6180, counts: 5, cash_tol: 150 }),
      ins('transit', 'amber', 'Mobile Van', { count: 2, eggs: 27120, oldest: 'Wed 9 Dec' }, 'Van driver'),
      ins('transit', 'amber', 'Abdihakim Lucky Summer', { count: 1, eggs: 25260, oldest: 'Fri 11 Dec' }, 'Abdihakim Lucky Summer attendant'),
      ins('count_variance', 'amber', 'Central Farm', { abs_eggs: 38913, abs_trays: 1297.1, counts: 6 }, 'Farm counter'),
      ins('count_variance', 'amber', 'Tuala', { abs_eggs: 30450, abs_trays: 1015, counts: 6 }, 'Tuala attendant'),
      ins('count_variance', 'amber', 'Rayan Fedha', { abs_eggs: 7470, abs_trays: 249, counts: 6 }, 'Rayan Fedha attendant'),
      ins('sales_pattern', 'amber', 'Rayan Fedha', { per_day: 5000, pattern_per_day: 11700, change_pct: -57.3 }),
      ins('unbanked', 'amber', 'Tuala', { balance: 14097, unbanked_max: 5000 }, 'Tuala attendant'),
      ins('unbanked', 'amber', 'Rayan Fedha', { balance: 6620, unbanked_max: 5000 }, 'Rayan Fedha attendant'),
      ins('water_feed', 'amber', 'Central Farm', { ratio: 0.9, min: 1.6, max: 2.5, days: 5, basis: 'eaten' }, 'Production clerk'),
    ],
  };
  const W = buildWeekReport(D, R);
  const all = JSON.stringify(W);
  it('names the larger cash shortfall, the stock differences and the deliveries on the way', () => {
    const cash = W.findings.find((x) => x.area === 'Money' && /Cash counts/.test(x.title))!;
    expect(cash.title).toBe('Cash counts off the book at 2 places');
    expect(cash.text).toMatch(/^Rayan Fedha short KES 6,180 and Central Farm short KES 1,785/);
    expect(W.findings.some((x) => x.title === 'Stock counts differ from the book at 3 places' && /Central Farm \(1,297 trays/.test(x.text))).toBe(true);
    expect(W.findings.some((x) => x.title === 'Deliveries not yet received at 2 places')).toBe(true);
    expect(W.findings.some((x) => x.title === 'Cash above the limit at 2 places')).toBe(true);
    expect(W.findings.some((x) => /Rayan Fedha: sales below/.test(x.title))).toBe(true);
  });
  it('says the feed store needs a count, with no negative figure or order', () => {
    const f = W.findings.find((x) => x.title === 'The feed store needs a count')!;
    expect(f.text).toContain('711 more bags given out');
    expect(all).not.toMatch(/(^|[^\w])-\d|−\d+ bags|Order \d/);
  });
  it('says which days the water ratio used', () => {
    expect(W.findings.find((x) => x.area === 'Water')!.text).toMatch(/^Worked out on the 5 days with both entered from feed eaten in each house/);
  });
  it('caps the findings after its own filtering, a few per area', () => {
    expect(W.findings.length).toBeLessThanOrEqual(12);
    const per: Record<string, number> = {};
    for (const x of W.findings) per[x.area] = (per[x.area] ?? 0) + 1;
    expect(Math.max(...Object.values(per))).toBeLessThanOrEqual(4);
    expect(all).not.toMatch(/House A laid|provisional|n\/a|—|!/);
  });
  it('folds what is over the cap into one line instead of dropping it', () => {
    const many: WeeklyReport = { ...R, insights: Array.from({ length: 16 }, (_, i) => ins('other_' + i, 'amber', `Place ${i}`, {})) };
    const X = buildWeekReport(D, many);
    expect(X.findings.length).toBeLessThanOrEqual(12);
    const last = X.findings[X.findings.length - 1];
    expect(last.title).toMatch(/smaller points not shown above$/);
    expect(last.text).toContain('Place 15');
  });
});

describe('feed per egg uses only the days with both entered (16 Dec 2026)', () => {
  const D0 = JSON.parse(fs.readFileSync(new URL('./fixtures/owner.json', import.meta.url), 'utf8')).dashboard;
  it('leaves out feed issued on days with no eggs, and says so', () => {
    const D = JSON.parse(JSON.stringify(D0));
    const W1 = Array.from({ length: 7 }, (_, i) => { const t = new Date(`${D.today}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - 7 + i); return t.toISOString().slice(0, 10); });
    const gone = W1.slice(5);                                   // the last two days: feed issued, eggs not entered
    D.farm_daily = D.farm_daily.map((r: any) => (gone.includes(r.d) ? { ...r, n: 0, b: 0, c: 0, j: 0, dmg: 0 } : r));
    D.feed_daily = [...D.feed_daily.filter((r: any) => !W1.includes(r.d)), ...W1.map((d) => ({ d, kind: 'use', kg: -2150 }))];
    const W = buildWeekReport(D, null);
    const eggs = D.farm_daily.filter((r: any) => W1.includes(r.d)).reduce((t: number, r: any) => t + r.n + (r.b ?? 0) + r.c + r.j + (r.dmg ?? 0), 0);
    const f = W.findings.find((x) => /g of feed issued for each egg/.test(x.title));
    expect(f?.title).toBe(`${Math.round((5 * 2150 * 1000) / eggs).toLocaleString('en-US')} g of feed issued for each egg`);
    expect(f?.text).toMatch(/^Worked out on the 5 days with both feed and eggs entered\./);
  });
});
