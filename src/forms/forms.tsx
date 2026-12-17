// Every data-entry form in the app. Each returns a FormSpec; the database
// function behind it re-checks everything, so these checks are for speed only.
import { ink } from '../ui/widgets';
import { useEffect, useState, type ReactNode } from 'react';
import { QueuedError, loadActivity, rpc, staffAdmin } from '../lib/api';
import { addDays, dlabel, dshort, eggs, kes, n0, pct, timeOf } from '../lib/format';
import { expectedFor, ITEMS, ITEM_NAME, isVan, accName, balance, band, cashAcc, collected, countsBlind, damagedAtFarm, dayLedger, feedHouse, produced, feedInfo, feedWithClerk, hensNow, houseAge, locName, meterIntake, meterLitres, meterText, meterUnit, millInfo, millNeeds, mix, priceOf, salesOn, stockNow, tankInfo, tot, WATER_ML, waterOn } from '../lib/metrics';
import type { ActivityRow, Credit, Dashboard, House, Item, Medicine, Q, RawMaterial, ScheduleItem, StaffLite, StorePending, Supply, Transfer } from '../lib/types';
import { useUI, type Done, type Field, type FormSpec, type V } from '../ui/ui';
import { Icon } from '../ui/icons';
import { SavedCountGaps } from '../ui/Gaps';
import { REMOVE_ONLY } from '../lib/corrections';

const houseOpts = (D: Dashboard): [string, string][] => D.houses.map((h) => [h.id, h.name]);
const houseNameOpts = (D: Dashboard): [string, string][] => [['Both', 'All houses'], ...D.houses.map((h): [string, string] => [h.name, h.name])];
const Row = ({ l, r }: { l: React.ReactNode; r: React.ReactNode }) => <div><span>{l}</span><b>{r}</b></div>;
const Ok = ({ children }: { children: React.ReactNode }) => <div><span>{children}</span><b className="up">✓</b></div>;
const Bad = ({ l, r }: { l: React.ReactNode; r: React.ReactNode }) => <div><span>{l}</span><b style={{ color: 'var(--ink-none)' }}>{r}</b></div>;

/* ---------------- shared pieces ---------------- */
const isMgmt = (D: Dashboard) => D.me.role === 'owner' || D.me.role === 'manager';
/** The owner and farm manager can enter a missed day (up to 62 days back); everyone else records today. */
const dateFields = (D: Dashboard, hint = 'Leave as today unless you are entering a missed day.', def = D.today): Field[] =>
  isMgmt(D) ? [{ type: 'date', id: 'date', label: 'Date', def, min: addDays(D.today, -62), max: D.today, hint }] : [];
const dayOf = (D: Dashboard, v: V): string => (isMgmt(D) && v.date ? String(v.date) : D.today);
const dateArg = (D: Dashboard, v: V) => (dayOf(D, v) === D.today ? null : dayOf(D, v));
/** For the farm forms that record one thing: the farm manager can enter a skipped day. */
const farmDateFields = (D: Dashboard): Field[] => (D.me.role === 'manager' ? dateFields(D, 'Leave as today, or choose a skipped day (up to 62 days back).') : []);
/** Saves an earlier day's farm record; returns null for today so the usual form path runs. */
async function farmOn(D: Dashboard, v: V, kind: 'feed_use' | 'water' | 'deaths' | 'med', p: Record<string, unknown>): Promise<string | null> {
  const day = dateArg(D, v);
  if (!day) return null;
  await rpc('rpc_farm_record_on', { p_date: day, p_kind: kind, p });
  return `Saved for ${dlabel(day)}.`;
}
const onDay = (D: Dashboard, v: V) => (dayOf(D, v) === D.today ? '' : ` for ${dlabel(dayOf(D, v))}`);
/** "Same as yesterday" (11 Dec 2026), for figures that repeat day to day (feed eaten, water drunk), never counts.
 *  `rows` gives each house's figure the day before and whether the day being entered already has one;
 *  only houses with nothing yet for the day are filled, so nothing is entered twice. */
function sameAsYesterday(rows: { id: string; name: string; before: number; has: boolean; key: string; show: string }[], extra: V = {}) {
  const todo = rows.filter((r) => r.before > 0 && !r.has);
  if (!todo.length) return null;
  const values: V = { ...extra };
  for (const r of todo) values[r.key] = String(r.before);
  return { label: 'Same as yesterday', detail: todo.map((r) => `${r.name} ${r.show}`).join(' · '), values };
}
const kgShow = (kg: number) => `${Math.round(kg * 10) / 10} kg`;
/** A house with a water meter gets its litres from the readings: copying yesterday's litres would count them twice (14 Dec 2026). */
const metered = (D: Dashboard, house: string) => (D.meters ?? []).some((m) => m.house_id === house);
/** Egg inputs by grade, keyed `${p}n`, `${p}b`, `${p}j`, `${p}c` (+ `${p}dmg`). */
function gradeFields(p: string, o: { def?: Partial<Q>; dmg?: string; only?: Item[]; hint?: Partial<Record<Item, string>> } = {}): Field[] {
  const want = (i: Item) => !o.only || o.only.includes(i);
  const f: Field[] = [];
  if (want('N')) f.push({ type: 'eggs', id: `${p}n`, label: 'Normal eggs', def: o.def?.n, hint: o.hint?.N });
  // Big eggs are recorded as Normal (no separate grade since 2 Nov 2026)
  if (want('C')) f.push({ type: 'eggs', id: `${p}c`, label: 'Cracked (sellable)', def: o.def?.c, hint: o.hint?.C });
  const small: Field[] = [];
  if (want('J')) small.push({ type: 'num', id: `${p}j`, label: 'Jumbo / double yolk', suffix: 'pc', def: o.def?.j ?? '' });
  if (o.dmg) small.push({ type: 'num', id: `${p}dmg`, label: o.dmg, suffix: 'pc' });
  if (small.length) f.push({ type: 'pair', fields: small });
  return f;
}
const gradesOf = (v: V, p = ''): Q => ({ n: v[`${p}n`] || 0, b: v[`${p}b`] || 0, c: v[`${p}c`] || 0, j: v[`${p}j`] || 0 });
const neg = (q: Q) => q.n < 0 || q.b < 0 || q.c < 0 || q.j < 0;
const over = (q: Q, have: Q): string | null => {
  const names: [keyof Q, string][] = [['n', 'normal'], ['b', 'big'], ['c', 'cracked'], ['j', 'jumbo']];
  const x = names.find(([k]) => q[k] > Math.max(0, have[k]));
  return x ? `Only ${eggs(Math.max(0, have[x[0]]))} ${x[1]} in stock` : null;
};


/* ---------------- already entered, and a lay rate above 100% (16 Dec 2026, v1.5.0) ----------------
 * House A's collection of 4 Dec and feed eaten on 3 and 11 Dec were each saved twice, minutes apart, from two forms
 * (client_ops only stops a retry of the same form). Before saving for a house and day that already has an entry,
 * the form asks "Already entered for House A on 14 Dec at 18:08: 775 kg. Save again?". Whether there is one comes from
 * the dashboard; the time and figures of each entry from the records list the app already reads (activity). Offline,
 * or before that answers, it says the day's figure without the time. */
type EntryKind = 'collect' | 'eaten' | 'feed';
const entryCache = new Map<string, Promise<ActivityRow[]>>();
/** The records of one kind on one day at the farm, not voided; kept until the figures reload (`D.server_time` changes). */
function entriesOn(D: Dashboard, kind: EntryKind, day: string): Promise<ActivityRow[]> {
  const key = `${D.server_time}|${kind}|${day}`;
  let p = entryCache.get(key);
  if (!p) {
    // the records list goes newest day first: start just after the day, so its records come first
    const after = { d: addDays(day, 1), recorded_at: '1970-01-01T00:00:00Z', kind: '', id: 0 } as unknown as ActivityRow;
    p = loadActivity({ kind, loc: 'FARM', limit: 40, after })
      .then((rows) => rows.filter((r) => r.d === day && !r.voided).sort((a, b) => a.recorded_at.localeCompare(b.recorded_at)))
      .catch(() => { entryCache.delete(key); return [] as ActivityRow[]; });
    entryCache.set(key, p);
  }
  return p;
}
export const collectionSize = (r: ActivityRow) => { const x = r.data ?? {}; return (+x.n || 0) + (+x.b || 0) + (+x.c || 0) + (+x.j || 0) + (+x.dmg || 0); };
/** "Already entered for House A on 14 Dec at 18:08: 775 kg." (or with several entries, each with its time). */
export function alreadyText(where: string, day: string, rows: { at: string; what: string }[], total: string, verb = 'entered'): string {
  const on = `Already ${verb}${where ? ` for ${where}` : ''} on ${dshort(day)}`;
  if (!rows.length) return `${on}: ${total}.`;
  if (rows.length === 1) return `${on} at ${timeOf(rows[0].at)}: ${rows[0].what}.`;
  return `${on}: ${rows.map((r) => `${r.what} at ${timeOf(r.at)}`).join(' and ')}.`;
}
interface AlreadyLine { id: string | null; name: string; total: string }
function Already({ D, kind, day, lines, match, what, verb }: { D: Dashboard; kind: EntryKind; day: string; lines: AlreadyLine[];
  match: (r: ActivityRow, id: string | null) => boolean; what: (r: ActivityRow) => string; verb?: string }) {
  const [rows, setRows] = useState<ActivityRow[] | null>(null);
  useEffect(() => { let live = true; setRows(null); entriesOn(D, kind, day).then((r) => { if (live) setRows(r); }); return () => { live = false; }; }, [D, kind, day]);
  return <div className="bank-check warn" role="note">
    <Icon name="alert" />
    <div>{lines.map((l) => <b key={l.id ?? l.name}>{alreadyText(l.name, day, (rows ?? []).filter((r) => match(r, l.id)).map((r) => ({ at: r.recorded_at, what: what(r) })), l.total, verb)}</b>)}
      <span>Save it again only if this is another, separate entry. {D.me.role === 'manager' ? 'To change the first one, open it in the records and tap Correct.' : 'To change the first one, open it in your records and tap Report a mistake.'}</span></div>
  </div>;
}
/** The question that follows: nothing is saved until the person says Yes. */
const againQuestion = (id: string, label: string, no: string, yes: string): Field =>
  ({ type: 'select', id, label, options: [['no', no], ['yes', yes]] });
const AGAIN = (): Field => againQuestion('again', 'Save again?', 'No, it is already entered', 'Yes, save it again');
const notAgain = 'Not saved: it is already entered for that day. Choose "Yes, save it again" only if this is another entry.';
/** What this form saved since it opened (Add another keeps the figures it opened with), so a second tap is caught too. */
type Saved = { key: string; amount: number }[];
async function remember<T>(saved: Saved, key: string, amount: number, save: () => Promise<T>): Promise<T> {
  try { const r = await save(); saved.push({ key, amount }); entryCache.clear(); return r; }
  catch (x) { if (x instanceof QueuedError) saved.push({ key, amount }); throw x; }
}
const savedHere = (saved: Saved, key: string) => saved.filter((x) => x.key === key).reduce((a, x) => a + x.amount, 0);
/** Hens in a house at the start of a day: the farm's daily line, else today's count, else the house list. */
function hensOn(D: Dashboard, house: string, day: string): number {
  const row = D.farm_daily.find((r) => r.house_id === house && r.d === day);
  if (row) return row.hens;
  if (day === D.today) return hensNow(D, house);
  return D.houses.find((h) => h.id === house)?.birds_at_start ?? 0;
}
/** A house's lay rate for the day with this entry, when it is above 100% (a hen lays at most one egg a day); else null. */
export function layAbove(D: Dashboard, house: string, day: string, adding: number): { laid: number; hens: number; rate: number } | null {
  const hens = hensOn(D, house, day), laid = produced(D, [day], house) + adding;
  return hens > 0 && adding > 0 && laid > hens ? { laid, hens, rate: laid / hens } : null;
}
const layNote = (name: string, x: { laid: number; hens: number; rate: number }): ReactNode => <div className="bank-check warn" role="note">
  <Icon name="alert" />
  <div><b>{name} would have {n0(x.laid)} eggs from {n0(x.hens)} hens, a lay rate of {pct(x.rate, 0)}.</b>
    <span>A hen lays at most one egg a day. Check the eggs, the house and the date before saving.</span></div>
</div>;
const LAY_Q = (): Field => againQuestion('high', 'Are the figures right?', 'No, I will check them', 'Yes, the figures are right');
const notHigh = 'Not saved: the lay rate would be above 100%. Check the figures, or choose "Yes, the figures are right".';

/* ---------------- production clerk ---------------- */
const houseName = (D: Dashboard, id: unknown) => D.houses.find((h) => h.id === id)?.name ?? 'This house';
const collectionAdds = (v: V) => tot(gradesOf(v)) + (Number(v.dmg) || 0);
export const collectForm = (D: Dashboard): FormSpec => {
  const saved: Saved = [], key = (v: V) => `${v.house}|${dayOf(D, v)}`;
  const before = (v: V) => (v.house ? produced(D, [dayOf(D, v)], String(v.house)) + savedHere(saved, key(v)) : 0);
  const dup = (v: V) => before(v) > 0;
  const high = (v: V) => (v.house ? layAbove(D, String(v.house), dayOf(D, v), collectionAdds(v) + savedHere(saved, key(v))) : null);
  return {
  again: true,
  title: 'Egg collection',
  intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Grade the eggs as you collect. Damaged / broken eggs count towards production but never go into stock.</p>,
  fields: [
    ...dateFields(D),
    { type: 'select', id: 'house', label: 'House', options: houseOpts(D) },
    ...gradeFields('', { dmg: 'Damaged / broken' }),
    { type: 'group', show: dup, fields: [
      { type: 'note', bare: true, text: (v) => { const day = dayOf(D, v), id = String(v.house);
        return <Already D={D} kind="collect" day={day} lines={[{ id, name: houseName(D, id), total: eggs(before(v)) }]}
          match={(r, h) => r.data?.house_id === h} what={(r) => eggs(collectionSize(r))} />; } },
      AGAIN()] },
    { type: 'group', show: (v) => !!high(v), fields: [
      { type: 'note', bare: true, text: (v) => { const x = high(v); return x ? layNote(houseName(D, v.house), x) : null; } },
      LAY_Q()] },
  ],
  calc: (v) => { const q = gradesOf(v); return <>
    <Row l="Into stock" r={eggs(tot(q))} />
    {v.dmg > 0 && <Row l="Damaged (written off)" r={`${v.dmg} pc`} />}
    <Row l="Total collected" r={eggs(tot(q) + v.dmg)} /></>; },
  onSubmit: async (v) => {
    const q = gradesOf(v);
    if (tot(q) + v.dmg <= 0) throw new Error('Enter the eggs collected.');
    if (dup(v) && v.again !== 'yes') throw new Error(notAgain);
    if (high(v) && v.high !== 'yes') throw new Error(notHigh);
    await remember(saved, key(v), tot(q) + v.dmg, () => rpc('rpc_collect_eggs', { p_house: v.house, p_n: q.n, p_b: q.b, p_j: q.j, p_c: q.c, p_dmg: v.dmg, p_date: dateArg(D, v) }));
    return `Collection saved${onDay(D, v)}: ${eggs(tot(q) + v.dmg)}.`;
  },
  };
};

/**
 * The farm's daily book, one block per house. The app works out the rest of
 * the line: age, hens at the start and end of the day, production, lay rate.
 */
