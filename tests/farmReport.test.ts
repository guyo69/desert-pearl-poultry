import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { type BookRow, type MonthBook, buildMonthBook } from '../src/lib/monthBook';
import { type FarmReport, type PaperRow, TABS, ddmm, farmSheets, span } from '../src/lib/farmReport';

const z: Omit<BookRow, 'loc' | 'd'> = {
  open_cnt: null, prev_close: null, book_open: 0, close_cnt: null, recv_xfer: 0, collected: 0, taken_in: 0, sent: 0, broken: 0, issued: 0,
  sales: 0, sold: 0, value: 0, list_value: 0, cash: 0, till: 0, paybill: 0, credit: 0, e_cash: 0, e_till: 0, e_paybill: 0, e_credit: 0,
  imported: null, credit_paid: 0,
};
const src = { source: 'sheet.xlsx', from: '2026-11-17', to: '2026-11-18' };
const pr = (tab: string, section: number, seq: number, d: string | null, loc: string | null, cells: PaperRow['cells'], house: string | null = null): PaperRow =>
  ({ ...src, tab, section, seq, d, loc, house, cells });
// two days on the client's sheets (17-18 Nov), then a day from the app (19 Nov)
const paper: PaperRow[] = [
  pr('combined', 1, 6, '2026-11-17', null, ['17/11/2026 (Farm, Tuala)', null]),
  pr('combined', 1, 7, '2026-11-18', null, ['18/11/2026 (Farm, Tuala)', null]),
  pr('combined', 2, 15, null, 'FARM', ['Farm', 'George (as written)', null, null, null, null, null, '440t 5p (18/11)']),
  pr('combined', 2, 16, null, 'TUALA', ['Tuala Shop', 'Ahroba (as written)', null, null, null, null, null, '10 trays (18/11)']),
  pr('combined', 3, 24, null, 'TUALA', ['Tuala Shop (17–18 Nov)']),
  pr('breakdown', 0, 4, null, 'FARM', ['1. Farm — George']),
  pr('breakdown', 1, 6, '2026-11-17', 'FARM', ['17/11/2026', 'Farm (George)', 10, 5, 450, 0, 4, 0, 0, 456, 5, null, null, 'Farm note 17']),
  pr('breakdown', 1, 7, '2026-11-18', 'FARM', ['18/11/2026', 'Farm (George)', 456, 5, 0, 0, 0, 16, 0, 440, 5, null, null, 'Farm note 18']),
  pr('breakdown', 0, 15, null, 'TUALA', ['2. Tuala Shop — Ahroba']),
  // a sheet that sells 5 trays but takes the cracked one out of "damaged": written as it is
  pr('breakdown', 1, 17, '2026-11-18', 'TUALA', ['18/11/2026', 'Tuala Shop (Ahroba)', 0, 0, 16, 0, 5, 0, 1, 10, 0, null, null, 'Form BALANCED']),
  pr('sales', 1, 7, '2026-11-18', 'TUALA', ['18/11/2026', 'Tuala Shop', 6, 1800, 0, 700, 0, null, 'Good 5tr + 1 cracked']),
  pr('sales', 2, 30, null, 'TUALA', ['Tuala Shop (17–18 Nov)']),
  pr('cracked', 2, 11, '2026-11-18', 'TUALA', ['18/11/2026', 'Tuala Shop', 'Outlet', 1, null, null, 300, null, 'Cracked as written']),
  pr('transfers', 1, 6, '2026-11-18', 'FARM', ['18/11/2026', 'Farm (George)', 'Tuala Shop (Ahroba)', 'Farm Dispatch', 16, 16, '18/11/2026', 'Matched']),
  pr('transfers', 2, 21, '2026-11-18', null, ['18/11/2026', 'Tuala Shop Form', 'Ahroba', '10 cls', '10 cls', '0 trays', 'BALANCED']),
  pr('house', 1, 6, '2026-11-18', null, ['18/11/2026', 'House I', 706, 6546, 4, null, 4951, null, null, 775, 3500], 'A'),
  pr('house', 2, 18, '2026-11-18', null, ['18/11/2026', 'House I', 4670, 220, 10, 30, 21], 'A'),
];
const farm: FarmReport = {
  from: '2026-11-01', to: '2026-11-19', prices: { tray_c: 300, farm_tray_c: 270 }, paper,
  transfers: [
    { id: 1, d: '2026-11-18', from: 'FARM', to: 'TUALA', sent: 480, status: 'received', received_d: '2026-11-18', recv: 480, recv_dmg: 0, note: null },
    { id: 2, d: '2026-11-19', from: 'FARM', to: 'TUALA', sent: 300, status: 'received', received_d: '2026-11-19', recv: 300, recv_dmg: 0, note: 'Driver Sam' },
  ],
  cracked: [{ d: '2026-11-19', loc: 'TUALA', eggs: 16, value: null, mixed: 2 }],
  houses: [{ d: '2026-11-19', house: 'A', name: 'House A', sort: 1, hens: 6603, placed_on: '2026-10-29', age_weeks: 98, dead_before: 4, deaths: 3,
    n: 4600, b: 0, j: 10, c: 30, dmg: 20, feed_kg: 770, water_l: 3400 }],
  deaths: [{ house: 'A', d: '2026-11-18', birds: 4 }, { house: 'A', d: '2026-11-19', birds: 3 }],
};
const book: MonthBook = {
  month: '2026-11-01', from: '2026-11-01', to: '2026-11-19', today: '2026-11-20', first_month: '2026-11-01', generated_at: '2026-11-20T10:00:00Z', tray: 30,
  locations: [{ id: 'FARM', name: 'Central Farm', short: 'Farm', kind: 'farm' }, { id: 'TUALA', name: 'Tuala Egg Shop', short: 'Tuala', kind: 'shop' }],
  rows: [
    // what the app holds for the sheet days is not used for them: the sheet is
    { ...z, loc: 'TUALA', d: '2026-11-18', open_cnt: 0, recv_xfer: 480, sold: 180, broken: 0, close_cnt: 300, sales: 2, value: 2500, cash: 1800, paybill: 700 },
    { ...z, loc: 'TUALA', d: '2026-11-19', open_cnt: 300, recv_xfer: 300, sold: 316, broken: 30, close_cnt: 250, sales: 3, value: 4400, list_value: 4400,
      cash: 4000, till: 400, e_cash: 287, e_till: 29 },
    { ...z, loc: 'FARM', d: '2026-11-19', open_cnt: 13205, collected: 4660, sent: 300, close_cnt: 17565 },
  ],
  farm,
};
const cellsOf = (sheet: ReturnType<typeof farmSheets>[number], r: number) => sheet.rows[r - 1].map((c) => c?.v ?? null);
const formulaAt = (sheet: ReturnType<typeof farmSheets>[number], ref: string) => {
  const m = ref.match(/^([A-Z]+)(\d+)$/)!; const ci = m[1].charCodeAt(0) - 65;
  return sheet.rows[+m[2] - 1][ci]?.f;
};

