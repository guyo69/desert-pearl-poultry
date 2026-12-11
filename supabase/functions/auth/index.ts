// Sign-in, passwords and two-step verification for Desert Pearl.
// Called only by the Vercel gateway (see _shared/util.ts). POST { action, ... }
//
//   challenge                         -> a bot check to solve (built-in puzzle or Turnstile)
//   login { username, password, captcha? }
//                                     -> { session, state } ; the gateway moves the session into HttpOnly cookies
//   status                            -> { state, user } for the current session, or { state: 'none', setup_needed }
//   set_password { new_password, current_password? }
//   mfa_enroll                        -> { secret, uri }      (authenticator app set-up)
//   mfa_confirm { code }              -> { backup_codes }     (shown once)
//   mfa_verify { code } | { backup_code }
//   backup_codes { code }             -> { backup_codes }     (new set; old ones stop working)
//   mfa_disable { code }              (only where two-step is optional)
//   logout | logout_all
//   bootstrap                         (only on an empty system: creates the default team)
//   reset_request { username }        -> a code to the account's confirmed recovery email (always the same answer)
//   reset_confirm { username, code, new_password }
//                                     a code from that email, or one issued from the database console
//                                     (issue_recovery_code), sets a new password and ends every session
//   recovery_start { email }          owner and farm manager: send a code to confirm a recovery email
//   recovery_confirm { code }
//   passkey_options                   -> { options, token }   fingerprint or face sign-in: a challenge for the phone
//   passkey_login { token, response } -> { session, state }   (counts as both steps of two-step sign-in)
//   passkey_add_options               -> { options, token }   (fully signed in) add a passkey on this phone
//   passkey_add { token, response, auto? } -> { id, device }   auto: made silently by the password manager after a password sign-in
//   passkey_list                      -> { passkeys: [{ id, device, created_at, last_used_at }] }
//   passkey_remove { id }
//
// Every attempt is logged in auth_events. Limits (database: auth_check / auth_record):
// per IP and action 5 failures per 15 minutes; per account exponential backoff,
// then a lockout after 5 failures (15 min, doubling each time, max 24 h);
// a bot check after 3 failures.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';
import {
  adminClient, anonClient, caller, clientIp, clientUa, derivedPassword, fromGateway, hex, hmacHex,
  json, jwtPayload, randomHex, readJson, safeEqual, secret, settle, staffEmail, str, type Caller,
} from '../_shared/util.ts';
import { checkPassword, commonListSource } from '../_shared/policy.ts';
import { b32encode, newBackupCodes, newSecret, normaliseBackupCode, otpauthUri, seal, totpCheck, unseal } from '../_shared/totp.ts';
import { DEFAULT_TEAM, createStaff } from '../_shared/staff.ts';
import { checkPuzzle, checkTurnstile, difficulty, makePuzzle, turnstileKeys, type Solution } from '../_shared/challenge.ts';
import { MailNotConfigured, looksLikeEmail, mailReady, maskEmail, sendAccountMail } from '../_shared/mail.ts';
import { MAX_PASSKEYS, checkLogin, checkRegistration, deviceName, loginOptions, registerOptions, relyingParty, sealChallenge, openChallenge, type Stored } from '../_shared/passkey.ts';

type Gate = { allowed: boolean; reason: string | null; retry_after: number; captcha: boolean };

const mins = (s: number) => (s >= 3600 ? `${Math.ceil(s / 3600)} h` : s >= 90 ? `${Math.ceil(s / 60)} min` : `${s} s`);
const refuse = (g: Gate) => json({
  error: g.reason === 'backoff' ? `Please wait ${mins(g.retry_after)} before trying again.`
    : g.reason === 'account_locked' ? `Too many failed attempts. This account is locked for ${mins(g.retry_after)}. The owner can unlock it sooner.`
    : `Too many attempts from this network. Try again in ${mins(g.retry_after)}.`,
  retry_after: g.retry_after, captcha_required: g.captcha, code: 'RATE_LIMITED',
}, 429, { 'Retry-After': String(g.retry_after) });

async function gate(db: SupabaseClient, kind: string, ip: string, subject: string | null): Promise<Gate> {
  const { data, error } = await db.rpc('auth_check', { p_kind: kind, p_ip: ip, p_subject: subject });
  if (error) throw error;
  return data as Gate;
}
async function record(db: SupabaseClient, req: Request, kind: string, subject: string | null, ok: boolean, reason: string,
                      who?: { id?: string; username?: string }, count = true) {
  const { data, error } = await db.rpc('auth_record', {
    p_kind: kind, p_ip: clientIp(req), p_subject: subject, p_ok: ok, p_reason: reason,
    p_staff: who?.id ?? null, p_username: who?.username ?? null, p_ua: clientUa(req), p_count: count,
  });
  if (error) throw error;
  return data as { locked_for: number; captcha?: boolean; left?: number };
}

const mfaKey = async (db: SupabaseClient) => Deno.env.get('DPV_MFA_KEY') || await secret(db, 'mfa_key', () => randomHex(32));
const backupHash = async (db: SupabaseClient, staffId: string, code: string) =>
  hmacHex(await secret(db, 'backup_pepper', () => randomHex(32)), `${staffId}:${normaliseBackupCode(code)}`);

