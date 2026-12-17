// The inventory clerk's and production clerk's forms of 3 Dec 2026: what each one
// sends to the server, from the fixture dashboards (tests/fixtures).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import manager from './fixtures/manager.json';
import clerk from './fixtures/clerk.json';
import type { Dashboard } from '../src/lib/types';
import { values, type FormSpec, type V } from '../src/ui/ui';

const calls: { fn: string; args: Record<string, any> }[] = [];
vi.mock('../src/lib/api', () => ({
  rpc: vi.fn(async (fn: string, args: Record<string, any>) => {
    calls.push({ fn, args });
    if (fn === 'rpc_store') return { id: 1, stock: 100, unit: 'g', name: 'X', counted: 1000, difference: -12 };
    if (fn === 'rpc_water_meter') return { litres: 3400, started: false };
    if (fn === 'rpc_clerk_med') return { name: 'X', unit: 'g', left: 5, differ: 1 };
    if (fn === 'rpc_raw_count') return { differ: 0 };
    return {};
  }),
  staffAdmin: vi.fn(),
  loadActivity: vi.fn(async () => []),
  QueuedError: class QueuedError extends Error {},
}));
const F = await import('../src/forms/forms');

const M = manager.dashboard as unknown as Dashboard;
const C = clerk.dashboard as unknown as Dashboard;
const store = { ...C, me: { ...C.me, role: 'store' } } as Dashboard;
/** Fill a form as a person would: the defaults, then the answers typed. */
const fill = (f: FormSpec, typed: V): V => {
  const raw: V = {};
  const walk = (fs: FormSpec['fields']) => fs.forEach((x: any) => {
    if (x.fields) walk(x.fields);
    else if (x.id) raw[x.id] = x.def ?? (x.type === 'select' ? x.options[0]?.[0] ?? '' : '');
  });
  walk(f.fields);
  return values(f.fields, { ...raw, ...typed });
};
const submit = (f: FormSpec, typed: V) => f.onSubmit(fill(f, typed));
beforeEach(() => { calls.length = 0; });

describe('bags of each size', () => {
  it('sends feed received as lines of bags with the kg in each', async () => {
    const msg = await submit(F.storeFeedInForm(store), { b1: 10, k1: 50, b2: 4, k2: 70 });
    expect(calls[0]).toEqual({ fn: 'rpc_store', args: { p_action: 'feed_in', p: { lines: [{ bags: 10, kg_per_bag: 50 }, { bags: 4, kg_per_bag: 70 }], note: null }, p_date: null } });
    expect(msg).toBe('14 bags (780 kg) received into the store.');
  });
  it('asks for the kg in each bag', async () => {
    await expect(submit(F.storeFeedInForm(store), { b1: 3 })).rejects.toThrow('Enter the kg in each bag on line 1');
  });
  it('issues feed in bags with loose kg', async () => {
    // the fixture's store already issued feed today, so the form asks first (16 Dec 2026, v1.5.0)
    await expect(submit(F.storeFeedIssueForm(store), { b1: 2, k1: 70, loose: 5 })).rejects.toThrow('already issued');
    expect(calls).toHaveLength(0);
    await submit(F.storeFeedIssueForm(store), { b1: 2, k1: 70, loose: 5, again: 'yes' });
    expect(calls[0].args.p).toMatchObject({ lines: [{ bags: 2, kg_per_bag: 70 }], loose_kg: 5 });
  });
  it('counts the feed store, and an empty count must say 0', async () => {
    const counted = { ...store, feed_count: { id: 1, d: '2026-12-01', recorded_at: '2026-12-01T08:00:00Z', counted: 500, diff: 0, by_name: null } };
    const msg = await submit(F.feedCountForm(counted), { b1: 20, k1: 50 });
    expect(calls[0].args).toMatchObject({ p_action: 'feed_count', p: { lines: [{ bags: 20, kg_per_bag: 50 }], loose_kg: 0 } });
    expect(msg).toContain('12 kg less than the book');
    // the first count ever starts the book (16 Dec 2026): not a gain or a loss
    expect(await submit(F.feedCountForm(store), { b1: 20, k1: 50 })).toBe('Starting count saved: 1,000 kg. The feed book starts from this count.');
    calls.splice(1);
    await expect(submit(F.feedCountForm(store), {})).rejects.toThrow('enter 0 for loose feed');
    await submit(F.feedCountForm(store), { loose: 0 });
    expect(calls[1].args.p).toMatchObject({ lines: [], loose_kg: 0 });
  });
  it('gives the farm manager the date', async () => {
    const f = F.storeFeedInForm(M), day = M.today.slice(0, 8) + '01';
    await f.onSubmit({ ...fill(f, { b1: 1, k1: 50 }), date: day });
    expect(calls[0].args.p_date).toBe(day === M.today ? null : day);
  });
});