export function houseDayForm(D: Dashboard, day?: string): FormSpec {
  const s = D.settings;
  const fields: Field[] = [...dateFields(D, 'For a missed day, choose the date. Hens and age are worked out for that day.', day),
    // water drunk is the one figure on the sheet that repeats day to day; eggs and deaths are always counted
    { type: 'fill', fill: (v) => { const d = dayOf(D, v), y = addDays(d, -1);
      const x = sameAsYesterday(D.houses.filter((h) => !metered(D, h.id)).map((h) => { const l = waterOn(D, [y], h.id);
        return { id: h.id, name: h.name, before: l, has: waterOn(D, [d], h.id) > 0, key: `${h.id}_water`, show: `${n0(l)} L` }; }));
      return x && { ...x, label: 'Water: same as yesterday' }; } }];
  for (const h of D.houses) fields.push(
    { type: 'note', text: <div className="dest"><b>{h.name}</b></div> },
    ...gradeFields(`${h.id}_`, { dmg: 'Damaged / broken' }),
    // feed comes from the store (the inventory clerk issues it); only the farm manager enters it here, for days the store did not
    D.me.role === 'manager' ? { type: 'pair', fields: [{ type: 'num', id: `${h.id}_deaths`, label: 'Deaths', suffix: 'birds' }, { type: 'num', id: `${h.id}_feed`, label: 'Feed given (if the store did not issue it)', suffix: 'bags', step: 0.5 }] }
      : { type: 'num', id: `${h.id}_deaths`, label: 'Deaths', suffix: 'birds' },
    { type: 'num', id: `${h.id}_water`, label: 'Water drunk', suffix: 'L',
      hint: metered(D, h.id) ? 'This house has a meter: leave this empty and read the meter instead, or the water counts twice.' : undefined },
  );
  fields.push({ type: 'select', id: 'no_deaths', label: 'Deaths', def: 'yes',
    options: [['yes', 'No deaths in houses where Deaths is blank'], ['no', 'Not checked yet']] });
  // already entered, or a lay rate above 100%, for a house given eggs on this sheet (16 Dec 2026, v1.5.0)
  const twice = (v: V) => lines(v).filter((x) => tot(x.q) + x.dmg > 0 && x.already > 0);
  const tooMany = (v: V) => lines(v).filter((x) => tot(x.q) + x.dmg > 0 && x.before > 0 && x.laid > x.before);
  fields.push(
    { type: 'group', show: (v) => twice(v).length > 0, fields: [
      { type: 'note', bare: true, text: (v) => <Already D={D} kind="collect" day={dayOf(D, v)}
        lines={twice(v).map((x) => ({ id: x.h.id, name: x.h.name, total: eggs(x.already) }))}
        match={(r, id) => r.data?.house_id === id} what={(r) => eggs(collectionSize(r))} /> },
      AGAIN()] },
    { type: 'group', show: (v) => tooMany(v).length > 0, fields: [
      { type: 'note', bare: true, text: (v) => <>{tooMany(v).map((x) => <div key={x.h.id}>{layNote(x.h.name, { laid: x.laid, hens: x.before, rate: x.laid / x.before })}</div>)}</> },
      LAY_Q()] });
  const lines = (v: V) => D.houses.map((h) => {
    const day = dayOf(D, v), q = gradesOf(v, `${h.id}_`), dmg = Number(v[`${h.id}_dmg`]) || 0, deaths = Number(v[`${h.id}_deaths`]) || 0;
    const row = D.farm_daily.find((r) => r.house_id === h.id && r.d === day);
    const before = row ? row.hens : day === D.today ? hensNow(D, h.id) : h.birds_at_start;
    const already = tot(collected(D, [day], h.id)) + damagedAtFarm(D, [day], h.id);
    const laid = already + tot(q) + dmg;
    return { h, q, dmg, deaths, feed: (v[`${h.id}_feed`] || 0) * s.bag_kg, water: v[`${h.id}_water`] || 0,
             before, close: before - (row?.deaths ?? 0) - deaths, already, laid,
             age: houseAge({ ...D, today: day }, h) };
  });
  return {
    steps: false,
    title: 'Daily house sheet',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>The farm book in one go: eggs by grade, deaths and water for each house (feed comes from the store). Leave a house blank if nothing is new. Age, hens and lay rate fill in by themselves.</p>,
    fields, submit: 'Save the day',
    calc: (v) => <>{lines(v).map((x) => <div key={x.h.id} className="sheet-line">
      <Row l={`${x.h.name} · ${x.age} weeks`} r={`${n0(x.before)} → ${n0(x.close)} hens`} />
      <Row l={`Laid${x.already ? ` (incl. ${eggs(x.already)} already entered)` : ''}`} r={`${eggs(x.laid)} · ${x.before ? pct(x.laid / x.before) : '–'} lay`} />
      {x.before > 0 && x.laid > 0 && (() => { const ex = expectedFor(D, x.h); return ex && x.laid / x.before < ex.rate - 0.05 ? <Bad l="Below the expected lay rate" r={pct(ex.rate, 0)} /> : null; })()}
    </div>)}
      {D.me.role === 'manager' && <Row l="Feed for the day" r={`${n0(lines(v).reduce((a, x) => a + x.feed, 0) / s.bag_kg)} bags · ${n0(lines(v).reduce((a, x) => a + x.feed, 0))} kg`} />}
      <Row l="Water for the day" r={`${n0(lines(v).reduce((a, x) => a + x.water, 0))} L`} /></>,
    onSubmit: async (v) => {
      const rows = lines(v).filter((x) => tot(x.q) + x.dmg + x.deaths + x.feed + x.water > 0)
        .map((x) => ({ house: x.h.id, ...x.q, dmg: x.dmg, deaths: x.deaths, cause: 'Unknown', feed_kg: x.feed, water_l: x.water }));
      if (!rows.length) throw new Error('Enter at least one figure.');
      if (rows.some((r) => neg(r) || r.dmg < 0 || r.deaths < 0)) throw new Error('Numbers cannot be negative.');
      if (twice(v).length && v.again !== 'yes') throw new Error(notAgain);
      if (tooMany(v).length && v.high !== 'yes') throw new Error(notHigh);
      const r = await rpc<{ saved: number }>('rpc_house_day', { p_date: dateArg(D, v), p_rows: rows });
      // "nothing happened" is recorded too, so the reports can tell it from "not entered"
      if (v.no_deaths === 'yes') {
        await Promise.all(lines(v).filter((x) => !x.deaths).map((x) =>
          rpc('rpc_mark_day', { p_kind: 'no_deaths', p_house: x.h.id, p_date: dateArg(D, v) }).catch(() => null)));
      }
      return `House sheet saved${onDay(D, v)}: ${r.saved} record${r.saved === 1 ? '' : 's'}.`;
    },
  };
}

export function feedUseForm(D: Dashboard): FormSpec {
  const f = feedInfo(D), kgBag = D.settings.bag_kg;
  const kgOf = (v: V) => v.bags * kgBag + v.kg;
  return {
    title: 'Feed used',
    fields: [
      { type: 'pair', fields: [{ type: 'num', id: 'bags', label: 'Bags given', suffix: 'bags', step: 0.5 }, { type: 'num', id: 'kg', label: 'Plus loose', suffix: 'kg' }] },
      { type: 'note', text: <div><span>{f.needsCount ? 'In store: needs a count' : `In store: ${n0(f.stockBags)} bags (${n0(f.stock)} kg)`} · 1 bag = {kgBag} kg</span></div> },
      { type: 'select', id: 'house', label: 'House', options: houseNameOpts(D) },
      { type: 'select', id: 'note', label: 'Feeding', options: [['Morning feed', 'Morning'], ['Afternoon feed', 'Afternoon'], ['Extra feed', 'Extra']] },
      ...farmDateFields(D),
    ],
    calc: (v) => { const left = Math.max(0, f.book - kgOf(v)), b = band(left / f.target); return <>
      <Row l="This entry" r={`${n0(kgOf(v))} kg`} />
      <div><span>Left after this</span><b style={{ color: `var(${ink(b.color)})` }}>{n0(left / kgBag)} of {n0(f.targetBags)} bags · {pct(left / f.target, 0)}</b></div>
      <Row l="Buffer band" r={b.label} /></>; },
    onSubmit: async (v) => {
      if (kgOf(v) <= 0) throw new Error('Enter the feed given.');
      const back = await farmOn(D, v, 'feed_use', { kg: kgOf(v), house: v.house, note: v.note });
      if (back) return `${back} ${n0(kgOf(v))} kg taken off the feed store.`;
      const r = await rpc<{ band_label: string; level: number; notified: boolean }>('rpc_feed', { p_kind: 'use', p_kg: kgOf(v), p_house: v.house, p_note: v.note });
      return `Saved. Feed at ${pct(r.level, 0)} of the buffer (${r.band_label}).`;
    },
  };
}

export function feedInForm(D: Dashboard): FormSpec {
  const s = D.settings, f = feedInfo(D);
  return {
    title: 'Feed received',
    fields: [
      { type: 'pair', fields: [{ type: 'num', id: 'bags', label: 'Bags received', suffix: 'bags' }, { type: 'num', id: 'kgbag', label: 'Bag size', suffix: 'kg', def: s.bag_kg }] },
      { type: 'num', id: 'price', label: 'Price per bag', suffix: 'KES', def: s.bag_price },
      { type: 'select', id: 'paid', label: 'Paid from', options: [['none', 'Not paid yet / on account'], ['BANK', 'Bank'], ['PAYBILL', 'M-Pesa Paybill'], ['TILL', 'M-Pesa Till'], ['CASH:FARM', 'Cash at the farm']] },
    ],
    calc: (v) => { const add = v.bags * v.kgbag, b = band((f.stock + add) / f.target); return <>
      <Row l="Adds" r={`${n0(add)} kg · ${kes(v.bags * v.price)}`} />
      <div><span>Store after delivery</span><b style={{ color: `var(${ink(b.color)})` }}>{n0((f.stock + add) / s.bag_kg)} of {n0(f.targetBags)} bags · {b.label}</b></div></>; },
    onSubmit: async (v) => {
      if (v.bags <= 0) throw new Error('Enter the number of bags delivered.');
      const r = await rpc<{ stock: number; band_label: string }>('rpc_feed', { p_kind: 'in', p_kg: v.bags * v.kgbag, p_bags: v.bags, p_cost: v.bags * v.price,
        p_note: 'Layers feed', p_paid_from: v.paid === 'none' ? null : v.paid });
      return r.stock < 0 ? 'Saved. The feed store still needs a count before its bags can be given.' : `Feed store now ${n0(r.stock / s.bag_kg)} bags (${r.band_label}).`;
    },
  };
}

export function waterIntakeForm(D: Dashboard): FormSpec {
  return {
    again: true,
    title: 'Water drunk',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Record the litres each house drank (meter difference, or litres put in the drinkers). Enter once a day, or after each refill.</p>,
    fields: [
      { type: 'select', id: 'house', label: 'House', options: houseOpts(D) },
      { type: 'fill', fill: (v) => {
        const h = D.houses.find((x) => x.id === v.house), day = dayOf(D, v);
        if (!h || metered(D, h.id)) return null;
        const l = waterOn(D, [addDays(day, -1)], h.id);
        return sameAsYesterday([{ id: h.id, name: h.name, before: l, has: waterOn(D, [day], h.id) > 0, key: 'l', show: `${n0(l)} L` }]);
      } },
      { type: 'num', id: 'l', label: 'Litres', suffix: 'L' },
      ...farmDateFields(D),
    ],
    calc: (v) => {
      const h = D.houses.find((x) => x.id === v.house), day = dayOf(D, v), t = tankInfo(D);
      const onDayL = waterOn(D, [day], v.house), counts = !!t && (day > t.readOn || day === D.today);
      return <>{h && <Row l={`${h.name} ${day === D.today ? 'today' : `on ${dlabel(day)}`} including this`} r={`${n0(onDayL + (v.l || 0))} L`} />}
        {t && counts && !t.needsReading && <Row l="Tank after this" r={`${n0(Math.max(0, t.litres - (v.l || 0)))} L · ${pct(Math.max(0, t.litres - (v.l || 0)) / t.cap, 0)}`} />}</>;
    },
    onSubmit: async (v) => {
      if (v.l <= 0) throw new Error('Enter the litres the birds drank.');
      const back = await farmOn(D, v, 'water', { house: v.house, litres: v.l });
      if (back) return back;
      await rpc('rpc_water', { p_kind: 'intake', p_litres: v.l, p_house: v.house });
      const t = tankInfo(D);
      return t && !t.needsReading ? `Water intake saved. Tank now about ${n0(Math.max(0, t.litres - v.l))} L.` : 'Water intake saved.';
    },
  };
}

/**
 * Feed eaten (24 Nov 2026): what the birds in each house ate, in bags or kg.
 * Not a stock move: the store's issue is what leaves the feed store, and feed
 * left in a house is what was issued to it less what was eaten.
 */
export function feedEatenForm(D: Dashboard, day?: string): FormSpec {
  const houses = D.houses.filter((h) => h.active && h.birds_at_start > 0), kgBag = D.settings.bag_kg || 50;
  const kgOf = (v: V, id: string) => (v.unit === 'kg' ? +v[`k_${id}`] || 0 : (+v[`b_${id}`] || 0) * kgBag);
  /** houses being entered that already have feed eaten for the day (16 Dec 2026, v1.5.0) */
  const dups = (v: V) => houses.filter((h) => kgOf(v, h.id) > 0 && feedHouse(D, dayOf(D, v), h.id).eaten > 0);
  return {
    title: 'Feed eaten',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>What the birds in each house ate today. Leave a house empty if you record it later.</p>,
    fields: [
      { type: 'fill', fill: (v) => {
        const day = dayOf(D, v), y = addDays(day, -1);
        const before = houses.map((h) => ({ h, kg: feedHouse(D, y, h.id).eaten, has: feedHouse(D, day, h.id).eaten > 0 }));
        // in bags when every figure is a whole or half bag, otherwise in kilograms
        const bags = before.every((x) => !x.kg || Number.isInteger((x.kg / kgBag) * 2));
        return sameAsYesterday(before.map((x) => ({ id: x.h.id, name: x.h.name, has: x.has,
          before: bags ? x.kg / kgBag : x.kg, key: `${bags ? 'b' : 'k'}_${x.h.id}`,
          show: bags ? `${x.kg / kgBag} ${x.kg / kgBag === 1 ? 'bag' : 'bags'}` : kgShow(x.kg) })), { unit: bags ? 'bags' : 'kg' });
      } },
      { type: 'select', id: 'unit', label: 'Count it in', options: [['bags', `Bags (${kgBag} kg)`], ['kg', 'Kilograms']] },
      { type: 'group', show: (v) => v.unit !== 'kg', fields: houses.map((h): Field => ({ type: 'num', id: `b_${h.id}`, label: h.name, suffix: 'bags', step: 0.5 })) },
      { type: 'group', show: (v) => v.unit === 'kg', fields: houses.map((h): Field => ({ type: 'num', id: `k_${h.id}`, label: h.name, suffix: 'kg' })) },
      ...(D.me.role === 'manager' ? dateFields(D, 'Leave as today, or choose a skipped day (up to 62 days back).', day ?? D.today) : []),
      { type: 'group', show: (v) => dups(v).length > 0, fields: [
        { type: 'note', bare: true, text: (v) => <Already D={D} kind="eaten" day={dayOf(D, v)}
          lines={dups(v).map((h) => ({ id: h.id, name: h.name, total: `${n0(feedHouse(D, dayOf(D, v), h.id).eaten)} kg` }))}
          match={(r, id) => r.data?.house_id === id} what={(r) => `${n0(+r.data?.kg || 0)} kg`} /> },
        AGAIN()] },
    ],
    calc: (v) => <>{houses.map((h) => {
      const kg = kgOf(v, h.id); if (!kg) return null;
      const hens = hensNow(D, h.id), g = hens ? (kg * 1000) / hens : 0;
      const odd = hens > 0 && (g < 60 || g > 180);
      return <div key={h.id}><span>{h.name}</span><b style={odd ? { color: 'var(--ink-low)' } : undefined}>{n0(kg)} kg{hens ? ` · ${n0(g)} g a bird${odd ? ', check the figure' : ''}` : ''}</b></div>;
    })}{(() => { const left = feedWithClerk(D), all = houses.reduce((a, h) => a + kgOf(v, h.id), 0);
      return left !== null && dayOf(D, v) === D.today && all > 0 ? <Row l="Feed left with the production clerk" r={`${n0(Math.max(0, left - all))} kg`} /> : null; })()}
    <Row l="Usual for laying hens" r="about 110 to 125 g a bird a day" /></>,
    onSubmit: async (v) => {
      const rows = houses.map((h) => ({ house: h.id, kg: Math.round(kgOf(v, h.id) * 10) / 10 })).filter((r) => r.kg > 0);
      if (!rows.length) throw new Error('Enter the feed eaten for at least one house.');
      if (rows.some((r) => r.kg < 0)) throw new Error('Feed eaten cannot be below zero.');
      if (dups(v).length && v.again !== 'yes') throw new Error(notAgain);
      await rpc('rpc_feed_eaten', { p_rows: rows, p_date: dateArg(D, v) });
      const kg = rows.reduce((a, r) => a + r.kg, 0);
      return `${n0(kg)} kg eaten recorded for ${rows.length === 1 ? D.houses.find((h) => h.id === rows[0].house)?.name : `${rows.length} houses`}${onDay(D, v)}.`;
    },
  };
}

export function tankForm(D: Dashboard): FormSpec {
  const cap = D.settings.tank_capacity_l, t = tankInfo(D);
  // the tank cannot hold more than its size (16 Dec 2026); the server refuses it with the same words
  const over = `The tank holds ${n0(cap)} L. Check the reading.`;
  const last = !t ? '' : t.needsReading ? ` Last reading ${n0(t.reading)} L; more than that has been drunk since, so it was probably refilled.`
    : ` Last reading ${n0(t.reading)} L; about ${n0(t.litres)} L now after water drunk since.`;
  return {
    title: 'Tank level',
    fields: [{ type: 'num', id: 'l', label: 'Litres in the tank now', suffix: 'L', hint: `Tank holds ${n0(cap)} L.${last}` }],
    buttons: (_v, set) => <>{[1, 0.75, 0.5, 0.25].map((p) => <button key={p} type="button" className="btn sm alt" onClick={() => set({ l: Math.round(cap * p) })}>{p === 1 ? 'Full' : `${p * 100}%`}</button>)}</>,
    calc: (v) => {
      if (v.l > cap) return <Bad l={`More than the ${n0(cap)} L the tank holds`} r="Check the reading" />;
      const b = band(v.l / cap); return <div><span>Level</span><b style={{ color: `var(${ink(b.color)})` }}>{pct(v.l / cap, 0)} · {b.label}</b></div>;
    },
    onSubmit: async (v) => {
      if (v.l > cap) throw new Error(over);
      const r = await rpc<{ band_label: string; level: number; notified: boolean }>('rpc_water', { p_kind: 'tank', p_litres: v.l });
      return `Tank at ${pct(r.level, 0)} (${r.band_label}).`;
    },
  };
}

/** Categories offered for medicines; any category already in use is offered too, and a new one can be typed. */
export const MED_CATEGORIES = ['Vaccine', 'Antibiotic', 'Vitamin / supplement', 'Dewormer', 'Coccidiostat', 'Disinfectant', 'Other'];
const NEW = '__new';
function categoryOpts(D: Dashboard): [string, string][] {
  const extra = [...new Set(D.medicines.map((m) => m.category))].filter((c) => !MED_CATEGORIES.includes(c)).sort();
  return [...MED_CATEGORIES, ...extra].map((c): [string, string] => [c, c]).concat([[NEW, '+ New category…']]);
}
const categoryFields = (D: Dashboard, def?: string): Field[] => [
  { type: 'select', id: 'cat', label: 'Category', options: categoryOpts(D), def: def ?? 'Vaccine' },
  { type: 'group', show: (v) => v.cat === NEW, fields: [{ type: 'text', id: 'newcat', label: 'New category', placeholder: 'e.g. Coccidiostat, Probiotic' }] },
];
const chosenCategory = (v: V) => {
  const c = v.cat === NEW ? String(v.newcat ?? '').trim() : String(v.cat ?? '');
  if (!c) throw new Error('Type the name of the new category.');
  return c;
};

