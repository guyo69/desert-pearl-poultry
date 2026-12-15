import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Dashboard, Role } from '../lib/types';
import { enablePush, pushStatus } from '../lib/push';
import {
  BRANDS, NUDGE_KEY, askAfterSave, batterySteps, brandOf, dismissed, isIos, isOpera, nudgeKind, readNudge, unblockSteps,
  type Brand, type NudgeKind, type PushState,
} from '../lib/nudge';
import { Icon } from '../ui/icons';
import { useUI } from '../ui/ui';
import { Seg } from '../ui/widgets';

// Reminders nudge, Duolingo style (15 Dec 2026, v1.3.0): see src/lib/nudge.ts.

const standalone = () => {
  try { return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true; } catch { return false; }
};
const ios = () => isIos(navigator.userAgent, navigator.maxTouchPoints > 1);
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
};
const nudge = () => readNudge(store.get);
const notNow = () => store.set(NUDGE_KEY, JSON.stringify(dismissed(nudge(), Date.now())));
const granted = () => { try { return Notification.permission === 'granted'; } catch { return false; } };

/** What reminders this person gets, in the same words as My account. */
export function reminderWhat(role: Role) {
  if (role === 'owner' || role === 'manager') return "The day's summary at 9 pm, even when the app is closed.";
  if (role === 'store') return 'Only when something is still to enter, such as low stock in the morning.';
  return 'Only when something for today is still to enter, at 7 pm.';
}
/** A second line that changes each time the card comes back, so it does not read the same every week. */
const WHY = [
  'Most days you get none.',
  'It helps you finish the week with every working day complete.',
  'You can turn it off at any time in My account.',
];
const why = (role: Role, n: number) => role === 'owner' || role === 'manager' ? 'You can turn it off at any time in My account.' : WHY[n % WHY.length];

/** Turns reminders on from a tap (the browser only shows its question after a tap). */
async function turnOn(): Promise<'on' | 'denied'> {
  const s = await pushStatus();
  if (s === 'denied') return 'denied';
  if (s !== 'on') await enablePush();
  return 'on';
}

/**
 * On Home for every role while this phone gets no reminders. Not now hides it
 * for 2, 7, 14, 30 and 30 days; after the sixth time it stays away and
 * reminders are turned on from My account.
 */
export function RemindersNudge({ D }: { D: Dashboard }) {
  const ui = useUI();
  const [kind, setKind] = useState<NudgeKind | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    pushStatus().then(async (s) => {
      // allowed before but no longer subscribed (new phone, cleared data): subscribe again without asking
      if (s === 'off' && granted()) { try { await enablePush(); return; } catch { /* show the card instead */ } }
      if (live) setKind(nudgeKind(s, Date.now(), nudge(), ios(), standalone()));
    }).catch(() => {});
    return () => { live = false; };
  }, [D]);
  if (!kind) return null;

  const later = () => { notNow(); setKind(null); };
  const tap = async () => {
    setBusy(true);
    try {
      if (await turnOn() === 'denied') { ui.toast('Still blocked on this phone. Follow the steps above, then tap Check again.', false); return; }
      setKind(null); ui.toast('Reminders are on for this phone.');
    } catch (e) { ui.toast((e as Error).message, false); }
    finally { setBusy(false); }
  };
  const setup = () => ui.openPanel('Set up this phone', <SetupPhone role={D.me.role} />);

  const title = kind === 'off' ? 'Get reminders on this phone' : kind === 'blocked' ? 'Reminders are blocked on this phone' : 'Add the app to your Home Screen for reminders';
  const body = kind === 'off' ? <>{reminderWhat(D.me.role)} {why(D.me.role, nudge().n)}</>
    : kind === 'blocked' ? <>{unblockSteps(ios(), standalone())} Then come back and tap Check again.</>
    : <>On iPhone, reminders only work from the Home Screen. In Safari, tap Share, then Add to Home Screen, and open the app from there.</>;
  return <section className="remind" aria-label="Reminders">
    <span className="remind-ic" aria-hidden="true"><Icon name="bell" /></span>
    <div className="mid"><b>{title}</b><small>{body}</small>
      <button className="lnk setup-lnk" onClick={setup}>How to set up this phone</button></div>
    <div className="remind-btns">
      {kind !== 'install' && <button className="btn sm alt" disabled={busy} onClick={tap}>{busy ? 'Turning on…' : kind === 'off' ? 'Turn on reminders' : 'Check again'}</button>}
      <button className="lnk quiet" onClick={later}>Not now</button></div>
  </section>;
}

