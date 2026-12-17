// Pieces shared by several screens: activity rows, the record list, notices.
import { useEffect, useState } from 'react';
import { type CountGaps, type TrailRow, loadActivity, loadCountGaps, loadCountTrail, rpc } from '../lib/api';
import { addDays, dlabel, eggs, kes, n0, timeOf } from '../lib/format';
import { isStartingCount, ITEM_NAME, accName, canEnter, locName, locShort, meterText, meterUnit, mix } from '../lib/metrics';
import type { ActivityRow, Dashboard } from '../lib/types';
import { correctForm, creditPaidForm, noChangeForm, reportMistakeForm } from '../forms/forms';
import { type Correction, type MistakeReport, asRow, canCorrect, changeLine, kindName } from '../lib/corrections';
import { Icon } from '../ui/icons';
import { useUI } from '../ui/ui';
import { GapsTip, unbanked } from '../ui/Gaps';
import { Card, Empty, SkelList, sevVar, av } from '../ui/widgets';

const META: Record<ActivityRow['kind'], { icon: string; col: string }> = {
  collect: { icon: 'egg', col: '--l-van' }, feed: { icon: 'sack', col: '--f-low' }, water: { icon: 'drop', col: '--info' },
  med: { icon: 'syringe', col: '--l-rayan' }, mort: { icon: 'bird', col: '--muted' }, xfer: { icon: 'truck', col: '--l-tuala' },
  sale: { icon: 'receipt', col: '--l-farm' }, brk: { icon: 'crack', col: '--f-none' }, count: { icon: 'count', col: '--l-rayan' },
  money: { icon: 'swap', col: '--l-lucky' }, cash: { icon: 'cash', col: '--l-lucky' }, issue: { icon: 'truck', col: '--l-lucky' },
  credit: { icon: 'wallet', col: '--l-farm' }, supply: { icon: 'box', col: '--l-tuala' }, confirm: { icon: 'check', col: '--f-full' },
  raw: { icon: 'sack', col: '--info' }, mill: { icon: 'scoop', col: '--f-full' },
  flock: { icon: 'bird', col: '--l-van' }, eaten: { icon: 'scoop', col: '--f-low' },
  meter: { icon: 'drop', col: '--info' }, cmed: { icon: 'syringe', col: '--l-rayan' },
};
const PAID_BY: Record<string, string> = { cash: 'Cash', till: 'M-Pesa Till', paybill: 'M-Pesa Paybill' };
const q = (x: any, p = '') => ({ n: +x[`${p}n`] || 0, b: +x[`${p}b`] || 0, c: +x[`${p}c`] || 0, j: +x[`${p}j`] || 0 });
const t4 = (v: { n: number; b: number; c: number; j: number }) => v.n + v.b + v.c + v.j;
/** Bags of each size as entered (3 Dec 2026): "10 × 50 kg + 4 × 70 kg + 5 kg loose". */
const linesOf = (lines: unknown): string => Array.isArray(lines) ? lines.map((l: any) => (l.loose_kg != null ? `${n0(+l.loose_kg)} kg loose` : `${n0(+l.bags)} × ${n0(+l.kg_per_bag)} kg`)).join(' + ') : '';

/** The count before this one at the same place (6 Dec 2026), from rpc_count_trail. */
export interface PrevCount { d: string; kind: string | null }
/** "Since the last count on Thu 3 Dec" when the count before was not yesterday's closing (or earlier the same day). */
const sinceLine = (r: ActivityRow, prev?: PrevCount | null) => {
  if (!prev || prev.d === r.d) return '';
  if (prev.d === addDays(r.d, -1) && (r.kind === 'cash' || prev.kind === 'close' || prev.kind === 'opening_balance')) return '';
  return `Since the last count on ${dlabel(prev.d)}`;
};
const offBy = (v: number, money = false) => !v ? 'Matches' : `${v < 0 ? 'Short' : 'Over'} ${money ? kes(Math.abs(v)) : eggs(Math.abs(v))}`;
/** Each grade that is off, in words: "Cracked: 19 tr 10 pc short · Normal: 14 tr 15 pc over". */
const gradesOff = (a: { n: number; b: number; c: number; j: number }) =>
  ([['Normal', a.n], ['Big', a.b], ['Cracked', a.c], ['Jumbo', a.j]] as const).filter(([, v]) => v)
    .map(([g, v]) => `${g}: ${eggs(Math.abs(v))} ${v < 0 ? 'short' : 'over'}`).join(' · ');

