// The day's steps for each role, and the days that still have gaps.
// Steps are worked out from the dashboard; gaps come from the server's completeness check.
import { type ReactNode, useEffect, useState } from 'react';
import { type Gap, type MyWeek, type Ranking, loadGaps, loadMyWeek, loadRanking } from '../lib/api';
import { rankNote, rate, weekCount, weekNote, whoIs } from '../lib/days';
import { dlabel, dshort, eggs, kes } from '../lib/format';
import { balance, canEnter, closedToday, feedHouse, feedUsed, isVan, locName, mix, produced, salesOn, stockNow, tankInfo, tot, waterOn } from '../lib/metrics';
import type { Dashboard } from '../lib/types';
import {
  feedEatenForm, millForm, storeFeedInForm, storeFeedIssueForm, collectForm, confirmIssueForm, countForm, dispatchForm, feedCountForm, houseDayForm, moveForm, mortForm, receiveForm, saleForm, shopDayForm, tankForm, waterMeterForm,
} from '../forms/forms';
import { Icon } from '../ui/icons';
import { useUI } from '../ui/ui';
import { Card, Empty, av } from '../ui/widgets';
import { enablePush, pushStatus } from '../lib/push';
import type { Work } from '../ui/work';

/** The hour of the day in Nairobi, whatever the phone's time zone. */
const nairobiHour = (now = new Date()) => Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Africa/Nairobi' }).format(now));

interface Step { label: string; detail: string; done: boolean; optional?: boolean; go?: () => void; act?: string; work?: Work; icon?: string }

/**
 * The one thing to do now, as a big button at the top of the home screen:
 * the first step not done yet. When the day's steps are done it says so.
 */
function NextUp({ next, left, extra }: { next?: Step; left: number; extra?: Step }) {
  if (!next) return <section className="nextup done" data-tip="next">
    <span className="nu-ic" aria-hidden="true"><Icon name="check" /></span>
    <div className="nu-t"><small>Today</small><b>All done for now</b><p>{extra?.go ? `If needed: ${extra.label.toLowerCase()}.` : 'Everything due so far is recorded.'}</p></div>
    {extra?.go && <button className="btn alt" onClick={extra.go}>{extra.act ?? 'Start'}</button>}
  </section>;
  const w = next.work ?? 'check';
  return <section className={`nextup w-${w}`} data-tip="next">
    <span className="nu-ic" aria-hidden="true"><Icon name={next.icon ?? 'pulse'} /></span>
    <div className="nu-t"><small>Do this next{left > 1 ? ` · ${left - 1} more after this` : ''}</small><b>{next.label}</b><p>{next.detail}</p></div>
    {next.go && <button className="btn nu-go" onClick={next.go}>{next.act ?? 'Start'}<Icon name="back" /></button>}
  </section>;
}

function Steps({ D, title, steps, aside, lead }: { D: Dashboard; title: string; steps: Step[]; aside?: ReactNode;
  /** shown in Do this next instead of the first step, with how many steps it covers (the evening whole-day sheet) */ lead?: { step: Step; covers: number } }) {
  const left = steps.filter((s) => !s.done && !s.optional).length;
  const next = steps.find((s) => !s.done && !s.optional);
  return <><NextUp next={lead?.step ?? next} left={lead ? Math.max(1, left - lead.covers + 1) : left} extra={steps.find((s) => !s.done && s.optional && s.go)} /><RemindersOffer D={D} /><WeekDone D={D} /><Card tip="steps" title={title} aside={aside ?? <span className={`chip ${left ? 'sev-info' : 'sev-ok'}`}>{left ? `${left} to do` : 'All done'}</span>}>
    <StepList steps={steps} next={next} />
  </Card></>;
}

/**
 * The day's steps (11 Dec 2026): what is left stays in view in its usual order; steps already done fold
 * into one "Done" row at the bottom that opens on a tap (as checklists such as Google Tasks do), so the
 * card stays short as the day goes on.
 */
