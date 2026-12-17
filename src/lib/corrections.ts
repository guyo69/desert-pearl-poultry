// Correcting a mistake in data entry (26 Nov 2026). The farm manager corrects;
// everyone else reports. A correction never edits a record: the wrong one is
// marked corrected and the right one saved for the same day (rpc_correct).
// Since 2 Dec 2026 the farm manager corrects any record, any day, the farm
// store's records too, and can save a count's difference as starting stock.
import type { ActivityRow } from './types';

/** Kinds of record the farm manager can correct from the app. */
export const CORRECTABLE = ['sale', 'count', 'cash', 'collect', 'mort', 'water', 'eaten', 'brk', 'issue', 'xfer', 'money',
  'feed', 'med', 'supply', 'raw', 'mill', 'confirm', 'credit', 'meter', 'cmed'] as const;
/** Records that can only be removed (then entered again with the right figures). */
export const REMOVE_ONLY = ['mill', 'credit'];

/** Whether this record can be corrected here, or why not. */
export function canCorrect(r: Pick<ActivityRow, 'kind' | 'voided' | 'data' | 'd'>, today: string): true | string {
  if (r.voided) return 'Already corrected';
  if (!(CORRECTABLE as readonly string[]).includes(r.kind)) return 'Tell Sage Design Lab what needs changing';
  if (r.kind === 'brk' && r.data.transit) return 'Correct the delivery instead';
  if (r.kind === 'money' && !['expense', 'move'].includes(r.data.kind)) return 'Correct the cash count instead';
  if (r.kind === 'raw' && r.data.kind === 'mill') return 'Correct the milling instead';
  if (r.kind === 'water' && r.data.reading_id != null) return 'Correct the meter reading instead';
  void today;   // any day (2 Dec 2026)
  return true;
}

export interface MistakeReport {
  id: number; at: string; kind: string; record_id: number; d: string | null; location_id: string | null;
  what: string; status: 'open' | 'corrected' | 'no_change'; answer: string | null; handled_at: string | null;
  by: string; by_role: string; handled_by: string | null; record: Record<string, any> | null;
}
export interface Correction {
  id: number; at: string; kind: string; record_id: number; new_id: number | null; d: string; location_id: string | null;
  reason: string; removed: boolean; old: Record<string, any>; new: Record<string, any> | null;
  by: string; entered_by: string | null; reported_by: string | null;
}

/** An activity row made from a record as the server keeps it (for the reports list). */
export const asRow = (kind: string, rec: Record<string, any>): ActivityRow => ({
  kind: kind as ActivityRow['kind'], id: rec.id, d: rec.d ?? rec.placed_on, recorded_at: rec.recorded_at, by_name: null, by_role: null as any,
  location_id: rec.location_id ?? null, voided: !!rec.voided_at, data: rec,
});

const KIND_NAME: Record<string, string> = {
  sale: 'Sale', count: 'Stock count', cash: 'Cash count', collect: 'Egg collection', mort: 'Deaths', water: 'Water', eaten: 'Feed eaten',
  brk: 'Damaged eggs', issue: 'Eggs given away', xfer: 'Delivery', money: 'Money',
  feed: 'Feed', med: 'Medicine', supply: 'Supplies', raw: 'Raw material', mill: 'Milling', confirm: 'Issue confirmed', credit: 'Credit paid',
  meter: 'Water meter', cmed: 'Medicine with the production clerk',
};
export const kindName = (k: string) => KIND_NAME[k] ?? 'Record';

/** One line for the workbook and the log: what the record said before and after. */
export function changeLine(c: Pick<Correction, 'kind' | 'old' | 'new' | 'removed'>): string {
  const eggs = (x: any, p = '') => (+x[`${p}n`] || 0) + (+x[`${p}b`] || 0) + (+x[`${p}c`] || 0) + (+x[`${p}j`] || 0);
  const pick = (x: any): string => {
    switch (c.kind) {
      case 'sale': return `${eggs(x)} eggs, KES ${Math.round(+x.value).toLocaleString('en-KE')}`;
      case 'count': { const b = eggs(x, 'base_'); return `${eggs(x, 'cnt_')} eggs counted${b ? `, starting stock ${b > 0 ? '+' : ''}${b}` : ''}`; }
      case 'cash': return `KES ${Math.round(+x.counted).toLocaleString('en-KE')} counted`;
      case 'collect': return `${eggs(x) + (+x.dmg || 0)} eggs`;
      case 'mort': return `${x.birds} birds`;
      case 'water': return `${Math.round(+x.litres)} L`;
      case 'eaten': return `${+x.kg} kg`;
      case 'brk': return `${x.qty} eggs`;
      case 'issue': return `${eggs(x)} eggs`;
      case 'xfer': return x.status === 'received' ? `${eggs(x, 'sent_')} sent, ${eggs(x, 'recv_')} arrived` : `${eggs(x, 'sent_')} sent`;
      case 'money': return `KES ${Math.round(+x.amount).toLocaleString('en-KE')}`;
      case 'feed': return x.counted != null ? `${Math.round(+x.counted).toLocaleString('en-KE')} kg counted` : `${Math.round(+x.kg).toLocaleString('en-KE')} kg`;
      case 'meter': return `meter reading ${(+x.reading).toLocaleString('en-KE', { maximumFractionDigits: 3 })}`;   // as shown on the meter (m³ or L, 16 Dec 2026)
      case 'cmed': return x.kind === 'count' ? `${+x.counted} counted` : `${+x.qty} given`;
      case 'med': case 'supply': return `${+x.qty}`;
      case 'raw': return x.kind === 'count' ? `${Math.round(+x.counted).toLocaleString('en-KE')} kg counted` : `${Math.round(+x.kg).toLocaleString('en-KE')} kg`;
      case 'mill': return `${+x.tonnes} tonnes milled`;
      case 'confirm': return `${+x.received} of ${+x.issued} arrived`;
      case 'credit': return `KES ${Math.round(+x.amount).toLocaleString('en-KE')} paid`;
      default: return '';
    }
  };
  return c.removed || !c.new ? `${pick(c.old)}, removed` : `${pick(c.old)} to ${pick(c.new)}`;
}