/** A count that is off while days since the count before have nothing entered (10 Dec 2026). */
export interface RowGaps { since: string | null; days: CountGaps['days']; diff: string; cash?: { lastOut: string | null } }
/** Egg counts and cash counts that are off, whose gaps are worth asking about. */
export const offCount = (r: ActivityRow) => !r.voided && ((r.kind === 'count' && r.data.kind !== 'opening_balance' && t4(q(r.data, 'adj_')) !== 0)
  || (r.kind === 'cash' && +r.data.diff !== 0));

export function describe(D: Dashboard, r: ActivityRow, prev?: PrevCount | null, gaps?: CountGaps | null): { title: string; sub: string; end: string; more?: string[]; gaps?: RowGaps } {
  const x = r.data, house = (id: string) => D.houses.find((h) => h.id === id)?.name ?? id;
  switch (r.kind) {
    case 'collect': return { title: `${house(x.house_id)} collection`, sub: `${mix(q(x))}${+x.dmg ? ` · ${x.dmg} damaged` : ''}`, end: eggs(t4(q(x)) + (+x.dmg || 0)) };
    case 'mort': return { title: `Deaths · ${house(x.house_id)}`, sub: x.cause, end: `${x.birds} bird${x.birds > 1 ? 's' : ''}` };
    case 'feed': return x.kind === 'in' ? { title: `Feed received${x.bags ? ` · ${n0(+x.bags)} bags` : ''}`, sub: [linesOf(x.lines), x.cost ? kes(x.cost) : ''].filter(Boolean).join(' · '), end: `+${n0(x.kg)} kg` }
      : x.kind === 'adjust' && x.counted != null && isStartingCount(x as any) ? { title: 'Feed store: starting count', sub: ['The feed book starts from this count',
          linesOf(x.lines), x.note && x.note !== 'Store count' ? x.note : ''].filter(Boolean).join(' · '), end: `${n0(+x.counted)} kg` }
      : x.kind === 'adjust' && x.counted != null ? { title: 'Feed store counted', sub: [Math.abs(+x.kg) < 1 ? 'Matched the book' : `${+x.kg > 0 ? '+' : '−'}${n0(Math.abs(+x.kg))} kg against the book`,
          linesOf(x.lines), x.note && x.note !== 'Store count' ? x.note : ''].filter(Boolean).join(' · '), end: `${n0(+x.counted)} kg` }
      : x.kind === 'use' ? { title: x.need_confirm ? `Feed issued to ${x.house_id ? x.house : 'the production clerk'}` : `Feed used · ${x.note ?? ''}`, sub: x.need_confirm ? `From the store · ${x.note ?? ''}` : x.house ?? '', end: `−${n0(x.kg)} kg` }
      : { title: 'Feed store adjusted', sub: x.note ?? '', end: `${x.kg > 0 ? '+' : ''}${n0(x.kg)} kg` };
    case 'water': return x.kind === 'tank' ? { title: 'Tank level reading', sub: x.note ?? '', end: `${n0(x.litres)} L` }
      : { title: `Water drunk · ${house(x.house_id)}`, sub: x.note ?? '', end: `${n0(x.litres)} L` };
    case 'med': return { title: x.medicine, sub: `${x.kind === 'in' ? 'Received' : x.kind === 'use' ? (x.need_confirm ? 'Issued' : 'Used') : 'Adjusted'}${x.house ? ` · ${x.house === 'Production clerk' ? 'to the production clerk' : x.house}` : ''}${x.note ? ` · ${x.note}` : ''}`, end: `${x.kind === 'use' ? '−' : '+'}${n0(Math.abs(x.qty))} ${x.unit}` };
    case 'xfer': return { title: `${locShort(D, x.from_loc)} → ${locShort(D, x.to_loc)}`,
      sub: x.status === 'received' ? `Received ${timeOf(x.received_at)}${t4(q(x, 'recv_')) < t4(q(x, 'sent_')) ? ` · ${eggs(t4(q(x, 'sent_')) - t4(q(x, 'recv_')))} short${+x.recv_dmg ? ` (${x.recv_dmg} damaged)` : ''}` : ''}` : `In transit · ${mix(q(x, 'sent_'))}`,
      end: eggs(t4(q(x, 'sent_'))) };
    case 'issue': return { title: `${x.kind === 'out' ? 'Given away to' : 'Taken in from'} ${x.party ?? 'outside'}`, sub: `${locShort(D, x.location_id)} · ${mix(q(x))}${x.note ? ` · ${x.note}` : ''}`, end: `${x.kind === 'out' ? '−' : '+'}${eggs(t4(q(x)))}` };
    case 'sale': return { title: `${x.imported ? 'Sales (paper book)' : 'Sale'} · ${eggs(t4(q(x)))}`, sub: `${locShort(D, x.location_id)} · ${[['cash', 'Cash'], ['till', 'Till'], ['paybill', 'Paybill'], ['credit', 'Credit']].filter(([k]) => +x[k]).map(([k, l]) => `${l} ${n0(+x[k])}`).join(' + ')}${x.customer ? ` · ${x.customer}` : ''}${x.list_value != null && +x.list_value !== +x.value ? ` · list ${n0(+x.list_value)}` : ''}`, end: kes(+x.value) };
    case 'brk': return { title: x.reason, sub: `${locShort(D, x.location_id)} · ${ITEM_NAME[x.item as 'N'] ?? x.item}`, end: `−${x.qty} pc` };
    case 'count': {
      // one check a day (6 Dec 2026): what the app had, what was counted, and short or over, in words
      const cnt = q(x, 'cnt_'), adj = q(x, 'adj_'), base = q(x, 'base_'), C = t4(cnt), A = t4(adj), B = t4(base);
      const where = locShort(D, x.location_id);
      if (x.kind === 'opening_balance') return { title: `Opening balance · ${where}`,
        sub: A ? `The book changed by ${A > 0 ? '+' : '−'}${eggs(Math.abs(A))}` : 'Matched book stock', end: eggs(C) };
      // starting stock (2 Dec 2026): stock from before the app, set by the farm manager; part of what the app had, not a variance
      const start = B ? `Includes starting stock set by the farm manager ${B > 0 ? '+' : '−'}${eggs(Math.abs(B))}${x.base_note ? `: ${x.base_note}` : ''}` : '';
      // days with nothing entered since the count before (10 Dec 2026): "Gaps", and the difference goes in its note
      const gapped = !!A && !!gaps?.days.length;
      return { title: `${x.kind === 'open' ? 'Opening count' : 'Closing count'} · ${where}`,
        sub: `Should have ${eggs(C - A)} · Counted ${eggs(C)}${gapped ? '' : ` · ${offBy(A)}`}`,
        more: [gapped ? '' : gradesOff(adj), start, gapped ? '' : sinceLine(r, prev)].filter(Boolean), end: eggs(C),
        gaps: gapped ? { since: gaps!.since, days: gaps!.days, diff: `${offBy(A)} against the book` } : undefined };
    }
    case 'money': return x.kind === 'expense' ? { title: `Expense · ${x.category ?? ''}`, sub: `${accName(D, x.from_acc)}${x.note ? ` · ${x.note}` : ''}`, end: `−${kes(+x.amount)}` }
      : x.kind === 'move' ? { title: x.note ?? 'Money moved', sub: `${accName(D, x.from_acc)} → ${accName(D, x.to_acc)}${+x.fee ? ` · charges ${n0(+x.fee)}` : ''}${x.ref ? ` · ${x.ref}` : ''}`, end: kes(+x.amount) }
      : { title: x.kind === 'opening' ? 'Opening balance' : 'Cash count difference', sub: accName(D, x.to_acc), end: kes(+x.amount) };
    case 'cash': {
      // short with nothing recorded leaving the drawer: most likely banked or sent, not recorded (11 Dec 2026)
      const noBank = +x.diff < 0 && unbanked(gaps);
      const gapped = !!+x.diff && (!!gaps?.days.length || noBank);
      return { title: `Cash count · ${locShort(D, x.location_id)}`, sub: `Should have ${kes(+x.expected)} · Counted ${kes(+x.counted)}${gapped ? '' : ` · ${offBy(+x.diff, true)}`}`,
        more: [gapped ? '' : sinceLine(r, prev)].filter(Boolean), end: kes(+x.counted),
        gaps: gapped ? { since: gaps!.since, days: gaps!.days, diff: `${offBy(+x.diff, true)} against the cash book`, cash: noBank ? { lastOut: gaps!.last_out ?? null } : undefined } : undefined };
    }
    case 'credit': return { title: `Credit paid · ${x.customer}`, sub: `${locShort(D, x.location_id)} · ${PAID_BY[x.method] ?? x.method}${x.note ? ` · ${x.note}` : ''}`, end: kes(+x.amount) };
    case 'supply': return x.kind === 'in' ? { title: `${x.item} received`, sub: x.note ?? 'Into the store', end: `+${n0(+x.qty)} ${x.unit}` }
      : { title: `${x.item} issued`, sub: `${x.purpose ?? ''}${x.note ? ` · ${x.note}` : ''}`, end: `−${n0(+x.qty)} ${x.unit}` };
    case 'confirm': return { title: `${x.house ?? 'House'} received ${x.what === 'feed' ? 'feed' : x.what ?? ''}`.replace(/^Production clerk received/, 'The production clerk received'),
      sub: +x.received < +x.issued ? `${n0(+x.issued - +x.received)} ${x.unit ?? ''} short of what the store issued${x.note ? ` · ${x.note}` : ''}` : 'All of it arrived',
      end: `${n0(+x.received)} of ${n0(+x.issued)} ${x.unit ?? ''}` };
    case 'flock': return { title: `New flock in ${x.house}${x.breed ? ` · ${x.breed}` : ''}`,
      sub: `${+x.age_weeks} weeks old when placed · expected lay ${Math.round(+x.expected_lay * 100)}%${x.ended_on ? ` · left ${dlabel(x.ended_on)}${x.end_note ? ` (${x.end_note})` : ''}` : ''}${x.note ? ` · ${x.note}` : ''}`,
      end: `${n0(+x.hens)} hens` };
    case 'eaten': return { title: `Feed eaten · ${x.house ?? house(x.house_id)}`, sub: x.note ?? 'Recorded by the house', end: `${n0(+x.kg)} kg` };
    case 'mill': return { title: `Feed milled · ${+x.tonnes} tonne${+x.tonnes === 1 ? '' : 's'}`,
      sub: `${x.bags != null ? `${n0(+x.bags)} bags into the feed store` : 'Into the feed store'}${x.note ? ` · ${x.note}` : ''}`, end: `+${n0(+x.tonnes * 1000)} kg` };
    case 'raw': return x.kind === 'count'
      ? { title: `${x.material} counted`, sub: `${Math.abs(+x.kg) < 0.5 ? 'Matched the book' : `${+x.kg > 0 ? '+' : '−'}${n0(Math.abs(+x.kg))} kg against the book`}${x.note ? ` · ${x.note}` : ''}`, end: `${n0(+x.counted)} kg` }
      : { title: `${x.material} received`, sub: `${n0(+x.kg / (+x.bag_kg || 50))} bags${x.note ? ` · ${x.note}` : ''}`, end: `+${n0(+x.kg)} kg` };
    // 3 Dec 2026: a house's water meter, and the production clerk's medicine
    case 'meter': return { title: `Water meter · ${x.house ?? house(x.house_id)}`,
      sub: [x.litres != null ? `${n0(+x.litres)} L drunk since the last reading` : x.new_meter ? 'New or reset meter: starts it again' : 'First reading: starts the meter', x.note ?? ''].filter(Boolean).join(' · '),
      end: meterText(+x.reading, meterUnit(D, x.house_id)) };
    case 'cmed': return x.kind === 'give'
      ? { title: `${x.medicine} given · ${x.house ?? house(x.house_id)}`, sub: [x.purpose, x.note].filter(Boolean).join(' · ') || 'By the production clerk', end: `${n0(+x.qty)} ${x.unit}` }
      : { title: `${x.medicine} counted by the production clerk`, sub: `${Math.abs(+x.qty) < 0.001 ? 'Matched the record' : `${+x.qty > 0 ? '+' : '−'}${n0(Math.abs(+x.qty))} ${x.unit} against the record`}${x.note ? ` · ${x.note}` : ''}`,
          end: `${n0(+x.counted)} ${x.unit}` };
    default: return { title: 'Record', sub: '', end: '' };
  }
}