function StepList({ steps, next }: { steps: Step[]; next?: Step }) {
  const [open, setOpen] = useState(false);
  const row = (s: Step, i: number) => <li key={i} className={`${s.done ? 'done' : ''}${s === next ? ' next' : ''}`}>
    <span className="tick" aria-hidden>{s.done ? <Icon name="check" /> : i + 1}</span>
    <div className="mid"><b>{s.label}{s.optional && !s.done ? <em> · if any</em> : null}</b><small>{s.detail}</small></div>
    {/* one filled button a screen (13 Dec 2026): the "Do this next" card above holds it, so every step here is the soft kind */}
    {s.go && <button className="btn sm alt" onClick={s.go} data-tip={`step:${s.label}`}>{s.act ?? (s.done ? 'Add more' : 'Start')}</button>}
  </li>;
  const done = steps.map((s, i) => [s, i] as const).filter(([s]) => s.done);
  // with two or fewer done, folding saves little: show the list as it is
  if (done.length < 3) return <ol className="steps">{steps.map(row)}</ol>;
  return <>
    <ol className="steps">{steps.map((s, i) => s.done ? null : row(s, i))}</ol>
    <button type="button" className="steps-done" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
      <span className="tick" aria-hidden><Icon name="check" /></span>
      <span>Done today ({done.length})</span>
      <Icon name="chev" className="sd-chev" /></button>
    {open && <ol className="steps steps-folded">{done.map(([s, i]) => row(s, i))}</ol>}
  </>;
}

const has = (D: Dashboard, loc: string, day: string, kind: string) => D.stock_daily.some((r) => r.location_id === loc && r.d === day && r.kind === kind);

/**
 * Production clerk: the order the farm day is usually done in. Since 24 Nov
 * 2026 the production clerk also runs the farm counter (sales,
 * closing count at FARM) and records the feed each house ate.
 */
