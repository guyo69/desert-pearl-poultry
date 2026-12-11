// Fingerprint or face sign-in (passkeys), 11 Dec 2026. The phone's own fingerprint, face or
// screen lock dialog does the checking; the server (auth edge function) checks the signature.
// Sessions still come back as HttpOnly cookies through the gateway, as with a password.
import { browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startAuthentication, startRegistration, WebAuthnError } from '@simplewebauthn/browser';
import { auth } from './api';

export interface Passkey { id: string; device: string | null; created_at: string; last_used_at: string | null }

/** This browser can use passkeys at all. */
export const passkeysWork = () => { try { return browserSupportsWebAuthn(); } catch { return false; } };
/** This device has a fingerprint, face or screen lock the browser can use. */
export const deviceCanUnlock = () => (passkeysWork() ? platformAuthenticatorIsAvailable().catch(() => false) : Promise.resolve(false));

// What this phone remembers (no secrets): which person turned it on here, so the sign-in screen can
// lead with the fingerprint button, and when the offer was last turned down.
const HERE = 'dpv-pk-here', LATER = 'dpv-pk-later', JUST = 'dpv-just-signed-in';
type Here = Record<string, string>;      // staff id -> credential id on this device
const read = (): Here => { try { return JSON.parse(localStorage.getItem(HERE) || '{}') as Here; } catch { return {}; } };
const write = (h: Here) => { try { if (Object.keys(h).length) localStorage.setItem(HERE, JSON.stringify(h)); else localStorage.removeItem(HERE); } catch { /* storage blocked */ } };
export const onThisDevice = (staffId: string) => !!read()[staffId];
export const anyOnThisDevice = () => Object.keys(read()).length > 0;
export const hereCredential = (staffId: string) => read()[staffId] ?? null;
export const forgetHere = (staffId: string) => { const h = read(); delete h[staffId]; write(h); };
const rememberHere = (staffId: string, cred: string) => write({ ...read(), [staffId]: cred });

/** "Not now": the offer after signing in waits 30 days. */
export const offerLater = () => { try { localStorage.setItem(LATER, String(Date.now())); } catch { /* ignore */ } };
const declinedRecently = () => { try { return Date.now() - Number(localStorage.getItem(LATER) || 0) < 30 * 86_400_000; } catch { return true; } };
/** Set by a password sign-in, read once after it, so the offer comes right after typing a password and never on a plain app start. */
export const markPasswordSignIn = () => { try { sessionStorage.setItem(JUST, '1'); } catch { /* ignore */ } };
export const takePasswordSignIn = () => { try { const v = sessionStorage.getItem(JUST) === '1'; sessionStorage.removeItem(JUST); return v; } catch { return false; } };
export async function shouldOffer(staffId: string, serverHas: boolean) {
  if (!serverHas || onThisDevice(staffId) || declinedRecently()) return false;
  return deviceCanUnlock();
}

/** The phone's own words are poor when someone cancels; say what happened plainly. */
function plain(e: unknown, what: 'in' | 'add'): Error {
  const name = e instanceof WebAuthnError ? e.code : (e as Error)?.name;
  if (name === 'ERROR_CEREMONY_ABORTED' || (e as Error)?.name === 'NotAllowedError' || (e as Error)?.name === 'AbortError')
    return new Error(what === 'in' ? 'Fingerprint sign-in was cancelled. Try again, or use your password.' : 'Cancelled. Nothing was changed.');
  if (name === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' || (e as Error)?.name === 'InvalidStateError')
    return new Error('This phone already has fingerprint sign-in for you.');
  return e instanceof Error && !(e instanceof WebAuthnError) ? e : new Error(what === 'in' ? 'Fingerprint sign-in did not work on this phone. Use your password.' : 'This phone could not set it up. Try again.');
}

/** Signs in with a passkey on this device. The gateway sets the session cookies. */
export async function signInWithPasskey(): Promise<void> {
  const { options, token } = await auth<{ options: Parameters<typeof startAuthentication>[0]['optionsJSON']; token: string }>('passkey_options');
  let response;
  try { response = await startAuthentication({ optionsJSON: options }); } catch (e) { throw plain(e, 'in'); }
  const r = await auth<{ credential: string }>('passkey_login', { token, response });
  // remember which person uses this phone's passkey (the server knows the account; the status call says who)
  try { sessionStorage.setItem('dpv-pk-used', r.credential); } catch { /* ignore */ }
}
/** After a passkey sign-in, ties the credential to the person now signed in. */
export function settlePasskeyUse(staffId: string) {
  try { const c = sessionStorage.getItem('dpv-pk-used'); if (c) { rememberHere(staffId, c); sessionStorage.removeItem('dpv-pk-used'); return true; } } catch { /* ignore */ }
  return false;
}

/**
 * Turns on fingerprint or face sign-in on this device for the person signed in: the phone asks for the
 * fingerprint or face already set up on it (nothing new is scanned). `auto`: right after a password sign-in,
 * newer Chrome and Safari can do it with no question at all when their password manager filled the password;
 * anywhere else that attempt fails quietly and the app asks instead.
 */
export async function addPasskey(staffId: string, auto = false): Promise<{ device: string }> {
  const { options, token } = await auth<{ options: Parameters<typeof startRegistration>[0]['optionsJSON']; token: string }>('passkey_add_options');
  let response;
  try {
    response = auto
      ? await Promise.race([startRegistration({ optionsJSON: options, useAutoRegister: true }),
          new Promise<never>((_, no) => setTimeout(() => no(new Error('no automatic set-up here')), 5000))])
      : await startRegistration({ optionsJSON: options });
  } catch (e) { throw plain(e, 'add'); }
  const r = await auth<{ id: string; device: string }>('passkey_add', { token, response, auto });
  rememberHere(staffId, r.id);
  return r;
}

export const listPasskeys = () => auth<{ passkeys: Passkey[] }>('passkey_list').then((r) => r.passkeys);
export async function removePasskey(staffId: string, id: string) {
  await auth('passkey_remove', { id });
  if (hereCredential(staffId) === id) forgetHere(staffId);
}
