// The gateway: cookies, CSRF checks, refresh, routing and error mapping,
// against a fake Supabase.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import handler, { badOrigin } from '../api/gateway';

const ORIGIN = 'https://farm.example.com';
const jwt = (expSecondsFromNow: number) =>
  `h.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expSecondsFromNow, session_id: 's1' })).replace(/=+$/, '')}.sig`;

type Call = { url: string; init: RequestInit };
let calls: Call[] = [];
let upstream: (url: string, init: RequestInit) => Response;

beforeEach(() => {
  process.env.SUPABASE_URL = 'https://proj.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon';
  process.env.DPV_GATEWAY_SECRET = 'gw-secret';
  calls = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { calls.push({ url, init }); return upstream(url, init); });
});
afterEach(() => vi.unstubAllGlobals());

const req = (route: string, body: unknown = {}, headers: Record<string, string> = {}, method = 'POST') =>
  new Request(`${ORIGIN}/api/gateway?r=${route}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-dpv': '1', origin: ORIGIN, 'sec-fetch-site': 'same-origin', 'x-real-ip': '41.90.1.2', ...headers },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });
const ok = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
const setCookies = (r: Response) => (r.headers as Headers & { getSetCookie(): string[] }).getSetCookie();
const hdr = (c: Call, k: string) => (c.init.headers as Record<string, string>)[k];

describe('CSRF and origin checks', () => {
  it('refuses requests without the X-DPV header, cross-origin or cross-site', async () => {
    expect(badOrigin(req('auth/login', {}, { 'x-dpv': '' }))).toMatch(/X-DPV/);
    expect(badOrigin(req('auth/login', {}, { origin: 'https://evil.example' }))).toMatch(/cross-origin/);
    expect(badOrigin(req('auth/login', {}, { 'sec-fetch-site': 'cross-site' }))).toMatch(/cross-site/);
    expect(badOrigin(req('auth/login', {}, { 'content-type': 'text/plain' }))).toMatch(/JSON/);
    const r = await handler(req('rpc/dashboard', {}, { origin: 'https://evil.example' }));
    expect(r.status).toBe(403);
    expect(calls).toHaveLength(0);
  });
});

describe('sign-in', () => {
  it('moves tokens into HttpOnly, Secure, SameSite=Strict cookies and never returns them', async () => {
    upstream = () => ok({ state: 'ready', session: { access_token: jwt(3600), refresh_token: 'rt1', expires_in: 3600 } });
    const r = await handler(req('auth/login', { username: 'van', password: 'x' }));
    const j = await r.json();
    expect(j).toEqual({ state: 'ready' });
    expect(JSON.stringify(j)).not.toContain('rt1');
    const c = setCookies(r);
    expect(c).toHaveLength(2);
    for (const x of c) expect(x).toMatch(/^__Host-dpv_(at|rt)=.+; Path=\/; Max-Age=43200; HttpOnly; Secure; SameSite=Strict$/);
    // the auth function got the gateway secret, the real IP and the action
    expect(calls[0].url).toBe('https://proj.supabase.co/functions/v1/auth');
    expect(hdr(calls[0], 'x-dpv-gateway')).toBe('gw-secret');
    expect(hdr(calls[0], 'x-dpv-client-ip')).toBe('41.90.1.2');
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ action: 'login', username: 'van' });
    expect(hdr(calls[0], 'Authorization')).toBeUndefined();
  });

  it('fingerprint sign-in: public, sends the app address, and its session goes into the same cookies', async () => {
    upstream = () => ok({ state: 'ready', credential: 'cred1', session: { access_token: jwt(3600), refresh_token: 'rt2', expires_in: 3600 } });
    const r = await handler(req('auth/passkey_login', { token: 't', response: { id: 'cred1' } }));
    expect(await r.json()).toEqual({ state: 'ready', credential: 'cred1' });
    expect(setCookies(r)).toHaveLength(2);
    expect(hdr(calls[0], 'x-dpv-origin')).toBe(ORIGIN);
    expect(hdr(calls[0], 'Authorization')).toBeUndefined();
    // adding one needs a session
    calls = [];
    const r2 = await handler(req('auth/passkey_add_options'));
    expect(r2.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('clears the cookies on sign-out', async () => {
    upstream = () => ok({ ok: true, clear_session: true });
    const r = await handler(req('auth/logout', {}, { cookie: `__Host-dpv_at=${jwt(3600)}; __Host-dpv_rt=rt1` }));
    expect(await r.json()).toEqual({ ok: true });
    expect(setCookies(r).every((c) => c.includes('Max-Age=0'))).toBe(true);
    expect(hdr(calls[0], 'Authorization')).toMatch(/^Bearer h\./);
  });

  it('passes rate-limit answers through with Retry-After', async () => {
    upstream = () => new Response(JSON.stringify({ error: 'Too many', code: 'RATE_LIMITED' }), { status: 429, headers: { 'retry-after': '900' } });
    const r = await handler(req('auth/login', { username: 'van', password: 'x' }));
    expect(r.status).toBe(429);
    expect(r.headers.get('retry-after')).toBe('900');
  });

  it('lets a forgotten-password reset through without a session, and never sets cookies for it', async () => {
    upstream = () => ok({ ok: true, message: 'If this account has a recovery email, a 6-digit code is on its way.' });
    const r = await handler(req('auth/reset_request', { username: 'owner' }));
    expect(r.status).toBe(200);
    expect(setCookies(r)).toHaveLength(0);
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ action: 'reset_request', username: 'owner' });
    expect(hdr(calls[0], 'Authorization')).toBeUndefined();
    upstream = () => ok({ ok: true });
    expect((await handler(req('auth/reset_confirm', { username: 'owner', code: 'ABCDE-FGHJK', new_password: 'x' }))).status).toBe(200);
  });

  it('needs a session to add a recovery email', async () => {
    const r = await handler(req('auth/recovery_start', { email: 'a@b.co' }));
    expect(r.status).toBe(401);
  });

  it('rejects unknown auth actions without calling Supabase', async () => {
    const r = await handler(req('auth/delete_everything'));
    expect(r.status).toBe(404);
    expect(calls).toHaveLength(0);
  });
});

describe('data calls', () => {
  it('needs a session', async () => {
    const r = await handler(req('rpc/dashboard', { p_days: 90 }));
    expect(r.status).toBe(401);
    expect((await r.json()).code).toBe('SIGNED_OUT');
    expect(calls).toHaveLength(0);
  });

  it('only allows the app\'s own database functions', async () => {
    for (const bad of ['rpc/auth_check', 'rpc/_require', 'rpc/staff_directory', 'rpc/../staff', 'rest/staff']) {
      const r = await handler(req(bad, {}, { cookie: `__Host-dpv_at=${jwt(3600)}` }));
      expect(r.status, bad).toBe(404);
    }
    expect(calls).toHaveLength(0);
  });

  it('forwards the change counter and the shop sheet, but not internal helpers', async () => {
    upstream = () => ok({ v: 3, day: '2026-11-01' });
    for (const good of ['rpc/data_version', 'rpc/shop_day', 'rpc/gaps', 'rpc/rpc_mark_day']) {
      const r = await handler(req(good, {}, { cookie: `__Host-dpv_at=${jwt(3600)}` }));
      expect(r.status, good).toBe(200);
    }
    for (const bad of ['rpc/_stock4', 'rpc/_rebase', 'rpc/farm_daily2', 'rpc/completeness', 'rpc/weekly_facts', 'rpc/digest_entries',
                       'rpc/mail_claim', 'rpc/mail_finish', 'rpc/digest_enqueue', 'rpc/mail_recipients', 'rpc/daily_checks']) {
      const r = await handler(req(bad, {}, { cookie: `__Host-dpv_at=${jwt(3600)}` }));
      expect(r.status, bad).toBe(404);
    }
    expect(calls).toHaveLength(4);
  });

  it('calls PostgREST with the cookie token', async () => {
    upstream = () => ok({ today: '2026-10-30' });
    const r = await handler(req('rpc/dashboard', { p_days: 90 }, { cookie: `__Host-dpv_at=${jwt(3600)}; __Host-dpv_rt=rt1` }));
    expect(r.status).toBe(200);
    expect(calls[0].url).toBe('https://proj.supabase.co/rest/v1/rpc/dashboard');
    expect(hdr(calls[0], 'Authorization')).toMatch(/^Bearer /);
    expect(setCookies(r)).toHaveLength(0);
  });

  it('refreshes an expiring token and sets new cookies', async () => {
    upstream = (url) => url.includes('/auth/v1/token') ? ok({ access_token: jwt(3600), refresh_token: 'rt2' }) : ok([]);
    const r = await handler(req('rpc/activity', {}, { cookie: `__Host-dpv_at=${jwt(30)}; __Host-dpv_rt=rt1` }));
    expect(r.status).toBe(200);
    expect(calls[0].url).toContain('grant_type=refresh_token');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ refresh_token: 'rt1' });
    expect(setCookies(r).some((c) => c.startsWith('__Host-dpv_rt=rt2;'))).toBe(true);
  });

  it('signs out when the refresh token is refused', async () => {
    upstream = () => ok({ error: 'invalid' }, 400);
    const r = await handler(req('rpc/dashboard', {}, { cookie: '__Host-dpv_rt=old' }));
    expect(r.status).toBe(401);
    expect(setCookies(r).every((c) => c.includes('Max-Age=0'))).toBe(true);
  });

  it('turns the database session gate into codes the app acts on', async () => {
    upstream = () => ok({ code: '42501', message: 'AUTH_MFA: Enter the code from your authenticator app.' }, 403);
    let r = await handler(req('rpc/dashboard', {}, { cookie: `__Host-dpv_at=${jwt(3600)}` }));
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({ code: 'AUTH_MFA', error: 'Enter the code from your authenticator app.' });
    expect(setCookies(r)).toHaveLength(0);
    upstream = () => ok({ code: '42501', message: 'AUTH_SIGNED_OUT: Your session has ended. Sign in again.' }, 403);
    r = await handler(req('rpc/dashboard', {}, { cookie: `__Host-dpv_at=${jwt(3600)}` }));
    expect(setCookies(r).every((c) => c.includes('Max-Age=0'))).toBe(true);
  });

  it('passes ordinary validation errors as plain messages', async () => {
    upstream = () => ok({ code: 'P0001', message: 'Only 30 eggs in stock' }, 400);
    const r = await handler(req('rpc/rpc_sale', {}, { cookie: `__Host-dpv_at=${jwt(3600)}` }));
    expect(r.status).toBe(400);
    expect((await r.json()).error).toBe('Only 30 eggs in stock');
  });

  it('refuses oversized bodies', async () => {
    const r = await handler(req('rpc/rpc_sale', { x: 'a'.repeat(70_000) }, { cookie: `__Host-dpv_at=${jwt(3600)}` }));
    expect(r.status).toBe(413);
  });
});

describe('the email opt-out link is gone (digest repealed 3 Nov 2026)', () => {
  it('is refused like any other call without the app\'s headers, and never reaches Supabase', async () => {
    const r = await handler(new Request(`${ORIGIN}/api/gateway?r=optout&s=x&t=y`, { method: 'GET' }));
    expect(r.status).toBe(403);
    expect(calls).toHaveLength(0);
  });
});

describe('reminder receipts (v1.4.0)', () => {
  const tok = 'a'.repeat(32);
  it('passes a well-formed receipt to push-notify with the gateway secret, without a session', async () => {
    upstream = () => ok({ ok: true });
    const r = await handler(req('push-receipt', { receipt: { sid: 42, tok, extra: 'dropped' } }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://proj.supabase.co/functions/v1/push-notify');
    expect(hdr(calls[0], 'x-dpv-gateway')).toBe('gw-secret');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ receipt: { sid: 42, tok } });
    expect(setCookies(r)).toHaveLength(0);
  });
  it('refuses a malformed receipt without calling Supabase', async () => {
    for (const receipt of [undefined, { sid: '42', tok }, { sid: 42, tok: 'short' }, { sid: 1.5, tok }, { sid: 42, tok: 'Z'.repeat(32) }]) {
      const r = await handler(req('push-receipt', { receipt }));
      expect(r.status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });
  it('keeps the same CSRF checks as every other route', async () => {
    const r = await handler(req('push-receipt', { receipt: { sid: 1, tok } }, { origin: 'https://evil.example' }));
    expect(r.status).toBe(403);
    expect(calls).toHaveLength(0);
  });
});