export function ClerkSteps({ D }: { D: Dashboard }) {
  const ui = useUI(), t = D.today;
  const tank = tankInfo(D), feed = feedUsed(D, [t]);
  const live = D.houses.filter((h) => h.active && h.birds_at_start > 0);
  const noWater = D.houses.filter((h) => !waterOn(D, [t], h.id) && !(D.meters ?? []).some((m) => m.house_id === h.id && m.d === t)), noEggs = D.houses.filter((h) => !produced(D, [t], h.id));
  const eatenOn = !!D.settings.feed_eaten_from && D.feed_houses !== undefined, noEaten = live.filter((h) => !feedHouse(D, t, h.id).eaten);
  const sent = has(D, 'FARM', t, 'out');
  const pendFeed = (D.store_pending ?? []).filter((x) => x.kind === 'feed');
  const farm = D.locations.find((l) => l.id === 'FARM');
  const closed = D.counts_today.some((c) => c.location_id === 'FARM' && c.kind === 'close');
  // one check a day (6 Dec 2026): the counter opens with yesterday's closing count, so nothing to count in the morning
  const s = salesOn(D, [t], 'FARM'), resting = !!farm && closedToday(D, farm) && !s.cnt;
  const counterEnd: Step[] = farm ? [
    { label: 'Sales at the counter', detail: s.cnt ? `${s.cnt} sale${s.cnt === 1 ? '' : 's'} · ${eggs(s.pcs)}` : 'Record each sale as it happens', done: s.cnt > 0, optional: true,
      go: () => ui.openForm(saleForm(D, 'FARM')), act: s.cnt ? 'New sale' : 'Record', work: 'sell', icon: 'receipt' },
    { label: 'Close the farm counter', detail: closed ? 'Closed: stock and cash counted' : 'Count the eggs left and the cash in the drawer', done: closed, optional: resting,
      go: () => ui.openForm(countForm(D, 'FARM')), act: 'Close', work: 'check', icon: 'count' },
  ] : [];
  const steps: Step[] = [
    { label: 'Read the water tank', detail: tank && D.tank?.d === t ? `Read today: ${Math.round(tank.level * 100)}%` : 'First thing: how full is the tank?', done: D.tank?.d === t, go: () => ui.openForm(tankForm(D)), act: 'Read', work: 'check', icon: 'tank' },
    { label: 'Feed from the store', detail: pendFeed.length ? `${pendFeed.length} issue${pendFeed.length === 1 ? '' : 's'} to confirm: check what arrived` : feed > 0 ? `${(feed / D.settings.bag_kg).toFixed(1)} bags issued today, all confirmed` : 'The inventory clerk issues feed to you; confirm what arrives',
      done: feed > 0 && !pendFeed.length, go: pendFeed[0] ? () => ui.openForm(confirmIssueForm(D, pendFeed[0])) : undefined, act: 'Confirm', work: 'in', icon: 'sack' },
    { label: 'Read the water meters', detail: noWater.length ? `Still to read: ${noWater.map((h) => h.name).join(', ')}` : 'Every house read', done: !noWater.length, go: () => ui.openForm(waterMeterForm(D, noWater[0]?.id)), act: 'Read', work: 'check', icon: 'drop' },
    { label: 'Collect and grade the eggs', detail: noEggs.length ? `Still to collect: ${noEggs.map((h) => h.name).join(', ')}. Normal, jumbo, cracked, damaged.` : `${eggs(produced(D, [t]))} collected today`, done: !noEggs.length, go: () => ui.openForm(collectForm(D)), work: 'make', icon: 'egg' },
    ...(eatenOn ? [{ label: 'Feed eaten', detail: noEaten.length ? `Still to record: ${noEaten.map((h) => h.name).join(', ')}` : `${Math.round(feedHouse(D, t).eaten)} kg eaten today, every house recorded`,
      done: !noEaten.length, go: () => ui.openForm(feedEatenForm(D)), act: 'Record', work: 'check' as Work, icon: 'scoop' }] : []),
    { label: 'Deaths', detail: 'Record any birds that died, by house', done: D.farm_daily.some((r) => r.d === t && r.deaths > 0), optional: true, go: () => ui.openForm(mortForm(D)), act: 'Record', work: 'loss', icon: 'bird' },
    { label: 'Send eggs to the outlets', detail: sent ? 'Sent today. Each place confirms on arrival.' : 'Enter the eggs for each place, all in one entry', done: sent, go: () => ui.openForm(dispatchForm(D, 'FARM')), act: 'Send', work: 'out', icon: 'truck' },
    ...counterEnd,
  ];
  // in the evening, when most farm entries happen in one sitting (17:00 to 19:00 Nairobi), the whole-day sheet comes first
  // while two or more houses still have no eggs: every house's eggs and deaths on one page instead of one house at a time
  // (14 Dec 2026). Water stays with the meters (the sheet's litres would count a metered house twice).
  const lead = nairobiHour() >= 17 && noEggs.length >= 2 ? { covers: 1, step: { label: 'Whole day in one sheet', detail: `Eggs and deaths for ${noEggs.length === D.houses.length ? 'every house' : noEggs.map((h) => h.name).join(' and ')} on one page`,
    done: false, go: () => ui.openForm(houseDayForm(D)), act: 'Open the sheet', work: 'make' as Work, icon: 'list' } } : undefined;
  return <Steps D={D} title="Today on the farm" steps={steps} lead={lead} aside={<button className="lnk" onClick={() => ui.openForm(houseDayForm(D))}>Whole day in one sheet</button>} />;
}

/** Inventory clerk: feed to the houses first, then deliveries and milling as they happen. */
export function StoreSteps({ D }: { D: Dashboard }) {
  const ui = useUI(), t = D.today, feed = feedUsed(D, [t]);
  const low = [...D.medicines.filter((m) => m.active && m.stock <= m.reorder), ...(D.supplies ?? []).filter((x) => x.active && x.stock <= x.reorder)];
  const milled = (D.mill_daily ?? []).some((x) => x.d === t);
  const steps: Step[] = [
    { label: 'Feed for the production clerk', detail: feed > 0 ? `${(feed / D.settings.bag_kg).toFixed(1)} bags issued today` : 'Issue the day\'s feed to the production clerk, who feeds the houses and confirms it.',
      done: feed > 0, go: () => ui.openForm(storeFeedIssueForm(D)), act: 'Issue', work: 'out', icon: 'sack' },
    { label: 'Deliveries', detail: 'Count the bags or items as each delivery arrives', done: false, optional: true, go: () => ui.openForm(storeFeedInForm(D)), act: 'Feed received', work: 'in', icon: 'inbox' },
    ...((D.raw ?? []).length ? [{ label: 'Milling', detail: milled ? 'Milled today' : 'After each mixing, enter the tonnes', done: milled, optional: true, go: () => ui.openForm(millForm(D)), act: 'Feed milled', work: 'make' as Work, icon: 'scoop' }] : []),
    { label: 'Count the feed store', detail: D.feed_count?.d === t ? 'Counted today' : 'Whenever you count: full bags of each size and loose feed', done: D.feed_count?.d === t, optional: true,
      go: () => ui.openForm(feedCountForm(D)), act: 'Count', work: 'check', icon: 'count' },
    { label: 'Running low', detail: low.length ? `Tell the farm manager: ${low.map((x) => x.name).slice(0, 3).join(', ')}${low.length > 3 ? ` and ${low.length - 3} more` : ''}` : 'Nothing below its reorder level', done: !low.length, optional: true },
  ];
  return <Steps D={D} title="Today in the store" steps={steps} />;
}