/** Whether to ask right after a save: only when one tap can turn reminders on and the back-off allows it. */
export async function shouldAskAfterSave(): Promise<boolean> {
  try {
    const s: PushState = await pushStatus();
    if (s === 'off' && granted()) return false;   // Home subscribes again quietly
    return askAfterSave(s, Date.now(), nudge());
  } catch { return false; }
}

/**
 * On the Saved screen: the moment the person has just done the job the
 * reminder is for. Leaving without an answer counts as Not now.
 */
export function ReminderAsk({ role }: { role: Role }) {
  const ui = useUI();
  const [st, setSt] = useState<'ask' | 'busy' | 'on' | 'no'>('ask');
  const answered = useRef(false);
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    // checked a moment later, so a remount (React's development check) does not count as leaving
    return () => { live.current = false; setTimeout(() => { if (!live.current && !answered.current) notNow(); }, 0); };
  }, []);
  const tap = async () => {
    answered.current = true; setSt('busy');
    try { setSt(await turnOn() === 'on' ? 'on' : 'no'); }
    catch (e) { setSt('no'); ui.toast((e as Error).message, false); }
  };
  const later = () => { answered.current = true; notNow(); setSt('no'); };
  if (st === 'no') return null;
  if (st === 'on') return <div className="ask-rem on" role="status">
    <span className="remind-ic" aria-hidden="true"><Icon name="check" /></span>
    <div className="mid"><b>Reminders are on for this phone</b><small>Some phones stop reminders to save battery. Setting up this phone takes two minutes.</small>
      <button type="button" className="lnk setup-lnk" onClick={() => ui.openPanel('Set up this phone', <SetupPhone role={role} />)}>How to set up this phone</button></div>
  </div>;
  return <div className="ask-rem" role="group" aria-label="Reminders">
    <span className="remind-ic" aria-hidden="true"><Icon name="bell" /></span>
    <div className="mid"><b>Want a reminder when something is still open?</b><small>{reminderWhat(role)}</small>
      <div className="ask-btns"><button type="button" className="btn sm alt" disabled={st === 'busy'} onClick={tap}>{st === 'busy' ? 'Turning on…' : 'Turn on reminders'}</button>
        <button type="button" className="lnk quiet" onClick={later}>Not now</button></div></div>
  </div>;
}

type Check = 'done' | 'todo' | 'skip';
function Step({ n, check, title, children }: { n: number; check: Check; title: string; children?: ReactNode }) {
  return <li className={`setup-step ${check}`}>
    <span className="setup-n" aria-hidden="true">{check === 'done' ? <Icon name="check" /> : n}</span>
    <div className="mid"><b>{title}</b>{children}</div>
  </li>;
}

/**
 * Set up this phone: the four checks the reminders research found matter most
 * on the phones staff use (install from Chrome, allow, battery, a test).
 */