describe('the raw material store on one form', () => {
  it('sends only the materials counted, 0 included', async () => {
    const raw = [{ id: 1, name: 'Maize', per_tonne: 533, bag_kg: 90, active: true, sort: 1, stock: 400 },
      { id: 2, name: 'Wheat bran', per_tonne: 180, bag_kg: 50, active: true, sort: 2, stock: 100 },
      { id: 3, name: 'Soybean', per_tonne: 130, bag_kg: 50, active: true, sort: 3, stock: 80 }];
    const [a, b] = raw;
    await submit(F.rawCountAllForm({ ...store, raw } as Dashboard), { [`rb${a.id}`]: 2, [`rk${a.id}`]: 10, [`rk${b.id}`]: 0 });
    expect(calls[0].fn).toBe('rpc_raw_count');
    expect(calls[0].args.p_rows).toEqual([{ material: a.id, counted_kg: 2 * a.bag_kg + 10 }, { material: b.id, counted_kg: 0 }]);
  });
});

describe('the production clerk', () => {
  it('reads a water meter', async () => {
    const h = C.houses[0];
    const msg = await submit(F.waterMeterForm(C, h.id), { r: 13400 });
    expect(calls[0]).toEqual({ fn: 'rpc_water_meter', args: { p_house: h.id, p_reading: 13400, p_new_meter: false, p_note: null, p_date: null } });
    expect(msg).toBe(`${h.name}: 3,400 L drunk since the last reading.`);
    await expect(submit(F.waterMeterForm(C, h.id), {})).rejects.toThrow('Enter the meter reading.');
  });
  it('asks for the reading in m³ and checks the ml a bird before saving (16 Dec 2026)', async () => {
    const h = C.houses[0];
    const D = { ...C, meters: [{ house_id: h.id, id: 1, d: C.today, recorded_at: `${C.today}T06:00:00+03:00`, reading: 1883, new_meter: false }] } as Dashboard;
    const f = F.waterMeterForm(D, h.id);
    const label = JSON.stringify(f.fields);
    expect(label).toContain('Meter reading, as shown on the meter, in m³');
    expect(label).toContain('"suffix":"m³"');
    // 7,000 L for a few hundred hens is far above 600 ml a bird: refused until confirmed
    await expect(submit(f, { r: 1890 })).rejects.toThrow(/^That is [\d,]+ ml a bird\. Check the reading\. Choose Yes, save it if the reading is right\.$/);
    expect(calls).toHaveLength(0);
    await submit(f, { r: 1890, oddok: 'yes' });
    expect(calls[0].args.p_reading).toBe(1890);
  });
  it('records deaths with a line per cause', async () => {
    await submit(F.mortForm(C), { house: C.houses[1].id, c0: 1, c4: 2, c2: 1 });
    expect(calls[0]).toEqual({ fn: 'rpc_deaths', args: { p_house: C.houses[1].id, p_rows: [{ cause: 'Unknown', birds: 1 }, { cause: 'Weak / culled', birds: 1 }, { cause: 'Injury', birds: 2 }], p_date: null } });
    await expect(submit(F.mortForm(C), {})).rejects.toThrow('against a cause');
  });
  it('sends eggs to several places in one entry', async () => {
    const f = F.dispatchForm(C, 'FARM');
    expect(f.title).toBe('Send eggs');
    await submit(f, { s_TUALA_n: 60, s_RAYAN_n: 30, s_RAYAN_c: 30 });
    expect(calls[0]).toEqual({ fn: 'rpc_dispatch_many', args: { p_from: 'FARM', p_note: null,
      p_items: [{ to: 'TUALA', n: 60, b: 0, c: 0, j: 0 }, { to: 'RAYAN', n: 30, b: 0, c: 30, j: 0 }].sort((x, y) => C.locations.findIndex((l) => l.id === x.to) - C.locations.findIndex((l) => l.id === y.to)) } });
  });
  it('sends on an earlier day for the farm manager', async () => {
    const f = F.dispatchForm(M, 'FARM'), day = '2026-01-01';
    await f.onSubmit({ ...fill(f, { s_TUALA_n: 30 }), date: day });
    expect(calls[0].fn).toBe('rpc_send_eggs');
    expect(calls[0].args.p_date).toBe(day);
  });
  it('keeps one destination for the van and the outlets', () => {
    const pos = { ...C, me: { ...C.me, role: 'pos', location_id: 'TUALA' } } as Dashboard;
    expect(F.dispatchForm(pos, 'TUALA').fields.some((x: any) => x.id === 'to')).toBe(true);
  });
  it('gives medicine to a house and counts it', async () => {
    const med = C.medicines[0], h = C.houses[0];
    await submit(F.clerkMedGiveForm(C), { med: String(med.id), house: h.id, qty: 5, purpose: 'Booster' });
    expect(calls[0]).toEqual({ fn: 'rpc_clerk_med', args: { p_action: 'give', p: { medicine: med.id, house: h.id, qty: 5, purpose: 'Booster' }, p_date: null } });
    const withMeds = { ...C, clerk_meds: [{ medicine_id: med.id, name: med.name, unit: med.unit, category: med.category, received: 10, waiting: 0, given: 5, adjust: 0, stock: 5, counted_on: null }] } as Dashboard;
    await submit(F.clerkMedCountForm(withMeds), { [`m${med.id}`]: 4 });
    expect(calls[1].args).toEqual({ p_action: 'count', p: { rows: [{ medicine: med.id, counted: 4 }], note: null }, p_date: null });
    await expect(submit(F.clerkMedCountForm(withMeds), {})).rejects.toThrow('at least one medicine');
  });
  it('issues medicine from the store to the production clerk, with no house', async () => {
    const med = store.medicines.find((m) => m.active && m.stock > 0);
    if (!med) return;
    await submit(F.storeMedIssueForm(store), { med: String(med.id), qty: 2 });
    expect(calls[0].args.p).toEqual({ medicine: med.id, qty: 2, note: null });
  });
});