/** Shops, van and farm counter: open, receive, sell, issue / damaged, close. */
export function ShopSteps({ D, loc }: { D: Dashboard; loc: string }) {
  if (isVan(D, loc)) return <VanSteps D={D} loc={loc} />;
  return <OutletSteps D={D} loc={loc} />;
}

/**
 * The mobile van: no opening or closing count. It loads, delivers, sells on
 * the road, and ends the day empty by dropping what is left at the farm or an
 * outlet. The driver banks or sends the cash.
 */
export function VanSteps({ D, loc }: { D: Dashboard; loc: string }) {
  const ui = useUI(), t = D.today;
  const waiting = D.transit.filter((x) => x.to_loc === loc), s = salesOn(D, [t], loc);
  const onBoard = stockNow(D, loc), left = Math.max(0, tot(onBoard));
  const moved = D.stock_daily.some((r) => r.location_id === loc && r.d === t);
  const cash = balance(D, `CASH:${loc}`);
  const steps: Step[] = [
    { label: 'Eggs loaded', detail: waiting.length ? `${waiting.length} waiting: count what you load and any damaged` : has(D, loc, t, 'recv') ? 'Loaded today' : 'Nothing waiting for the van',
      done: !waiting.length, go: waiting[0] ? () => ui.openForm(receiveForm(D, waiting[0])) : undefined, act: 'Count them', work: 'in', icon: 'inbox' },
    { label: 'Deliver to the farm or outlets', detail: has(D, loc, t, 'out') ? 'Delivered today. Each place confirms on arrival.' : 'Choose where, enter the eggs, repeat for the next stop',
      done: has(D, loc, t, 'out'), optional: true, go: () => ui.openForm(dispatchForm(D, loc)), act: 'Deliver', work: 'out', icon: 'truck' },
    { label: 'Sell on the road', detail: s.cnt ? `${s.cnt} sale${s.cnt === 1 ? '' : 's'} · ${eggs(s.pcs)}` : 'Record each sale as it happens', done: s.cnt > 0, optional: true, go: () => ui.openForm(saleForm(D, loc)), act: s.cnt ? 'New sale' : 'Record', work: 'sell', icon: 'receipt' },
    { label: 'End the day empty', detail: left ? `${mix(onBoard)} still on board: drop it at the farm or an outlet` : moved ? 'Nothing left on the van' : 'Nothing on board',
      done: !left, go: left ? () => ui.openForm(dispatchForm(D, loc, { leftover: true })) : undefined, act: 'Drop off', work: 'out', icon: 'truck' },
    { label: 'Bank or send the cash', detail: cash > 0 ? `${kes(cash)} with the driver` : 'No cash with the driver',
      done: cash <= 0, optional: cash <= 0, go: () => ui.openForm(moveForm(D, loc)), act: 'Move money', work: 'spend', icon: 'swap' },
  ];
  return <Steps D={D} title="Today on the van" steps={steps} />;
}