export function medForm(D: Dashboard, opts: { startNew?: boolean } = {}): FormSpec {
  const active = D.medicines.filter((m) => m.active)
    .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  const isNew = (v: V) => v.med === NEW;
  return {
    title: 'Medicine & vaccines',
    fields: [
      { type: 'select', id: 'med', label: 'Item',
        options: [...active.map((m): [string, string] => [String(m.id), `${m.category} · ${m.name} (${n0(m.stock)} ${m.unit})`]),
                  [NEW, '+ New item: first delivery of something not listed']],
        def: opts.startNew || !active.length ? NEW : String(active[0].id) },
      { type: 'group', show: (v) => !isNew(v), fields: [
        { type: 'select', id: 'kind', label: 'Movement', options: [['use', 'Used / given to birds'], ['in', 'Received into store']] },
        { type: 'num', id: 'qty', label: 'Quantity' },
        { type: 'group', show: (v) => v.kind === 'use', fields: [{ type: 'select', id: 'house', label: 'House', options: houseNameOpts(D) }] },
      ] },
      { type: 'group', show: isNew, fields: [
        { type: 'note', text: <div><span>Adds it to the medicine store with this delivery. The owner and farm manager are told.</span></div> },
        { type: 'text', id: 'name', label: 'Name', placeholder: 'e.g. Gumboro vaccine (IBD)' },
        ...categoryFields(D),
        { type: 'pair', fields: [{ type: 'text', id: 'unit', label: 'Counted in', placeholder: 'doses, ml, g, sachets' }, { type: 'num', id: 'nqty', label: 'Quantity received' }] },
        { type: 'num', id: 'reorder', label: 'Warn when stock falls to', hint: 'Optional. The store shows it as low at this level.' },
      ] },
      { type: 'text', id: 'note', label: 'Note', placeholder: 'e.g. booster dose, supplier, vet name' },
      ...farmDateFields(D),
    ],
    onSubmit: async (v) => {
      if (isNew(v) && dateArg(D, v)) throw new Error('Add a new item with today\'s date, then enter the earlier day.');
      if (isNew(v)) {
        if (!String(v.name ?? '').trim()) throw new Error('Enter the name of the medicine or vaccine.');
        const category = chosenCategory(v);
        if (!String(v.unit ?? '').trim()) throw new Error('Enter what it is counted in, e.g. doses, ml, g or sachets.');
        if (!(v.nqty > 0)) throw new Error('Enter the quantity received.');
        const r = await rpc<{ name: string; unit: string; stock: number; created: boolean }>('rpc_med_new',
          { p_name: v.name, p_category: category, p_unit: v.unit, p_qty: v.nqty, p_reorder: v.reorder || 0, p_note: v.note || null });
        return r.created ? `${r.name} added to the store with ${n0(r.stock)} ${r.unit}.` : `${r.name} was already listed. ${n0(r.stock)} ${r.unit} in store now.`;
      }
      if (!(v.qty > 0)) throw new Error('Enter the quantity.');
      const back = await farmOn(D, v, 'med', { medicine: Number(v.med), move: v.kind, qty: v.qty, house: v.kind === 'use' ? v.house : null, note: v.note || null });
      if (back) return back;
      const r = await rpc<{ stock: number; low: boolean }>('rpc_med', { p_medicine: Number(v.med), p_kind: v.kind, p_qty: v.qty, p_house: v.kind === 'use' ? v.house : null, p_note: v.note || null });
      const m = D.medicines.find((x) => String(x.id) === v.med)!;
      return `${m.name}: ${n0(r.stock)} ${m.unit} left${r.low ? ', below reorder level' : ''}.`;
    },
  };
}

/** Deaths (3 Dec 2026): one entry for a house, with the birds against each cause. */
export const DEATH_CAUSES = ['Unknown', 'Disease suspected', 'Weak / culled', 'Predator', 'Injury', 'Heat stress'];
export function mortForm(D: Dashboard): FormSpec {
  const rows = (v: V) => DEATH_CAUSES.map((cause, i) => ({ cause, birds: Math.round(+v[`c${i}`] || 0) })).filter((r) => r.birds > 0);
  return {
    again: true,
    title: 'Deaths',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Choose the house, then enter the birds that died against each cause. Leave the other causes empty.</p>,
    fields: [
      { type: 'select', id: 'house', label: 'House', options: houseOpts(D) },
      { type: 'step', title: 'Birds that died, by cause', head: true, fields: DEATH_CAUSES.map((c, i): Field => ({ type: 'num', id: `c${i}`, label: c, suffix: 'birds' })) },
      ...farmDateFields(D),
    ],
    calc: (v) => { const r = rows(v), t = r.reduce((a, x) => a + x.birds, 0);
      return t ? <Row l={`${D.houses.find((h) => h.id === v.house)?.name ?? 'House'}${onDay(D, v)}`} r={`${t} bird${t === 1 ? '' : 's'}: ${r.map((x) => `${x.birds} ${x.cause.toLowerCase()}`).join(', ')}`} /> : null; },
    onSubmit: async (v) => {
      const r = rows(v);
      if (!r.length) throw new Error('Enter the birds that died against a cause.');
      await rpc('rpc_deaths', { p_house: v.house, p_rows: r, p_date: dateArg(D, v) });
      const t = r.reduce((a, x) => a + x.birds, 0);
      return `${t} bird${t === 1 ? '' : 's'} recorded for ${D.houses.find((h) => h.id === v.house)?.name ?? 'the house'}${onDay(D, v)}. Hen count updated.`;
    },
  };
}

/**
 * Water meter (3 Dec 2026): each house has its own meter. The litres drunk are the difference
 * from the last reading; the first reading of a meter starts it. Since 16 Dec 2026 the reading is
 * asked as shown on the meter, in m³ (or litres for a house whose meter is in litres), with the
 * litres it means; a day's intake below 50 ml or above 600 ml a bird is asked about before saving.
 */
export function waterMeterForm(D: Dashboard, house?: string): FormSpec {
  const last = (id: unknown) => (D.meters ?? []).find((m) => m.house_id === id);
  const has = (v: V) => v.r !== '' && v.r != null && Number.isFinite(+v.r);
  const lower = (v: V) => { const m = last(v.house); return !!m && has(v) && +v.r < m.reading && dayOf(D, v) >= m.d; };
  const odd = (v: V) => (has(v) && !lower(v) ? meterIntake(D, v.house, +v.r, dayOf(D, v)) : null);
  const oddText = (v: V) => { const x = odd(v); return x?.odd && x.ml != null ? `That is ${n0(x.ml)} ml a bird. Check the reading. Save anyway?` : ''; };
  const unitIs = (u: 'm3' | 'l') => (v: V) => meterUnit(D, v.house) === u;
  const anyLitres = D.houses.some((h) => h.meter_unit === 'l');
  return {
    again: true,
    title: 'Water meter',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Read each house's water meter as shown on the meter, in m³ (cubic metres){anyLitres ? ', or litres where the meter shows litres' : ''}. The app works out the litres drunk since the last reading.</p>,
    fields: [
      { type: 'select', id: 'house', label: 'House', options: houseOpts(D), def: house },
      // a house's meter shows m³ (the farm's meters) or litres: the question follows the house chosen
      { type: 'group', show: unitIs('m3'), fields: [{ type: 'num', id: 'r', label: 'Meter reading, as shown on the meter, in m³', suffix: 'm³', hint: 'Copy the figure on the meter. 1 m³ is 1,000 litres.' }] },
      { type: 'group', show: unitIs('l'), fields: [{ type: 'num', id: 'r', label: 'Meter reading, as shown on the meter, in litres', suffix: 'L' }] },
      { type: 'group', show: lower, fields: [{ type: 'select', id: 'newm', label: 'The reading is lower than the last one. Is the meter new or reset?',
        options: [['no', 'No, I will check the reading'], ['new', 'Yes, the meter is new or was reset']] }] },
      // the plausibility question (16 Dec 2026), asked like the lower reading question above
      { type: 'group', show: (v) => !!oddText(v), fields: [{ type: 'note', text: (v) => <div><b style={{ color: 'var(--ink-low)' }}>{oddText(v).replace(' Save anyway?', '')}</b></div> },
        { type: 'select', id: 'oddok', label: 'Save anyway?', options: [['no', 'No, I will check the reading'], ['yes', 'Yes, save it']] }] },
      ...farmDateFields(D),
    ],
    calc: (v) => {
      const m = last(v.house), day = dayOf(D, v), t = tankInfo(D), u = meterUnit(D, v.house);
      if (!m) return <Row l="First reading of this meter" r="It starts the meter. Water drunk is worked out from the next reading" />;
      const prev = <Row l="Last reading" r={`${meterText(m.reading, u)} on ${dlabel(m.d)}`} />;
      if (!(v.r > 0) || day < m.d) return prev;
      if (v.r < m.reading) return <>{prev}{v.newm === 'new' ? <Row l="New or reset meter" r="This reading starts it again" /> : <Bad l="Lower than the last reading" r="Check the meter" />}</>;
      const x = meterIntake(D, v.house, +v.r, day), l = x?.litres ?? 0, counts = !!t && (day > t.readOn || day === D.today);
      return <>{prev}<Row l="Drunk since the last reading" r={`${n0(l)} L${u === 'm3' ? ` (${meterText(meterLitres('l', +v.r - m.reading), u)})` : ''}`} />
        {x?.ml != null && <Row l="A bird a day" r={`${n0(x.ml)} ml${x.days > 1 ? ` over ${x.days} days` : ''}`} />}
        {l === 0 ? <Bad l="Nothing drunk since the last reading" r="Check the meter" /> : x?.odd && <Bad l={`Outside ${WATER_ML.min} to ${WATER_ML.max} ml a bird a day`} r="Check the reading" />}
        {t && counts && !t.needsReading && <Row l="Tank after this" r={`${n0(Math.max(0, t.litres - l))} L · ${pct(Math.max(0, t.litres - l) / t.cap, 0)}`} />}</>;
    },
    onSubmit: async (v) => {
      if ((v.$empty as string[]).includes('r')) throw new Error('Enter the meter reading.');
      if (v.r < 0) throw new Error('A meter reading cannot be below zero.');
      if (oddText(v) && v.oddok !== 'yes') throw new Error(`${oddText(v).replace(' Save anyway?', '')} Choose Yes, save it if the reading is right.`);
      const name = D.houses.find((h) => h.id === v.house)?.name ?? 'The house', u = meterUnit(D, v.house);
      const r = await rpc<{ litres: number | null; started: boolean }>('rpc_water_meter',
        { p_house: v.house, p_reading: v.r, p_new_meter: lower(v) && v.newm === 'new', p_note: null, p_date: dateArg(D, v) });
      if (!r) return `${name} meter reading saved.`;
      return r.started ? `${name} meter started at ${meterText(+v.r, u)}${onDay(D, v)}. Water drunk is worked out from the next reading.`
        : `${name}: ${n0(r.litres ?? 0)} L drunk since the last reading${onDay(D, v)}.`;
    },
  };
}

/* ---------------- the farm store (inventory clerk) ---------------- */
const houseIdOpts = (D: Dashboard): [string, string][] => [['', 'Choose a house'], ...houseOpts(D)];
const store = (action: string, p: Record<string, unknown>, day: string | null = null) =>
  rpc<{ id: number; stock: number; unit?: string; name?: string; created?: boolean; counted?: number; difference?: number }>('rpc_store', { p_action: action, p, p_date: day });

/* ---------------- bags of each size (3 Dec 2026) ---------------- */
const LINES = 6;
/** Lines of bags with the kg in each bag: the first line always, each next one once the line before has bags; plus loose kg. */
function bagLineFields(o: { loose?: boolean; first?: string } = {}): Field[] {
  const line = (i: number): Field => ({ type: 'pair', fields: [
    { type: 'num', id: `b${i}`, label: i === 1 ? (o.first ?? 'Bags') : `More bags, another size (${i})`, suffix: 'bags' },
    { type: 'num', id: `k${i}`, label: 'Kg in each of these bags', suffix: 'kg', hint: i === 1 ? 'The weight on the bag, for example 50 or 70.' : undefined }] });
  const out: Field[] = [line(1)];
  for (let i = 2; i <= LINES; i++) {
    const n = i;
    out.push({ type: 'group', show: (v) => Array.from({ length: n - 1 }, (_, j) => +v[`b${j + 1}`] > 0).every(Boolean), fields: [line(n)] });
  }
  if (o.loose) out.push({ type: 'num', id: 'loose', label: 'Plus loose feed, not in a full bag', suffix: 'kg' });
  return out;
}
interface BagLines { lines: { bags: number; kg_per_bag: number }[]; loose_kg: number; kg: number; bags: number }
function bagLinesOf(v: V): BagLines {
  const lines: BagLines['lines'] = [];
  for (let i = 1; i <= LINES; i++) { if (+v[`b${i}`] > 0) lines.push({ bags: +v[`b${i}`], kg_per_bag: +v[`k${i}`] || 0 }); else break; }
  const loose = +v.loose || 0;
  return { lines, loose_kg: loose, bags: lines.reduce((a, l) => a + l.bags, 0), kg: lines.reduce((a, l) => a + l.bags * l.kg_per_bag, 0) + loose };
}
function checkLines(L: BagLines) {
  const bad = L.lines.findIndex((l) => !(l.kg_per_bag > 0) || l.kg_per_bag > 200);
  if (bad >= 0) throw new Error(`Enter the kg in each bag on line ${bad + 1} (up to 200 kg).`);
  if (L.loose_kg < 0) throw new Error('Loose feed cannot be below zero.');
}
const linesText = (L: BagLines) => [...L.lines.map((l) => `${n0(l.bags)} × ${n0(l.kg_per_bag)} kg`), ...(L.loose_kg ? [`${n0(L.loose_kg)} kg loose`] : [])].join(' + ');

/** Feed delivered to the store, in bags of each size (3 Dec 2026). Quantities only: the farm manager records any payment as an expense. */
export function storeFeedInForm(D: Dashboard): FormSpec {
  const f = feedInfo(D);
  return {
    again: true,
    title: 'Feed received',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Count the bags as they come off the lorry, with the kg on the bag. Bags of another size go on the next line. Payment is recorded by the farm manager.</p>,
    fields: [
      ...dateFields(D),
      ...bagLineFields(),
      { type: 'text', id: 'note', label: 'Supplier or delivery note (optional)', placeholder: 'e.g. Unga Farm Care, note 4512' },
    ],
    calc: (v) => { const L = bagLinesOf(v); return <>
      {L.bags > 0 && <Row l="This delivery" r={`${linesText(L)} = ${n0(L.kg)} kg`} />}
      {f.needsCount ? <Row l="In the store after this" r="Count the store first" /> : <Row l="In the store after this" r={`${n0(f.stock + L.kg)} kg`} />}</>; },
    onSubmit: async (v) => {
      const L = bagLinesOf(v);
      if (!L.bags) throw new Error('Enter the bags received.');
      checkLines(L);
      await store('feed_in', { lines: L.lines, note: String(v.note ?? '').trim() || null }, dateArg(D, v));
      return `${n0(L.bags)} bags (${n0(L.kg)} kg) received into the store${onDay(D, v)}.`;
    },
  };
}

/** Feed issued to the production clerk, who feeds the houses (2 Dec 2026), in bags of each size (3 Dec 2026). The production clerk confirms what arrived. */
export function storeFeedIssueForm(D: Dashboard): FormSpec {
  const f = feedInfo(D);
  // feed already issued that day (16 Dec 2026, v1.5.0): the store issues once a day, so a second issue is asked about
  const saved: Saved = [];
  const issuedOn = (v: V) => { const day = dayOf(D, v);
    return D.feed_daily.filter((r) => r.d === day && r.kind === 'use').reduce((a, r) => a + Math.abs(+r.kg || 0), 0) + savedHere(saved, day); };
  const dup = (v: V) => bagLinesOf(v).kg > 0 && issuedOn(v) > 0;
  return {
    again: true,
    title: 'Issue feed to the production clerk',
    fields: [
      ...dateFields(D),
      ...bagLineFields({ loose: true }),
      { type: 'select', id: 'note', label: 'Feeding', options: [['Morning feed', 'Morning'], ['Afternoon feed', 'Afternoon'], ['Extra feed', 'Extra']] },
      { type: 'group', show: dup, fields: [
        { type: 'note', bare: true, text: (v) => <Already D={D} kind="feed" day={dayOf(D, v)} verb="issued"
          lines={[{ id: null, name: '', total: `${n0(issuedOn(v))} kg` }]}
          match={(r) => r.data?.kind === 'use'}
          what={(r) => `${n0(Math.abs(+r.data?.kg || 0))} kg${r.data?.note ? ` (${String(r.data.note).replace(/ feed$/, '').toLowerCase()})` : ''}`} /> },
        AGAIN()] },
    ],
    calc: (v) => { const L = bagLinesOf(v), left = Math.max(0, f.book - L.kg), b = band(left / f.target); return <>
      <Row l="This issue" r={L.kg ? `${linesText(L)} = ${n0(L.kg)} kg` : '0 kg'} />
      <div><span>Left in the store</span><b style={{ color: `var(${ink(b.color)})` }}>{n0(left)} kg · {pct(left / f.target, 0)} of the buffer</b></div>
      <Row l="Next" r="The production clerk confirms what arrived" /></>; },
    onSubmit: async (v) => {
      const L = bagLinesOf(v);
      checkLines(L);
      if (L.kg <= 0) throw new Error('Enter the feed issued.');
      if (dup(v) && v.again !== 'yes') throw new Error('Not saved: feed is already issued for that day. Choose "Yes, save it again" only if this is another issue.');
      await remember(saved, dayOf(D, v), L.kg, () => store('feed_issue', { lines: L.lines, loose_kg: L.loose_kg, note: v.note }, dateArg(D, v)));
      return `${n0(L.kg)} kg issued to the production clerk${onDay(D, v)}, who confirms it.`;
    },
  };
}

/**
 * The feed store counted, whenever the inventory clerk counts (3 Dec 2026): full bags of
 * each size with the kg on the bag, and loose feed, as an outlet counts its eggs. The
 * difference from the book is recorded, the book follows the count, and the farm manager sees it.
 */
