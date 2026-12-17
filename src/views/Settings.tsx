// Account (everyone), plus owner setup: staff, prices & thresholds, houses, opening balances,
// activity log and the sign-in security log.
import { useCallback, useEffect, useState } from 'react';
import { auth, authStatus, requestReload, rpc, staffAdmin, type AuthUser } from '../lib/api';
import { dlabel, dnum, timeOf } from '../lib/format';
import { nairobiDay } from '../lib/outbox';
import { disablePush, enablePush, pushStatus } from '../lib/push';
import { SetupPhone } from './Reminders';
import type { Settings as S, StaffAdminRow, StaffLite } from '../lib/types';
import { openingForm, staffForm } from '../forms/forms';
import { HousesFlocks } from './Flocks';
import { Icon } from '../ui/icons';
import { useUI } from '../ui/ui';
import { Card, Empty, Seg, SkelList, av } from '../ui/widgets';
import { PasskeyList } from './Passkeys';
import { deviceCanUnlock, onThisDevice, passkeysWork } from '../lib/passkey';
import { BackupCodes, MfaEnroll, NewPassword, RecoveryEmail } from './Auth';
import { MistakeReports, RecordList } from './common';
import { MonthBooks } from './MonthBooks';
import type { ViewProps } from './Management';

const ROLE: Record<string, string> = { owner: 'Owner', manager: 'Farm Manager', clerk: 'Production Clerk', store: 'Inventory Clerk', pos: 'Sales point' };
const when = (iso: string | null) => (iso ? `${dlabel(iso.slice(0, 10))} ${timeOf(iso)}` : '');

/** Asks for a current authenticator code, then runs an action that needs it. */
function CodePrompt({ label, action, onDone }: { label: string; action: (code: string) => Promise<void>; onDone: () => void }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return <form className="authform" onSubmit={async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await action(code); onDone(); } catch (x) { setErr((x as Error).message); setCode(''); } finally { setBusy(false); }
  }}>
    <label className="fld" htmlFor="otp2"><span>Code from your authenticator app</span><div className="inp"><input id="otp2" className="otp" inputMode="numeric" autoComplete="one-time-code"
      maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus /></div></label>
    <div className="form-err" role="alert">{err}</div>
    <button className="btn wide" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : label}</button>
  </form>;
}