/** The Nairobi day a record was entered on (UTC+3, no daylight saving). */
const enteredOn = (r: ActivityRow) => new Date(new Date(r.recorded_at).getTime() + 3 * 3600e3).toISOString().slice(0, 10);

/** When a record was made, and by whom: "Thu 29 Oct · 19:14 · Tuala Egg Shop Attendant" (entered later: "For ... · entered ..."). */
const whenWho = (r: ActivityRow) => `${enteredOn(r) === r.d ? `${dlabel(r.d)} · ${timeOf(r.recorded_at)}` : `For ${dlabel(r.d)} · entered ${dlabel(enteredOn(r))} ${timeOf(r.recorded_at)}`} · ${r.by_name ?? 'System'}`;
const voidText = (r: ActivityRow) => /^(corrected|delivery corrected|cash count corrected)/i.test(String(r.data.void_reason ?? ''))
  ? String(r.data.void_reason).replace(/^Corrected/, 'Corrected') : `Corrected: ${r.data.void_reason ?? ''}`;
/** The short state shown in the row for counts (10 Dec 2026): Gaps, Short or Over; nothing when it matches. */
const rowState = (t: ReturnType<typeof describe>, r: ActivityRow): { text: string; tone: 'warn' | 'off' } | null => {
  if (r.voided) return null;
  if (t.gaps) return { text: 'Gaps', tone: 'warn' };
  const m = /(Short|Over) [^·]+$/.exec(t.sub);
  return (r.kind === 'count' || r.kind === 'cash') && m ? { text: m[0].trim(), tone: 'off' } : null;
};

