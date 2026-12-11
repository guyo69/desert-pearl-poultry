// Fingerprint or face sign-in (passkeys), 11 Dec 2026: the offer after a password sign-in and
// the list under My account. Following Google's and the FIDO Alliance's passkey guidance:
// name it by what people know (fingerprint, face, screen lock), offer it right after a
// password sign-in, say what happened afterwards, and let people see and remove their devices.
import { useCallback, useEffect, useState } from 'react';
import { Icon } from '../ui/icons';
import { useUI } from '../ui/ui';
import { addPasskey, hereCredential, listPasskeys, offerLater, removePasskey, type Passkey } from '../lib/passkey';
import { dlabel, timeOf } from '../lib/format';
import { nairobiDay } from '../lib/outbox';

const when = (iso: string) => (nairobiDay(iso) === nairobiDay(new Date()) ? `today ${timeOf(iso)}` : dlabel(nairobiDay(iso)));

const msg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong. Try again.');

/** The offer, shown once right after a password sign-in on a phone that can do it. */
export function PasskeyOffer({ staffId, twoStep, onClose }: { staffId: string; twoStep: boolean; onClose: (added: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const turnOn = async () => {
    setBusy(true); setErr('');
    try { await addPasskey(staffId); setDone(true); } catch (e) { setErr(msg(e)); } finally { setBusy(false); }
  };
  if (done) return <div className="pk-offer">
    <span className="pk-mark ok" aria-hidden="true"><Icon name="check" /></span>
    <h3>Fingerprint sign-in is on</h3>
    <p className="muted">Next time, tap <b>Sign in with fingerprint or face</b>. Your password still works too.</p>
    <button className="btn wide" autoFocus onClick={() => onClose(true)}>Done</button>
  </div>;
  return <div className="pk-offer">
    <span className="pk-mark" aria-hidden="true"><Icon name="finger" /></span>
    <h3>Sign in with your fingerprint or face</h3>
    <p className="muted">Skip typing your password on this phone. Unlock the app the way you unlock the phone: fingerprint, face or screen lock.{twoStep ? ' It also takes the place of the two-step code.' : ''}</p>
    <ul className="pk-points">
      <li><Icon name="lock" /><span>Your fingerprint and face stay on the phone. Desert Pearl never sees them.</span></li>
      <li><Icon name="shield" /><span>Safer than a password: it cannot be guessed, shared or typed into a fake page.</span></li>
    </ul>
    <div className="form-err" role="alert" aria-live="polite">{err}</div>
    <button className="btn wide" disabled={busy} onClick={turnOn}><Icon name="finger" />{busy ? 'Waiting for your phone…' : 'Turn it on'}</button>
    <button className="btn wide quiet" disabled={busy} onClick={() => { offerLater(); onClose(false); }}>Not now</button>
  </div>;
}

/** My account: the devices with fingerprint sign-in, adding this one, removing any. */
export function PasskeyList({ staffId, canAdd, onChange }: { staffId: string; canAdd: boolean; onChange: (n: number) => void }) {
  const ui = useUI();
  const [list, setList] = useState<Passkey[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const load = useCallback(() => listPasskeys().then((l) => { setList(l); onChange(l.length); }).catch((e) => setErr(msg(e))), [onChange]);
  useEffect(() => { load(); }, [load]);
  const here = hereCredential(staffId);
  const hasHere = !!list?.some((k) => k.id === here);
  const add = async () => {
    setBusy('add'); setErr('');
    try { const r = await addPasskey(staffId); ui.toast(`Fingerprint sign-in is on for this ${r.device.split(',')[0].toLowerCase()}.`); await load(); }
    catch (e) { setErr(msg(e)); } finally { setBusy(''); }
  };
  const remove = async (k: Passkey) => {
    setBusy(k.id); setErr('');
    try { await removePasskey(staffId, k.id); ui.toast(`Removed from ${k.device ?? 'that device'}. It now signs in with the password.`); await load(); }
    catch (e) { setErr(msg(e)); } finally { setBusy(''); }
  };
  return <div className="pk-list">
    <p className="muted small" style={{ marginTop: 0 }}>Sign in with the fingerprint, face or screen lock of a phone or computer you use. Your password still works everywhere.</p>
    {list === null && !err && <div className="skel" style={{ height: 56, borderRadius: 12 }} />}
    {list && !list.length && <p className="small">No devices yet.</p>}
    {list && list.length > 0 && <div className="list">{list.map((k) => <div className="li" key={k.id}>
      <span className="av"><Icon name="finger" /></span>
      <div className="mid"><b>{k.device ?? 'Device'}{k.id === here ? ' · this one' : ''}</b>
        <small>Added {when(k.created_at)}{k.last_used_at ? ` · last used ${when(k.last_used_at)}` : ' · not used yet'}</small></div>
      <button className="act quiet" disabled={!!busy} onClick={() => remove(k)}>{busy === k.id ? 'Removing…' : 'Remove'}</button></div>)}</div>}
    <div className="form-err" role="alert" aria-live="polite">{err}</div>
    {canAdd && list && !hasHere && <button className="btn wide" disabled={!!busy} onClick={add}><Icon name="finger" />{busy === 'add' ? 'Waiting for your phone…' : 'Turn on for this device'}</button>}
    <p className="muted small">Lost a phone? Remove it here. Someone holding it would still need its fingerprint, face or screen lock.</p>
  </div>;
}
