// Correcting a mistake in data entry (26 Nov 2026).
import { describe, expect, it } from 'vitest';
import { canCorrect, changeLine } from '../src/lib/corrections';

const row = (kind: string, data: Record<string, unknown> = {}, d = '2026-11-25', voided = false) => ({ kind: kind as any, data, d, voided });

describe('what the farm manager can correct', () => {
  it('everyday entries', () => {
    for (const k of ['sale', 'count', 'cash', 'collect', 'mort', 'water', 'eaten', 'brk', 'issue', 'xfer']) expect(canCorrect(row(k), '2026-11-26'), k).toBe(true);
    expect(canCorrect(row('money', { kind: 'expense' }), '2026-11-26')).toBe(true);
  });
  it('says why not', () => {
    expect(canCorrect(row('sale', {}, '2026-11-25', true), '2026-11-26')).toBe('Already corrected');
    expect(canCorrect(row('brk', { transit: true }), '2026-11-26')).toMatch(/delivery/);
    expect(canCorrect(row('money', { kind: 'variance' }), '2026-11-26')).toMatch(/cash count/);
    expect(canCorrect(row('raw', { kind: 'mill' }), '2026-11-26')).toMatch(/milling/);
    expect(canCorrect(row('flock'), '2026-11-26')).toMatch(/Sage Design Lab/);
  });
  it('lets the farm manager correct any record, any day (2 Dec 2026)', () => {
    for (const k of ['feed', 'med', 'supply', 'raw', 'mill', 'confirm', 'credit']) expect(canCorrect(row(k), '2026-11-26'), k).toBe(true);
    expect(canCorrect(row('count', { kind: 'opening_balance' }), '2026-11-26')).toBe(true);
    expect(canCorrect(row('sale', {}, '2026-01-01'), '2026-11-26')).toBe(true);
  });
});

describe('the workbook line', () => {
  it('before and after, in plain words', () => {
    expect(changeLine({ kind: 'sale', removed: false, old: { n: 30, c: 0, j: 0, value: 450 }, new: { n: 20, c: 0, j: 0, value: 300 } })).toBe('30 eggs, KES 450 to 20 eggs, KES 300');
    expect(changeLine({ kind: 'sale', removed: true, old: { n: 10, c: 0, j: 0, value: 150 }, new: null })).toBe('10 eggs, KES 150, removed');
    expect(changeLine({ kind: 'xfer', removed: false, old: { status: 'received', sent_n: 60, recv_n: 50 }, new: { status: 'received', sent_n: 60, recv_n: 60 } }))
      .toBe('60 sent, 50 arrived to 60 sent, 60 arrived');
    for (const t of [changeLine({ kind: 'cash', removed: false, old: { counted: 1000 }, new: { counted: 0 } })]) expect(t).not.toMatch(/[—!]|n\/a/);
  });
});