export function Account({ D, signOut }: { D: ViewProps['D']; signOut: (everywhere?: boolean) => void }) {
  const ui = useUI();
  const me = D.me;
  const [push, setPush] = useState<string>('…');
  useEffect(() => { pushStatus().then(setPush).catch(() => setPush('unsupported')); }, []);
  const togglePush = async () => {
    try { if (push === 'on') { await disablePush(); ui.toast('Reminders turned off for this phone.'); } else { await enablePush(); ui.toast('Reminders are on for this phone.'); } setPush(await pushStatus()); }
    catch (e) { ui.toast((e as Error).message); }
  };
  const [rec, setRec] = useState<AuthUser['recovery']>(undefined);
  // fingerprint or face sign-in (11 Dec 2026): shown when the server offers it and this browser can do it
  const [pk, setPk] = useState<{ n: number; device: boolean } | null>(null);
  useEffect(() => {
    authStatus().then(async (s) => {
      if (me.role === 'owner' || me.role === 'manager') setRec(s.user?.recovery ?? null);
      if (s.passkeys && s.user?.passkeys !== undefined && passkeysWork()) setPk({ n: s.user.passkeys, device: await deviceCanUnlock() });
    }).catch(() => setRec(null));
  }, [me.role]);
  const pkCount = useCallback((n: number) => setPk((x) => (x ? { ...x, n } : x)), []);
  const passkeysPanel = () => ui.openPanel('Fingerprint or face sign-in', <PasskeyList staffId={me.id} canAdd={!!pk?.device} onChange={pkCount} />);
  const pkHere = onThisDevice(me.id);
  const recovery = () => ui.openPanel('Recovery email', <RecoveryEmail onDone={(m) => { ui.close(); setRec({ email: m, mail_ready: true }); ui.toast(`Recovery email confirmed: ${m}.`); }} />);
  const user = { username: me.username, display_name: me.display_name, mfa_required: me.mfa_required };
  const changePassword = () => ui.openPanel('Change password',
    <NewPassword forced={false} user={user} onDone={() => { ui.close(); ui.toast('Password changed. Other devices were signed out.'); }} />);
  const setUp2fa = () => ui.openPanel('Set up two-step sign-in', <MfaEnroll inline user={user} onDone={() => { ui.close(); ui.toast('Two-step sign-in is on.'); requestReload(); }} />);
  const newCodes = () => ui.openPanel('New backup codes', <CodePrompt label="Make new backup codes" onDone={() => {}} action={async (code) => {
    const r = await auth<{ backup_codes: string[] }>('backup_codes', { code });
    ui.openPanel('New backup codes', <BackupCodes inline codes={r.backup_codes} onDone={() => { ui.close(); requestReload(); }} />);
  }} />);
  const turnOff = () => ui.openPanel('Turn off two-step sign-in', <>
    <p className="muted small">Your account will be protected by your password only.</p>
    <CodePrompt label="Turn off" onDone={() => { ui.close(); ui.toast('Two-step sign-in is off.'); requestReload(); }} action={(code) => auth('mfa_disable', { code })} /></>);

  return <>{me.role !== 'manager' && me.role !== 'owner' && <MistakeReports D={D} version={D.version ?? 0} mine />}
  <Card title="My account" aside={<span className="muted">{me.display_name}{me.display_name === ROLE[me.role] ? '' : ` · ${ROLE[me.role]}`}</span>}>
    <div className="list">
      <div className="li"><span className={av('var(--surface-2)')}><Icon name="user" /></span><div className="mid"><b>Username</b><small>{me.username}</small></div></div>
      <div className="li"><span className={av('var(--primary)')}><Icon name="key" /></span><div className="mid"><b>Password</b>
        <small>{me.password_changed_at ? `Last changed ${when(me.password_changed_at)}` : 'Set when you first signed in.'}</small></div>
        <button className="btn sm alt" onClick={changePassword}>Change</button></div>
      {rec !== undefined && rec !== null && <div className="li"><span className={av(rec.email ? '--f-full' : '--f-low')}><Icon name="inbox" /></span><div className="mid"><b>Recovery email</b>
        <small>{rec.email ? `${rec.email} · a reset code goes here if you forget your password` : rec.mail_ready ? 'Not set. Add one so you can reset a forgotten password.' : 'Email is not switched on yet. Sage Design Lab can issue a recovery code meanwhile.'}</small></div>
        {rec.mail_ready && <button className="btn sm alt" onClick={recovery}>{rec.email ? 'Change' : 'Add'}</button>}</div>}
      {pk && <div className="li"><span className={av(pk.n ? '--f-full' : 'var(--surface-2)')}><Icon name="finger" /></span><div className="mid"><b>Fingerprint or face</b>
        <small>{pkHere ? `On for this ${pk.n > 1 ? `device and ${pk.n - 1} other${pk.n === 2 ? '' : 's'}` : 'device'}.` : pk.n ? `On for ${pk.n} other device${pk.n === 1 ? '' : 's'}.${pk.device ? ' Not this one yet.' : ''}` : pk.device ? 'Off. Sign in with the fingerprint, face or screen lock already on this phone.' : 'This device has no fingerprint, face or screen lock the app can use.'}</small></div>
        {(pk.n > 0 || pk.device) && <button className={`btn sm${!pkHere && pk.device ? '' : ' alt'}`} onClick={passkeysPanel}>{!pkHere && pk.device ? 'Turn on' : 'Manage'}</button>}</div>}
      <div className="li"><span className={av(me.mfa_enabled ? '--f-full' : '--f-low')}><Icon name="shield" /></span><div className="mid"><b>Two-step sign-in</b>
        <small>{me.mfa_enabled ? `On · ${me.backup_codes_left} backup code${me.backup_codes_left === 1 ? '' : 's'} left` : 'Off. Adds a code from your phone to every sign-in.'}{me.mfa_required ? ' · required for your role' : ''}</small></div>
        {me.mfa_enabled ? <div className="end"><button className="act" onClick={newCodes}>New codes</button>{!me.mfa_required && <button className="act quiet" onClick={turnOff}>Turn off</button>}</div>
          : <button className="btn sm" onClick={setUp2fa}>Set up</button>}</div>
      <div className="li"><span className={av('var(--info)')}><Icon name="bell" /></span><div className="mid"><b>Reminders on this phone</b>
        {/* notifications are reminders only since 3 Nov 2026: say what actually arrives, and when (14 Dec 2026) */}
        <small>{push === 'on' ? 'On for this phone.' : push === 'denied' ? 'Blocked in the browser settings.' : push === 'unsupported' ? 'Not available here. On iPhone, add the app to the Home Screen first.'
          : me.role === 'owner' || me.role === 'manager' ? 'The day\'s summary at 9 pm, even when the app is closed.' : 'Only when something for today is still to enter, at 7 pm.'}</small></div>
        <div className="end">{push !== 'unsupported' && push !== 'denied' && <button className="btn sm alt" onClick={togglePush}>{push === 'on' ? 'Turn off' : 'Turn on'}</button>}
          <button className="act" onClick={() => ui.openPanel('Set up this phone', <SetupPhone role={me.role} />)}>Set up this phone</button></div></div>
      {me.role !== 'owner' && <div className="li"><span className={av('var(--accent)')}><Icon name="list" /></span><div className="mid"><b>Forms</b>
        <small>{ui.stepped ? 'One question at a time, with a check before saving.' : 'Every question on one page.'}</small></div>
        <button className="btn sm alt" onClick={() => { ui.setStepped(!ui.stepped); ui.toast(ui.stepped ? 'Forms now show every question on one page.' : 'Forms now ask one question at a time.'); }}>{ui.stepped ? 'All on one page' : 'One at a time'}</button></div>}
      {/* the words get the full width, the two buttons go underneath (11 Dec 2026) */}
      <div className="li stack"><span className={av('var(--muted)')}><Icon name="logout" /></span><div className="mid"><b>Sign out</b><small>Sessions end by themselves after 12 hours.</small></div>
        <div className="li-btns"><button className="act" onClick={() => signOut(false)}>This device</button><button className="act" onClick={() => signOut(true)}>Everywhere</button></div></div>
    </div></Card></>;
}