describe('already entered, and a lay rate above 100% (16 Dec 2026, v1.5.0)', () => {
  it('words the question with the house, the day, the time and the figure', () => {
    expect(F.alreadyText('House A', '2026-12-14', [{ at: '2026-12-14T15:08:00Z', what: '775 kg' }], '775 kg')).toBe('Already entered for House A on 14 Dec at 18:08: 775 kg.');
    expect(F.alreadyText('House A', '2026-12-03', [{ at: '2026-12-03T07:15:00Z', what: '775 kg' }, { at: '2026-12-03T15:06:00Z', what: '775 kg' }], '1,550 kg'))
      .toBe('Already entered for House A on 3 Dec: 775 kg at 10:15 and 775 kg at 18:06.');
    // offline, or before the records answer: the day's figure without a time
    expect(F.alreadyText('House B', '2026-12-14', [], '156 tr 6 pc')).toBe('Already entered for House B on 14 Dec: 156 tr 6 pc.');
    expect(F.alreadyText('', '2026-12-14', [{ at: '2026-12-14T15:13:00Z', what: '2,150 kg' }], '2,150 kg', 'issued')).toBe('Already issued on 14 Dec at 18:13: 2,150 kg.');
  });
  it('asks before a second egg collection for the same house and day', async () => {
    // House A already has 112 eggs today in the fixture
    await expect(submit(F.collectForm(C), { house: 'A', n: 60 })).rejects.toThrow('already entered');
    expect(calls).toHaveLength(0);
    await submit(F.collectForm(C), { house: 'A', n: 60, again: 'yes' });
    expect(calls[0].fn).toBe('rpc_collect_eggs');
  });
  it('asks the person to check a lay rate above 100%', async () => {
    // 112 already + 150 = 262 eggs from 222 hens
    expect(F.layAbove(C, 'A', C.today, 150)).toMatchObject({ laid: 262, hens: 222 });
    expect(F.layAbove(C, 'A', C.today, 60)).toBeNull();
    await expect(submit(F.collectForm(C), { house: 'A', n: 150, again: 'yes' })).rejects.toThrow('above 100%');
    await submit(F.collectForm(C), { house: 'A', n: 150, again: 'yes', high: 'yes' });
    expect(calls).toHaveLength(1);
  });
  it('remembers what it saved, so Add another asks too', async () => {
    const f = F.collectForm(M), day = '2026-09-01';          // nothing entered that day
    await submit(f, { date: day, house: 'B', n: 100 });
    await expect(submit(f, { date: day, house: 'B', n: 100 })).rejects.toThrow('already entered');
    await submit(f, { date: day, house: 'A', n: 100 });       // another house is fine
    expect(calls).toHaveLength(2);
  });
  it('asks before feed eaten is entered twice for a house', async () => {
    const D = { ...C, feed_houses: [{ d: C.today, house_id: 'A', issued: 0, eaten: 775 }] } as Dashboard;
    await expect(submit(F.feedEatenForm(D), { b_A: 15.5 })).rejects.toThrow('already entered');
    await submit(F.feedEatenForm(D), { b_B: 27.5 });          // House B has nothing yet
    await submit(F.feedEatenForm(D), { b_A: 15.5, again: 'yes' });
    expect(calls.map((c) => c.fn)).toEqual(['rpc_feed_eaten', 'rpc_feed_eaten']);
  });
  it('asks on the daily house sheet too', async () => {
    await expect(submit(F.houseDayForm(C), { A_n: 30 })).rejects.toThrow('already entered');
    await submit(F.houseDayForm(C), { A_n: 30, again: 'yes' });
    expect(calls[0].fn).toBe('rpc_house_day');
  });
});

