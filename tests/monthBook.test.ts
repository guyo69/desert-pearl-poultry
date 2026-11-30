import { describe, expect, it } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { type BookRow, type MonthBook, K, buildMonthBook, dayLine, expected } from '../src/lib/monthBook';

const z: Omit<BookRow, 'loc' | 'd'> = {
  open_cnt: null, prev_close: null, book_open: 0, close_cnt: null, recv_xfer: 0, collected: 0, taken_in: 0, sent: 0, broken: 0, issued: 0,
  sales: 0, sold: 0, value: 0, list_value: 0, cash: 0, till: 0, paybill: 0, credit: 0, e_cash: 0, e_till: 0, e_paybill: 0, e_credit: 0,
  imported: null, credit_paid: 0,
};
// three days shaped like the Tuala October book
const rows: BookRow[] = [
  { ...z, loc: 'TUALA', d: '2026-10-01', open_cnt: 9270, close_cnt: 2295, sold: 900, broken: 15, issued: 7860, sales: 1, value: 12560, list_value: 13500,
    cash: 3000, till: 9560, e_cash: 900 * 3000 / 12560, e_till: 900 * 9560 / 12560, imported: true },
  { ...z, loc: 'TUALA', d: '2026-10-02', prev_close: 2295, book_open: 2295, close_cnt: 7875, taken_in: 32550, sold: 15930, broken: 720, issued: 10320,
    sales: 1, value: 229450, list_value: 238950, cash: 200250, till: 29200, e_cash: 15930 * 200250 / 229450, e_till: 15930 * 29200 / 229450, imported: true },
  { ...z, loc: 'TUALA', d: '2026-10-03', book_open: 7875 },
  { ...z, loc: 'RAYAN', d: '2026-10-01' }, { ...z, loc: 'RAYAN', d: '2026-10-02', open_cnt: 13320, sold: 30, sales: 1, value: 480, list_value: 480,
    credit: 480, e_credit: 30, credit_paid: 200 },
  { ...z, loc: 'RAYAN', d: '2026-10-03' },
];
const book: MonthBook = {
  month: '2026-10-01', from: '2026-10-01', to: '2026-10-03', today: '2026-10-03', first_month: '2026-10-01', generated_at: '2026-10-03T10:00:00Z', tray: 30,
  locations: [{ id: 'TUALA', name: 'Tuala Egg Shop', short: 'Tuala' }, { id: 'RAYAN', name: 'Rayan Fedha', short: 'Rayan Fedha' }],
  rows,
};

describe('monthly outlet workbook', () => {
  it('fills a day from what was entered', () => {
    const l = dayLine(rows[0], '2026-11-03', 30);
    expect(l.state).toBe('filled');
    expect(l.opening).toBe(309);           // 9270 eggs
    expect(l.sold).toBe(30);
    expect(l.out).toBe(262);
    expect(l.closing).toBeCloseTo(76.5);
    expect(l.closing! - expected(l)).toBeCloseTo(60);   // the count was 1,800 eggs over the book
    expect(l.cash![0] + l.mpesa![0]).toBeCloseTo(30);    // modes add up to trays sold
    expect(l.price! * l.sold! - l.discount!).toBeCloseTo(12560, 0);  // trays x price - discounts = money taken
  });
  it('uses yesterday\'s closing count when there is no opening count', () => {
    const l = dayLine(rows[1], '2026-11-03', 30);
    expect(l.opening).toBeCloseTo(2295 / 30);
    expect(l.notes.join()).toMatch(/yesterday/);
  });
  it('leaves today blank until the day is closed, and says when nothing was entered', () => {
    expect(dayLine(rows[2], '2026-10-03', 30).state).toBe('waiting');
    expect(dayLine(rows[5], '2026-11-03', 30).state).toBe('nothing');
  });
  it('writes a workbook with a summary and one tab per outlet, formulas and their values', () => {
    const { bytes, filename } = buildMonthBook(book);
    expect(filename).toBe('Desert Pearl October 2026 to 2026-10-03.xlsx');
    const files = unzipSync(bytes);
    const wb = strFromU8(files['xl/workbook.xml']);
    expect(wb).toContain('name="Summary"');
    expect(wb).toContain('name="Tuala Egg Shop"');
    expect(wb).toContain('name="Rayan Fedha"');
    const tuala = strFromU8(files['xl/worksheets/sheet3.xml']);
    expect(tuala).toContain(`<f>IF(OR(${K.open}6=&quot;&quot;,${K.sold}6=&quot;&quot;),`);
    expect(tuala).toContain('BALANCED');                 // 2 Oct balances
    expect(tuala).toContain('CHECK: recount');           // 1 Oct does not
    expect(tuala).toContain('Waiting for the day close');
    const sum = strFromU8(files['xl/worksheets/sheet2.xml']);
    expect(sum).toContain("&apos;Tuala Egg Shop&apos;!".replace(/&apos;/g, "'"));
    expect(sum).not.toMatch(/—/);
  });
});

// writes the sample workbook for a visual check when asked: DPV_WRITE_SAMPLE=/path.xlsx
if (process.env.DPV_WRITE_SAMPLE) {
  const fs = await import('node:fs');
  fs.writeFileSync(process.env.DPV_WRITE_SAMPLE, buildMonthBook(book).bytes);
}