/** Reminders on a person's phones (v1.4.0): from what each phone reports and whether reminders sent to it arrive. */
const REM: Record<NonNullable<StaffAdminRow['reminders']>['status'], [string, string]> = {
  on: ['Reminders on', 'sev-ok'], off: ['Reminders off', ''], blocked: ['Reminders blocked', 'sev-amber'],
  install: ['Needs Home Screen', 'sev-amber'], not_reaching: ['Reminders not arriving', 'sev-red'],
};
function ReminderChip({ r }: { r: NonNullable<StaffAdminRow['reminders']> }) {
  const [label, tone] = REM[r.status];
  const last = r.status === 'on' && r.last_received ? ` · last ${dlabel(r.last_received.slice(0, 10))}` : '';
  return <span className={`chip ${tone}`}>{label}{last}</span>;
}
function remindersLine(rows: StaffAdminRow[]) {
  const live = rows.filter((s) => s.active && s.reminders);
  const on = live.filter((s) => s.reminders!.status === 'on').length;
  const stuck = live.filter((s) => s.reminders!.status === 'not_reaching' || s.reminders!.status === 'blocked' || s.reminders!.status === 'install').length;
  return `Reminders reach ${on} of ${live.length} people.${stuck ? ` ${stuck} ${stuck === 1 ? 'needs' : 'need'} help on the phone: open Set up this phone with them.` : ''} Each person turns reminders on from the card on their Home screen.`;
}

