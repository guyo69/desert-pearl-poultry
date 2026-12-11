// Fingerprint or face sign-in (passkeys, WebAuthn), 11 Dec 2026.
//
// The phone keeps a private key that only unlocks with the person's fingerprint,
// face or screen lock; the server keeps the matching public key (table `passkeys`).
// Signing in, the phone signs a one-time challenge; the server checks the
// signature, that the person was verified on the phone (user verification is
// required), that the challenge came from this server and was not used before,
// and that the request came from the app's own web address.
//
// Challenges are stateless: the server seals them with an HMAC (key in
// app_secrets, `passkey_key`), and each is redeemed once (auth_challenges_used).
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from 'npm:@simplewebauthn/server@13.3.3';

export const RP_NAME = 'Desert Pearl';
/** How long a challenge works. */
export const CHALLENGE_MS = 3 * 60_000;
/** At most this many passkeys per person (phones, tablets, computers). */
export const MAX_PASSKEYS = 10;

/**
 * The web address the request came from (sent by the gateway, which has already
 * refused any request whose Origin is not its own) and the passkey scope for it.
 * Only https on the app's own Vercel addresses, or an address listed in the
 * DPV_ORIGINS secret (comma separated, for a custom domain), and http://localhost
 * for local tests.
 */
export function relyingParty(origin: string | null, extra: string[] = []): { origin: string; rpID: string } | null {
  if (!origin) return null;
  let u: URL;
  try { u = new URL(origin); } catch { return null; }
  if (u.origin !== origin) return null;                     // no paths, no credentials, nothing extra
  const ok = extra.includes(origin)
    || (u.protocol === 'https:' && /^desert-pearl-poultry(-[a-z0-9-]+-halkano)?\.vercel\.app$/.test(u.hostname))
    || (u.protocol === 'http:' && u.hostname === 'localhost');
  return ok ? { origin, rpID: u.hostname } : null;
}

// ---------------------------------------------------------------------------- sealed challenges
const enc = new TextEncoder();
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));

async function mac(key: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg))));
}
function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export type Purpose = 'login' | 'register';
interface Sealed { c: string; p: Purpose; u: string | null; r: string; e: number }

/** A token carrying the challenge, what it is for, who (for adding a passkey), the passkey scope and when it ends. */
export async function sealChallenge(key: string, s: Omit<Sealed, 'e'>, now = Date.now()): Promise<string> {
  const body = b64u(enc.encode(JSON.stringify({ ...s, e: now + CHALLENGE_MS })));
  return `${body}.${await mac(key, body)}`;
}
/** The challenge inside a token, if the token is genuine, for this purpose, person and scope, and still in time. */
export async function openChallenge(key: string, token: string, p: Purpose, u: string | null, rpID: string, now = Date.now()): Promise<Sealed | null> {
  if (typeof token !== 'string' || token.length > 1000) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig || !same(await mac(key, body), sig)) return null;
  let s: Sealed;
  try { s = JSON.parse(new TextDecoder().decode(unb64u(body))); } catch { return null; }
  if (s.p !== p || s.u !== u || s.r !== rpID || typeof s.e !== 'number' || s.e < now) return null;
  return s;
}

// ---------------------------------------------------------------------------- the WebAuthn steps
export interface Stored { id: string; public_key: string; sign_count: number; transports: string[] | null }

/** Options for signing in. No account is named: the phone offers the passkeys it holds for this app. */
export function loginOptions(rpID: string) {
  return generateAuthenticationOptions({ rpID, userVerification: 'required', timeout: CHALLENGE_MS });
}

/** Options for adding a passkey on this phone: kept on the phone, unlocked by fingerprint, face or screen lock. */
export function registerOptions(rpID: string, staff: { id: string; username: string; display_name: string }, have: Stored[]) {
  return generateRegistrationOptions({
    rpName: RP_NAME, rpID, userName: staff.username, userDisplayName: staff.display_name,
    userID: enc.encode(staff.id), attestationType: 'none', timeout: CHALLENGE_MS,
    excludeCredentials: have.map((k) => ({ id: k.id, transports: (k.transports ?? []) as never })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required', authenticatorAttachment: 'platform' },
    supportedAlgorithmIDs: [-7, -257],                    // ES256, RS256
  });
}

/**
 * Checks a new passkey. `auto`: made silently by the phone's password manager straight after a password
 * sign-in (the browser does not ask for the fingerprint then, by design); the person is already fully signed
 * in, and every later sign-in with it still needs the fingerprint, face or screen lock.
 */
export async function checkRegistration(response: RegistrationResponseJSON, challenge: string, rp: { origin: string; rpID: string }, auto = false) {
  const v = await verifyRegistrationResponse({
    response, expectedChallenge: challenge, expectedOrigin: rp.origin, expectedRPID: rp.rpID, requireUserVerification: !auto,
  });
  if (!v.verified || !v.registrationInfo) return null;
  const { credential, credentialBackedUp, credentialDeviceType } = v.registrationInfo;
  return { id: credential.id, public_key: b64u(credential.publicKey), sign_count: credential.counter,
           transports: credential.transports ?? response.response.transports ?? [], backed_up: credentialBackedUp, device_type: credentialDeviceType };
}

export async function checkLogin(response: AuthenticationResponseJSON, challenge: string, rp: { origin: string; rpID: string }, k: Stored) {
  const v = await verifyAuthenticationResponse({
    response, expectedChallenge: challenge, expectedOrigin: rp.origin, expectedRPID: rp.rpID, requireUserVerification: true,
    credential: { id: k.id, publicKey: unb64u(k.public_key), counter: Number(k.sign_count) || 0, transports: (k.transports ?? []) as never },
  });
  return v.verified ? { sign_count: v.authenticationInfo.newCounter, user_verified: v.authenticationInfo.userVerified } : null;
}

/** A short name for the device a passkey was added on, from its browser, so a person can tell their devices apart. */
export function deviceName(ua: string): string {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet')
    : /Windows/.test(ua) ? 'Windows computer' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux computer' : 'Device';
  const br = /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera'
    : /Firefox\//.test(ua) ? 'Firefox' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return br ? `${os}, ${br}` : os;
}

export { b64u, unb64u };