function OutletSteps({ D, loc }: { D: Dashboard; loc: string }) {
  const ui = useUI(), t = D.today;
  const closed = D.counts_today.some((c) => c.location_id === loc && c.kind === 'close');
  const waiting = D.transit.filter((x) => x.to_loc === loc), s = salesOn(D, [t], loc);
  const l = D.locations.find((x) => x.id === loc);
  // on the regular closing day nothing is due unless they choose to trade
  const resting = !!l && closedToday(D, l) && !s.cnt;
  const steps: Step[] = [
    { label: 'Eggs arrived', detail: waiting.length ? `${waiting.length} on the way: count what arrives and any damaged` : has(D, loc, t, 'recv') ? 'Counted in today' : 'Nothing on the way', done: !waiting.length,
      go: waiting[0] ? () => ui.openForm(receiveForm(D, waiting[0])) : undefined, act: 'Count them', work: 'in', icon: 'inbox' },
    { label: 'Sales', detail: s.cnt ? `${s.cnt} sale${s.cnt === 1 ? '' : 's'} · ${eggs(s.pcs)}` : 'Record each sale as it happens', done: s.cnt > 0, go: () => ui.openForm(saleForm(D, loc)), act: s.cnt ? 'New sale' : 'Record', work: 'sell', icon: 'receipt' },
    { label: 'Send eggs', detail: has(D, loc, t, 'out') ? 'Sent to another location today' : 'To another outlet or the van', done: has(D, loc, t, 'out'), optional: true, go: () => ui.openForm(dispatchForm(D, loc)), act: 'Send', work: 'out', icon: 'truck' },
    { label: 'Close the day', detail: closed ? 'Closed: stock and cash counted. Tomorrow starts from this count' : 'Count the eggs left and the cash in the drawer', done: closed, go: () => ui.openForm(countForm(D, loc)), act: 'Close', work: 'check', icon: 'count' },
  ];
  return <Steps D={D} title={resting ? 'Closed today: regular closing day' : "Today's steps"} steps={resting ? steps.map((x) => ({ ...x, optional: true })) : steps}
    aside={<button className="lnk" onClick={() => ui.openForm(shopDayForm(D, loc))}>Daily stock sheet</button>} />;
}

const DOW = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const STATE_WORD: Record<string, string> = { done: 'complete', missed: 'something missing', today: 'today, still open', closed: 'closed, not counted', none: 'not counted', later: 'to come', before: 'not counted' };

/**
 * Field staff: Monday to Sunday under Do this next. A day is complete when
 * every step of theirs is entered (the same check as Days with gaps, so
 * closed days are left out). Refreshed with the figures; hidden offline.
 */
function WeekDone({ D }: { D: Dashboard }) {
  const ui = useUI();
  const [w, setW] = useState<MyWeek | null>(null);
  useEffect(() => { let live = true; loadMyWeek().then((x) => live && setW(x)).catch(() => live && setW(null)); return () => { live = false; }; }, [D]);
  if (!w || !Array.isArray(w.days)) return null;
  const van = isVan(D, D.me.location_id ?? '');
  return <section className="week" data-tip="week" aria-label={`This week: ${weekCount(w)}`}>
    <div className="wk-h"><b>This week</b><span className={`chip ${w.counted && w.done === w.counted ? 'sev-ok' : ''}`}>{weekCount(w)}</span></div>
    <ol className="wk-days">{w.days.map((d, i) => <li key={d.day} className={`wk-${d.state}`} title={`${d.label}: ${STATE_WORD[d.state] ?? ''}`}>
      <small>{DOW[i]}</small>
      <span className="wk-dot" aria-hidden="true">{d.state === 'done' ? <Icon name="check" /> : d.state === 'missed' ? <Icon name="x" /> : d.state === 'closed' ? '–' : null}</span>
      <small className="wk-n">{Number(d.day.slice(8))}</small>
      <span className="sr">{d.label}: {STATE_WORD[d.state]}</span>
    </li>)}</ol>
    {/* the list below already names the missed days, so the note does not repeat them */}
    {(w.streak >= 2 || !w.days.some((d) => d.state === 'missed')) && <p className="wk-note">{w.streak >= 2 && <Icon name="pulse" />}{weekNote(w, van)}</p>}
    {/* their own missed days, each with what is missing (14 Dec 2026). Only the owner and farm manager can enter an
        earlier day (the server refuses it for everyone else), so the tap says what to pass on to the farm manager. */}
    {w.days.some((d) => d.state === 'missed') && <ul className="wk-missed-list">{w.days.filter((d) => d.state === 'missed').map((d) =>
      <li key={d.day}><button type="button" onClick={() => ui.openPanel(d.label, <MissedDay what={d.missing ?? []} />)}>
        <Icon name="x" /><span><b>{d.label}</b><small>{d.missing?.length ? `Not entered: ${d.missing.join(', ')}` : 'Something is not entered'}</small></span><Icon name="chev" /></button></li>)}</ul>}
  </section>;
}