async function issueBackupCodes(db: SupabaseClient, staffId: string): Promise<string[]> {
  const codes = newBackupCodes();
  const { error: e1 } = await db.from('mfa_backup_codes').delete().eq('staff_id', staffId);
  if (e1) throw e1;
  const rows = await Promise.all(codes.map(async (c) => ({ staff_id: staffId, code_hash: await backupHash(db, staffId, c) })));
  const { error } = await db.from('mfa_backup_codes').insert(rows);
  if (error) throw error;
  return codes;
}

/** Checks a TOTP code (once per 30 s step) or, if allowed, a backup code. */
async function verifySecondFactor(db: SupabaseClient, staffId: string, code: string, allowBackup: boolean): Promise<'totp' | 'backup' | null> {
  const { data: f } = await db.from('mfa_factors').select('secret_enc, last_step, confirmed_at').eq('staff_id', staffId).maybeSingle();
  if (!f) return null;
  const digits = code.replace(/\s/g, '');
  if (/^\d{6}$/.test(digits)) {
    const sec = await unseal(await mfaKey(db), f.secret_enc, staffId);
    const step = await totpCheck(sec, digits, Date.now(), Number(f.last_step));
    if (step === null) return null;
    // claim the step atomically, so the same code cannot be used twice
    const { data: claimed } = await db.from('mfa_factors').update({ last_step: step })
      .eq('staff_id', staffId).lt('last_step', step).select('staff_id').maybeSingle();
    return claimed ? 'totp' : null;
  }
  if (allowBackup && f.confirmed_at && normaliseBackupCode(code).length === 10) {
    const { data: used } = await db.from('mfa_backup_codes').update({ used_at: new Date().toISOString() })
      .eq('staff_id', staffId).eq('code_hash', await backupHash(db, staffId, code)).is('used_at', null)
      .select('id').maybeSingle();
    return used ? 'backup' : null;
  }
  return null;
}

async function solveOk(db: SupabaseClient, ip: string, sol: Solution | undefined): Promise<boolean> {
  if (!sol || typeof sol !== 'object') return false;
  const ts = turnstileKeys();
  if (ts) return checkTurnstile(ts.secret, str(sol.token, 4096), ip);
  const ok = await checkPuzzle(await secret(db, 'challenge_key', () => randomHex(32)), ip, sol);
  if (!ok) return false;
  const { data } = await db.rpc('auth_redeem_challenge', { p_id: ok.id, p_expires: new Date(ok.exp).toISOString() });
  return data === true;
}

const userOf = (c: Caller) => ({
  id: c.staff.id, username: c.staff.username, display_name: c.staff.display_name, role: c.staff.role,
  location_id: c.staff.location_id, mfa_enabled: c.mfa_enabled, mfa_required: c.mfa_required,
  temp_expires_at: c.staff.must_change_password ? c.staff.temp_expires_at : null,
});

async function stateOf(db: SupabaseClient, uid: string, sid: string) {
  const { data } = await db.rpc('auth_state', { p_uid: uid, p_sid: sid });
  return data as { state: string };
}

// ------------------------------------------------------------------------------ one-time codes
/** Roles that can keep a recovery email and reset their own password with it. */
const RECOVERY_ROLES = ['owner', 'manager'];
const MAX_CODE_TRIES = 5;