describe('the graph report (Combined Summary)', () => {
  it('comes first, with the client\'s two charts drawn from its own tables', () => {
    const files = unzipSync(buildMonthBook(book).bytes);
    expect(strFromU8(files['xl/workbook.xml'])).toMatch(/<sheet name="Combined Summary" sheetId="1"/);
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('<drawing r:id="rId1"/>');
    expect(sheet).toContain('Cumulative Stock Summary by Location');
    expect(sheet).not.toMatch(/—/);
    const c1 = strFromU8(files['xl/charts/chart1.xml']), c2 = strFromU8(files['xl/charts/chart2.xml']);
    expect(c1).toContain('<c:grouping val="clustered"/>');
    expect(c1).toContain('Cumulative Sales vs. Receipts/Production by Location &amp; Mobile');
    expect(c1).toContain('<c:v>Tuala Egg Shop</c:v>');
    expect(c2).toContain('<c:grouping val="stacked"/>');
    expect(c2).toContain('Collections by Channel &amp; Payment Mode');
    expect((c2.match(/<c:ser>/g) ?? []).length).toBe(4);                       // cash, M-Pesa, Paybill, credit
    expect(c2).toContain('<c:v>203250</c:v>');                                    // Tuala cash over the month
    expect(strFromU8(files['[Content_Types].xml'])).toContain('/xl/charts/chart2.xml');
    expect(strFromU8(files['xl/drawings/_rels/drawing1.xml.rels'])).toContain('../charts/chart2.xml');
  });
});

describe('the van in the monthly workbook', () => {
  it('has no counts and says what was left on board', () => {
    const r: BookRow = { ...z, loc: 'VAN', d: '2026-10-02', book_open: 0, recv_xfer: 900, sold: 600, sent: 240, sales: 3, value: 9600, list_value: 9600, cash: 9600, e_cash: 600 };
    const l = dayLine(r, '2026-11-03', 30, true);
    expect(l.state).toBe('filled');
    expect(l.closing).toBeNull();
    expect(l.notes.join()).toMatch(/60 eggs still on board/);
    expect(dayLine({ ...r, sent: 300 }, '2026-11-03', 30, true).notes.join()).toMatch(/ended the day empty/);
  });
});

describe('the store ledger and feed in the monthly workbook', () => {
  // 28 and 29 Oct shaped like the inventory clerk's ledger (maize and macropack)
  const mill: MonthBook = {
    ...book, month: '2026-11-01', from: '2026-11-01', to: '2026-11-04', today: '2026-11-04',
    materials: [
      { id: 1, name: 'Maize', per_tonne: 533, bag_kg: 50, active: true, open: 0, close: 10463 },
      { id: 7, name: 'Macropack', per_tonne: 15, bag_kg: 25, active: true, open: 900, close: 750 },
    ],
    ledger: [
      { d: '2026-11-02', material_id: 1, tonnes: 5, opening: 0, purchase: 13128, used: 2665, adjust: 0 },
      { d: '2026-11-02', material_id: 7, tonnes: 5, opening: 900, purchase: 0, used: 75, adjust: 0 },
      { d: '2026-11-03', material_id: 1, tonnes: 0, opening: 10463, purchase: 0, used: 0, adjust: 0 },
      { d: '2026-11-03', material_id: 7, tonnes: 0, opening: 825, purchase: 0, used: 0, adjust: -75 },
    ],
    feed: [{ d: '2026-11-02', milled: 5000, bought: 0, used: 1200, houses: { 'House A': 700, 'House B': 500 }, adjust: 0, eggs: 9000 }],
    houses: ['House A', 'House B'], feed_open: 400, feed_bag_kg: 50,
  };
  const { bytes } = buildMonthBook(mill);
  const files = unzipSync(bytes);
  const wb = strFromU8(files['xl/workbook.xml']);
  it('adds a Store ledger and a Feed tab', () => {
    expect(wb).toContain('name="Store ledger"');
    expect(wb).toContain('name="Feed"');
  });
  const sheetOf = (n: string) => { const i = [...wb.matchAll(/<sheet name="([^"]+)"/g)].findIndex((m) => m[1] === n); return strFromU8(files[`xl/worksheets/sheet${i + 1}.xml`]); };
  it('carries each material from its previous closing and adds up the month with formulas that cover every row', () => {
    const s = sheetOf('Store ledger');
    expect(s).toContain('<f>SUM($C$14:$C$17)</f>');                 // tonnes milled: every ledger row
    expect(s).toContain('<f>SUMIF($B$14:$B$17,$A8,$E$14:$E$17)</f>');
    expect(s).toContain('<f>H14</f>');                              // maize on 3 Nov opens with its 2 Nov closing
    expect(s).toContain('<f>D14+N(E14)-N(F14)+N(G14)</f>');
    expect(s).toMatch(/<c r="A5"[^>]*><f>SUM\(\$C\$14:\$C\$17\)<\/f><v>5<\/v>/);   // milled once that day, not once per material
    expect(s).toContain('Store counted');
  });
  it('lays out feed by house with the store running on', () => {
    const s = sheetOf('Feed');
    expect(s).toContain('Given to House A (kg)');
    expect(s).toContain('<f>$D$3+N(B6)+N(C6)-N(F6)+N(G6)</f><v>4200</v>');
    expect(s).toMatch(/<f>IF\(N\(J6\)&gt;0,F6\*1000\/J6,&quot;&quot;\)<\/f><v>133\.3/);
  });
  it('stays out of a workbook from an older server', () => {
    expect(strFromU8(unzipSync(buildMonthBook(book).bytes)['xl/workbook.xml'])).not.toContain('Store ledger');
  });
  if (process.env.DPV_WRITE_MILL) { import('node:fs').then((fs) => fs.writeFileSync(process.env.DPV_WRITE_MILL!, bytes)); }
});