/**
 * One record (10 Dec 2026, list and detail): the row is one tap target with the icon, what it is,
 * when and who, and the amount; tapping it opens a sheet with every detail and the Correct or
 * Mistake? button.
 */
export function RecordRow({ D, r, canVoid, prev, gaps }: { D: Dashboard; r: ActivityRow; canVoid: boolean; prev?: PrevCount | null; gaps?: CountGaps | null }) {
  const ui = useUI(), m = META[r.kind] ?? META.money, t = describe(D, r, prev, gaps);
  void canVoid;
  const st = rowState(t, r);
  const open = () => ui.openPanel(t.title, <RecordDetail D={D} r={r} t={t} />);
  return (
    <button type="button" className={`li rec tap${r.voided ? ' void' : ''}`} onClick={open} aria-label={`${t.title}, ${t.end}. Show details`}>
      <span className="av"><Icon name={m.icon} /></span>
      <span className="mid"><b>{t.title}</b>
        <small>{r.voided ? 'Corrected · ' : ''}{st && <span className={`rec-state ${st.tone}`}>{st.text}</span>}{st ? ' · ' : ''}{whenWho(r)}</small></span>
      <span className="end">{t.end}</span>
      <Icon name="chev" className="rec-go" />
    </button>
  );
}

/** Everything about one record, in the sheet that opens from its row. */
function RecordDetail({ D, r, t }: { D: Dashboard; r: ActivityRow; t: ReturnType<typeof describe> }) {
  const ui = useUI();
  // the farm manager corrects; everyone else (the owner too) reports a mistake to the farm manager
  const label = `${t.title} · ${t.end}`;
  const fix = D.me.role === 'manager' && canCorrect(r, D.today) === true;
  const report = !r.voided && D.me.role !== 'manager' && !['flock'].includes(r.kind);
  const lines = [t.sub, ...(t.more ?? [])].filter(Boolean).flatMap((l) => l.split(' · '));
  return <div className="rec-detail">
    <div className="rec-amount">{t.end}</div>
    {r.voided && <p className="rec-void">{voidText(r)}</p>}
    {t.gaps && <GapsTip since={t.gaps.since} days={t.gaps.days} diff={t.gaps.diff} cash={t.gaps.cash} startOpen />}
    {lines.length > 0 && <dl className="rec-lines">{lines.map((l, i) => <div key={i}><dd>{l}</dd></div>)}</dl>}
    <p className="rec-meta">{whenWho(r)}</p>
    {(fix || report) && <div className="rec-acts">
      {fix && <button className="btn" onClick={() => ui.openForm(correctForm(D, r, label))}>Correct</button>}
      {report && <button className="btn alt" onClick={() => ui.openForm(reportMistakeForm(r.kind, r.id, label))}>Report a mistake</button>}
    </div>}
  </div>;
}