function Staff({ D }: ViewProps) {
  const ui = useUI();
  const [rows, setRows] = useState<StaffAdminRow[] | null>(null);
  const load = useCallback(() => staffAdmin<{ staff: StaffAdminRow[] }>({ action: 'list' }).then((r) => setRows(r.staff)).catch((e) => ui.toast(e.message)), [ui]);
  useEffect(() => { load(); }, [load, D]);
  const run = (s: StaffLite, action: string, done: string, confirmText?: string) => async () => {
    if (confirmText && !window.confirm(confirmText)) return;
    try { await staffAdmin({ action, staff_id: s.id }); ui.toast(done); load(); } catch (e) { ui.toast((e as Error).message); }
  };
  const self = (s: StaffAdminRow) => s.id === D.me.id && D.me.role !== 'owner';
  const manage = (s: StaffAdminRow) => {
    if (self(s)) { ui.toast('Change your own details under My account below, or ask the owner.'); return; }
    const locked = s.locked_until && new Date(s.locked_until) > new Date();
    ui.openPanel(s.display_name, <div className="list">
      <div className="li"><div className="mid"><b>Edit name, username, role or access</b><small>Disabling an account signs it out at once.</small></div><button className="btn sm alt" onClick={() => ui.openForm(staffForm(D, s))}>Edit</button></div>
      {s.id !== D.me.id && <div className="li"><div className="mid"><b>Reset password</b><small>Temporary password 0000 for 72 hours; they choose a new one. Signs them out everywhere.</small></div>
        <button className="btn sm alt" onClick={run(s, 'reset_password', `${s.display_name} can sign in with 0000 for 72 hours and must choose a new password.`, `Reset ${s.display_name}'s password to the temporary 0000?`)}>Reset</button></div>}
      {s.id !== D.me.id && s.mfa_enabled && <div className="li"><div className="mid"><b>Reset two-step sign-in</b><small>For a lost phone. {s.mfa_required ? 'They must set it up again at their next sign-in.' : ''}</small></div>
        <button className="btn sm alt" onClick={run(s, 'reset_mfa', `Two-step sign-in removed for ${s.display_name}.`, `Remove ${s.display_name}'s two-step sign-in?`)}>Reset</button></div>}
      {locked && <div className="li"><div className="mid"><b>Unlock</b><small>Locked until {when(s.locked_until)} after failed attempts.</small></div><button className="btn sm" onClick={run(s, 'unlock', `${s.display_name} is unlocked.`)}>Unlock</button></div>}
      <div className="li"><div className="mid"><b>Sign out everywhere</b><small>Ends every session on every device{s.id === D.me.id ? ' except this one' : ''}.</small></div><button className="btn sm alt" onClick={run(s, 'sign_out', 'Signed out.')}>Sign out</button></div>
    </div>);
  };
  return <Card title="Staff" aside={<button className="lnk" onClick={() => ui.openForm(staffForm(D))}>Add staff</button>}>
    {!rows ? <SkelList n={4} /> : <div className="list">{rows.map((s) => {
      const locked = s.locked_until && new Date(s.locked_until) > new Date();
      const tempOver = s.must_change_password && s.temp_expires_at && new Date(s.temp_expires_at) < new Date();
      return <div className="li" key={s.id} style={s.active ? undefined : { opacity: 0.55 }}>
        <span className={av('var(--surface-2)')}><Icon name="user" /></span>
        <div className="mid"><b>{s.display_name}</b><small>{s.username} · {ROLE[s.role]}{s.location_id ? ` · ${D.locations.find((l) => l.id === s.location_id)?.short}` : ''}{!s.active ? ' · disabled' : ''}</small>
          <div className="chips">
            {locked && <span className="chip sev-red">Locked</span>}
            {s.must_change_password && <span className={`chip ${tempOver ? 'sev-red' : 'sev-amber'}`}>{tempOver ? 'Temporary password expired' : 'Temporary password'}</span>}
            {s.reminders && s.active && <ReminderChip r={s.reminders} />}
            {s.mfa_enabled ? <span className="chip sev-ok">Two-step on</span> : <span className={`chip ${s.mfa_required ? 'sev-red' : ''}`}>{s.mfa_required ? 'Two-step not set up' : 'Two-step off'}</span>}
          </div></div>
        <div className="end"><button className="act" onClick={() => manage(s)}>Manage</button></div></div>; })}</div>}
    <p className="muted small" style={{ marginTop: 10 }}>Five failed sign-ins lock an account for 15 minutes, longer each time it happens again. Two-step sign-in is optional, but recommended for the owner and farm manager.</p>
    {rows?.some((s) => s.reminders) && <p className="muted small" style={{ marginTop: 6 }}>{remindersLine(rows)}</p>}</Card>;
}