export function feedCountForm(D: Dashboard): FormSpec {
  const book = feedInfo(D).book;   // the true book: the count is compared with it
  return {
    title: 'Count the feed store',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Count the full bags of each size, with the kg on the bag, and weigh any loose feed. The difference from the book is recorded, the book follows the count, and the farm manager can see it.</p>,
    fields: [
      ...dateFields(D),
      ...bagLineFields({ loose: true, first: 'Full bags' }),
      { type: 'text', id: 'note', label: 'Note (optional)', placeholder: 'e.g. two bags torn, weighed the loose feed' },
    ],
    calc: (v) => { const L = bagLinesOf(v), d = L.kg - book; return <>
      <Row l="Counted" r={L.kg ? `${linesText(L)} = ${n0(L.kg)} kg` : '0 kg'} />
      <Row l="The book says" r={`${n0(book)} kg`} />
      {Math.abs(d) < 1 ? <Ok>Matches the book</Ok> : <Bad l="Difference" r={`${d > 0 ? '+' : ''}${n0(d)} kg`} />}</>; },
    onSubmit: async (v) => {
      const L = bagLinesOf(v);
      checkLines(L);
      if (!L.lines.length && (v.$empty as string[]).includes('loose')) throw new Error('Enter what you counted. If the store is empty, enter 0 for loose feed.');
      const r = await store('feed_count', { lines: L.lines, loose_kg: L.loose_kg, note: String(v.note ?? '').trim() || null }, dateArg(D, v));
      const d = +(r.difference ?? 0);
      // the first count, or one made while the book was below zero, starts the book (16 Dec 2026)
      if (!D.feed_count || L.kg - d < 0) return `Starting count saved${onDay(D, v)}: ${n0(L.kg)} kg. The feed book starts from this count.`;
      return Math.abs(d) < 1 ? `Feed store counted${onDay(D, v)}: ${n0(L.kg)} kg. It matches the book.`
        : `Feed store counted${onDay(D, v)}: ${n0(L.kg)} kg, ${n0(Math.abs(d))} kg ${d < 0 ? 'less' : 'more'} than the book. The farm manager can see it.`;
    },
  };
}

/** Medicine and vaccines received into the store: a listed item, or a new one. */
export function storeMedInForm(D: Dashboard, opts: { startNew?: boolean } = {}): FormSpec {
  const active = D.medicines.filter((m) => m.active).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  const isNew = (v: V) => v.med === NEW;
  return {
    again: true,
    title: 'Medicine received',
    fields: [
      { type: 'select', id: 'med', label: 'Item', options: [...active.map((m): [string, string] => [String(m.id), `${m.category} · ${m.name} (${n0(m.stock)} ${m.unit})`]), [NEW, '+ New item: not listed yet']],
        def: opts.startNew || !active.length ? NEW : String(active[0].id) },
      { type: 'group', show: (v) => !isNew(v), fields: [{ type: 'num', id: 'qty', label: 'Quantity received' }] },
      { type: 'group', show: isNew, fields: [
        { type: 'text', id: 'name', label: 'Name', placeholder: 'e.g. Gumboro vaccine (IBD)' },
        ...categoryFields(D),
        { type: 'pair', fields: [{ type: 'text', id: 'unit', label: 'Counted in', placeholder: 'doses, ml, g, sachets' }, { type: 'num', id: 'nqty', label: 'Quantity received' }] },
        { type: 'num', id: 'reorder', label: 'Warn when stock falls to', hint: 'Optional.' },
      ] },
      { type: 'text', id: 'note', label: 'Supplier or note (optional)' },
      ...dateFields(D),
    ],
    onSubmit: async (v) => {
      const note = String(v.note ?? '').trim() || null;
      if (isNew(v)) {
        if (dateArg(D, v)) throw new Error('Add a new item with today\'s date, then enter the earlier day.');
        if (!String(v.name ?? '').trim()) throw new Error('Enter the name of the medicine or vaccine.');
        if (!String(v.unit ?? '').trim()) throw new Error('Enter what it is counted in, e.g. doses, ml, g or sachets.');
        if (!(v.nqty > 0)) throw new Error('Enter the quantity received.');
        const r = await store('med_new', { name: v.name, category: chosenCategory(v), unit: v.unit, qty: v.nqty, reorder: v.reorder || 0, note });
        return `${r.name} in the store: ${n0(r.stock)} ${r.unit}.`;
      }
      if (!(v.qty > 0)) throw new Error('Enter the quantity received.');
      const r = await store('med_in', { medicine: Number(v.med), qty: v.qty, note }, dateArg(D, v));
      return `${r.name}: ${n0(r.stock)} ${r.unit} in the store${onDay(D, v)}.`;
    },
  };
}

/** Medicine issued to the production clerk (3 Dec 2026), who confirms what arrived and gives it to the houses. */
export function storeMedIssueForm(D: Dashboard): FormSpec {
  const active = D.medicines.filter((m) => m.active && m.stock > 0).sort((a, b) => a.name.localeCompare(b.name));
  return {
    again: true,
    title: 'Issue medicine to the production clerk',
    fields: [
      ...dateFields(D),
      { type: 'select', id: 'med', label: 'Item', options: [['', 'Choose an item'], ...active.map((m): [string, string] => [String(m.id), `${m.name} (${n0(m.stock)} ${m.unit} in store)`])] },
      { type: 'num', id: 'qty', label: 'Quantity issued' },
      { type: 'text', id: 'note', label: 'Note (optional)', placeholder: 'e.g. for House B, booster dose, vet name' },
    ],
    calc: (v) => { const m = D.medicines.find((x) => String(x.id) === v.med); return m ? <>
      <Row l="Left in the store" r={`${n0(m.stock - (v.qty || 0))} ${m.unit}`} />
      <Row l="Next" r="The production clerk confirms what arrived and records what each house is given" /></> : null; },
    onSubmit: async (v) => {
      if (!v.med) throw new Error('Choose the item.');
      if (!(v.qty > 0)) throw new Error('Enter the quantity issued.');
      const r = await store('med_issue', { medicine: Number(v.med), qty: v.qty, note: String(v.note ?? '').trim() || null }, dateArg(D, v));
      return `Issued to the production clerk${onDay(D, v)}. ${n0(r.stock)} ${r.unit} left in the store.`;
    },
  };
}

/** What the production clerk has of each medicine from the store (3 Dec 2026). */
const clerkHas = (D: Dashboard, id: unknown) => (D.clerk_meds ?? []).find((m) => String(m.medicine_id) === String(id));

/** The production clerk gives medicine to a house, from what the store issued him (3 Dec 2026). */
export function clerkMedGiveForm(D: Dashboard, pick?: number): FormSpec {
  const have = (D.clerk_meds ?? []).filter((m) => m.stock > 0);
  const others = D.medicines.filter((m) => m.active && !have.some((h) => h.medicine_id === m.id)).sort((a, b) => a.name.localeCompare(b.name));
  return {
    again: true,
    title: 'Medicine given to a house',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>What you gave the birds in a house, from the medicine the store issued you.</p>,
    fields: [
      ...farmDateFields(D),
      { type: 'select', id: 'med', label: 'Medicine', def: pick ? String(pick) : '', options: [['', 'Choose a medicine'],
        ...have.map((m): [string, string] => [String(m.medicine_id), `${m.name} (${n0(m.stock)} ${m.unit} with you)`]),
        ...others.map((m): [string, string] => [String(m.id), `${m.name} (none with you on record)`])] },
      { type: 'select', id: 'house', label: 'House', options: houseIdOpts(D) },
      { type: 'num', id: 'qty', label: 'Quantity given' },
      { type: 'text', id: 'purpose', label: 'What for (optional)', placeholder: 'e.g. Newcastle booster, coughing' },
    ],
    calc: (v) => {
      const m = D.medicines.find((x) => String(x.id) === v.med); if (!m) return null;
      const h = clerkHas(D, v.med), left = (h?.stock ?? 0) - (v.qty || 0);
      return <><Row l="With you before this" r={`${n0(h?.stock ?? 0)} ${m.unit}`} />
        {left < 0 ? <Bad l="More than you have on record" r="The farm manager can see it" /> : <Row l="Left with you" r={`${n0(left)} ${m.unit}`} />}</>;
    },
    onSubmit: async (v) => {
      if (!v.med) throw new Error('Choose the medicine.');
      if (!v.house) throw new Error('Choose the house.');
      if (!(v.qty > 0)) throw new Error('Enter the quantity given.');
      const r = await rpc<{ name: string; unit: string; left: number }>('rpc_clerk_med', { p_action: 'give',
        p: { medicine: Number(v.med), house: v.house, qty: v.qty, purpose: String(v.purpose ?? '').trim() || null }, p_date: dateArg(D, v) });
      const h = D.houses.find((x) => x.id === v.house)?.name ?? 'the house';
      return r ? `${r.name} given to ${h}${onDay(D, v)}. ${n0(Math.max(0, r.left))} ${r.unit} left with you.` : `Saved for ${h}.`;
    },
  };
}