function MissedDay({ what }: { what: string[] }) {
  return <div className="stack-s">
    <p style={{ margin: 0 }}>{what.length ? <>Not entered that day: <b>{what.join(', ')}</b>.</> : 'Something for that day is not entered.'}</p>
    <p className="muted small" style={{ margin: 0 }}>Only the farm manager can enter an earlier day. Give them the figures (from your notebook or memory) and they fill it under Days with gaps. Today's entries you make yourself, as usual.</p>
  </div>;
}

/**
 * Reminders that reach staff (14 Dec 2026): only the owner had phone notifications on. After a person's
 * first save, Home offers them in one tap (the phone then asks to allow notifications). The server sends
 * a reminder only when something of theirs is still to enter: at 7 pm, just after the busiest hour for
 * entries (6 to 7 pm), and in the morning for the tank or low stock. Not now waits 14 days.
 */
const LATER = 'dpv-remind-later';
function RemindersOffer({ D }: { D: Dashboard }) {
  const ui = useUI();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let saved = false, later = 0;
    try { saved = localStorage.getItem('dpv-saved-once') === '1'; later = Number(localStorage.getItem(LATER) || 0); } catch { /* storage blocked */ }
    if (!saved || Date.now() - later < 14 * 86_400_000) return;
    let live = true;
    pushStatus().then((s) => { if (live) setShow(s === 'off'); }).catch(() => {});
    return () => { live = false; };
  }, [D]);
  if (!show) return null;
  const on = async () => {
    setBusy(true);
    try { await enablePush(); setShow(false); ui.toast('Reminders are on for this phone.'); }
    catch (e) { ui.toast((e as Error).message, false); }
    finally { setBusy(false); }
  };
  const later = () => { try { localStorage.setItem(LATER, String(Date.now())); } catch { /* ignore */ } setShow(false); };
  return <section className="remind" aria-label="Reminders">
    <span className="remind-ic" aria-hidden="true"><Icon name="bell" /></span>
    <div className="mid"><b>Get a reminder on this phone</b>
      <small>{D.me.role === 'store' ? 'Only when something is still to enter, such as low stock in the morning.' : 'Only when something for today is still to enter, at 7 pm.'}</small></div>
    <div className="remind-btns"><button className="btn sm alt" disabled={busy} onClick={on}>{busy ? 'Turning on…' : 'Turn on reminders'}</button>
      <button className="lnk quiet" onClick={later}>Not now</button></div>
  </section>;
}

/**
 * Owner and farm manager: each field person's complete days to yesterday,
 * best first, from the same check as Days with gaps. Two people at one place
 * share its days. Read only: no reminder is sent from here.
 */