const FIELDS: [keyof S, string, string][] = [
  ['tray_n', 'Normal eggs, per tray of 30', 'KES'], ['pc_n', 'Normal eggs, loose', 'KES each'],
  ['tray_c', 'Cracked eggs, per tray', 'KES'], ['pc_c', 'Cracked eggs, loose', 'KES each'], ['pc_j', 'Jumbo / double yolk', 'KES each'],
  ['feed_buffer_bags', 'Feed buffer (weekly need)', 'bags'], ['bag_kg', 'Feed bag size', 'kg'], ['bag_price', 'Feed price per bag', 'KES'],
  ['tank_capacity_l', 'Water tank size', 'L'], ['water_drop_pct', 'Water drop alert', '%'], ['water_ratio_min', 'Water per kg feed, lowest normal', 'L'], ['water_ratio_max', 'Water per kg feed, highest normal', 'L'],
  ['unbanked_max', 'Unbanked cash limit', 'KES'], ['cash_tol', 'Alert when cash is short or over by', 'KES'], ['break_tol', 'Breakage tolerance', '%'], ['lay_drop_pts', 'Lay rate drop alert', 'points'],
];
/** The farm owner sets the prices and the cash limits; the farm's working thresholds are the farm manager's (8 Dec 2026). */
const OWNER_FIELDS = new Set<keyof S>(['tray_n', 'pc_n', 'tray_c', 'pc_c', 'pc_j', 'bag_price', 'unbanked_max', 'cash_tol']);
function Thresholds({ D }: ViewProps) {
  const ui = useUI(), owner = D.me.role === 'owner';
  const FIELDS_ = owner ? FIELDS.filter(([k]) => OWNER_FIELDS.has(k)) : FIELDS;
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(FIELDS_.map(([k]) => [k, String(D.settings[k] ?? '')])));
  const save = async () => {
    const p: Record<string, number> = {};
    for (const [k, l] of FIELDS_) { const x = Number(v[k]); if (!(x > 0)) { ui.toast(`${l} must be more than 0.`); return; } p[k] = x; }
    try { await rpc('rpc_save_settings', { p }); ui.toast('Settings saved. Dashboards recalculated.'); } catch (e) { ui.toast((e as Error).message); }
  };
  return <Card title={owner ? 'Prices and cash limits' : 'Prices & thresholds'}>
    <div className="pair">{FIELDS_.map(([k, l, suf]) => <label className="fld" key={k}><span>{l}</span><div className="inp"><input id={`set_${k}`} type="number" min={0} step="any" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /><em>{suf}</em></div></label>)}</div>
    <div className="row-btns" style={{ marginTop: 14 }}><button className="btn" onClick={save}><Icon name="check" />Save settings</button></div>
    {!owner && <p className="muted" style={{ fontSize: 13, margin: '10px 0 0' }}>The feed buffer and tank size drive the colour scale: Full at 100% or more, Good 75–99%, Watch 50–74%, Low 25–49%, No buffer below 25%.</p>}</Card>;
}

/** Activity: every record as it was entered, by location. */
export function Activity({ D, version }: ViewProps) {
  const [loc, setLoc] = useState<string>('all');
  return <Card title="Activity log" aside={<Seg value={loc} options={[['all', 'All'], ...D.locations.map((l): [string, string] => [l.id, l.short])]} onChange={setLoc} />}>
    <RecordList D={D} version={version} loc={loc === 'all' ? null : loc} canVoid={false} limit={25} />
    <p className="muted" style={{ fontSize: 13, margin: '10px 0 0' }}>Every record as it was entered, newest day first. Nothing here is changed or deleted.</p></Card>;
}

/** Settings: houses and flocks, staff, prices and thresholds, workbooks, opening balances, the security log and your account. */
const SCREEN: Record<string, string> = { ov: 'Overview', alerts: 'Alerts', stock: 'Stock', money: 'Money', report: 'Report', activity: 'Activity', settings: 'Settings',
  home: 'Home', feed: 'Feed', mill: 'Feed mill', water: 'Water', health: 'Flock health', records: 'Records', store: 'Store', meds: 'Store items', srecords: 'Store records',
  today: 'Today', pstock: 'Stock', psales: 'Sales', pmoney: 'Money', me: 'My account' };
const ROLE_SHORT: Record<string, string> = { owner: 'owner', manager: 'farm manager', clerk: 'production clerk', store: 'inventory clerk', pos: 'outlet or van' };
interface Problem { kind: 'error' | 'slow'; screen: string | null; message: string; times: number; people: number; roles: string[]; first_at: string; last_at: string; slowest: number | null; devices: string[]; app: string | null; detail: string | null }

