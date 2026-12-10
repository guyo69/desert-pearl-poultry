// "Gaps" (10 Dec 2026): a count that differs from the book while days since the count before
// have nothing entered is not a loss yet. It shows a small "Gaps" chip with an (i); tapping it
// opens a short note on which days are missing and what to do (a toggletip: tap to open, tap
// again, Esc or tap elsewhere to close; the note is read out when it opens).
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { type CountGaps, type GapDay, loadCountGaps } from '../lib/api';
import { dlabel } from '../lib/format';
import { Icon } from './icons';

const and = (xs: string[]) => xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0] ?? '';

/** One line per day: "Sun 7 Dec: no eggs collected in House A and House B, no sales at Central Farm". */
export function dayLine(g: GapDay): string {
  const eggs = g.missing.filter((m) => m.what.includes('eggs')).map((m) => m.name);
  const sales = g.missing.filter((m) => m.what.includes('sales')).map((m) => m.name);
  const parts = [eggs.length ? `no eggs collected in ${and(eggs)}` : '', sales.length ? `no sales at ${and(sales)}` : ''].filter(Boolean);
  return `${g.label}: ${parts.join(', ')}`;
}

/** A short cash count with nothing recorded leaving the drawer (11 Dec 2026): most likely banked or sent, not recorded. */
export const unbanked = (g: CountGaps | null | undefined) => !!g && g.k === 'cash' && Number(g.moved_out ?? 0) === 0;
export const bankingLine = (lastOut: string | null | undefined) => lastOut
  ? `No money recorded going from the drawer to the bank, Till or Paybill since ${dlabel(lastOut)}.`
  : 'No money has ever been recorded going from this drawer to the bank, Till or Paybill.';

/** Days from several answers (an egg count and a cash count made together), each day once. */
export function mergeDays(list: CountGaps[]): { since: string | null; days: GapDay[] } {
  const days = new Map<string, GapDay>();
  for (const g of list) for (const d of g.days) {
    const had = days.get(d.day);
    if (!had) { days.set(d.day, { ...d, missing: d.missing.map((m) => ({ ...m, what: [...m.what] })) }); continue; }
    for (const m of d.missing) {
      const x = had.missing.find((y) => y.name === m.name);
      if (x) x.what = [...new Set([...x.what, ...m.what])]; else had.missing.push({ ...m, what: [...m.what] });
    }
  }
  const since = list.map((g) => g.since).filter(Boolean).sort()[0] ?? null;
  return { since, days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)) };
}

/** The chip and its note. `diff` says the difference in words for the owner and the farm manager. */
export function GapsTip({ since, days, diff, compact, startOpen, cash }: { since: string | null; days: GapDay[]; diff?: string; compact?: boolean; startOpen?: boolean;
  /** a short cash count with nothing recorded leaving the drawer: the last day anything did (null: never) */
  cash?: { lastOut: string | null } }) {
  const [open, setOpen] = useState(!!startOpen);
  const id = useId(), box = useRef<HTMLSpanElement>(null), btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); btn.current?.focus(); } };
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('keydown', key, true); addEventListener('pointerdown', away);
    return () => { removeEventListener('keydown', key, true); removeEventListener('pointerdown', away); };
  }, [open]);
  const n = days.length;
  return <span className={`gaps${compact ? ' compact' : ''}`} ref={box}>
    <button type="button" ref={btn} className="gaps-chip" aria-expanded={open} aria-controls={id}
      aria-label={`Gaps: ${[n ? `${n} day${n === 1 ? '' : 's'} not entered` : '', cash ? 'no banking recorded' : ''].filter(Boolean).join(', ')}. ${open ? 'Hide' : 'Show'} details`}
      onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}>
      Gaps<Icon name="info" />
    </button>
    <span id={id} role="status" className="gaps-note-wrap">{open && <span className="gaps-note">
      {diff && <b className="gaps-diff">{diff}</b>}
      {cash && <span>{bankingLine(cash.lastOut)}</span>}
      {n > 0 && <span>{n === 1 ? 'One day' : `${n} days`} since the last count{since ? ` on ${dlabel(since)}` : ''} {n === 1 ? 'has' : 'have'} nothing entered:</span>}
      {n > 0 && <span className="gaps-days">{days.map((d) => <span key={d.day}>{dayLine(d)}</span>)}</span>}
      <span className="muted">{[
        n > 0 ? `The difference most likely comes from ${n === 1 ? 'this day' : 'these days'}, so it is not counted as a loss. Enter ${n === 1 ? 'it' : 'them'} (or mark the day closed).` : '',
        cash ? `${n > 0 ? 'Cash' : 'The cash'} was most likely banked or sent without being recorded. Record it under Money, Move money.` : '',
        'The next count then shows what is left.'].filter(Boolean).join(' ')}</span>
    </span>}</span>
  </span>;
}

/**
 * After a count is saved: looks up the gaps behind the latest count at the place and shows the chip
 * when there are any. Shows nothing while it looks, or if it cannot reach the server.
 */
export function SavedCountGaps({ loc, kinds, cashShort }: { loc: string; kinds: ('count' | 'cash')[]; cashShort?: boolean }): ReactNode {
  const [g, setG] = useState<{ since: string | null; days: GapDay[]; cash?: { lastOut: string | null } } | null>(null);
  useEffect(() => {
    let live = true;
    loadCountGaps(kinds.map((k) => ({ k, loc }))).then((r) => {
      if (!live) return;
      const c = r.find((x) => x.k === 'cash');
      setG({ ...mergeDays(r), cash: cashShort && unbanked(c) ? { lastOut: c!.last_out ?? null } : undefined });
    }).catch(() => {});
    return () => { live = false; };
  }, [loc, kinds.join(), cashShort]);
  if (!g || (!g.days.length && !g.cash)) return null;
  return <div className="gaps-saved"><GapsTip since={g.since} days={g.days} cash={g.cash} /></div>;
}