/** Paged list of records, newest day first (the day a record is for, not when it was entered). Reloads when `version` changes. */
export function RecordList({ D, version, loc, kinds, canVoid, limit = 30, older = true }: { D: Dashboard; version: number; loc?: string | null; kinds?: string[]; canVoid: boolean; limit?: number;
  /** false: no Show older button (a short list with its own All records link) */ older?: boolean }) {
  const [rows, setRows] = useState<ActivityRow[] | null>(null);
  const [err, setErr] = useState('');
  const [more, setMore] = useState(true);
  const kind = kinds?.length === 1 ? kinds[0] : null;
  // the count before each count at the same place, for "Since the last count on ..." (6 Dec 2026)
  const [trail, setTrail] = useState<Map<string, PrevCount>>(new Map());
  // the gaps behind counts that are off (10 Dec 2026), asked once for the counts on screen
  const [gaps, setGaps] = useState<Map<string, CountGaps>>(new Map());
  useEffect(() => {
    let live = true;
    loadCountTrail().then((t) => {
      if (!live) return;
      const m = new Map<string, PrevCount>(), last = new Map<string, TrailRow>();
      for (const x of [...t].sort((a, b) => a.at.localeCompare(b.at))) {
        const k = `${x.k}|${x.loc}`, p = last.get(k);
        if (p) m.set(`${x.k}${x.id}`, { d: p.d, kind: p.kind });
        last.set(k, x);
      }
      setTrail(m);
    }).catch(() => null);
    return () => { live = false; };
  }, [version]);
  useEffect(() => {
    let live = true;
    loadActivity({ limit, loc: loc ?? null, kind }).then((r) => { if (live) { setRows(r); setMore(r.length === limit); } }).catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, [version, loc, kind, limit]);
  useEffect(() => {
    const ask = (rows ?? []).filter((r) => offCount(r) && !gaps.has(`${r.kind}${r.id}`)).slice(0, 60)
      .map((r) => ({ k: r.kind as 'count' | 'cash', id: r.id }));
    if (!ask.length) return;
    let live = true;
    loadCountGaps(ask).then((g) => { if (live) setGaps((m) => { const n = new Map(m); for (const x of g) n.set(`${x.k}${x.id}`, x); return n; }); }).catch(() => null);
    return () => { live = false; };
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setGaps(new Map()); }, [version]);
  const loadMore = async () => {
    if (!rows?.length) return;
    const r = await loadActivity({ limit, loc: loc ?? null, kind, after: rows[rows.length - 1] });
    setRows([...rows, ...r]); setMore(r.length === limit);
  };
  if (err) return <Empty>{err}</Empty>;
  if (!rows) return <SkelList n={Math.min(limit, 5)} />;
  // a cash count's correction to the cash book is part of the count, not something anyone did (6 Dec 2026)
  const shown = (kinds && kinds.length > 1 ? rows.filter((r) => kinds.includes(r.kind)) : rows)
    .filter((r) => !(r.kind === 'money' && r.data.kind === 'variance' && r.data.cash_count_id != null));
  if (!shown.length) return <Empty icon="list">Nothing recorded here yet. What you save shows up here straight away, newest first.</Empty>;
  const out: React.ReactNode[] = [];
  shown.forEach((r, i) => {
    if (i === 0 || shown[i - 1].d !== r.d) out.push(<div key={`d${r.d}`} className="day-head">{r.d === D.today ? 'Today' : dlabel(r.d)}</div>);
    out.push(<RecordRow key={`${r.kind}${r.id}`} D={D} r={r} canVoid={canVoid} prev={trail.get(`${r.kind}${r.id}`)} gaps={gaps.get(`${r.kind}${r.id}`)} />);
  });
  return <div className="list">{out}
    {more && older && <button className="btn sm alt more-btn" style={{ marginTop: 10 }} onClick={loadMore}>Show older</button>}</div>;
}

/** Who still owes money for eggs bought on credit, with a button to record a payment. */
export function OutstandingCredits({ D, loc, limit = 6 }: { D: Dashboard; loc?: string | null; limit?: number }) {
  const ui = useUI(), [all, setAll] = useState(false);
  const list = (D.credits ?? []).filter((c) => !loc || c.location_id === loc);
  const total = list.reduce((a, c) => a + Number(c.owed), 0);
  const can = canEnter(D) && (D.me.role === 'manager' || D.me.role === 'pos' || D.me.role === 'clerk');
  const shown = all ? list : list.slice(0, limit);
  return <Card title="Outstanding credits" aside={<span className="muted">{list.length ? `${kes(total)} owed` : ''}</span>}>
    {list.length ? <div className="list">{shown.map((c) => {
      const days = Math.round((Date.parse(D.today) - Date.parse(c.since)) / 864e5);
      return <div className="li" key={`${c.location_id}|${c.customer}`}>
        <span className={av('var(--l-lucky)')}><Icon name="wallet" /></span>
        <div className="mid"><b>{c.customer}</b><small>{loc ? '' : `${locName(D, c.location_id)} · `}{c.sales} sale{c.sales === 1 ? '' : 's'} since {dlabel(c.since)}{days > 0 ? ` (${days} day${days === 1 ? '' : 's'})` : ''}{c.last_paid ? ` · last paid ${dlabel(c.last_paid)}` : ''}</small></div>
        <div className="end">{kes(Number(c.owed))}{can && <div><button className="act" onClick={() => ui.openForm(creditPaidForm(D, loc ?? null, c))}>Record payment</button></div>}</div>
      </div>; })}
      {list.length > limit && <button className="btn sm alt more-btn" style={{ marginTop: 10 }} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${list.length}`}</button>}
    </div> : <Empty icon="wallet">No one owes anything{loc ? ' at this outlet' : ''}. A sale paid with Credit shows here with the customer's name until it is paid.</Empty>}
  </Card>;
}

export function NoticeList({ D }: { D: Dashboard }) {
  if (!D.notifications.length) return <Empty icon="bell">No reminders in the last 14 days. Reminders come only when something is still to do.</Empty>;
  return <div className="alerts">{D.notifications.slice(0, 20).map((n) => (
    <div className="alert" key={n.id} style={n.read ? { opacity: 0.7 } : undefined}><span className="stripe" style={{ background: sevVar(n.sev) }} />
      <div style={{ minWidth: 0 }}><b>{n.title}</b><p>{n.body}{n.body ? ' · ' : ''}{dlabel(n.created_at.slice(0, 10))} {timeOf(n.created_at)}</p></div></div>))}</div>;
}

/**
 * Mistakes reported (26 Nov 2026). The farm manager and owner see every open
 * report with the record it is about; the farm manager corrects it or answers
 * that no change is needed. Field staff see their own reports and the answer.
 */
export function MistakeReports({ D, version, mine }: { D: Dashboard; version: number; mine?: boolean }) {
  const ui = useUI();
  const [list, setList] = useState<MistakeReport[] | null>(null);
  useEffect(() => { rpc<MistakeReport[]>('rpc_mistakes', { p_open_only: !mine }).then(setList).catch(() => setList([])); }, [version, mine]);
  if (!list || (!mine && !list.length) || (mine && !list.length)) return null;
  const mgr = D.me.role === 'manager';
  return <Card tip="mistakes" title={mine ? 'Mistakes you reported' : 'Mistakes reported'} aside={<span className={`chip ${list.some((m) => m.status === 'open') ? 'sev-amber' : 'sev-ok'}`}>{list.filter((m) => m.status === 'open').length} open</span>}>
    <div className="list">{list.map((m) => {
      const row = m.record ? asRow(m.kind, m.record) : null, t = row ? describe(D, row) : null, label = t ? `${t.title} · ${t.end}` : kindName(m.kind);
      const ok = row ? canCorrect(row, D.today) : 'Record not found';
      return <div className="li" key={m.id}>
        <span className={av(`var(${m.status === 'open' ? '--f-watch' : m.status === 'corrected' ? '--f-full' : '--muted'})`)}><Icon name={m.status === 'open' ? 'alert' : 'check'} /></span>
        <div className="mid"><b>{label}</b><small>{m.d ? `${dlabel(m.d)} · ` : ''}{m.by}: {m.what}</small>
          {m.status !== 'open' && <small>{m.status === 'corrected' ? 'Corrected' : 'No change'}{m.handled_by ? ` by ${m.handled_by}` : ''}{m.answer ? `: ${m.answer}` : ''}</small>}
          {m.status === 'open' && mgr && ok !== true && <small>{ok}</small>}</div>
        {m.status === 'open' && mgr && <div className="end">
          {row && ok === true && <div><button className="act" onClick={() => ui.openForm(correctForm(D, row, label, { id: m.id, what: m.what, by: m.by }))}>Correct</button></div>}
          <div><button className="act quiet" onClick={() => ui.openForm(noChangeForm(m.id, `${label}: ${m.what}`))}>No change</button></div></div>}
      </div>; })}</div>
  </Card>;
}

/**
 * Changes made by the farm manager (2 Dec 2026). The farm manager can correct
 * or remove any record; every change is listed here for the owner and the farm
 * manager: when, what it was before and after, the reason, and who entered the
 * record in the first place. The wrong record stays in the history.
 */
export function ManagerChanges({ D, version }: { D: Dashboard; version: number }) {
  const [list, setList] = useState<Correction[] | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => { rpc<Correction[]>('rpc_manager_changes', { p_days: 30 }).then(setList).catch(() => setList([])); }, [version]);
  if (!list) return null;
  const shown = all ? list : list.slice(0, 8);
  return <Card tip="changes" title="Changes made by the farm manager" aside={<span className="muted">last 30 days</span>}>
    {!list.length ? <Empty icon="check">No records corrected in the last 30 days.</Empty> : <>
      <div className="list">{shown.map((c) => {
        const start = c.kind === 'count' && c.new && (+c.new.base_n || +c.new.base_b || +c.new.base_c || +c.new.base_j) && !(+c.old.base_n || +c.old.base_b || +c.old.base_c || +c.old.base_j);
        return <div className="li" key={c.id}>
          <span className={av(`var(${c.removed ? '--f-none' : start ? '--l-farm' : '--f-watch'})`)}><Icon name={c.removed ? 'x' : 'check'} /></span>
          <div className="mid"><b>{kindName(c.kind)}{c.location_id ? ` · ${locShort(D, c.location_id)}` : ''} · {dlabel(c.d)}</b>
            <small>{start ? 'Set as starting stock: ' : c.removed ? 'Removed: ' : ''}{changeLine(c)}</small>
            <small>{c.reason}{c.entered_by ? ` · entered by ${c.entered_by}` : ''}{c.reported_by ? ` · reported by ${c.reported_by}` : ''}</small></div>
          <div className="end"><small>{c.by}<br />{dlabel(c.at.slice(0, 10))} {timeOf(c.at)}</small></div></div>; })}</div>
      {list.length > 8 && <div><button className="act" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${list.length}`}</button></div>}</>}
  </Card>;
}