/** Problems people's phones reported in the last 14 days (rpc_client_errors): errors and slow screens, newest first. */
function AppProblems() {
  const [list, setList] = useState<Problem[] | null>(null), [open, setOpen] = useState<number | null>(null);
  useEffect(() => { rpc<Problem[]>('rpc_client_errors', { p_days: 14 }).then(setList).catch(() => setList([])); }, []);
  const errors = (list ?? []).filter((x) => x.kind === 'error').reduce((n, x) => n + Number(x.times), 0);
  return <Card title="App problems" aside={<span className="muted">last 14 days</span>}>
    <p className="muted" style={{ margin: '0 0 10px', fontSize: 13.5 }}>Phones send a short note when a screen fails or is slow: what went wrong and where, never the figures entered. Share a problem with Sage Design Lab if it keeps coming back.</p>
    {list === null ? <SkelList n={2} /> : !list.length ? <Empty icon="check">No problems reported in the last 14 days.</Empty>
      : <><p style={{ margin: '0 0 6px', fontSize: 14 }}><b>{errors} error{errors === 1 ? '' : 's'}</b> and <b>{list.filter((x) => x.kind === 'slow').length} slow spot{list.filter((x) => x.kind === 'slow').length === 1 ? '' : 's'}</b></p>
        <div className="list">{list.map((x, i) => <div className="li" key={i}>
          <span className={av(`var(${x.kind === 'error' ? '--f-none' : '--f-low'})`)}><Icon name={x.kind === 'error' ? 'alert' : 'clock'} /></span>
          <div className="mid"><b>{x.message}</b>
            <small>{x.screen ? `${SCREEN[x.screen] ?? x.screen} · ` : ''}{x.times} time{Number(x.times) === 1 ? '' : 's'}, {x.people} {Number(x.people) === 1 ? 'person' : 'people'} ({x.roles.map((r) => ROLE_SHORT[r] ?? r).join(', ')}) · {x.devices.join(', ')}{x.slowest ? ` · slowest ${(Number(x.slowest) / 1000).toFixed(1)} s` : ''}</small>
            {open === i && x.detail && <pre className="prob-detail">{x.detail}</pre>}
            {x.detail && <div><button className="act" onClick={() => setOpen(open === i ? null : i)}>{open === i ? 'Hide details' : 'Details'}</button></div>}</div>
          <div className="end"><small>{dlabel(nairobiDay(x.last_at))}<br />{timeOf(x.last_at)}{x.app ? ` · v${x.app}` : ''}</small></div></div>)}</div></>}
  </Card>;
}

export function Setup(p: ViewProps & { signOut: (everywhere?: boolean) => void }) {
  const { D } = p, ui = useUI();
  const owner = D.me.role === 'owner';
  // opening balances: the farm manager (since 2 Dec 2026), and the owner only before go-live
  // the farm owner (8 Dec 2026): staff, prices and cash limits, the monthly workbooks and their account; the
  // houses and flocks, opening balances, the sign-in log and app problems are not theirs to look after
  const lead = D.me.role === 'manager' || (owner && !D.settings.go_live);
  return <>
    <>
      {lead && !D.settings.go_live && <div className="banner warn"><div><b>Enter opening balances</b><p>On go-live morning, count eggs at every location, cash, M-Pesa and bank balances, feed and water, then enter them here.</p></div>
        <button className="btn" onClick={() => ui.openForm(openingForm(D))}>Opening balances</button></div>}
      {!owner && <HousesFlocks D={D} />}
      <Staff {...p} />
      <Thresholds {...p} />
      <MonthBooks D={D} />
      {!owner && <AppProblems />}
      {lead && D.settings.go_live && <Card title="Opening balances" aside={<span className="muted">went live {dnum(D.settings.go_live)}</span>}>
        <p className="muted" style={{ margin: '0 0 10px', fontSize: 14 }}>Re-entering counts adds a correction for the difference. Use the daily counts for routine checks.</p>
        <button className="btn sm alt" onClick={() => ui.openForm(openingForm(D))}>Re-enter opening balances</button></Card>}
    </>
    <Account D={D} signOut={p.signOut} />
  </>;
}