/** A uniformly random numeric code. */
function digits(n: number): string {
  let out = '';
  while (out.length < n) {
    const b = crypto.getRandomValues(new Uint8Array(16));
    for (const x of b) if (x < 250 && out.length < n) out += String(x % 10);
  }
  return out;
}
const normCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');
const codeHash = async (salt: string, code: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${code}`)));

async function storeCode(db: SupabaseClient, staffId: string, purpose: 'reset' | 'verify_email', code: string, minutes: number, email?: string) {
  await db.from('account_codes').update({ used_at: new Date().toISOString() }).eq('staff_id', staffId).eq('purpose', purpose).is('used_at', null);
  const salt = randomHex(16);
  const { error } = await db.from('account_codes').insert({
    staff_id: staffId, purpose, channel: 'email', email: email ?? null, salt, code_hash: await codeHash(salt, code),
    expires_at: new Date(Date.now() + minutes * 60_000).toISOString(),
  });
  if (error) throw error;
}

/** Checks a code against the newest live one; a wrong code counts, and five wrong tries burn it. */
async function takeCode(db: SupabaseClient, staffId: string, purpose: 'reset' | 'verify_email', code: string) {
  const { data: row } = await db.from('account_codes').select('id, salt, code_hash, attempts, email, channel')
    .eq('staff_id', staffId).eq('purpose', purpose).is('used_at', null).gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (!row) return null;
  if (!safeEqual(await codeHash(row.salt, normCode(code)), row.code_hash)) {
    const tries = row.attempts + 1;
    await db.from('account_codes').update({ attempts: tries, ...(tries >= MAX_CODE_TRIES ? { used_at: new Date().toISOString() } : {}) }).eq('id', row.id);
    return null;
  }
  // claim it once, even if two requests race
  const { data: claimed } = await db.from('account_codes').update({ used_at: new Date().toISOString() }).eq('id', row.id).is('used_at', null).select('id').maybeSingle();
  return claimed ? row as { id: number; email: string | null; channel: string } : null;
}

async function recentCodes(db: SupabaseClient, staffId: string, purpose: string): Promise<number> {
  const { count } = await db.from('account_codes').select('id', { count: 'exact', head: true }).eq('staff_id', staffId).eq('purpose', purpose)
    .eq('channel', 'email').gt('created_at', new Date(Date.now() - 3600_000).toISOString());
  return count ?? 0;
}

// ------------------------------------------------------------------------------ passkeys
const passkeyKey = (db: SupabaseClient) => secret(db, 'passkey_key', () => randomHex(32));
/** The app's web address, as the gateway saw it; passkeys only work from the app's own address. */
const rpOf = (req: Request) => relyingParty(req.headers.get('x-dpv-origin'),
  (Deno.env.get('DPV_ORIGINS') ?? '').split(',').map((x) => x.trim()).filter(Boolean));
/** Each challenge works once. */
const redeem = async (db: SupabaseClient, challenge: string, until: number) =>
  (await db.rpc('auth_redeem_challenge', { p_id: `pk:${challenge}`, p_expires: new Date(until).toISOString() })).data === true;

/**
 * A session for someone who has just proved who they are with a passkey. Supabase only hands out
 * sessions for a sign-in it ran itself, so the server makes a one-time sign-in link for the account
 * and redeems it straight away; the link never leaves this function and no email is sent.
 */
async function sessionFor(db: SupabaseClient, staffId: string) {
  const { data, error } = await db.auth.admin.generateLink({ type: 'magiclink', email: staffEmail(staffId) });
  if (error || !data?.properties?.hashed_token) throw error ?? new Error('no sign-in link');
  const { data: s, error: e2 } = await anonClient().auth.verifyOtp({ token_hash: data.properties.hashed_token, type: 'magiclink' });
  if (e2 || !s.session) throw e2 ?? new Error('no session');
  return s.session;
}

// ----------------------------------------------------------------------------------------------
Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);
  const db = adminClient();
  if (!await fromGateway(db, req)) return json({ error: 'Not found' }, 404);
  const ip = clientIp(req);
  const body = await readJson(req);
  const action = str(body.action, 40);

  try {
    // ---------------------------------------------------------------- bot check
    if (action === 'challenge') {
      const g = await gate(db, 'challenge', ip, null);
      if (!g.allowed) return refuse(g);
      const ts = turnstileKeys();
      if (ts) return json({ challenge: { type: 'turnstile', site_key: ts.site } });
      return json({ challenge: await makePuzzle(await secret(db, 'challenge_key', () => randomHex(32)), ip, difficulty(g.captcha ? 5 : 3)) });
    }

    // ---------------------------------------------------------------- sign in
    if (action === 'login') {
      const started = Date.now();
      const username = str(body.username, 64).trim().toLowerCase();
      const password = str(body.password, 200);
      if (username.length < 3 || !password || password.length > 128) {
        await settle(started);
        return json({ error: 'Enter your username and password.' }, 400);
      }
      const g = await gate(db, 'login', ip, username);
      if (!g.allowed) { await record(db, req, 'login', null, false, `refused_${g.reason}`, undefined, false); await settle(started); return refuse(g); }
      if (g.captcha && !await solveOk(db, ip, body.captcha as Solution)) {
        const r = await record(db, req, 'login', username, false, body.captcha ? 'captcha_failed' : 'captcha_missing');
        await settle(started);
        return json({ error: body.captcha ? 'The security check failed. Try again.' : 'Complete the security check to continue.',
          captcha_required: true, code: 'CAPTCHA', locked_for: r.locked_for }, 401);
      }

      const { data: s } = await db.from('staff').select('id, username, active, must_change_password, temp_expires_at')
        .eq('username', username).maybeSingle();
      const fail = async (reason: string, who?: { id: string; username: string }) => {
        const r = await record(db, req, 'login', username, false, reason, who);
        await settle(started);
        if (r.locked_for > 0) return json({ error: `Too many failed attempts. This account is locked for ${mins(r.locked_for)}.`, code: 'LOCKED', captcha_required: true }, 429);
        const left = r.left ?? 0;
        return json({ error: `Wrong username or password.${left > 0 && left <= 2 ? ` ${left} ${left === 1 ? 'try' : 'tries'} left before a lock.` : ''}`,
          captcha_required: Boolean(r.captcha), code: 'BAD_CREDENTIALS' }, 401);
      };
      if (!s || !s.active) {
        await derivedPassword(db, crypto.randomUUID(), password);   // same work as a real check
        return fail(s ? 'inactive' : 'unknown_user', s ? { id: s.id, username: s.username } : undefined);
      }

      const { data, error } = await anonClient().auth.signInWithPassword({ email: staffEmail(s.id), password: await derivedPassword(db, s.id, password) });
      if (error || !data.session) return fail('bad_password', { id: s.id, username: s.username });

      const sid = String(jwtPayload(data.session.access_token).session_id ?? '');
      if (s.must_change_password && s.temp_expires_at && new Date(s.temp_expires_at) < new Date()) {
        await db.rpc('auth_end_sessions', { p_uid: s.id, p_only: sid });
        await record(db, req, 'login', username, false, 'temp_expired', { id: s.id, username: s.username }, false);
        await settle(started);
        return json({ error: 'Your temporary password has expired. Ask the owner to reset it.', code: 'TEMP_EXPIRED' }, 403);
      }
      await record(db, req, 'login', username, true, s.must_change_password ? 'ok_temporary' : 'ok', { id: s.id, username: s.username });
      const st = await stateOf(db, s.id, sid);
      await settle(started);
      return json({
        state: st.state,
        session: { access_token: data.session.access_token, refresh_token: data.session.refresh_token, expires_in: data.session.expires_in },
      });
    }

    // ---------------------------------------------------------------- first-time set-up
    if (action === 'bootstrap') {
      const g = await gate(db, 'bootstrap', ip, null);
      if (!g.allowed) return refuse(g);
      const { count, error } = await db.from('staff').select('id', { count: 'exact', head: true });
      if (error) throw error;
      if ((count ?? 0) > 0) {
        await record(db, req, 'bootstrap', null, false, 'already_set_up');
        return json({ error: 'The team is already set up. Sign in as the owner to add staff.' }, 409);
      }
      for (const p of DEFAULT_TEAM) await createStaff(db, p);
      await record(db, req, 'bootstrap', null, true, `created ${DEFAULT_TEAM.length}`, undefined, false);
      return json({ ok: true, created: DEFAULT_TEAM.map((p) => ({ username: p.username, display_name: p.display_name })) });
    }

    // ---------------------------------------------------------------- forgotten password
    if (action === 'reset_request') {
      const started = Date.now();
      const username = str(body.username, 64).trim().toLowerCase();
      const same = () => json({ ok: true, message: 'If this account has a recovery email, a 6-digit code is on its way. It works for 15 minutes.' });
      if (username.length < 3) { await settle(started, 900); return json({ error: 'Enter your username.' }, 400); }
      const g = await gate(db, 'reset_request', ip, username);
      if (!g.allowed) { await settle(started, 900); return refuse(g); }
      const { data: s } = await db.from('staff').select('id, username, role, active, recovery_email, recovery_verified_at').eq('username', username).maybeSingle();
      if (!s || !s.active || !s.recovery_email || !s.recovery_verified_at || !RECOVERY_ROLES.includes(s.role)) {
        await record(db, req, 'reset_request', username, true, s ? 'no recovery email' : 'unknown_user', s ? { id: s.id, username: s.username } : undefined, false);
        await settle(started, 900);
        return same();
      }
      const who = { id: s.id, username: s.username };
      if (await recentCodes(db, s.id, 'reset') >= 3) {
        await record(db, req, 'reset_request', username, false, 'too many codes this hour', who, false);
        await settle(started, 900);
        return same();
      }
      const code = digits(6);
      await storeCode(db, s.id, 'reset', code, 15);
      try {
        await sendAccountMail(s.recovery_email, 'Your Desert Pearl password reset code', [
          `Someone asked to reset the password for ${s.username}.`, 'Your code is:', code,
          'Enter it on the sign-in screen within 15 minutes, with your new password. The code works once.'], `reset:${s.id}:${code}`);
        await record(db, req, 'reset_request', username, true, `code sent to ${maskEmail(s.recovery_email)}`, who, false);
      } catch (e) {
        await record(db, req, 'reset_request', username, false, e instanceof MailNotConfigured ? 'email not set up' : `send failed: ${String(e).slice(0, 120)}`, who, false);
      }
      await settle(started, 900);
      return same();
    }

    if (action === 'reset_confirm') {
      const started = Date.now();
      const username = str(body.username, 64).trim().toLowerCase();
      const code = str(body.code, 40), next = str(body.new_password, 200);
      if (username.length < 3 || normCode(code).length < 6 || !next) { await settle(started); return json({ error: 'Enter your username, the code and a new password.' }, 400); }
      const g = await gate(db, 'reset', ip, username);
      if (!g.allowed) { await record(db, req, 'reset', null, false, `refused_${g.reason}`, undefined, false); await settle(started); return refuse(g); }
      const { data: s } = await db.from('staff').select('id, username, display_name, role, active, recovery_email, recovery_verified_at').eq('username', username).maybeSingle();
      const bad = async (who?: { id: string; username: string }) => {
        const r = await record(db, req, 'reset', username, false, 'bad_code', who);
        await settle(started);
        return json({ error: r.locked_for > 0 ? `Too many wrong codes. Try again in ${mins(r.locked_for)}.` : 'That code is not right, or it has expired. Ask for a new one.', code: 'BAD_CODE' }, r.locked_for > 0 ? 429 : 400);
      };
      if (!s || !s.active) return bad();
      const verdict = await checkPassword(next, { username: s.username, displayName: s.display_name });
      if (!verdict.ok) { await settle(started); return json({ error: verdict.problems[0], problems: verdict.problems, code: 'WEAK_PASSWORD' }, 400); }
      const who = { id: s.id, username: s.username };
      const used = await takeCode(db, s.id, 'reset', code);
      if (!used) return bad(who);
      const { error: e1 } = await db.auth.admin.updateUserById(s.id, { password: await derivedPassword(db, s.id, next) });
      if (e1) throw e1;
      await db.from('staff').update({ must_change_password: false, temp_expires_at: null, password_changed_at: new Date().toISOString() }).eq('id', s.id);
      const { data: ended } = await db.rpc('auth_end_sessions', { p_uid: s.id, p_only: null });
      // the sign-in lock on this account is lifted: the code proved who it is
      await db.from('auth_counters').update({ fails: 0, locked_until: null, lock_count: 0, last_fail: null }).eq('key', `sub:login:${s.username}`);
      await record(db, req, 'reset', username, true, `password reset with a ${used.channel === 'operator' ? 'console' : 'emailed'} code (${ended ?? 0} session(s) ended)`, who);
      if (s.recovery_email && s.recovery_verified_at) {
        sendAccountMail(s.recovery_email, 'Your Desert Pearl password was changed', [
          `The password for ${s.username} was just reset, and every device was signed out.`,
          'If this was not you, contact Sage Design Lab straight away.'], `changed:${s.id}:${Date.now()}`).catch(() => {});
      }
      await settle(started);
      return json({ ok: true });
    }

    // ---------------------------------------------------------------- fingerprint or face sign-in
    if (action === 'passkey_options') {
      const rp = rpOf(req);
      if (!rp) return json({ error: 'Fingerprint sign-in works only in the app itself.' }, 400);
      const g = await gate(db, 'passkey', ip, null);
      if (!g.allowed) return refuse(g);
      const options = await loginOptions(rp.rpID);
      return json({ options, token: await sealChallenge(await passkeyKey(db), { c: options.challenge, p: 'login', u: null, r: rp.rpID }) });
    }

    if (action === 'passkey_login') {
      const started = Date.now();
      const rp = rpOf(req);
      if (!rp) return json({ error: 'Fingerprint sign-in works only in the app itself.' }, 400);
      const g = await gate(db, 'passkey', ip, null);
      if (!g.allowed) { await settle(started); return refuse(g); }
      const fail = async (reason: string, who?: { id: string; username: string }, text = 'That did not work. Sign in with your password.') => {
        const r = await record(db, req, 'passkey', null, false, reason, who);
        await settle(started);
        return json({ error: r.locked_for > 0 ? `Too many attempts. Try again in ${mins(r.locked_for)}.` : text, code: 'PASSKEY_FAILED' }, r.locked_for > 0 ? 429 : 401);
      };
      const response = body.response as { id?: unknown } | undefined;
      const sealed = await openChallenge(await passkeyKey(db), str(body.token, 1000), 'login', null, rp.rpID);
      if (!sealed || !response || typeof response.id !== 'string' || response.id.length > 1400) return fail('passkey_bad_request');
      if (!await redeem(db, sealed.c, sealed.e)) return fail('passkey_challenge_reused');
      const { data: k } = await db.from('passkeys').select('id, staff_id, public_key, sign_count, transports').eq('id', response.id).maybeSingle();
      if (!k) return fail('passkey_unknown', undefined, 'This phone\'s fingerprint sign-in was removed. Sign in with your password.');
      const { data: s } = await db.from('staff').select('id, username, active, must_change_password, temp_expires_at').eq('id', k.staff_id).maybeSingle();
      if (!s) return fail('passkey_unknown');
      const who = { id: s.id, username: s.username };
      let ok: Awaited<ReturnType<typeof checkLogin>> = null;
      try { ok = await checkLogin(response as never, sealed.c, rp, k as Stored); } catch (e) { console.error('passkey check', String(e).slice(0, 200)); }
      if (!ok || !ok.user_verified) return fail('passkey_bad_signature', who);
      if (!s.active) return fail('inactive', who, 'This account is disabled. Ask the owner.');
      if (s.must_change_password && s.temp_expires_at && new Date(s.temp_expires_at) < new Date()) return fail('temp_expired', who, 'Your temporary password has expired. Ask the owner to reset it.');
      await db.from('passkeys').update({ sign_count: ok.sign_count, last_used_at: new Date().toISOString() }).eq('id', k.id);
      const session = await sessionFor(db, s.id);
      const sid = String(jwtPayload(session.access_token).session_id ?? '');
      // the phone checked the fingerprint, face or screen lock and holds the key: both steps of two-step sign-in
      const { error: e3 } = await db.from('mfa_sessions').upsert({ session_id: sid, staff_id: s.id });
      if (e3) throw e3;
      await record(db, req, 'login', null, true, 'ok_passkey', who, false);
      const st = await stateOf(db, s.id, sid);
      await settle(started);
      return json({ state: st.state, credential: k.id,
        session: { access_token: session.access_token, refresh_token: session.refresh_token, expires_in: session.expires_in } });
    }

    // ---------------------------------------------------------------- everything below needs a session
    const me = await caller(db, req);
    if (action === 'status') {
      if (!me) {
        const { count } = await db.from('staff').select('id', { count: 'exact', head: true });
        return json({ state: 'none', setup_needed: (count ?? 0) === 0, passkeys: !!rpOf(req) });
      }
      if (['none', 'expired', 'inactive', 'temp_expired'].includes(me.state)) return json({ state: me.state, clear_session: true, passkeys: !!rpOf(req) });
      let recovery = null;
      if (RECOVERY_ROLES.includes(me.staff.role)) {
        const { data: rr } = await db.from('staff').select('recovery_email, recovery_verified_at').eq('id', me.uid).maybeSingle();
        recovery = { email: rr?.recovery_verified_at ? maskEmail(rr.recovery_email) : null, mail_ready: mailReady() };
      }
      const { count: pk } = await db.from('passkeys').select('id', { count: 'exact', head: true }).eq('staff_id', me.uid);
      return json({ state: me.state, passkeys: !!rpOf(req), user: { ...userOf(me), recovery, passkeys: pk ?? 0 } });
    }
    if (!me || ['none', 'expired', 'inactive'].includes(me.state)) return json({ error: 'Your session has ended. Sign in again.', code: 'SIGNED_OUT', clear_session: true }, 401);
    const who = { id: me.uid, username: me.staff.username };

    if (action === 'logout' || action === 'logout_all') {
      const { data: n } = await db.rpc('auth_end_sessions', { p_uid: me.uid, p_only: action === 'logout' ? me.sid : null });
      await record(db, req, action, null, true, `${n ?? 0} session(s) ended`, who, false);
      return json({ ok: true, clear_session: true });
    }

    // ------------------------------------------------------------ password
    if (action === 'set_password') {
      if (!['set_password', 'ready', 'mfa_enroll'].includes(me.state)) return json({ error: 'Finish signing in first.', code: 'AUTH_' + me.state.toUpperCase() }, 403);
      const g = await gate(db, 'set_password', ip, me.uid);
      if (!g.allowed) return refuse(g);
      const next = str(body.new_password, 200);
      if (!me.staff.must_change_password) {
        // a voluntary change: prove the current password (checked against Supabase Auth, then that test session is ended)
        const current = str(body.current_password, 200);
        const { data: chk, error } = current ? await anonClient().auth.signInWithPassword({ email: staffEmail(me.uid), password: await derivedPassword(db, me.uid, current) }) : { data: null, error: true };
        if (chk?.session) await db.rpc('auth_end_sessions', { p_uid: me.uid, p_only: String(jwtPayload(chk.session.access_token).session_id) });
        if (error || !chk?.session) {
          const r = await record(db, req, 'set_password', me.uid, false, 'bad_current_password', who);
          if (r.locked_for > 0) {
            await db.rpc('auth_end_sessions', { p_uid: me.uid, p_only: me.sid });
            return json({ error: 'Too many wrong passwords. You have been signed out.', code: 'SIGNED_OUT', clear_session: true }, 401);
          }
          return json({ error: 'Your current password is not right.', code: 'BAD_CURRENT' }, 400);
        }
        if (current === next) return json({ error: 'Choose a password different from your current one.', problems: ['Choose a new password, not your current one.'] }, 400);
      }
      const verdict = await checkPassword(next, { username: me.staff.username, displayName: me.staff.display_name });
      if (!verdict.ok) {
        await record(db, req, 'set_password', me.uid, false, `policy: ${verdict.problems[0]}`, who, false);
        return json({ error: verdict.problems[0], problems: verdict.problems, code: 'WEAK_PASSWORD' }, 400);
      }
      const { error: e1 } = await db.auth.admin.updateUserById(me.uid, { password: await derivedPassword(db, me.uid, next) });
      if (e1) throw e1;
      const { error: e2 } = await db.from('staff').update({ must_change_password: false, temp_expires_at: null, password_changed_at: new Date().toISOString() }).eq('id', me.uid);
      if (e2) throw e2;
      const { data: ended } = await db.rpc('auth_end_sessions', { p_uid: me.uid, p_keep: me.sid });   // sign out every other device
      await record(db, req, 'set_password', me.uid, true, `ok (breach check ${verdict.hibp}, list ${commonListSource()}, ${ended ?? 0} other session(s) ended)`, who);
      return json({ ok: true, state: (await stateOf(db, me.uid, me.sid)).state });
    }

    // ------------------------------------------------------------ two-step: set up
    if (action === 'mfa_enroll') {
      if (!['mfa_enroll', 'ready'].includes(me.state)) return json({ error: 'Finish signing in first.', code: 'AUTH_' + me.state.toUpperCase() }, 403);
      if (me.mfa_enabled) return json({ error: 'Two-step sign-in is already on. Turn it off first, or ask the owner to reset it.' }, 409);
      const g = await gate(db, 'mfa_enroll', ip, null);
      if (!g.allowed) return refuse(g);
      const raw = newSecret();
      const { error } = await db.from('mfa_factors').upsert({
        staff_id: me.uid, secret_enc: await seal(await mfaKey(db), raw, me.uid), confirmed_at: null, last_step: 0, created_at: new Date().toISOString(),
      });
      if (error) throw error;
      await record(db, req, 'mfa_enroll', null, true, 'secret issued', who, false);
      const b32 = b32encode(raw);
      return json({ secret: b32.replace(/(.{4})/g, '$1 ').trim(), uri: otpauthUri(b32, me.staff.username) });
    }

    if (action === 'mfa_confirm') {
      if (!['mfa_enroll', 'ready'].includes(me.state) || me.mfa_enabled) return json({ error: 'Start the set-up again.' }, 409);
      const g = await gate(db, 'otp', ip, me.uid);
      if (!g.allowed) return refuse(g);
      const ok = await verifySecondFactor(db, me.uid, str(body.code, 20), false);
      if (!ok) {
        const r = await record(db, req, 'otp', me.uid, false, 'enroll_bad_code', who);
        return json({ error: r.locked_for ? `Too many wrong codes. Try again in ${mins(r.locked_for)}.` : 'That code is not right. Check the phone’s clock is automatic and use the newest code.', code: 'BAD_CODE' }, r.locked_for ? 429 : 400);
      }
      const { error } = await db.from('mfa_factors').update({ confirmed_at: new Date().toISOString() }).eq('staff_id', me.uid);
      if (error) throw error;
      await db.from('mfa_sessions').upsert({ session_id: me.sid, staff_id: me.uid });
      const codes = await issueBackupCodes(db, me.uid);
      await record(db, req, 'otp', me.uid, true, 'two-step sign-in turned on', who);
      return json({ ok: true, backup_codes: codes, state: (await stateOf(db, me.uid, me.sid)).state });
    }

    // ------------------------------------------------------------ two-step: sign in
    if (action === 'mfa_verify') {
      if (me.state !== 'mfa_verify') return json({ ok: true, state: me.state });
      const g = await gate(db, 'otp', ip, me.uid);
      if (!g.allowed) return refuse(g);
      const code = str(body.code, 20) || str(body.backup_code, 20);
      const ok = await verifySecondFactor(db, me.uid, code, true);
      if (!ok) {
        const r = await record(db, req, 'otp', me.uid, false, 'bad_code', who);
        if (r.locked_for > 0) {
          // locked: this half-signed-in session is ended; the password is needed again later
          await db.rpc('auth_end_sessions', { p_uid: me.uid, p_only: me.sid });
          return json({ error: `Too many wrong codes. Two-step sign-in is locked for ${mins(r.locked_for)}.`, code: 'SIGNED_OUT', clear_session: true }, 429);
        }
        return json({ error: `That code is not right.${r.left && r.left <= 2 ? ` ${r.left} ${r.left === 1 ? 'try' : 'tries'} left.` : ''}`, code: 'BAD_CODE' }, 400);
      }
      const { error } = await db.from('mfa_sessions').upsert({ session_id: me.sid, staff_id: me.uid });
      if (error) throw error;
      await record(db, req, 'otp', me.uid, true, ok === 'backup' ? 'ok_backup_code' : 'ok', who);
      const { count } = await db.from('mfa_backup_codes').select('id', { count: 'exact', head: true }).eq('staff_id', me.uid).is('used_at', null);
      return json({ ok: true, used_backup: ok === 'backup', backup_codes_left: count ?? 0, state: (await stateOf(db, me.uid, me.sid)).state });
    }

    // ------------------------------------------------------------ two-step: manage (fully signed in)
    if (action === 'backup_codes' || action === 'mfa_disable') {
      if (me.state !== 'ready') return json({ error: 'Finish signing in first.', code: 'AUTH_' + me.state.toUpperCase() }, 403);
      if (!me.mfa_enabled) return json({ error: 'Two-step sign-in is off.' }, 409);
      if (action === 'mfa_disable' && me.mfa_required) return json({ error: 'Two-step sign-in is required for your role and cannot be turned off.' }, 403);
      const g = await gate(db, 'otp', ip, me.uid);
      if (!g.allowed) return refuse(g);
      if (await verifySecondFactor(db, me.uid, str(body.code, 20), false) !== 'totp') {
        const r = await record(db, req, 'otp', me.uid, false, `${action}_bad_code`, who);
        return json({ error: r.locked_for ? `Too many wrong codes. Try again in ${mins(r.locked_for)}.` : 'That code is not right.', code: 'BAD_CODE' }, r.locked_for ? 429 : 400);
      }
      if (action === 'backup_codes') {
        const codes = await issueBackupCodes(db, me.uid);
        await record(db, req, 'otp', me.uid, true, 'new backup codes', who);
        return json({ ok: true, backup_codes: codes });
      }
      await db.from('mfa_backup_codes').delete().eq('staff_id', me.uid);
      await db.from('mfa_factors').delete().eq('staff_id', me.uid);
      await record(db, req, 'otp', me.uid, true, 'two-step sign-in turned off', who);
      return json({ ok: true });
    }

    // ------------------------------------------------------------ recovery email (owner and farm manager)
    if (action === 'recovery_start' || action === 'recovery_confirm') {
      if (me.state !== 'ready') return json({ error: 'Finish signing in first.', code: 'AUTH_' + me.state.toUpperCase() }, 403);
      if (!RECOVERY_ROLES.includes(me.staff.role)) return json({ error: 'A recovery email is for the owner and the farm manager.' }, 403);
      if (action === 'recovery_start') {
        const email = str(body.email, 254).trim().toLowerCase();
        if (!looksLikeEmail(email)) return json({ error: 'Enter a full email address, like name@gmail.com.' }, 400);
        if (!mailReady()) return json({ error: 'Email is not set up on the server yet. Sage Design Lab can switch it on.', code: 'MAIL_OFF' }, 503);
        const g = await gate(db, 'recovery', ip, me.uid);
        if (!g.allowed) return refuse(g);
        if (await recentCodes(db, me.uid, 'verify_email') >= 5) return json({ error: 'Too many codes this hour. Try again later.' }, 429);
        const code = digits(6);
        await storeCode(db, me.uid, 'verify_email', code, 15, email);
        try {
          await sendAccountMail(email, 'Confirm your Desert Pearl recovery email', [
            `This email is being added to ${me.staff.username} for resetting a forgotten password.`, 'Your code is:', code,
            'Enter it in the app within 15 minutes.'], `verify:${me.uid}:${code}`);
        } catch (e) {
          await record(db, req, 'recovery', me.uid, false, `send failed: ${String(e).slice(0, 120)}`, who, false);
          return json({ error: 'The email could not be sent. Check the address and try again.' }, 502);
        }
        await record(db, req, 'recovery', me.uid, true, `code sent to ${maskEmail(email)}`, who, false);
        return json({ ok: true, sent_to: maskEmail(email) });
      }
      const g = await gate(db, 'otp', ip, me.uid);
      if (!g.allowed) return refuse(g);
      const used = await takeCode(db, me.uid, 'verify_email', str(body.code, 20));
      if (!used || !used.email) {
        const r = await record(db, req, 'otp', me.uid, false, 'recovery_bad_code', who);
        return json({ error: r.locked_for ? `Too many wrong codes. Try again in ${mins(r.locked_for)}.` : 'That code is not right, or it has expired.', code: 'BAD_CODE' }, r.locked_for ? 429 : 400);
      }
      const { error } = await db.from('staff').update({ recovery_email: used.email, recovery_verified_at: new Date().toISOString() }).eq('id', me.uid);
      if (error) throw error;
      await record(db, req, 'recovery', me.uid, true, `recovery email confirmed ${maskEmail(used.email)}`, who, false);
      return json({ ok: true, email: maskEmail(used.email) });
    }

    // ------------------------------------------------------------ passkeys: add, list, remove (fully signed in)
    if (action === 'passkey_add_options' || action === 'passkey_add' || action === 'passkey_list' || action === 'passkey_remove') {
      if (me.state !== 'ready') return json({ error: 'Finish signing in first.', code: 'AUTH_' + me.state.toUpperCase() }, 403);
      const { data: have, error } = await db.from('passkeys').select('id, public_key, sign_count, transports, device, created_at, last_used_at')
        .eq('staff_id', me.uid).order('created_at');
      if (error) throw error;
      if (action === 'passkey_list') {
        return json({ passkeys: (have ?? []).map((k) => ({ id: k.id, device: k.device, created_at: k.created_at, last_used_at: k.last_used_at })) });
      }
      if (action === 'passkey_remove') {
        const id = str(body.id, 1400);
        const { data: gone } = await db.from('passkeys').delete().eq('staff_id', me.uid).eq('id', id).select('device').maybeSingle();
        if (!gone) return json({ error: 'That passkey is already gone.' }, 404);
        await record(db, req, 'passkey', null, true, `removed (${gone.device ?? 'device'})`, who, false);
        return json({ ok: true });
      }
      const rp = rpOf(req);
      if (!rp) return json({ error: 'Fingerprint sign-in works only in the app itself.' }, 400);
      const g = await gate(db, 'passkey_add', ip, me.uid);
      if (!g.allowed) return refuse(g);
      if ((have ?? []).length >= MAX_PASSKEYS) return json({ error: `You already have ${MAX_PASSKEYS} devices with fingerprint sign-in. Remove one first.` }, 409);
      if (action === 'passkey_add_options') {
        const options = await registerOptions(rp.rpID, me.staff, (have ?? []) as Stored[]);
        return json({ options, token: await sealChallenge(await passkeyKey(db), { c: options.challenge, p: 'register', u: me.uid, r: rp.rpID }) });
      }
      const sealed = await openChallenge(await passkeyKey(db), str(body.token, 1000), 'register', me.uid, rp.rpID);
      const response = body.response as { id?: unknown } | undefined;
      if (!sealed || !response || typeof response.id !== 'string' || !await redeem(db, sealed.c, sealed.e)) {
        await record(db, req, 'passkey_add', me.uid, false, 'bad_request', who);
        return json({ error: 'That took too long. Try again.' }, 400);
      }
      let k: Awaited<ReturnType<typeof checkRegistration>> = null;
      const auto = body.auto === true;
      try { k = await checkRegistration(response as never, sealed.c, rp, auto); } catch (e) { console.error('passkey add', String(e).slice(0, 200)); }
      if (!k) {
        await record(db, req, 'passkey_add', me.uid, false, 'not_verified', who);
        return json({ error: 'This phone could not confirm your fingerprint or face. Try again.' }, 400);
      }
      const device = deviceName(clientUa(req));
      const { error: e2 } = await db.from('passkeys').insert({ id: k.id, staff_id: me.uid, public_key: k.public_key, sign_count: k.sign_count,
        transports: k.transports, backed_up: k.backed_up, device });
      if (e2) {
        if (e2.code === '23505') return json({ error: 'This phone already has fingerprint sign-in.' }, 409);
        throw e2;
      }
      await record(db, req, 'passkey_add', null, true, `added (${device}${auto ? ', automatically after sign-in' : ''})`, who, false);
      return json({ ok: true, id: k.id, device });
    }

    return json({ error: 'Unknown action.' }, 400);
  } catch (e) {
    console.error(action, e);
    return json({ error: 'Sign-in is unavailable right now. Try again in a minute.' }, 500);
  }
});