/** The production clerk counts the medicine he has (3 Dec 2026); the difference from the record is kept and the farm manager sees it. */
export function clerkMedCountForm(D: Dashboard): FormSpec {
  const list = [...(D.clerk_meds ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const id = (m: { medicine_id: number }) => `m${m.medicine_id}`;
  const counted = (v: V) => list.filter((m) => !(v.$empty as string[]).includes(id(m)));
  return {
    title: 'Count your medicine',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Count what you have of each medicine from the store. Leave one empty if you did not count it; enter 0 if none is left. The farm manager can see any difference from the record.</p>,
    fields: [
      ...farmDateFields(D),
      ...(list.length ? [{ type: 'step', title: 'What you have now', fields: list.map((m): Field => ({ type: 'num', id: id(m), label: m.name, suffix: m.unit })) } as Field]
        : [{ type: 'note', text: <div><span>Nothing from the store is with the production clerk yet.</span></div> } as Field]),
      { type: 'text', id: 'note', label: 'Note (optional)', placeholder: 'e.g. one bottle broken' },
    ],
    calc: (v) => <>{counted(v).map((m) => { const d = (v[id(m)] || 0) - m.stock;
      return Math.abs(d) < 0.001 ? <Ok key={m.medicine_id}>{m.name} matches ({n0(m.stock)} {m.unit})</Ok>
        : <Bad key={m.medicine_id} l={`${m.name}: on record ${n0(m.stock)} ${m.unit}`} r={`${d > 0 ? '+' : ''}${n0(d)} ${m.unit}`} />; })}</>,
    onSubmit: async (v) => {
      const rows = counted(v).map((m) => ({ medicine: m.medicine_id, counted: v[id(m)] || 0 }));
      if (!rows.length) throw new Error('Enter what you counted of at least one medicine.');
      if (rows.some((r) => r.counted < 0)) throw new Error('A count cannot be below zero.');
      const r = await rpc<{ differ: number }>('rpc_clerk_med', { p_action: 'count', p: { rows, note: String(v.note ?? '').trim() || null }, p_date: dateArg(D, v) });
      return r && r.differ ? `Counted${onDay(D, v)}. ${r.differ} medicine${r.differ === 1 ? '' : 's'} differ from the record. The farm manager can see it.`
        : `Counted${onDay(D, v)}. It matches the record.`;
    },
  };
}

const SUPPLY_CATS = ['Packaging', 'Cleaning and disinfectant', 'Tools and equipment', 'Litter and bedding', 'Other'];
/** Other supplies received: a listed item, or a new one. */
export function supplyInForm(D: Dashboard, pick?: Supply): FormSpec {
  const list = (D.supplies ?? []).filter((x) => x.active);
  const isNew = (v: V) => v.item === NEW;
  return {
    again: true,
    title: 'Supplies received',
    fields: [
      { type: 'select', id: 'item', label: 'Item', options: [...list.map((x): [string, string] => [String(x.id), `${x.name} (${n0(x.stock)} ${x.unit})`]), [NEW, '+ New item: not listed yet']],
        def: pick ? String(pick.id) : list.length ? String(list[0].id) : NEW },
      { type: 'group', show: isNew, fields: [
        { type: 'text', id: 'name', label: 'Name', placeholder: 'e.g. Egg trays, Jik, wheelbarrow' },
        { type: 'select', id: 'cat', label: 'Category', options: SUPPLY_CATS.map((c): [string, string] => [c, c]) },
        { type: 'pair', fields: [{ type: 'text', id: 'unit', label: 'Counted in', placeholder: 'trays, litres, pieces' }, { type: 'num', id: 'reorder', label: 'Warn when it falls to' }] },
      ] },
      { type: 'num', id: 'qty', label: 'Quantity received' },
      { type: 'text', id: 'note', label: 'Supplier or note (optional)' },
      ...dateFields(D),
    ],
    onSubmit: async (v) => {
      if (!(v.qty > 0)) throw new Error('Enter the quantity received.');
      if (isNew(v) && dateArg(D, v)) throw new Error('Add a new item with today\'s date, then enter the earlier day.');
      const note = String(v.note ?? '').trim() || null;
      if (isNew(v)) {
        if (!String(v.name ?? '').trim()) throw new Error('Enter the name of the item.');
        if (!String(v.unit ?? '').trim()) throw new Error('Enter what it is counted in.');
        const r = await store('supply_new', { name: v.name, category: v.cat, unit: v.unit, reorder: v.reorder || 0, qty: v.qty, note });
        return `${r.name}: ${n0(r.stock)} ${r.unit} in the store.`;
      }
      const r = await store('supply_in', { supply: Number(v.item), qty: v.qty, note }, dateArg(D, v));
      return `Received${onDay(D, v)}. ${n0(r.stock)} ${r.unit} in the store.`;
    },
  };
}

/** Other supplies issued from the store, with what or where they went. */
export function supplyOutForm(D: Dashboard, pick?: Supply): FormSpec {
  const list = (D.supplies ?? []).filter((x) => x.active && x.stock > 0);
  const where: [string, string][] = [...D.houses.map((h): [string, string] => [h.name, h.name]), ...D.locations.map((l): [string, string] => [l.name, l.name]), ['Farm use', 'Farm use'], [NEW, 'Something else']];
  return {
    again: true,
    title: 'Issue supplies',
    fields: [
      { type: 'select', id: 'item', label: 'Item', options: [['', 'Choose an item'], ...list.map((x): [string, string] => [String(x.id), `${x.name} (${n0(x.stock)} ${x.unit} in store)`])], def: pick ? String(pick.id) : '' },
      { type: 'num', id: 'qty', label: 'Quantity issued' },
      { type: 'select', id: 'to', label: 'Issued to', options: where },
      { type: 'group', show: (v) => v.to === NEW, fields: [{ type: 'text', id: 'other', label: 'What for', placeholder: 'e.g. repairs to House B roof' }] },
      { type: 'text', id: 'note', label: 'Note (optional)' },
      ...dateFields(D),
    ],
    calc: (v) => { const x = list.find((s) => String(s.id) === v.item); return x ? <Row l="Left in the store" r={`${n0(x.stock - (v.qty || 0))} ${x.unit}`} /> : null; },
    onSubmit: async (v) => {
      if (!v.item) throw new Error('Choose the item.');
      if (!(v.qty > 0)) throw new Error('Enter the quantity issued.');
      const purpose = v.to === NEW ? String(v.other ?? '').trim() : String(v.to ?? '');
      if (!purpose) throw new Error('Say what it was issued for.');
      const r = await store('supply_out', { supply: Number(v.item), qty: v.qty, purpose, note: String(v.note ?? '').trim() || null }, dateArg(D, v));
      return `Issued${onDay(D, v)}. ${n0(r.stock)} ${r.unit} left.`;
    },
  };
}

/** Edit a supply item (name, category, unit, reorder level, in use). */
export const supplyForm = (_D: Dashboard, x: Supply): FormSpec => ({
  title: `Edit ${x.name}`,
  fields: [
    { type: 'text', id: 'name', label: 'Name', def: x.name },
    { type: 'select', id: 'cat', label: 'Category', options: [...new Set([...SUPPLY_CATS, x.category])].map((c): [string, string] => [c, c]), def: x.category },
    { type: 'pair', fields: [{ type: 'text', id: 'unit', label: 'Counted in', def: x.unit }, { type: 'num', id: 'reorder', label: 'Warn when it falls to', def: x.reorder }] },
    { type: 'select', id: 'active', label: 'In use', options: [['true', 'Yes'], ['false', 'No longer used']], def: String(x.active) },
  ],
  onSubmit: async (v) => {
    await rpc('rpc_supply_save', { p_id: x.id, p_name: v.name, p_category: v.cat, p_unit: v.unit, p_reorder: v.reorder || 0, p_active: v.active === 'true' });
    return 'Saved.';
  },
});

/* ---------------- the feed mill ---------------- */
const mill = (action: string, p: Record<string, unknown>, day: string | null) =>
  rpc<Record<string, any>>('rpc_mill', { p_action: action, p, p_date: day });
const rawOpts = (D: Dashboard, all = false): [string, string][] => (D.raw ?? []).filter((m) => all || m.active)
  .sort((a, b) => a.sort - b.sort || a.id - b.id).map((m) => [String(m.id), `${m.name} (${n0(m.stock)} kg)`]);
const rawOf = (D: Dashboard, id: unknown) => (D.raw ?? []).find((m) => String(m.id) === String(id));
const tns = (t: number) => `${(Math.round(t * 100) / 100).toLocaleString('en-KE', { maximumFractionDigits: 2 })} tonne${t === 1 ? '' : 's'}`;

/** A delivery of a raw material, in bags of its usual size plus any loose kg. */
export function rawInForm(D: Dashboard, m?: RawMaterial): FormSpec {
  const kgOf = (v: V) => { const x = rawOf(D, v.mat); return (v.bags || 0) * (x?.bag_kg ?? 50) + (v.kg || 0); };
  return {
    again: true,
    title: 'Raw material received',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Count the bags as they come off the lorry. Payment is recorded by the farm manager.</p>,
    fields: [
      ...dateFields(D),
      { type: 'select', id: 'mat', label: 'Raw material', options: rawOpts(D), def: m ? String(m.id) : undefined },
      { type: 'pair', fields: [{ type: 'num', id: 'bags', label: 'Bags', suffix: 'bags' }, { type: 'num', id: 'kg', label: 'Plus loose', suffix: 'kg' }] },
      { type: 'text', id: 'note', label: 'Supplier or delivery note (optional)', placeholder: 'e.g. maize from Isiolo, note 118' },
    ],
    calc: (v) => { const x = rawOf(D, v.mat); if (!x) return null; return <>
      <Row l="This delivery" r={`${n0(kgOf(v))} kg${v.bags ? ` (bags of ${n0(x.bag_kg)} kg)` : ''}`} />
      <Row l={`${x.name} in store after this`} r={`${n0(x.stock + kgOf(v))} kg · ${n0((x.stock + kgOf(v)) / x.bag_kg)} bags`} /></>; },
    onSubmit: async (v) => {
      if (!v.mat) throw new Error('Choose the raw material.');
      if (kgOf(v) <= 0) throw new Error('Enter the bags or kg received.');
      const r = await mill('raw_in', { material: Number(v.mat), kg: kgOf(v), note: String(v.note ?? '').trim() || null }, dateArg(D, v));
      return `${n0(r.kg)} kg of ${r.name} received${onDay(D, v)}.`;
    },
  };
}

/** Feed milled: the recipe takes each raw material out of the store and the feed goes into the feed store in bags. */
export function millForm(D: Dashboard): FormSpec {
  const info = millInfo(D), bagKg = D.settings.bag_kg;
  return {
    title: 'Feed milled',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Enter the tonnes mixed. The recipe works out what each raw material used, and the feed goes into the feed store.
      {info.limit ? ` The store can make ${tns(Math.floor(info.cap * 10) / 10)} now.` : ''}</p>,
    fields: [
      ...dateFields(D),
      { type: 'num', id: 't', label: 'Tonnes mixed', suffix: 'tonnes', step: 0.5, def: info.cap >= info.batch ? info.batch : '' },
      { type: 'text', id: 'note', label: 'Note (optional)', placeholder: 'e.g. layers mash, second mixing' },
    ],
    calc: (v) => {
      if (!info.recipeOk) return <Bad l="The recipe" r={`adds up to ${n0(info.recipeKg)} kg, not 1,000. The farm manager fixes it under Feed mill.`} />;
      if (!(v.t > 0)) return null;
      const need = millNeeds(D, v.t), short = need.filter((x) => x.short > 0);
      return <>
        {need.map((x) => x.short > 0 ? <Bad key={x.id} l={x.name} r={`needs ${n0(x.need)} kg, ${n0(Math.max(0, x.stock))} in store`} />
          : <Row key={x.id} l={x.name} r={`${n0(x.need)} kg of ${n0(x.stock)}`} />)}
        {short.length ? <Bad l="Not enough in the store" r="Record the delivery or count the store first" />
          : <Row l="Into the feed store" r={`${n0(v.t * 1000)} kg · ${n0(v.t * 1000 / bagKg)} bags of ${n0(bagKg)} kg`} />}</>;
    },
    onSubmit: async (v) => {
      if (!(v.t > 0)) throw new Error('Enter the tonnes mixed.');
      const r = await mill('mill', { tonnes: v.t, note: String(v.note ?? '').trim() || null }, dateArg(D, v));
      return `${tns(v.t)} milled${onDay(D, v)}: ${n0(r.bags)} bags into the feed store.`;
    },
  };
}

/** A count of what is really in the raw material store. The difference from the book is recorded, the book follows the count. */
export function rawCountForm(D: Dashboard, m?: RawMaterial): FormSpec {
  const kgOf = (v: V) => { const x = rawOf(D, v.mat); return (v.bags || 0) * (x?.bag_kg ?? 50) + (v.kg || 0); };
  return {
    title: 'Count the raw material store',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Count full bags and weigh any loose material. The app records the difference from its book.</p>,
    fields: [
      ...dateFields(D),
      { type: 'select', id: 'mat', label: 'Raw material', options: rawOpts(D, true), def: m ? String(m.id) : undefined },
      { type: 'pair', fields: [{ type: 'num', id: 'bags', label: 'Full bags', suffix: 'bags' }, { type: 'num', id: 'kg', label: 'Plus loose', suffix: 'kg' }] },
      { type: 'text', id: 'note', label: 'Note (needed if it differs)', placeholder: 'e.g. two bags torn, rats' },
    ],
    calc: (v) => { const x = rawOf(D, v.mat); if (!x) return null; const d = kgOf(v) - x.stock; return <>
      <Row l="The book says" r={`${n0(x.stock)} kg`} /><Row l="Counted" r={`${n0(kgOf(v))} kg`} />
      {Math.abs(d) < 0.5 ? <Ok>Matches the book</Ok> : <Bad l="Difference" r={`${d > 0 ? '+' : ''}${n0(d)} kg`} />}</>; },
    onSubmit: async (v) => {
      const x = rawOf(D, v.mat);
      if (!x) throw new Error('Choose the raw material.');
      if (Math.abs(kgOf(v) - x.stock) >= 0.5 && !String(v.note ?? '').trim()) throw new Error('Say why the count differs from the book.');
      const r = await mill('raw_count', { material: x.id, counted_kg: kgOf(v), note: String(v.note ?? '').trim() || null }, dateArg(D, v));
      return Math.abs(r.difference) < 0.5 ? `${x.name} matches the book.` : `${x.name} counted: ${r.difference > 0 ? '+' : ''}${n0(r.difference)} kg against the book.`;
    },
  };
}

/** Every raw material counted on one form (3 Dec 2026). The difference from the book is recorded for each, and the farm manager sees it. */
export function rawCountAllForm(D: Dashboard): FormSpec {
  const mats = (D.raw ?? []).filter((m) => m.active).sort((a, b) => a.sort - b.sort || a.id - b.id);
  const kgOf = (v: V, m: RawMaterial) => (v[`rb${m.id}`] || 0) * m.bag_kg + (v[`rk${m.id}`] || 0);
  const counted = (v: V) => mats.filter((m) => !((v.$empty as string[] | undefined)?.includes(`rb${m.id}`) && (v.$empty as string[] | undefined)?.includes(`rk${m.id}`)));
  const skipped = (v: V) => mats.filter((m) => !counted(v).includes(m));
  return {
    title: 'Count the raw material store',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>For each material, count the full bags and weigh any loose material. Leave a material empty if you did not count it; enter 0 if there is none. The app records the difference from its book.</p>,
    fields: [
      ...dateFields(D),
      ...mats.map((m): Field => ({ type: 'step', title: m.name, head: true, fields: [{ type: 'pair', fields: [
        { type: 'num', id: `rb${m.id}`, label: `Full bags of ${n0(m.bag_kg)} kg`, suffix: 'bags' }, { type: 'num', id: `rk${m.id}`, label: 'Plus loose', suffix: 'kg' }] }] })),
      { type: 'text', id: 'note', label: 'Note (optional)', placeholder: 'e.g. two bags of maize torn, rats' },
    ],
    calc: (v) => <>{counted(v).map((m) => { const kg = kgOf(v, m), d = kg - m.stock;
      return Math.abs(d) < 0.5 ? <Ok key={m.id}>{m.name}: {n0(kg)} kg, matches the book</Ok> : <Bad key={m.id} l={`${m.name}: ${n0(kg)} kg, the book says ${n0(m.stock)}`} r={`${d > 0 ? '+' : ''}${n0(d)} kg`} />; })}
      {skipped(v).length > 0 && <Row l="Not counted" r={skipped(v).map((m) => m.name).join(', ')} />}</>,
    onSubmit: async (v) => {
      const rows = counted(v).map((m) => ({ material: m.id, counted_kg: Math.round(kgOf(v, m) * 100) / 100 }));
      if (!rows.length) throw new Error('Enter what you counted of at least one material.');
      if (rows.some((r) => r.counted_kg < 0)) throw new Error('A count cannot be below zero.');
      const r = await rpc<{ differ: number }>('rpc_raw_count', { p_rows: rows, p_note: String(v.note ?? '').trim() || null, p_date: dateArg(D, v) });
      const n = `${rows.length} material${rows.length === 1 ? '' : 's'} counted${onDay(D, v)}`;
      return r && r.differ ? `${n}. ${r.differ} differ${r.differ === 1 ? 's' : ''} from the book. The farm manager can see it.` : `${n}. ${r ? 'All match the book.' : ''}`.trim();
    },
  };
}

/** The raw material list and the recipe (kg per tonne), saved together; the materials in use must add up to 1,000 kg. */
export function recipeForm(D: Dashboard): FormSpec {
  const mats = [...(D.raw ?? [])].sort((a, b) => a.sort - b.sort || a.id - b.id);
  const EXTRA = ['x1', 'x2'];
  const rows = (v: V) => [
    ...mats.map((m) => ({ id: m.id as number | undefined, name: String(v[`n${m.id}`] ?? '').trim(), per_tonne: +v[`k${m.id}`] || 0, bag_kg: +v[`b${m.id}`] || 0, active: v[`a${m.id}`] === 'true' })),
    ...EXTRA.map((k) => ({ id: undefined, name: String(v[`n${k}`] ?? '').trim(), per_tonne: +v[`k${k}`] || 0, bag_kg: +v[`b${k}`] || 50, active: true })).filter((r) => r.name),
  ];
  const total = (v: V) => rows(v).filter((r) => r.active).reduce((a, r) => a + r.per_tonne, 0);
  const block = (k: string | number, m?: RawMaterial): Field[] => [
    { type: 'text', id: `n${k}`, label: m ? 'Name' : 'New raw material (optional)', def: m?.name ?? '', placeholder: m ? undefined : 'e.g. Fish meal' },
    { type: 'pair', fields: [{ type: 'num', id: `k${k}`, label: 'kg in a tonne of feed', suffix: 'kg', def: m ? m.per_tonne : '' },
      { type: 'num', id: `b${k}`, label: 'Bag size', suffix: 'kg', def: m ? m.bag_kg : 50 }] },
    ...(m ? [{ type: 'select', id: `a${k}`, label: 'In use', options: [['true', 'Yes'], ['false', 'No longer used']], def: String(m.active) } as Field] : []),
  ];
  return {
    steps: false,
    title: 'Feed recipe',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>The kg of each raw material in one tonne of feed. Every milling uses this recipe, and the materials in use must add up to 1,000 kg. Earlier millings keep the recipe they used.</p>,
    fields: [...mats.flatMap((m) => [{ type: 'note', text: <b>{m.name}</b> } as Field, ...block(m.id, m)]), ...EXTRA.flatMap((k) => block(k))],
    calc: (v) => { const t = total(v); return Math.abs(t - 1000) < 0.001 ? <Ok>Adds up to 1,000 kg a tonne</Ok>
      : <Bad l="The recipe adds up to" r={`${n0(t)} kg. ${t > 1000 ? `Take off ${n0(t - 1000)} kg` : `Add ${n0(1000 - t)} kg`}`} />; },
    onSubmit: async (v) => {
      const r = rows(v);
      if (r.some((x) => !x.name)) throw new Error('Every raw material needs a name.');
      if (Math.abs(total(v) - 1000) >= 0.001) throw new Error(`The recipe adds up to ${n0(total(v))} kg. It must be 1,000 kg a tonne.`);
      await rpc('rpc_recipe_save', { p_rows: r.map((x) => (x.id ? x : { name: x.name, per_tonne: x.per_tonne, bag_kg: x.bag_kg, active: true })) });
      return 'Recipe saved. The next milling uses it.';
    },
  };
}

/** The production clerk confirms what a house received from the store. */
export function confirmIssueForm(_D: Dashboard, x: StorePending): FormSpec {
  return {
    title: x.house_id ? `Confirm ${x.kind === 'feed' ? 'feed' : x.what} for ${x.house}` : `Confirm ${x.kind === 'feed' ? 'feed' : x.what} from the store`,
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>The store issued {n0(x.qty)} {x.unit}{x.by_name ? ` (${x.by_name})` : ''} on {dlabel(x.d)}. Enter what actually reached {x.house_id ? x.house : 'you'}.</p>,
    fields: [
      { type: 'num', id: 'got', label: x.house_id ? 'Received at the house' : 'Received', suffix: x.unit, def: x.qty },
      { type: 'text', id: 'note', label: 'Note (needed if less arrived)', placeholder: 'e.g. one bag torn' },
    ],
    calc: (v) => (v.got < x.qty ? <Bad l="Short" r={`${n0(x.qty - v.got)} ${x.unit}. The farm manager and the store are told.`} /> : <Ok>All of it arrived</Ok>),
    onSubmit: async (v) => {
      if (!(v.got >= 0)) throw new Error('Enter what arrived.');
      if (v.got > x.qty) throw new Error(`The store issued ${n0(x.qty)} ${x.unit}. Enter that or less.`);
      if (v.got < x.qty && !String(v.note ?? '').trim()) throw new Error('Say what happened to the rest.');
      await rpc('rpc_confirm_issue', { p_kind: x.kind, p_id: x.id, p_received: v.got, p_note: String(v.note ?? '').trim() || null });
      return v.got < x.qty ? `Confirmed ${n0(v.got)} ${x.unit}. The shortfall is flagged.` : 'Confirmed.';
    },
  };
}

/* ---------------- stock movement ---------------- */
/** Send eggs: stock from one location to another. One destination per entry, chosen from a list. */
/** Send eggs to another location. For the van: "Deliver eggs", and `leftover` fills in everything still on board. */
export function dispatchForm(D: Dashboard, from: string, opts: { leftover?: boolean } = {}): FormSpec {
  const st = stockNow(D, from), van = isVan(D, from);
  // the production clerk and the farm manager send to several places in one entry (3 Dec 2026)
  if (!van && !opts.leftover && (D.me.role === 'clerk' || D.me.role === 'manager')) return sendManyForm(D, from);
  const dests = D.locations.filter((l) => l.id !== from);
  const name = (id: unknown) => dests.find((l) => l.id === id)?.name ?? '';
  return {
    again: true,
    title: opts.leftover ? 'Drop off what is left' : van ? 'Deliver eggs' : 'Send eggs',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>{opts.leftover ? 'The van ends the day empty. Leave what is on board at the farm or an outlet; they confirm the count.'
      : van ? 'Deliver eggs from the van to the farm or an outlet. They confirm the count when it arrives.'
      : `Send eggs from ${locName(D, from)} to another location. That location confirms the count when they arrive.`}</p>,
    fields: [
      { type: 'note', text: <div><span>{van ? 'On the van' : `In stock at ${locName(D, from)}`}</span><b>{mix(st)}</b></div> },
      { type: 'select', id: 'to', label: 'Send to', options: [['', 'Choose a location'], ...dests.map((l): [string, string] => [l.id, l.name])] },
      ...gradeFields('', opts.leftover ? { def: { n: Math.max(0, st.n + st.b), c: Math.max(0, st.c), j: Math.max(0, st.j) } } : {}),
      { type: 'text', id: 'note', label: 'Note (optional)', placeholder: 'e.g. vehicle or who is carrying them' },
    ],
    submit: opts.leftover ? 'Drop off' : van ? 'Deliver' : 'Send eggs',
    calc: (v) => {
      const q = gradesOf(v);
      if (!v.to) return <div><span className="muted">Choose where the eggs are going</span></div>;
      if (!tot(q)) return <div><span className="muted">Enter the eggs you are sending to {name(v.to)}</span></div>;
      const o = over(q, st);
      return <><Row l={`To ${name(v.to)}`} r={mix(q)} />
        {o ? <Bad l={o} r="Check" /> : <Row l="Left after" r={mix({ n: st.n - q.n, b: st.b - q.b, c: st.c - q.c, j: st.j - q.j })} />}</>;
    },
    onSubmit: async (v) => {
      const q = gradesOf(v);
      if (!v.to) throw new Error('Choose where the eggs are going.');
      if (!tot(q)) throw new Error('Enter the eggs you are sending.');
      await rpc('rpc_dispatch_many', { p_from: from, p_items: [{ to: v.to, n: q.n, b: q.b, c: q.c, j: q.j }], p_note: String(v.note ?? '').trim() || null });
      return `${eggs(tot(q))} ${van ? 'delivered' : 'issued'} to ${name(v.to)}. They confirm the count on arrival.`;
    },
  };
}

/** Send eggs to several places in one entry (3 Dec 2026): each place has its own normal, cracked and jumbo. The farm manager can enter a skipped day. */
export function sendManyForm(D: Dashboard, from: string): FormSpec {
  const st = stockNow(D, from), dests = D.locations.filter((l) => l.id !== from);
  const all = (v: V) => dests.map((l) => ({ l, q: gradesOf(v, `s_${l.id}_`) })).filter((x) => tot(x.q) > 0);
  const sum = (v: V) => all(v).reduce((a, x) => ({ n: a.n + x.q.n, b: a.b + x.q.b, c: a.c + x.q.c, j: a.j + x.q.j }), { n: 0, b: 0, c: 0, j: 0 });
  return {
    again: true,
    title: 'Send eggs',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Send eggs from {locName(D, from)} to one place or several in one go. Enter the eggs for each place and leave the others empty. Each place confirms the count when the eggs arrive.</p>,
    fields: [
      ...dateFields(D, 'Leave as today, or choose a skipped day (up to 62 days back).'),
      { type: 'note', text: <div><span>In stock at {locName(D, from)}</span><b>{mix(st)}</b></div> },
      ...dests.map((l): Field => ({ type: 'step', title: `To ${l.name}`, head: true, fields: gradeFields(`s_${l.id}_`) })),
      { type: 'text', id: 'note', label: 'Note (optional)', placeholder: 'e.g. vehicle or who is carrying them' },
    ],
    submit: 'Send eggs',
    calc: (v) => {
      const list = all(v), t = sum(v), today = dayOf(D, v) === D.today;
      if (!list.length) return <div><span className="muted">Enter the eggs for each place you are sending to</span></div>;
      const o = today ? over(t, st) : null;
      return <>{list.map((x) => <Row key={x.l.id} l={`To ${x.l.name}`} r={mix(x.q)} />)}
        {list.length > 1 && <Row l="In all" r={mix(t)} />}
        {o ? <Bad l={o} r="Check" /> : today ? <Row l="Left after" r={mix({ n: st.n - t.n, b: st.b - t.b, c: st.c - t.c, j: st.j - t.j })} /> : null}</>;
    },
    onSubmit: async (v) => {
      const list = all(v);
      if (!list.length) throw new Error('Enter the eggs you are sending.');
      const items = list.map((x) => ({ to: x.l.id, n: x.q.n, b: x.q.b, c: x.q.c, j: x.q.j }));
      const note = String(v.note ?? '').trim() || null, day = dateArg(D, v);
      if (day) await rpc('rpc_send_eggs', { p_from: from, p_items: items, p_note: note, p_date: day });
      else await rpc('rpc_dispatch_many', { p_from: from, p_items: items, p_note: note });
      return `${eggs(tot(sum(v)))} sent to ${list.map((x) => x.l.name).join(', ')}${onDay(D, v)}. ${list.length > 1 ? 'Each place confirms' : 'They confirm'} the count on arrival.`;
    },
  };
}

const sentOf = (x: Transfer): Q => ({ n: x.sent_n, b: x.sent_b ?? 0, c: x.sent_c, j: x.sent_j });
export function receiveForm(D: Dashboard, x: Transfer): FormSpec {
  const sent = sentOf(x);
  const only = ITEMS.filter((i) => sent[i.toLowerCase() as keyof Q] > 0);
  return {
    title: `Eggs arrived from ${locName(D, x.from_loc)}`,
    intro: <div className="calc"><Row l={`Sent ${dlabel(x.d)}`} r={mix(sent)} /><div><span>Count what arrived in good condition. Broken eggs go under Damaged.</span></div></div>,
    fields: [...gradeFields('', { def: sent, only: only.length ? only : ['N'], dmg: 'Damaged on arrival' })],
    submit: 'Save what arrived',
    calc: (v) => {
      const q = gradesOf(v), short = tot(sent) - tot(q);
      if (q.n > sent.n || q.b > sent.b || q.c > sent.c || q.j > sent.j) return <Bad l="More than was sent" r="Check the count" />;
      if (short === 0) return v.dmg ? <Bad l="Damaged eggs, but nothing is short" r="Check" /> : <Ok>Matches what was sent</Ok>;
      return <><Row l="Good eggs received" r={eggs(tot(q))} />
        {v.dmg > short ? <Bad l="Damaged is more than the shortfall" r={`${short} pc short`} /> : <>
          {v.dmg > 0 && <Row l="Damaged on arrival" r={`${v.dmg} pc`} />}
          {short - v.dmg > 0 && <Bad l="Missing" r={eggs(short - v.dmg)} />}</>}
        <div><span>Written off and reported to the Farm Manager</span></div></>;
    },
    onSubmit: async (v) => {
      const q = gradesOf(v);
      const res = await rpc<{ short: number; damaged: number; missing: number }>('rpc_receive_delivery', { p_transfer: x.id, p_n: q.n, p_b: q.b, p_j: q.j, p_c: q.c, p_dmg: v.dmg });
      return res.short > 0 ? `Received: ${res.damaged} damaged, ${eggs(res.missing)} missing. The difference is on record.` : 'Delivery received. Stock updated.';
    },
  };
}

/** Eggs leaving the outlet to someone outside the app: a customer on credit, a bulk buyer, another farm. */
export function issueForm(D: Dashboard, loc: string): FormSpec {
  const st = stockNow(D, loc);
  return {
    title: 'Eggs given away',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>For eggs that leave without a sale: owner or staff use, eggs returned to a supplier. Sending to another location is <b>Issue eggs</b>; a customer paying later is a sale paid on <b>Credit</b>.</p>,
    fields: [
      ...dateFields(D),
      { type: 'note', text: <div><span>In stock</span><b>{mix(st)}</b></div> },
      ...gradeFields(''),
      { type: 'text', id: 'party', label: 'Given to', placeholder: 'Name of the person or place' },
      { type: 'select', id: 'why', label: 'Reason', options: [['Owner / staff use', 'Owner / staff use'], ['Returned to supplier', 'Returned to supplier'], ['Other', 'Other']] },
      { type: 'text', id: 'note', label: 'Note (optional)', placeholder: 'e.g. pays on Friday' },
    ],
    calc: (v) => { const q = gradesOf(v), o = over(q, st); return <>{o ? <Bad l={o} r="Check" /> : <Row l="Going out" r={mix(q)} />}</>; },
    onSubmit: async (v) => {
      const q = gradesOf(v);
      if (!tot(q)) throw new Error('Enter the eggs going out.');
      if (!String(v.party ?? '').trim()) throw new Error('Say who received the eggs.');
      await rpc('rpc_issue_out', { p_loc: loc, p_n: q.n, p_b: q.b, p_j: q.j, p_c: q.c, p_party: String(v.party).trim(),
        p_note: [v.why, v.note].filter(Boolean).join(': '), p_date: dateArg(D, v) });
      return `${eggs(tot(q))} recorded as out to ${String(v.party).trim()}${onDay(D, v)}.`;
    },
  };
}

/** Damaged at the outlet: broken in handling, spoiled, returned. Always written off. */
export function breakageForm(D: Dashboard, loc: string): FormSpec {
  const st = stockNow(D, loc);
  const have = (i: Item) => st[i.toLowerCase() as keyof Q];
  return {
    again: true,
    title: 'Damaged eggs',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Eggs too broken to sell. Cracked eggs that can still be sold stay in stock as <b>Cracked</b>.</p>,
    fields: [
      { type: 'select', id: 'item', label: 'Grade', options: ITEMS.map((i): [string, string] => [i, `${ITEM_NAME[i]} (${eggs(have(i))})`]) },
      { type: 'num', id: 'qty', label: 'Damaged', suffix: 'pieces' },
      { type: 'select', id: 'reason', label: 'Reason', options: [['Broken in handling', 'Broken in handling'], ['Customer return', 'Customer return'], ['Spoiled', 'Spoiled / expired'], ['Broken on the road', 'Broken on the road']] },
    ],
    onSubmit: async (v) => { await rpc('rpc_breakage', { p_loc: loc, p_item: v.item, p_qty: v.qty, p_reason: v.reason }); return 'Written off. Stock updated.'; },
  };
}

/* ---------------- sales ---------------- */
export function saleForm(D: Dashboard, loc: string): FormSpec {
  const st = stockNow(D, loc), s = D.settings;
  const list = (v: V) => priceOf(D, gradesOf(v));
  // a different price is asked per tray (6 Dec 2026): a total typed here was taken for one tray's price
  const due = (v: V) => (v.tray_price > 0 ? Math.round((tot(gradesOf(v)) / 30) * v.tray_price) : list(v));
  const trays = (v: V) => { const p = tot(gradesOf(v)); return `${eggs(p)}${p % 30 ? ` (${(p / 30).toFixed(1)} trays)` : ''}`; };
  return {
    again: true,
    title: 'Record sale',
    fields: [
      ...dateFields(D),
      ...gradeFields('', { hint: { N: `On the shelf: ${eggs(st.n)} · ${n0(s.tray_n)} a tray, ${s.pc_n} a piece`, B: `On the shelf: ${eggs(st.b)} · ${n0(s.tray_b)} a tray, ${s.pc_b} a piece`,
                                   C: `On the shelf: ${eggs(st.c)} · ${n0(s.tray_c)} a tray, ${s.pc_c} a piece` } }),
      { type: 'num', id: 'tray_price', label: 'Price per tray (only if different)', suffix: 'KES', hint: `Leave blank for the list price: ${n0(s.tray_n)} a tray, cracked ${n0(s.tray_c)}.` },
      { type: 'step', title: 'How did the customer pay?', live: true, quick: true, fields: [
        { type: 'pair', fields: [{ type: 'num', id: 'cash', label: 'Cash', suffix: 'KES' }, { type: 'num', id: 'till', label: 'M-Pesa Till', suffix: 'KES' }] },
        { type: 'pair', fields: [{ type: 'num', id: 'paybill', label: 'M-Pesa Paybill', suffix: 'KES' }, { type: 'num', id: 'credit', label: 'Credit (pays later)', suffix: 'KES' }] }] },
      { type: 'group', show: (v) => v.credit > 0, fields: [{ type: 'text', id: 'customer', label: 'Customer who will pay later', placeholder: 'e.g. hotel or regular buyer' }] },
    ],
    calc: (v) => { const d = due(v), paid = v.cash + v.till + v.paybill + (v.credit || 0), rem = d - paid, o = over(gradesOf(v), st); return <>
      {o && <Bad l={o} r="Check" />}
      <div><span>Amount due</span><b className="big">{kes(d)}</b></div>
      {v.tray_price > 0 && d > 0 && <Row l={`${trays(v)} at ${kes(v.tray_price)} a tray`} r={kes(d)} />}
      {v.tray_price > 0 && d !== list(v) && <Row l="List price" r={`${kes(list(v))} (${d < list(v) ? 'discount' : 'premium'} ${kes(Math.abs(list(v) - d))})`} />}
      {v.tray_price > 0 && d > 0 && d < list(v) / 2 && <Bad l="Less than half the list price" r="Check the price is for one tray" />}
      {d === 0 && paid === 0 ? <div><span className="muted">Enter the eggs sold, then how the customer paid</span></div>
        : d > 0 && rem === 0 ? <Ok>Payments add up to {kes(paid)}{v.credit > 0 ? `, ${kes(v.credit)} on credit` : ''}</Ok> : <Bad l={rem > 0 ? 'Still to allocate' : 'Over-allocated'} r={kes(Math.abs(rem))} />}
      {v.credit > 0 && !String(v.customer ?? '').trim() && <Bad l="Credit needs the customer's name" r="Add the name" />}</>; },
    buttons: (v, set) => <>{(['cash', 'till', 'paybill', 'credit'] as const).map((m) => (
      <button key={m} type="button" className="btn sm alt" onClick={() => set({ cash: '', till: '', paybill: '', credit: '', [m]: due(v) })}>All {m === 'cash' ? 'cash' : m === 'till' ? 'Till' : m === 'paybill' ? 'Paybill' : 'credit'}</button>))}</>,
    onSubmit: async (v) => {
      const d = due(v), q = gradesOf(v);
      if (!tot(q)) throw new Error('Enter the eggs sold.');
      const credit = v.credit || 0, paid = v.cash + v.till + v.paybill + credit;
      if (paid !== d) throw new Error(`Payments (${kes(paid)}) must equal the amount due (${kes(d)}).`);
      if (credit > 0 && !String(v.customer ?? '').trim()) throw new Error('Enter the name of the customer who will pay later.');
      await rpc('rpc_sale_with_credit', { p_loc: loc, p_n: q.n, p_j: q.j, p_c: q.c, p_cash: v.cash, p_till: v.till, p_paybill: v.paybill, p_credit: credit,
        p_customer: String(v.customer ?? '').trim() || null, p_value: v.tray_price > 0 ? d : null, p_date: dateArg(D, v) });
      return `Sale of ${kes(d)} saved${credit > 0 ? `, ${kes(credit)} on credit to ${String(v.customer).trim()}` : ''}${onDay(D, v)}.`;
    },
  };
}

/** A customer who bought on credit pays (part of) what they owe. Oldest credit sales are paid first. */
export function creditPaidForm(D: Dashboard, loc: string | null, pick?: Credit): FormSpec {
  const open = (D.credits ?? []).filter((c) => !loc || c.location_id === loc);
  const key = (c: Credit) => `${c.location_id}|${c.customer}`;
  const opts: [string, string][] = open.map((c) => [key(c), `${c.customer}${loc ? '' : ` · ${locName(D, c.location_id)}`} · owes ${kes(c.owed)}`]);
  const chosen = (v: V) => open.find((c) => key(c) === v.who);
  return {
    again: true,
    title: 'Credit paid',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>A customer who bought on credit pays now. The money goes into the cash drawer, Till or Paybill, and what they owe goes down.</p>,
    fields: [
      ...(open.length ? [{ type: 'select', id: 'who', label: 'Customer', options: opts, def: pick ? key(pick) : opts[0][0] } as Field]
                      : [{ type: 'note', text: <div><span>No one owes anything{loc ? ' at this outlet' : ''}.</span></div> } as Field]),
      { type: 'num', id: 'amt', label: 'Amount paid', suffix: 'KES', def: pick ? pick.owed : open[0]?.owed ?? '' },
      { type: 'select', id: 'method', label: 'Paid by', options: [['cash', 'Cash'], ['till', 'M-Pesa Till'], ['paybill', 'M-Pesa Paybill']] },
      ...dateFields(D, 'Leave as today unless the payment came on an earlier day.'),
      { type: 'text', id: 'note', label: 'Note', placeholder: 'e.g. M-Pesa code' },
    ],
    calc: (v) => { const c = chosen(v); if (!c) return null; const left = c.owed - (v.amt || 0); return <>
      <Row l={`${c.customer} owes`} r={kes(c.owed)} />
      {left < 0 ? <Bad l="More than they owe" r={kes(-left)} /> : <Row l="Still owed after this" r={kes(left)} />}</>; },
    buttons: (v, set) => { const c = chosen(v); return c ? <button type="button" className="btn sm alt" onClick={() => set({ amt: c.owed })}>Paid in full</button> : null; },
    onSubmit: async (v) => {
      const c = chosen(v);
      if (!c) throw new Error('No credit to pay.');
      if (!(v.amt > 0)) throw new Error('Enter the amount paid.');
      if (v.amt > c.owed) throw new Error(`${c.customer} owes ${kes(c.owed)}. Enter that amount or less.`);
      const r = await rpc<{ still_owed: number }>('rpc_credit_paid', { p_loc: c.location_id, p_customer: c.customer, p_amount: v.amt, p_method: v.method,
        p_date: dateArg(D, v), p_note: String(v.note ?? '').trim() || null });
      return r.still_owed > 0 ? `${kes(v.amt)} received from ${c.customer}${onDay(D, v)}. Still owes ${kes(r.still_owed)}.` : `${c.customer} has paid in full${onDay(D, v)}.`;
    },
  };
}

/**
 * The shop's daily book in one sheet, the way the paper book is kept:
 * opening + received - issued - damaged - sold = closing. Opening and
 * received fill in from the records; the closing count shows any gap.
 */
export function shopDayForm(D: Dashboard, loc: string, day?: string): FormSpec {
  const exp = balance(D, cashAcc(loc)), blind = countsBlind(D);
  const book = (v: V) => dayLedger(D, loc, dayOf(D, v));
  const all = (v: V) => v.grades === 'all';
  const sold = (v: V) => ({ n: v.s_n || 0, b: all(v) ? v.s_b || 0 : 0, c: all(v) ? v.s_c || 0 : 0, j: all(v) ? v.s_j || 0 : 0 });
  const iss = (v: V) => ({ n: v.i_n || 0, b: all(v) ? v.i_b || 0 : 0, c: all(v) ? v.i_c || 0 : 0, j: all(v) ? v.i_j || 0 : 0 });
  const dmg = (v: V) => ({ n: v.d_n || 0, b: all(v) ? v.d_b || 0 : 0, c: all(v) ? v.d_c || 0 : 0, j: all(v) ? v.d_j || 0 : 0 });
  const value = (v: V) => (v.s_value > 0 ? v.s_value : priceOf(D, sold(v)));
  const expected = (v: V): Q => { const L = book(v); const k = (g: keyof Q) => L.close[g] - iss(v)[g] - dmg(v)[g] - sold(v)[g]; return { n: k('n'), b: k('b'), c: k('c'), j: k('j') }; };
  const section = (p: string, title: string): Field[] => [
    { type: 'note', text: <div className="dest"><b>{title}</b></div> },
    { type: 'eggs', id: `${p}n`, label: 'Normal eggs' },
    { type: 'group', show: all, fields: gradeFields(p, { only: ['B', 'C', 'J'] }) },
  ];
  const today = (v: V) => dayOf(D, v) === D.today;
  const traded = (v: V) => (v.trading ?? 'open') === 'open';
  return {
    steps: false,
    title: `Daily stock sheet · ${locName(D, loc)}`,
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Like the shop book. Opening stock and deliveries received fill in by themselves; enter what is not in the app yet, then the closing count.</p>,
    fields: [
      ...dateFields(D, undefined, day),
      { type: 'select', id: 'trading', label: 'The day', options: [['open', 'We traded'], ['closed', 'Closed all day'],
          ...(isMgmt(D) ? [] : [['closed_y', 'We were closed yesterday']] as [string, string][])] },
      { type: 'group', show: traded, fields: [
      { type: 'select', id: 'grades', label: 'Grades', options: [['normal', 'Normal eggs only'], ['all', 'All grades (cracked, jumbo)']] },
      ...section('i_', 'Issued (credit, bulk) not yet entered'),
      { type: 'text', id: 'party', label: 'Issued to', placeholder: 'Name, or "Various credit customers"' },
      ...section('d_', 'Damaged not yet entered'),
      ...section('s_', 'Sales not yet entered'),
      { type: 'pair', fields: [{ type: 'num', id: 's_cash', label: 'Cash', suffix: 'KES' }, { type: 'num', id: 's_till', label: 'M-Pesa', suffix: 'KES' }] },
      { type: 'num', id: 's_value', label: 'Total received, if not the list price', suffix: 'KES', hint: 'Leave blank to use list prices.' },
      { type: 'select', id: 'counted', label: 'Closing count', options: [['no', 'Not counted yet'], ['yes', 'I have counted the eggs left']] },
      { type: 'group', show: (v) => v.counted === 'yes', fields: [
        { type: 'eggs', id: 'c_n', label: 'Normal eggs counted' },
        { type: 'group', show: all, fields: gradeFields('c_', { only: ['B', 'C', 'J'] }) }] },
      { type: 'group', show: today, fields: [{ type: 'num', id: 'cash', label: 'Cash in the drawer (optional)', suffix: 'KES', hint: blind ? 'Count the notes and coins, then enter the total.' : `Expected ${kes(exp)} before the cash sales above` }] },
      ] },
    ],
    submit: 'Save the day',
    calc: (v) => {
      if (!traded(v)) return <div><span>No sales or counts are expected for a closed day. The morning reminder stops asking for it.</span></div>;
      const L = book(v), sales = salesOn(D, [dayOf(D, v)], loc), e = expected(v), cnt = { n: v.c_n || 0, b: v.c_b || 0, c: v.c_c || 0, j: v.c_j || 0 };
      const counted = v.counted === 'yes', gap = tot(cnt) - tot(e), money = v.s_cash + v.s_till, val = value(v);
      return <>
        <Row l={`Opening ${dlabel(dayOf(D, v))}`} r={eggs(tot(L.open))} />
        {tot(L.recv) > 0 && <Row l="Received" r={eggs(tot(L.recv))} />}
        {tot(L.out) > 0 && <Row l="Sent to outlets" r={eggs(tot(L.out))} />}
        {tot(L.iss) + tot(iss(v)) > 0 && <Row l="Issued" r={eggs(tot(L.iss) + tot(iss(v)))} />}
        {tot(L.brk) + tot(dmg(v)) > 0 && <Row l="Damaged" r={eggs(tot(L.brk) + tot(dmg(v)))} />}
        <Row l={`Sold${sales.cnt ? ` (incl. ${sales.cnt} sale${sales.cnt === 1 ? '' : 's'} already entered)` : ''}`} r={`${eggs(tot(L.sold) + tot(sold(v)))} · ${kes(sales.value + (tot(sold(v)) ? val : 0))}`} />
        {!blind && <Row l="Closing by the book" r={eggs(tot(e))} />}
        {blind && counted && <Row l="You counted" r={eggs(tot(cnt))} />}
        {!blind && counted && (gap ? <Bad l={gap < 0 ? 'Count is short' : 'Count is over'} r={eggs(Math.abs(gap))} /> : <Ok>Count matches the book</Ok>)}
        {tot(sold(v)) > 0 && money !== val && <Bad l="Cash + M-Pesa do not match the sales" r={`${kes(money)} of ${kes(val)}`} />}
        {e.n < 0 && <Bad l="More eggs out than the book holds" r="Enter missing deliveries first" />}
      </>;
    },
    onSubmit: async (v) => {
      if (!traded(v)) {
        const date = v.trading === 'closed_y' ? addDays(D.today, -1) : dateArg(D, v);
        await rpc('rpc_mark_day', { p_kind: 'closed', p_loc: loc, p_date: date });
        return `${locName(D, loc)} marked closed for ${dlabel(date ?? D.today)}.`;
      }
      const p: Record<string, unknown> = {};
      if (tot(dmg(v))) p.damaged = dmg(v);
      if (tot(iss(v))) { if (!String(v.party ?? '').trim()) throw new Error('Say who the eggs were issued to.'); p.issued = { ...iss(v), party: String(v.party).trim(), note: 'Daily sheet' }; }
      if (tot(sold(v))) {
        if (v.s_cash + v.s_till !== value(v)) throw new Error(`Cash and M-Pesa (${kes(v.s_cash + v.s_till)}) must add up to the sales (${kes(value(v))}).`);
        p.sales = { ...sold(v), cash: v.s_cash, till: v.s_till, paybill: 0, value: v.s_value > 0 ? v.s_value : null };
      }
      const cnt = { n: v.c_n || 0, b: v.c_b || 0, c: v.c_c || 0, j: v.c_j || 0 };
      if (v.counted === 'yes') p.closing = all(v) ? cnt : { ...cnt, b: Math.max(0, expected(v).b), c: Math.max(0, expected(v).c), j: Math.max(0, expected(v).j) };
      if (today(v) && v.cash > 0) p.cash_counted = v.cash;
      if (!Object.keys(p).length) throw new Error('Enter at least one figure.');
      const r = await rpc<{ closing?: { adj_n: number; adj_b: number; adj_c: number; adj_j: number }; cash?: { diff: number } }>('rpc_shop_day', { p_loc: loc, p_date: dateArg(D, v), p });
      if (r.closing || r.cash) {
        const c = r.closing ? r.closing.adj_n + r.closing.adj_b + r.closing.adj_c + r.closing.adj_j : 0;
        return countSaved(loc, c, r.cash?.diff ?? 0, `Day saved${onDay(D, v)}`);
      }
      return `Day saved${onDay(D, v)}.`;
    },
  };
}

/* ---------------- money ---------------- */
export function expenseForm(D: Dashboard, loc: string, mgmt: boolean): FormSpec {
  const from: [string, string][] = [[cashAcc(loc), `${accName(D, cashAcc(loc))} (${kes(balance(D, cashAcc(loc)))})`], ['TILL', 'M-Pesa Till'], ['PAYBILL', 'M-Pesa Paybill']];
  if (mgmt) from.push(['BANK', 'Bank']);
  return {
    again: true,
    title: 'Expense',
    fields: [
      { type: 'num', id: 'amt', label: 'Amount', suffix: 'KES' },
      { type: 'select', id: 'cat', label: 'Category', options: [['Packaging', 'Trays & packaging'], ['Fuel', 'Fuel'], ['Casual labour', 'Casual labour'], ['Transport', 'Transport'], ['Repairs', 'Repairs'], ['Veterinary', 'Vet & medicine'], ['Utilities', 'Water & electricity'], ['Other', 'Other']], def: loc === 'VAN' ? 'Fuel' : 'Packaging' },
      { type: 'select', id: 'from', label: 'Paid from', options: from },
      { type: 'text', id: 'note', label: 'Description', placeholder: 'e.g. 20 egg trays' },
    ],
    onSubmit: async (v) => { await rpc('rpc_expense', { p_from: v.from, p_amount: v.amt, p_category: v.cat, p_note: v.note || null }); return `Expense of ${kes(v.amt)} recorded.`; },
  };
}

export function moveForm(D: Dashboard, loc: string | null): FormSpec {
  const accs = loc ? [cashAcc(loc), 'TILL', 'PAYBILL', 'BANK'] : D.accounts.map((a) => a.id);
  const label = (a: string) => (loc && a !== cashAcc(loc) ? accName(D, a) : `${accName(D, a)} (${kes(balance(D, a))})`);
  const presets: [string, string, string][] = loc
    ? [[cashAcc(loc), 'BANK', 'Bank my cash'], ['PAYBILL', cashAcc(loc), 'Paybill → cash'], [cashAcc(loc), 'PAYBILL', 'Cash → Paybill']]
    : [['TILL', 'BANK', 'Till to bank'], ['PAYBILL', 'BANK', 'Paybill to bank'], ['PAYBILL', 'CASH:FARM', 'Paybill → farm cash']];
  return {
    title: 'Move money',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Moving money between cash, M-Pesa and bank does not change total funds. Only charges reduce it.</p>,
    fields: [
      { type: 'select', id: 'from', label: 'From', options: accs.map((a): [string, string] => [a, label(a)]), def: loc ? cashAcc(loc) : 'TILL' },
      { type: 'select', id: 'to', label: 'To', options: accs.map((a): [string, string] => [a, label(a)]), def: 'BANK' },
      { type: 'pair', fields: [{ type: 'num', id: 'amt', label: 'Amount', suffix: 'KES' }, { type: 'num', id: 'fee', label: 'Charges', suffix: 'KES' }] },
      { type: 'text', id: 'ref', label: 'Reference', placeholder: 'M-Pesa code or deposit slip number' },
    ],
    buttons: (_v, set) => <>{presets.map(([a, b, l]) => <button key={l} type="button" className="btn sm alt" onClick={() => set({ from: a, to: b })}>{l}</button>)}</>,
    calc: (v) => v.from === v.to ? <Bad l="Choose two different accounts" r="" /> : <>
      {(!loc || v.from === cashAcc(loc)) && <Row l={accName(D, v.from)} r={`${kes(balance(D, v.from))} → ${kes(balance(D, v.from) - v.amt - v.fee)}`} />}
      {(!loc || v.to === cashAcc(loc)) && <Row l={accName(D, v.to)} r={`${kes(balance(D, v.to))} → ${kes(balance(D, v.to) + v.amt)}`} />}
      <Row l="Total funds change" r={v.fee ? `${kes(-v.fee)} (charges)` : 'none'} /></>,
    onSubmit: async (v) => {
      await rpc('rpc_move_money', { p_from: v.from, p_to: v.to, p_amount: v.amt, p_fee: v.fee, p_ref: v.ref || null });
      return `${kes(v.amt)} moved: ${accName(D, v.from)} → ${accName(D, v.to)}.`;
    },
  };
}

/* ---------------- counts ---------------- */
// Blind counts (10 Nov 2026): whoever counts sees no book stock, no expected cash and
// nothing pre-filled, so the figure entered is what is really there. The difference is
// worked out by the server and shown only after saving; the manager sees it on Money
// and in the activity log.
const countedRows = (q: Q, cash?: number) => <>
  <Row l="You counted" r={tot(q) ? eggs(tot(q)) : 'no eggs yet'} />
  {cash != null && <Row l="Cash counted" r={kes(cash || 0)} />}
  <div><span className="muted" style={{ fontSize: 13 }}>The app checks this against its records after you save.</span></div></>;
/**
 * After a count (10 Dec 2026): just "Count saved" with a tick. When the count differs from the book,
 * the Gaps chip appears if days since the count before have nothing entered; the size of a
 * difference is for the owner and the farm manager, in the activity log.
 */
const countSaved = (loc: string, eggsOff: number, cashOff: number, title = 'Count saved'): Done => {
  const kinds = [...(eggsOff ? ['count' as const] : []), ...(cashOff ? ['cash' as const] : [])];
  return { title, node: kinds.length ? <SavedCountGaps loc={loc} kinds={kinds} cashShort={cashOff < 0} /> : undefined };
};

/**
 * Before counting the cash (11 Dec 2026): when nothing has been recorded leaving the drawer for a while,
 * ask about banking first, so a count is not short only because the banking was never entered.
 * Says no amounts (counts stay blind).
 */
function BankingCheck({ D, loc }: { D: Dashboard; loc: string }) {
  const ui = useUI();
  const acc = cashAcc(loc);
  if (balance(D, acc) <= (D.settings.cash_tol ?? 0)) return null;
  const outs = D.money_daily.filter((m) => m.account_id === acc && m.kind === 'move_out' && Math.abs(Number(m.amount)) > 0).map((m) => m.d).sort();
  const last = outs[outs.length - 1] ?? null;
  if (last && last >= addDays(D.today, -2)) return null;
  return <div className="bank-check">
    <Icon name="swap" />
    <div><b>Banked or sent any cash{last ? ` since ${dlabel(last)}` : ''}?</b>
      <span>{last ? 'Nothing has been recorded leaving the drawer since then.' : 'Nothing has been recorded leaving this drawer yet.'} Record it first, so the count can match.</span>
      <button type="button" className="btn sm alt" onClick={() => ui.openForm(moveForm(D, loc))}>Record money moved</button></div>
  </div>;
}
/** Close the day: the one count a day (6 Dec 2026). The next day opens with this count. */
export function countForm(_D: Dashboard, loc: string): FormSpec {
  const fields: Field[] = [...gradeFields('')];
  fields.push({ type: 'num', id: 'cash', label: 'Cash in the drawer', suffix: 'KES', hint: 'Count the notes and coins, then enter the total.' });
  return {
    title: 'Close the day',
    intro: <><p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Count the eggs left and the cash in the drawer, then enter what you see. Tomorrow starts from this count.</p><BankingCheck D={_D} loc={loc} /></>,
    fields, submit: 'Close the day',
    calc: (v) => countedRows(gradesOf(v), v.cash),
    onSubmit: async (v) => {
      const q = gradesOf(v);
      const r = await rpc<{ closing: { adj_n: number; adj_b: number; adj_c: number; adj_j: number }; cash: { diff: number } }>('rpc_shop_day',
        { p_loc: loc, p_date: null, p: { closing: q, cash_counted: v.cash } });
      return countSaved(loc, r.closing.adj_n + r.closing.adj_b + r.closing.adj_c + r.closing.adj_j, r.cash?.diff ?? 0);
    },
  };
}

export function cashCountForm(_D: Dashboard, loc: string): FormSpec {
  return {
    title: 'Count cash',
    intro: <><p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Count the notes and coins in the drawer and enter the total.</p><BankingCheck D={_D} loc={loc} /></>,
    fields: [{ type: 'num', id: 'cash', label: 'Cash counted in the drawer', suffix: 'KES' }],
    calc: (v) => <Row l="Cash counted" r={kes(v.cash || 0)} />,
    onSubmit: async (v) => {
      const r = await rpc<{ diff: number }>('rpc_cash_count', { p_loc: loc, p_counted: v.cash });
      return countSaved(loc, 0, r.diff, 'Cash count saved');
    },
  };
}

/* ---------------- corrections ---------------- */
/* ---------------- correcting a mistake (26 Nov 2026) ---------------- */
/** Anyone: tell the farm manager a record is wrong, and what the right figure is. */
export const reportMistakeForm = (kind: string, id: number, what: string): FormSpec => ({
  title: 'Report a mistake',
  intro: <div className="calc"><div><span>{what}</span></div><div><span>The farm manager corrects it. The record stays in the history, marked as corrected.</span></div></div>,
  fields: [{ type: 'text', id: 'what', label: 'What is wrong, and what is right?', placeholder: 'e.g. I typed 30 trays, it was 20' }],
  submit: 'Send to the farm manager',
  steps: false,
  onSubmit: async (v) => {
    if (!String(v.what ?? '').trim()) throw new Error('Say what is wrong and what the right figure is.');
    await rpc('rpc_report_mistake', { p_kind: kind, p_id: id, p_what: String(v.what).trim() });
    return 'Sent. The farm manager will correct it.';
  },
});

/**
 * The farm manager corrects a record: the right figures, prefilled with what
 * was entered, or Remove it when it should not exist. The wrong record is
 * marked corrected and the right one saved for the same day (rpc_correct).
 */
export function correctForm(D: Dashboard, r: { kind: string; id: number; d: string; data: Record<string, any> }, what: string, report?: { id: number; what: string; by: string }): FormSpec {
  const x = r.data, q = (p = '') => ({ n: (+x[`${p}n`] || 0) + (+x[`${p}b`] || 0), c: +x[`${p}c`] || 0, j: +x[`${p}j`] || 0 });
  const eggsAt = (p: string, label: string, def: { n: number; c: number; j: number }): Field[] => [
    { type: 'eggs', id: `${p}n`, label: `${label}: normal`, def: def.n }, { type: 'eggs', id: `${p}c`, label: `${label}: cracked`, def: def.c },
    { type: 'num', id: `${p}j`, label: `${label}: jumbo`, suffix: 'pc', def: def.j }];
  let fields: Field[] = [], build: (v: V) => Record<string, unknown> = () => ({});
  switch (r.kind) {
    case 'sale':
      fields = [...eggsAt('', 'Sold', q()),
        { type: 'pair', fields: [{ type: 'num', id: 'cash', label: 'Cash', suffix: 'KES', def: +x.cash }, { type: 'num', id: 'till', label: 'M-Pesa Till', suffix: 'KES', def: +x.till }] },
        { type: 'pair', fields: [{ type: 'num', id: 'paybill', label: 'M-Pesa Paybill', suffix: 'KES', def: +x.paybill }, { type: 'num', id: 'credit', label: 'Credit', suffix: 'KES', def: +x.credit || 0 }] },
        { type: 'text', id: 'customer', label: 'Customer (needed for credit)', def: x.customer ?? '' }];
      build = (v) => ({ n: v.n, c: v.c, j: v.j, cash: v.cash, till: v.till, paybill: v.paybill, credit: v.credit, customer: v.customer });
      break;
    case 'count': fields = [...eggsAt('', 'Counted', q('cnt_')),
      // starting stock (2 Dec 2026): records from before the app were never entered, so the book was wrong, not the count
      { type: 'select', id: 'diff', label: 'The difference from the book is', options: [['variance', 'A real difference: keep it as short or over'],
        ['starting', 'Stock from before the app, not a loss: set this count as the starting stock']] }];
      build = (v) => ({ n: v.n, c: v.c, j: v.j, ...(v.diff === 'starting' ? { starting: true } : {}) }); break;
    case 'issue': fields = [...eggsAt('', x.kind === 'out' ? 'Given away' : 'Taken in', q()), { type: 'text', id: 'party', label: 'To or from', def: x.party ?? '' }];
      build = (v) => ({ n: v.n, c: v.c, j: v.j, party: v.party }); break;
    case 'collect': fields = [...eggsAt('', 'Collected', q()), { type: 'num', id: 'dmg', label: 'Damaged', suffix: 'pc', def: +x.dmg || 0 }];
      build = (v) => ({ n: v.n, c: v.c, j: v.j, dmg: v.dmg }); break;
    case 'xfer': fields = [...eggsAt('sent_', 'Sent', q('sent_')), ...(x.status === 'received'
      ? [...eggsAt('recv_', 'Arrived good', q('recv_')), { type: 'num', id: 'recv_dmg', label: 'Arrived damaged', suffix: 'pc', def: +x.recv_dmg || 0 } as Field] : [])];
      build = (v) => ({ sent_n: v.sent_n, sent_c: v.sent_c, sent_j: v.sent_j, ...(x.status === 'received' ? { recv_n: v.recv_n, recv_c: v.recv_c, recv_j: v.recv_j, recv_dmg: v.recv_dmg } : {}) }); break;
    case 'brk': fields = [{ type: 'select', id: 'item', label: 'Kind of egg', options: [['N', 'Normal'], ['C', 'Cracked'], ['J', 'Jumbo']], def: x.item },
      { type: 'num', id: 'qty', label: 'Damaged', suffix: 'pc', def: +x.qty }]; build = (v) => ({ item: v.item, qty: v.qty }); break;
    case 'cash': fields = [{ type: 'num', id: 'counted', label: 'Cash counted', suffix: 'KES', def: +x.counted }]; build = (v) => ({ counted: v.counted }); break;
    case 'mort': fields = [{ type: 'num', id: 'birds', label: 'Birds that died', suffix: 'birds', def: +x.birds }]; build = (v) => ({ birds: v.birds }); break;
    case 'water': fields = [{ type: 'num', id: 'litres', label: x.kind === 'tank' ? 'Tank reading' : 'Water drunk', suffix: 'L', def: +x.litres }]; build = (v) => ({ litres: v.litres }); break;
    case 'eaten': fields = [{ type: 'num', id: 'kg', label: 'Feed eaten', suffix: 'kg', def: +x.kg }]; build = (v) => ({ kg: v.kg }); break;
    case 'money': fields = [{ type: 'num', id: 'amount', label: x.kind === 'expense' ? 'Amount paid' : 'Amount moved', suffix: 'KES', def: +x.amount },
      ...(x.kind === 'move' ? [{ type: 'num', id: 'fee', label: 'Charges', suffix: 'KES', def: +x.fee || 0 } as Field] : [])];
      build = (v) => ({ amount: v.amount, ...(x.kind === 'move' ? { fee: v.fee } : {}) }); break;
    // the farm store (2 Dec 2026)
    case 'feed': fields = x.kind === 'adjust' && x.counted != null ? [{ type: 'num', id: 'counted', label: 'Counted in the store', suffix: 'kg', def: +x.counted }]
      : [{ type: 'num', id: 'kg', label: x.kind === 'in' ? 'Feed received' : x.kind === 'use' ? 'Feed issued' : 'Adjustment (below zero takes feed off the book)', suffix: 'kg', def: +x.kg }];
      build = (v) => (x.kind === 'adjust' && x.counted != null ? { counted: v.counted } : { kg: v.kg }); break;
    // 3 Dec 2026: a water meter reading, and the production clerk's medicine
    case 'meter': fields = [{ type: 'num', id: 'reading', label: 'Meter reading, as shown on the meter', suffix: meterUnit(D, x.house_id) === 'l' ? 'L' : 'm³', def: +x.reading }];
      build = (v) => ({ reading: v.reading }); break;
    case 'cmed': fields = x.kind === 'count' ? [{ type: 'num', id: 'counted', label: 'Counted', suffix: x.unit ?? '', def: +x.counted }]
      : [{ type: 'select', id: 'house', label: 'House', options: houseOpts(D), def: x.house_id }, { type: 'num', id: 'qty', label: 'Given', suffix: x.unit ?? '', def: +x.qty }];
      build = (v) => (x.kind === 'count' ? { counted: v.counted } : { qty: v.qty, house: v.house }); break;
    case 'med': fields = [{ type: 'num', id: 'qty', label: x.kind === 'in' ? 'Received' : x.kind === 'use' ? 'Issued' : 'Adjustment', suffix: x.unit ?? '', def: +x.qty }];
      build = (v) => ({ qty: v.qty }); break;
    case 'supply': fields = [{ type: 'num', id: 'qty', label: x.kind === 'in' ? 'Received' : 'Issued', suffix: x.unit ?? '', def: +x.qty }];
      build = (v) => ({ qty: v.qty }); break;
    case 'raw': fields = x.kind === 'count' ? [{ type: 'num', id: 'counted', label: 'Counted', suffix: 'kg', def: +x.counted }]
      : [{ type: 'num', id: 'kg', label: 'Received', suffix: 'kg', def: +x.kg }];
      build = (v) => (x.kind === 'count' ? { counted: v.counted } : { kg: v.kg }); break;
    case 'confirm': fields = [{ type: 'num', id: 'received', label: `Arrived (of ${n0(+x.issued)} issued)`, suffix: x.unit ?? '', def: +x.received }];
      build = (v) => ({ received: v.received }); break;
  }
  const removeOnly = REMOVE_ONLY.includes(r.kind);
  return {
    title: 'Correct a record',
    steps: false,
    intro: <div className="calc"><div><span>{what}</span></div>
      {report && <div><span>Reported by {report.by}: {report.what}</span></div>}
      <div><span>For {dlabel(r.d)}. The wrong record stays in the history, marked as corrected, and the right one is saved for the same day. Counts after it keep their figures, the monthly workbook follows, and the owner sees the change.</span></div>
      {removeOnly && <div><span>This record can only be removed. Then enter it again with the right figures.</span></div>}</div>,
    fields: [
      { type: 'select', id: 'mode', label: 'What to do', options: removeOnly ? [['remove', 'Remove it']] : [['fix', 'Enter the right figures'], ['remove', 'Remove it: it should not have been entered']] },
      { type: 'group', show: (v) => v.mode !== 'remove', fields },
      { type: 'text', id: 'reason', label: 'Reason', placeholder: 'e.g. typed 30 instead of 20', def: report ? report.what.slice(0, 120) : '' },
    ],
    submit: 'Save the correction',
    calc: r.kind === 'sale' ? (v) => {
      if (v.mode === 'remove') return null;
      const list = priceOf(D, { n: v.n || 0, b: 0, c: v.c || 0, j: v.j || 0 }), paid = (v.cash || 0) + (v.till || 0) + (v.paybill || 0) + (v.credit || 0);
      return <><Row l="List price for these eggs" r={kes(list)} /><Row l="Payments add up to" r={kes(paid)} />
        {paid !== list && <div><span className="muted">The sale is saved at what was paid. Change the payments if the price was the list price.</span></div>}</>;
    } : undefined,
    onSubmit: async (v) => {
      if (!String(v.reason ?? '').trim()) throw new Error('Give the reason for the correction.');
      if (r.kind === 'sale' && v.mode !== 'remove' && (v.credit || 0) > 0 && !String(v.customer ?? '').trim()) throw new Error('Credit needs the customer\'s name.');
      const remove = v.mode === 'remove' || removeOnly;
      await rpc('rpc_correct', { p_kind: r.kind, p_id: r.id, p_reason: String(v.reason).trim(), p_new: remove ? { remove: true } : build(v), p_report: report?.id ?? null });
      return remove ? 'Removed. It stays in the history, marked as corrected.'
        : r.kind === 'count' && v.diff === 'starting' ? `Saved as the starting stock for ${dlabel(r.d)}. The difference is no longer a variance.` : `Corrected for ${dlabel(r.d)}.`;
    },
  };
}

/** The farm manager answers a report with no change. */
export const noChangeForm = (id: number, what: string): FormSpec => ({
  title: 'No change needed',
  intro: <div className="calc"><div><span>{what}</span></div></div>,
  fields: [{ type: 'text', id: 'answer', label: 'Why no change is needed', placeholder: 'e.g. checked the paper book, the figure is right' }],
  submit: 'Answer',
  steps: false,
  onSubmit: async (v) => { await rpc('rpc_mistake_close', { p_id: id, p_answer: String(v.answer ?? '').trim() }); return 'Answered.'; },
});

/* ---------------- me ---------------- */
/* ---------------- owner & manager setup ---------------- */
/* ---------------- houses and flocks (owner, farm manager, production clerk) ---------------- */
const BREEDS = ['Hy-Line Brown', 'ISA Brown', 'Lohmann Brown', 'Bovans Brown', 'Kenbro', 'Kuroiler', 'Improved Kienyeji'];
const flock = (action: string, p: Record<string, unknown>) => rpc<Record<string, any>>('rpc_flock', { p_action: action, p });
const breedFields = (def?: string | null): Field[] => {
  const known = !def || BREEDS.includes(def);
  return [
    { type: 'select', id: 'breed', label: 'Breed', options: [...BREEDS.map((b): [string, string] => [b, b]), ['', 'Not known'], [NEW, 'Other breed']], def: known ? def ?? BREEDS[0] : NEW },
    { type: 'group', show: (v) => v.breed === NEW, fields: [{ type: 'text', id: 'breed_other', label: 'Breed name', def: known ? '' : def ?? '', placeholder: 'e.g. Dekalb Brown' }] },
  ];
};
const breedOf = (v: V) => (v.breed === NEW ? String(v.breed_other ?? '').trim() : String(v.breed ?? '')) || null;

/** A new, empty house for an expansion. Its first flock is placed with New flock. */
export const houseNewForm = (D: Dashboard): FormSpec => ({
  title: 'Add a house',
  intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>For a new or newly built house. Once it is added, place its flock with New flock.</p>,
  fields: [{ type: 'pair', fields: [{ type: 'text', id: 'id', label: 'Short code', placeholder: `e.g. ${String.fromCharCode(65 + D.houses.length)}` },
    { type: 'text', id: 'name', label: 'Name', placeholder: `e.g. House ${String.fromCharCode(65 + D.houses.length)}` }] }],
  onSubmit: async (v) => {
    const r = await flock('house_new', { id: String(v.id ?? '').trim(), name: String(v.name ?? '').trim() });
    return `${r.name} added. Place its flock with New flock.`;
  },
});

/** A flock placed in a house. Any flock already there leaves on that date. */
export function flockForm(D: Dashboard, houseId?: string): FormSpec {
  const cur = (id: unknown) => (D.flocks ?? []).find((f) => f.house_id === id && !f.ended_on);
  return {
    title: 'New flock',
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Hens placed in a house. If a flock is already in it, that flock leaves on this date and keeps its records.</p>,
    fields: [
      { type: 'select', id: 'house', label: 'House', options: D.houses.map((h): [string, string] => [h.id, `${h.name}${h.birds_at_start > 0 ? ` (${n0(h.birds_at_start)} hens now)` : ' (empty)'}`]), def: houseId ?? D.houses.find((h) => !h.birds_at_start)?.id },
      ...breedFields(),
      { type: 'pair', fields: [{ type: 'num', id: 'hens', label: 'Hens placed', suffix: 'hens' }, { type: 'num', id: 'age', label: 'Age when placed', suffix: 'weeks', def: 18 }] },
      { type: 'pair', fields: [{ type: 'date', id: 'date', label: 'Date placed', def: D.today, min: addDays(D.today, -62), max: D.today }, { type: 'num', id: 'exp', label: 'Expected lay rate', suffix: '%', def: 85 }] },
      { type: 'text', id: 'note', label: 'Supplier or note (optional)', placeholder: 'e.g. Kenchic, delivery 2210' },
    ],
    calc: (v) => { const f = cur(v.house); return f ? <Bad l="The flock now in the house" r={`${n0(f.hens)} hens placed ${dlabel(f.placed_on)} leave on ${dlabel(String(v.date || D.today))}`} />
      : <Ok>The house is empty</Ok>; },
    onSubmit: async (v) => {
      if (!(v.hens > 0)) throw new Error('Enter the hens placed.');
      if (!(v.exp > 0 && v.exp <= 100)) throw new Error('Enter the expected lay rate as a percentage.');
      const r = await flock('place', { house: v.house, breed: breedOf(v), hens: v.hens, age_weeks: v.age || 0, expected_lay: v.exp, placed_on: v.date || D.today, note: String(v.note ?? '').trim() || null });
      return `${n0(r.hens)} hens placed in ${r.house}.${r.ended ? ' The earlier flock is closed with its records.' : ''}`;
    },
  };
}

/** Correct the breed, age or expected lay rate of the flock in a house now. */
export function flockEditForm(D: Dashboard, houseId: string): FormSpec {
  const h = D.houses.find((x) => x.id === houseId)!, f = (D.flocks ?? []).find((x) => x.house_id === houseId && !x.ended_on);
  return {
    title: `${h.name}: the flock`,
    fields: [
      ...breedFields(f?.breed ?? h.breed),
      { type: 'pair', fields: [{ type: 'num', id: 'age', label: 'Age when placed', suffix: 'weeks', def: f?.age_weeks ?? h.age_weeks_at_start },
        { type: 'num', id: 'exp', label: 'Expected lay rate', suffix: '%', def: Math.round((f?.expected_lay ?? h.expected_lay) * 100) }] },
      { type: 'note', text: <p className="muted" style={{ margin: 0, fontSize: 13 }}>The hen count comes from the hens placed less the deaths recorded. A new batch of hens is a New flock.</p> },
    ],
    onSubmit: async (v) => {
      if (!f) throw new Error(`${h.name} has no flock on record. Place one with New flock.`);
      await flock('edit', { flock: f.id, breed: breedOf(v), age_weeks: v.age, expected_lay: v.exp });
      return 'Saved.';
    },
  };
}

/** The house is emptied: hens sold, moved or culled. */
export const flockEndForm = (D: Dashboard, houseId: string): FormSpec => {
  const h = D.houses.find((x) => x.id === houseId)!;
  return {
    title: `Empty ${h.name}`,
    intro: <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Records that the flock left the house. Its records stay; the house counts no hens until a new flock is placed.</p>,
    fields: [
      { type: 'date', id: 'date', label: 'Date the house was emptied', def: D.today, max: D.today },
      { type: 'select', id: 'why', label: 'Why', options: [['Sold as spent hens', 'Sold as spent hens'], ['Moved to another house', 'Moved to another house'], ['Culled', 'Culled'], [NEW, 'Other']] },
      { type: 'group', show: (v) => v.why === NEW, fields: [{ type: 'text', id: 'other', label: 'Say what happened' }] },
    ],
    onSubmit: async (v) => {
      await flock('end', { house: h.id, ended_on: v.date || D.today, note: v.why === NEW ? String(v.other ?? '').trim() : v.why });
      return `${h.name} recorded as empty.`;
    },
  };
};

/** Owner and farm manager: rename a house or take it out of use. The flock is changed with the flock forms. */
export const houseForm = (_D: Dashboard, h: House): FormSpec => ({
  title: `Edit ${h.name}`,
  fields: [
    { type: 'text', id: 'name', label: 'Name', def: h.name },
    { type: 'select', id: 'active', label: 'Status', options: [['true', 'In use'], ['false', 'Not in use']], def: String(h.active) },
  ],
  onSubmit: async (v) => {
    await rpc('rpc_save_house', { p_id: h.id, p_name: v.name, p_birds: h.birds_at_start, p_start: h.start_date, p_age: h.age_weeks_at_start, p_expected: h.expected_lay, p_active: v.active === 'true' });
    return 'House saved.';
  },
});

export const medicineForm = (D: Dashboard, m?: Medicine): FormSpec => ({
  title: m ? `Edit ${m.name}` : 'Add a medicine or vaccine',
  intro: m ? <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>Changes apply to past records too. Set it to "Not in use" to take it off the lists; its history is kept.</p> : undefined,
  fields: [
    { type: 'text', id: 'name', label: 'Name', def: m?.name ?? '' },
    ...categoryFields(D, m?.category),
    { type: 'pair', fields: [{ type: 'text', id: 'unit', label: 'Counted in', def: m?.unit ?? '', placeholder: 'doses, g, ml, sachets' }, { type: 'num', id: 'reorder', label: 'Reorder at', def: m?.reorder ?? '' }] },
    { type: 'select', id: 'active', label: 'Status', options: [['true', 'In use'], ['false', 'Not in use (hidden from lists)']], def: String(m?.active ?? true) },
  ],
  onSubmit: async (v) => {
    await rpc('rpc_medicine_save', { p_id: m?.id ?? null, p_name: v.name, p_category: chosenCategory(v), p_unit: v.unit, p_reorder: v.reorder, p_active: v.active === 'true' });
    return m ? 'Saved.' : `${v.name} added. Record its first delivery with "Record use or delivery".`;
  },
});

export const scheduleForm = (D: Dashboard, e?: ScheduleItem): FormSpec => ({
  title: e ? 'Edit task' : 'Add vaccination or treatment',
  fields: [
    { type: 'text', id: 'task', label: 'Task', def: e?.task ?? '', placeholder: 'e.g. Newcastle booster in drinking water' },
    { type: 'pair', fields: [{ type: 'date', id: 'due', label: 'Due', def: e?.due ?? D.today }, { type: 'select', id: 'house', label: 'House', options: [['All houses', 'All houses'], ...D.houses.map((h): [string, string] => [h.name, h.name])], def: e?.house ?? 'All houses' }] },
  ],
  onSubmit: async (v) => { await rpc('rpc_save_schedule', { p_id: e?.id ?? null, p_due: v.due, p_house: v.house, p_task: v.task }); return 'Schedule saved.'; },
});

const ROLE_OPTS: [string, string][] = [['pos', 'Sales point attendant / van driver'], ['clerk', 'Production clerk'], ['store', 'Inventory clerk'], ['manager', 'Farm manager'], ['owner', 'Owner']];
export const staffForm = (D: Dashboard, s?: StaffLite): FormSpec => ({
  steps: false,
  title: s ? `Edit ${s.display_name}` : 'Add staff member',
  intro: !s ? <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>They sign in with this username and the temporary password <b>0000</b>. It works once, for 72 hours, and they must choose their own password straight away. Owners and farm managers also set up two-step sign-in.</p> : undefined,
  fields: [
    { type: 'text', id: 'name', label: 'Name', def: s?.display_name ?? '' },
    { type: 'text', id: 'username', label: 'Username (lowercase, no spaces)', def: s?.username ?? '', placeholder: 'e.g. jane.w' },
    { type: 'select', id: 'role', label: 'Role', options: D.me.role === 'owner' ? ROLE_OPTS : ROLE_OPTS.filter(([r]) => r !== 'owner'), def: s?.role ?? 'pos' },
    { type: 'select', id: 'loc', label: 'Location', options: D.locations.map((l): [string, string] => [l.id, l.name]), def: s?.location_id ?? 'FARM' },
    ...(s ? [{ type: 'select', id: 'active', label: 'Access', options: [['true', 'Active'], ['false', 'Disabled']], def: String(s.active) } as Field] : []),
  ],
  onSubmit: async (v) => {
    const username = String(v.username ?? '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) throw new Error('Username: 3 to 32 lowercase letters, numbers, dots or dashes.');
    if (s) await staffAdmin({ action: 'update', staff_id: s.id, username, display_name: v.name, role: v.role, location_id: v.role === 'owner' ? null : v.loc, active: v.active === 'true' });
    else await staffAdmin({ action: 'create', username, display_name: v.name, role: v.role, location_id: v.role === 'owner' ? null : v.loc });
    return s ? (v.active === 'false' && s.active ? `${v.name} is disabled and signed out.` : 'Staff member updated.') : `${v.name} added. Username ${username}, temporary password 0000 (valid 72 hours).`;
  },
});

export function openingForm(D: Dashboard): FormSpec {
  const fields: Field[] = [{ type: 'note', text: <div><span>Count everything on go-live morning and enter the real figures. Each entry replaces what the system shows now.</span></div> }];
  for (const l of D.locations) { const st = stockNow(D, l.id); fields.push({ type: 'note', text: <div className="dest"><b>{l.name}</b></div> },
    ...gradeFields(`${l.id}_`, { def: { n: Math.max(0, st.n), b: Math.max(0, st.b), c: Math.max(0, st.c), j: Math.max(0, st.j) } })); }
  for (const a of D.accounts) fields.push({ type: 'num', id: `m_${a.id}`, label: a.name, suffix: 'KES', def: balance(D, a.id) });
  fields.push({ type: 'pair', fields: [{ type: 'num', id: 'feed', label: 'Feed in store', suffix: 'bags', step: 0.5, def: Math.round(Math.max(0, D.feed_stock) / D.settings.bag_kg * 10) / 10 }, { type: 'num', id: 'tank', label: 'Water in tank', suffix: 'L', def: D.tank?.litres ?? '' }] });
  for (const m of D.medicines.filter((x) => x.active)) fields.push({ type: 'num', id: `med_${m.id}`, label: `${m.name}`, suffix: m.unit, def: m.stock });
  return {
    steps: false,
    title: 'Opening balances', fields, submit: 'Save opening balances',
    onSubmit: async (v) => {
      const stock: Record<string, Q> = {}, money: Record<string, number> = {}, medicines: Record<string, number> = {};
      for (const l of D.locations) stock[l.id] = gradesOf(v, `${l.id}_`);
      for (const a of D.accounts) money[a.id] = v[`m_${a.id}`];
      for (const m of D.medicines.filter((x) => x.active)) medicines[String(m.id)] = v[`med_${m.id}`];
      const p: Record<string, unknown> = { stock, money, medicines, feed_kg: v.feed * D.settings.bag_kg };
      if (v.tank > 0) p.tank_l = v.tank;
      await rpc('rpc_opening_balances', { p });
      return 'Opening balances saved. Dashboards now start from these figures.';
    },
  };
}