export function SetupPhone({ role }: { role: Role }) {
  const ui = useUI();
  const [push, setPush] = useState<PushState | null>(null);
  const [brand, setBrand] = useState<Brand | null>(null);
  const [battery, setBattery] = useState(() => store.get('dpv-setup-battery') === '1');
  const [busy, setBusy] = useState(false);
  const iPhone = ios(), home = standalone(), opera = isOpera(navigator.userAgent);
  useEffect(() => { pushStatus().then(setPush).catch(() => setPush('unsupported')); }, []);
  useEffect(() => {
    // Chrome hides the phone model from the address bar's user agent; it gives it when asked
    const ua = (navigator as Navigator & { userAgentData?: { getHighEntropyValues(h: string[]): Promise<{ model?: string }> } }).userAgentData;
    ua?.getHighEntropyValues(['model']).then((v) => { const b = brandOf(v.model ?? ''); if (b) setBrand(b); }).catch(() => {});
  }, []);
  const allow = async () => {
    setBusy(true);
    try { const r = await turnOn(); setPush(await pushStatus()); if (r === 'on') ui.toast('Reminders are on for this phone.'); }
    catch (e) { ui.toast((e as Error).message, false); setPush(await pushStatus().catch(() => 'unsupported' as const)); }
    finally { setBusy(false); }
  };
  const doneBattery = () => { const v = !battery; setBattery(v); store.set('dpv-setup-battery', v ? '1' : '0'); };
  const test = async () => {
    try {
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification('Test reminder', { body: 'If you can see this, reminders show on this phone.', icon: '/icon-192.png', badge: '/badge-72.png', tag: 'dpv-test' });
      ui.toast('A test reminder was sent to this phone. If it did not show, check that notifications for Chrome are allowed in Settings.');
    } catch { ui.toast('This phone did not show the test. Check step 2.', false); }
  };

  const installCheck: Check = home ? 'done' : 'todo';
  const pushCheck: Check = push === 'on' ? 'done' : 'todo';
  return <div className="setup">
    <p className="muted">Four checks, about two minutes. Reminders work best when the app is on the Home Screen and the phone is allowed to wake it.</p>
    <ol className="setup-list">
      <Step n={1} check={installCheck} title="Open the app from the Home Screen">
        {home ? <small>Done. You opened Desert Pearl from the Home Screen.</small>
          : iPhone ? <small>In Safari, tap Share, then Add to Home Screen. Then open Desert Pearl from the new icon and come back to this page.</small>
          : <small>{opera ? 'This is Opera. Reminders need Chrome, so open this address in Chrome first. ' : ''}In Chrome, tap the three dots at the top right, then Install app (or Add to Home screen). Then open Desert Pearl from the new icon.</small>}
      </Step>
      <Step n={2} check={pushCheck} title="Allow reminders">
        {push === 'on' ? <small>Done. {reminderWhat(role).replace(/^Only/, 'You get them only')}</small>
          : push === 'denied' ? <><small>Blocked on this phone. {unblockSteps(iPhone, home)}</small><button type="button" className="btn sm alt" disabled={busy} onClick={allow}>Check again</button></>
          : push === 'unsupported' ? <small>{iPhone ? 'Do step 1 first. On iPhone, reminders only work from the Home Screen.' : 'This browser cannot show reminders. Open the app in Chrome.'}</small>
          : <><small>Tap the button, then choose Allow. If the phone asks a second time, choose Allow again.</small><button type="button" className="btn sm alt" disabled={busy || push === null} onClick={allow}>{busy ? 'Turning on…' : 'Turn on reminders'}</button></>}
      </Step>
      {!iPhone && <Step n={3} check={battery ? 'done' : 'todo'} title="Stop the phone from blocking reminders">
        <small>Many phones stop apps in the background to save battery, and reminders stop with them. Choose the phone, then follow the steps. The names can differ a little.</small>
        <Seg value={brand ?? ('' as Brand)} options={BRANDS} onChange={(b) => setBrand(b as Brand)} />
        {brand && <ol className="setup-sub">{batterySteps(brand).map((t) => <li key={t}>{t}</li>)}</ol>}
        <button type="button" className="btn sm alt" aria-pressed={battery} onClick={doneBattery}>{battery ? <><Icon name="check" />Done</> : 'I have done this'}</button>
      </Step>}
      <Step n={iPhone ? 3 : 4} check="skip" title="Show a test reminder">
        <small>You should see it at the top of the screen, like any other notification.</small>
        <button type="button" className="btn sm alt" disabled={push !== 'on'} onClick={test}>Show a test reminder</button>
      </Step>
    </ol>
    <p className="muted small">You can turn reminders on or off at any time in My account.</p>
  </div>;
}