describe('the farm\'s own report', () => {
  const sheets = farmSheets(book, farm);
  const [cs, lb, os, cr, tr, hs] = sheets;

  it('has the client\'s six tabs, in their order, first in the workbook', () => {
    expect(sheets.map((s) => s.name)).toEqual(TABS);
    const files = unzipSync(buildMonthBook(book).bytes);
    const wb = strFromU8(files['xl/workbook.xml']);
    TABS.forEach((t, i) => expect(wb).toContain(`<sheet name="${t.replace(/&/g, '&amp;')}" sheetId="${i + 1}"`));
    // the clustered chart on the Combined Summary, the stacked one on Outlet Sales & Revenue, as in theirs
    expect(strFromU8(files['xl/worksheets/sheet1.xml'])).toContain('<drawing r:id="rId1"/>');
    expect(strFromU8(files['xl/worksheets/sheet3.xml'])).toContain('<drawing r:id="rId1"/>');
    expect(strFromU8(files['xl/charts/chart1.xml'])).toContain('<c:grouping val="clustered"/>');
    expect(strFromU8(files['xl/charts/chart2.xml'])).toContain('<c:grouping val="stacked"/>');
    expect(strFromU8(files['xl/charts/chart2.xml'])).toContain("'Outlet Sales &amp; Revenue'!$A$");
  });

  it('shows the sheet days exactly as written, notes included', () => {
    const farm17 = lb.rows.findIndex((r) => r[0]?.v === '17/11/2026' && r[1]?.v === 'Farm (George)') + 1;
    expect(cellsOf(lb, farm17).slice(0, 11)).toEqual(['17/11/2026', 'Farm (George)', 10, 5, 450, 0, 4, 0, 0, 456, 5]);
    expect(cellsOf(lb, farm17)[13]).toBe('Farm note 17');
    expect(formulaAt(lb, `L${farm17}`)).toBe(`C${farm17}+(D${farm17}/30)+E${farm17}+(F${farm17}/30)-G${farm17}-H${farm17}-I${farm17}`);
    // Tuala 18 Nov: 5 sold and 1 damaged as written, not the app's 6 trays
    const t18 = lb.rows.findIndex((r) => r[0]?.v === '18/11/2026' && r[1]?.v === 'Tuala Shop (Ahroba)') + 1;
    expect(cellsOf(lb, t18).slice(6, 9)).toEqual([5, 0, 1]);
    expect(cellsOf(lb, t18)[12]).toBeCloseTo(0);
    expect(os.rows.some((r) => r[1]?.v === 'Tuala Shop' && r[2]?.v === 6 && r[8]?.v === 'Good 5tr + 1 cracked')).toBe(true);
    expect(cr.rows.some((r) => r[8]?.v === 'Cracked as written')).toBe(true);
    expect(tr.rows.some((r) => r[7]?.v === 'Matched')).toBe(true);
    expect(tr.rows.some((r) => r[6]?.v === 'BALANCED')).toBe(true);
    // the summary's labels and notes are the client's
    expect(cs.rows.some((r) => r[0]?.v === '18/11/2026 (Farm, Tuala)')).toBe(true);
    expect(cs.rows.some((r) => r[0]?.v === 'Farm' && String(r[1]?.v).startsWith('George (as written); App records: 19 Nov'))).toBe(true);
  });

  it('adds the days after from the app, saying only what the records say', () => {
    const t19 = lb.rows.findIndex((r) => r[0]?.v === '19/11/2026' && r[1]?.v === 'Tuala Shop (Ahroba)') + 1;
    expect(t19).toBeGreaterThan(0);
    expect(cellsOf(lb, t19).slice(2, 11)).toEqual([10, 0, 10, 0, 316 / 30, 0, 1, 8, 10]);
    expect(String(cellsOf(lb, t19)[13])).toMatch(/^Entered in the app/);
    // 250 eggs counted against 10 + 10 - 10.53 - 1 trays = 254 eggs: 4 under
    expect(cellsOf(lb, t19)[12] as number).toBeCloseTo(-4 / 30);
    expect(tr.rows.some((r) => r[0]?.v === '19/11/2026' && r[1]?.v === 'Tuala Shop Stock Check' && r[5]?.v === '-4 eggs (-0.13tr)')).toBe(true);
    // a transfer from the app, its note as the channel, received in full
    expect(tr.rows.some((r) => r[0]?.v === '19/11/2026' && r[3]?.v === 'Driver Sam' && r[4]?.v === 10 && r[7]?.v === 'Received in full')).toBe(true);
    // the summary's notes say which days came from the app
    expect(cs.rows.some((r) => r[0]?.v === 'Tuala Shop' && String(r[1]?.v).includes('App records: 19 Nov 2026'))).toBe(true);
  });

  it('never invents a price for cracked eggs sold together with other eggs', () => {
    const r = cr.rows.find((x) => x[0]?.v === '19/11/2026')!;
    expect(r[3]?.v).toBeCloseTo(16 / 30);
    expect(r[6]?.v ?? null).toBeNull();           // reported value not known
    expect(r[7]?.v ?? null).toBeNull();           // so no difference either
    expect(String(r[8]?.v)).toContain('not recorded');
  });

  it('carries the birds on from the sheet\'s own count, less deaths entered since', () => {
    const r = hs.rows.find((x) => x[0]?.v === '19/11/2026' && x[1]?.v === 'House I')!;
    expect(r[2]?.v).toBe(98 * 7 + 21);           // age in days from the flock placed
    expect(r[3]?.v).toBe(6546 - 4);              // 18 Nov: 6,546 less 4 deaths that day
    expect(r[6]?.v).toBe(4600 + 10 + 30 + 20);
  });

  it('writes dates and spans the way the client does', () => {
    expect(ddmm('2026-11-07')).toBe('07/11/2026');
    expect(span('2026-11-17', '2026-11-21')).toBe('17–21 Nov 2026');
    expect(span('2026-11-28', '2026-12-03')).toBe('28 Nov–3 Dec 2026');
  });

  it('keeps the outlet tab of a sheet day on the sheet\'s stock figures', () => {
    const files = unzipSync(buildMonthBook(book).bytes);
    const names = [...strFromU8(files['xl/workbook.xml']).matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
    const tuala = strFromU8(files[`xl/worksheets/sheet${names.indexOf('Tuala Egg Shop') + 1}.xml`]);
    expect(tuala).toContain("As written on the farm&apos;s sheet: Form BALANCED".replace('&apos;', "'"));
  });
});

// 16 Dec 2026, v1.5.0: figures you can trust
describe('the farm report agrees with itself', () => {
  // no paper days: two closed days at Tuala, and today with sales but no closing count yet
  const noPaper: FarmReport = { ...farm, paper: [], transfers: [], houses: [], deaths: [],
    cracked: [{ d: '2026-11-19', loc: 'TUALA', eggs: 30, value: 300, mixed: 0 }, { d: '2026-11-20', loc: 'TUALA', eggs: 60, value: 600, mixed: 0 }] };
  const rows: BookRow[] = [
    { ...z, loc: 'TUALA', d: '2026-11-18', open_cnt: 300, recv_xfer: 600, sold: 450, close_cnt: 450, sales: 3, value: 6750, list_value: 6750, cash: 6750, e_cash: 450 },
    { ...z, loc: 'TUALA', d: '2026-11-19', prev_close: 450, book_open: 450, sold: 300, close_cnt: 150, sales: 2, value: 4500, list_value: 4500, cash: 4000, till: 500, e_cash: 267, e_till: 33 },
    // today: 12 trays sold, not closed yet
    { ...z, loc: 'TUALA', d: '2026-11-20', prev_close: 150, book_open: 150, sold: 360, sales: 4, value: 5400, list_value: 5400, cash: 5400, e_cash: 360 },
    { ...z, loc: 'RAYAN', d: '2026-11-19', open_cnt: 600, sold: 90, sales: 1, value: 1350, list_value: 1350, cash: 1350, e_cash: 90 },  // no closing count
  ];
  const b2: MonthBook = { ...book, today: '2026-11-20', to: '2026-11-20', rows, farm: noPaper,
    locations: [...book.locations, { id: 'RAYAN', name: 'Rayan Fedha', short: 'Rayan', kind: 'shop' }] };
  const [cs, lb, os, cr] = farmSheets(b2, noPaper);
  const totalRow = (sh: ReturnType<typeof farmSheets>[number], after: number) => sh.rows.slice(after).find((r) => r[0]?.v === 'Total')!;

  it('keeps today\'s sales out of every tab until the place closes the day', () => {
    expect(os.rows.some((r) => r[0]?.v === '20/11/2026')).toBe(false);
    expect(lb.rows.some((r) => r[0]?.v === '20/11/2026')).toBe(false);
    expect(cr.rows.some((r) => r[0]?.v === '20/11/2026')).toBe(false);
    expect(cr.rows.some((r) => r[0]?.v === '19/11/2026')).toBe(true);
    // the Summary, the Location Breakdown and Outlet Sales & Revenue give the same trays sold: 15 + 10 at Tuala, 3 at Rayan
    const osHead = os.rows.findIndex((r) => r[0]?.v === 'Date');
    const osTrays = Number(totalRow(os, osHead)[2]?.v);
    const lbTrays = lb.rows.filter((r) => /^\d\d\/11\/2026$/.test(String(r[0]?.v ?? ''))).reduce((a, r) => a + Number(r[6]?.v ?? 0), 0);
    const csHead = cs.rows.findIndex((r) => String(r[0]?.v ?? '').startsWith('Date'));
    const csTrays = Number(totalRow(cs, csHead)[5]?.v);
    expect(osTrays).toBeCloseTo(28);
    expect(lbTrays).toBeCloseTo(28);
    expect(csTrays).toBeCloseTo(28);
    const files = unzipSync(buildMonthBook(b2).bytes);
    const names = [...strFromU8(files['xl/workbook.xml']).matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
    const summary = strFromU8(files[`xl/worksheets/sheet${names.indexOf('Summary') + 1}.xml`]);
    // Summary trays sold for all outlets: 750 + 90 eggs = 28 trays, not 40 with today's 12
    expect(summary).toMatch(/<f>SUM\(C5:C7\)<\/f><v>28<\/v>/);
  });

  it('brings today in once the place has closed the day', () => {
    const closed = rows.map((x) => (x.d === '2026-11-20' ? { ...x, close_cnt: 150 } : x));
    const [, lb3, os3, cr3] = farmSheets({ ...b2, rows: closed }, noPaper);
    expect(os3.rows.some((r) => r[0]?.v === '20/11/2026')).toBe(true);
    expect(lb3.rows.some((r) => r[0]?.v === '20/11/2026')).toBe(true);
    expect(cr3.rows.some((r) => r[0]?.v === '20/11/2026')).toBe(true);
  });

  it('adds up only the places that entered that day, and leaves a missing count blank', () => {
    expect(cs.rows.some((r) => String(r[0]?.v ?? '').includes('Places that entered that day'))).toBe(true);
    const d19 = cs.rows.find((r) => String(r[0]?.v ?? '').startsWith('19/11/2026'))!;
    expect(String(d19[0]?.v)).toContain('Rayan');
    expect(d19[8]?.v ?? null).toBeNull();      // Rayan has no closing count on 19 Nov: blank, not Tuala's 5 trays
    expect(d19[9]?.v ?? null).toBeNull();
    const d18 = cs.rows.find((r) => String(r[0]?.v ?? '').startsWith('18/11/2026'))!;
    expect(d18[8]?.v).toBe(15);
  });

  it('has no em dash in any farm tab, and empty Total cells are blank', () => {
    // (the client's own sheet text is kept as written, so only the app's own text is checked here)
    for (const sh of farmSheets(b2, noPaper)) {
      for (const r of sh.rows) for (const x of r) expect(String(x?.v ?? '')).not.toContain('—');
    }
    const t = totalRow(lb, 0);
    expect(t[1]?.v ?? null).toBeNull();
  });

  it('shows whole numbers without a trailing dot, and fractions with two decimals', () => {
    const files = unzipSync(buildMonthBook(book).bytes);
    const lbXml = strFromU8(files['xl/worksheets/sheet2.xml']);
    // style 24 (#,##0.##) and 29 never carry a number any more: whole numbers use 26 or 31 (#,##0), others 25 or 30 (#,##0.00)
    expect(lbXml).not.toMatch(/s="(24|29)"><v>/);
    expect(lbXml).toMatch(/s="26"><v>10<\/v>/);
    expect(lbXml).toMatch(/s="25"><v>10\.53/);
  });
});

