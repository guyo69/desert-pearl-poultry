// One check a day (6 Dec 2026): counts read in plain words, and a different sale
// price is asked per tray. Figures are the farm's own 5 Dec 2026 closing.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import clerk from './fixtures/clerk.json';
import type { ActivityRow, Dashboard } from '../src/lib/types';
import { values, type FormSpec, type V } from '../src/ui/ui';

const calls: { fn: string; args: Record<string, any> }[] = [];
vi.mock('../src/lib/api', () => ({
  rpc: vi.fn(async (fn: string, args: Record<string, any>) => { calls.push({ fn, args }); return {}; }),
  staffAdmin: vi.fn(), loadActivity: vi.fn(async () => []), loadCountTrail: vi.fn(async () => []),
}));
const F = await import('../src/forms/forms');
const { describe: rowOf } = await import('../src/views/common');

const C = clerk.dashboard as unknown as Dashboard;
const row = (kind: ActivityRow['kind'], d: string, data: Record<string, any>): ActivityRow =>
  ({ kind, id: 1, d, recorded_at: `${d}T16:14:00Z`, by_name: 'Production Clerk', by_role: 'clerk', location_id: 'FARM', voided: false, data: { location_id: 'FARM', ...data } });
const fill = (f: FormSpec, typed: V): V => {
  const raw: V = {};
  const walk = (fs: FormSpec['fields']) => fs.forEach((x: any) => { if (x.fields) walk(x.fields); else if (x.id) raw[x.id] = x.def ?? (x.type === 'select' ? x.options[0]?.[0] ?? '' : ''); });
  walk(f.fields);
  return values(f.fields, { ...raw, ...typed });
};
beforeEach(() => { calls.length = 0; });

describe('a count reads in plain words', () => {
  const close = row('count', '2026-12-05', { kind: 'close', cnt_n: 25824, cnt_c: 0, cnt_j: 71, adj_n: 435, adj_c: -580, adj_j: 0 });
  it('says what the app had, what was counted, and short or over', () => {
    const t = rowOf(C, close);
    expect(t.title).toBe('Closing count · Farm');
    expect(t.sub).toBe('Should have 868 tr · Counted 863 tr 5 pc · Short 4 tr 25 pc');
    expect(t.more).toEqual(['Normal: 14 tr 15 pc over · Cracked: 19 tr 10 pc short']);
  });
  it('lists no grades when the count matches', () => {
    const t = rowOf(C, row('count', '2026-12-05', { kind: 'close', cnt_n: 300, adj_n: 0 }));
    expect(t.sub).toBe('Should have 10 tr · Counted 10 tr · Matches');
    expect(t.more).toEqual([]);
  });
  it('says when a day was missed', () => {
    expect(rowOf(C, close, { d: '2026-12-03', kind: 'close' }).more).toContain('Since the last count on Thu 3 Dec');
    expect(rowOf(C, close, { d: '2026-12-04', kind: 'close' }).more).toHaveLength(1);   // yesterday's closing: nothing to say
    expect(rowOf(C, close, { d: '2026-12-05', kind: 'open' }).more).toHaveLength(1);    // earlier the same day
  });
  it('reads cash the same way, with the counted amount', () => {
    const t = rowOf(C, row('cash', '2026-12-05', { counted: 4029, expected: 437, diff: 3592 }));
    expect(t.sub).toBe('Should have KES 437 · Counted KES 4,029 · Over KES 3,592');
    expect(t.end).toBe('KES 4,029');
  });
});

describe('a different price is asked per tray', () => {
  it('charges the trays at that price', async () => {
    const f = F.saleForm(C, 'FARM');
    await f.onSubmit(fill(f, { n: 270, tray_price: 430, cash: 3870 }));
    const c = calls.find((x) => x.fn === 'rpc_sale_with_credit')!;
    expect(c.args.p_value).toBe(3870);
    expect(c.args.p_cash).toBe(3870);
  });
  it('refuses payments that only cover one tray', async () => {
    const f = F.saleForm(C, 'FARM');
    await expect(f.onSubmit(fill(f, { n: 270, tray_price: 430, cash: 430 }))).rejects.toThrow(/must equal/);
  });
  it('uses the list price when no price is given', async () => {
    const f = F.saleForm(C, 'FARM'), list = Math.round(9 * C.settings.tray_n);
    await f.onSubmit(fill(f, { n: 270, cash: list }));
    expect(calls.find((x) => x.fn === 'rpc_sale_with_credit')!.args.p_value).toBeNull();
  });
});