export function DayRanking({ D, version }: { D: Dashboard; version?: number }) {
  const [days, setDays] = useState(7);
  const [r, setR] = useState<Ranking | null | 'err'>(null);
  useEffect(() => { setR(null); loadRanking(days).then(setR).catch(() => setR('err')); }, [days, version]);
  const people = r && r !== 'err' ? r.people ?? [] : [];
  return <Card tip="ranking" title="Days completed by each person" aside={<div className="seg" role="group" aria-label="Days">{[7, 14].map((n) => <button key={n} aria-pressed={days === n} onClick={() => setDays(n)}>{n} days</button>)}</div>}>
    {r === null ? <div className="skel" style={{ height: 180 }} />
      : r === 'err' ? <Empty icon="clock">Could not load the list. It shows again when the connection is back.</Empty>
      : !people.length ? <Empty icon="user">No field staff to show yet.</Empty>
      : <><div className="list rank">{people.map((p, i) => {
        const k = rate(p), tone = k === null ? 'none' : k >= 0.85 ? 'good' : k >= 0.5 ? 'mid' : 'low';
        return <div className={`li rk-${tone}`} key={p.id}>
          <span className="rk-n" aria-hidden="true">{k === null ? '–' : i + 1}</span>
          <div className="mid"><b>{p.name}</b><small>{whoIs(p)}</small><small className="rk-note">{rankNote(p, D.today)}</small>
            <span className="rk-days" aria-hidden="true">{p.days.map((d) => <i key={d.day} className={`wk-${d.state}`} title={`${d.day}: ${STATE_WORD[d.state] ?? ''}`} />)}</span></div>
          <div className="end">{p.counted ? <>{p.done} of {p.counted}<small>days complete</small></> : <span className="muted">No days</span>}</div>
        </div>; })}</div>
      <p className="muted" style={{ margin: '10px 0 0', fontSize: 13 }}>{r.from <= r.to ? `${dlabel(r.from)} to ${dlabel(r.to)}. ` : ''}Green is a complete day, orange a day with something missing. A day counts when everything that person enters is in. Closed days, and days the van stayed in, are left out. People at the same place share its days.</p></>}
  </Card>;
}

/** Owner and farm manager: what was not entered on the last 62 tracked days (as far back as a skipped day can be entered), newest first. Null while loading. */
export function useGaps(version?: number): Gap[] | null {
  const [gaps, setGaps] = useState<Gap[] | null>(null);
  useEffect(() => { loadGaps(62).then((g) => setGaps(g.slice().reverse())).catch(() => setGaps([])); }, [version]);
  return gaps;
}

/** "9 records on 3 days (29 Oct to 1 Nov)": the one-line summary used on the Overview. */
export function gapSummary(gaps: Gap[]) {
  const days = [...new Set(gaps.map((g) => g.day))].sort();
  const records = gaps.reduce((a, g) => a + g.missing.length, 0);
  const span = days.length > 1 ? ` (${dshort(days[0])} to ${dshort(days[days.length - 1])})` : ` (${dlabel(days[0])})`;
  return `${records} record${records === 1 ? '' : 's'} not entered on ${days.length} day${days.length === 1 ? '' : 's'}${span}`;
}

/**
 * Owner and farm manager: days in the last two weeks with something missing,
 * from the same server check that sends the morning reminders (closed days
 * and regular closing days are already left out). Each line opens the sheet
 * that fills it. Shows the newest few; the rest open on request.
 */
export function MissingDays({ D, gaps }: { D: Dashboard; gaps: Gap[] | null }) {
  const ui = useUI();
  const [all, setAll] = useState(false);
  if (!gaps?.length) return null;
  const shown = all ? gaps : gaps.slice(0, 5);
  const open = (g: Gap) => ui.openForm(g.scope === 'outlet' ? (isVan(D, g.id) ? dispatchForm(D, g.id, { leftover: true }) : shopDayForm(D, g.id, g.day))
    : g.missing.every((m) => m === 'feed eaten') ? feedEatenForm(D, g.day) : houseDayForm(D, g.day));
  return <Card tip="gaps" title="Days with gaps" aside={<span className="chip sev-amber">{gaps.length}</span>}>
    <p className="muted" style={{ margin: '0 0 8px', fontSize: 13.5 }}>{gapSummary(gaps)}.{canEnter(D) ? ' Fill a missed day from the paper book, or mark an outlet closed.' : ' The farm manager or the person on duty fills these in.'}</p>
    <div className="list">{shown.map((g) => <div className="li" key={`${g.day}-${g.scope}-${g.id}`}>
      <span className={av('var(--f-watch)')}><Icon name="clock" /></span>
      <div className="mid"><b>{dlabel(g.day)} · {g.name}</b><small>{g.missing.length ? `Not entered: ${g.missing.join(', ')}` : 'Something is not entered'}</small></div>
      {canEnter(D) && <div className="end"><button className="act" onClick={() => open(g)}>Fill in</button></div>}</div>)}</div>
    {gaps.length > 5 && <button className="lnk" style={{ marginTop: 8 }} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${gaps.length}`}</button>}
  </Card>;
}

export const shopName = locName;
