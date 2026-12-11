// Passkey building blocks (11 Dec 2026):  deno test supabase/functions/tests
// The full phone flow (add, sign in, replay, a second key on the same phone) was checked against
// Chromium's virtual authenticator; these cover the parts that decide who and where.
import { CHALLENGE_MS, deviceName, openChallenge, relyingParty, sealChallenge } from '../_shared/passkey.ts';
function assert(v: unknown, msg = 'assertion failed'): asserts v { if (!v) throw new Error(msg); }

Deno.test('passkeys work only on the app\'s own addresses', () => {
  assert(relyingParty('https://desert-pearl-poultry.vercel.app')?.rpID === 'desert-pearl-poultry.vercel.app');
  assert(relyingParty('https://desert-pearl-poultry-git-main-halkano.vercel.app'), 'preview');
  for (const bad of ['https://desert-pearl-poultry-evil.vercel.app', 'https://evil.vercel.app', 'http://desert-pearl-poultry.vercel.app',
    'https://desert-pearl-poultry.vercel.app.evil.com', 'https://desert-pearl-poultry.vercel.app/x', 'null', '']) assert(!relyingParty(bad), bad);
  assert(relyingParty('https://eggs.example.com', ['https://eggs.example.com'])?.rpID === 'eggs.example.com', 'listed custom domain');
});

Deno.test('a sealed challenge opens only for its purpose, person, address and time', async () => {
  const k = 'x'.repeat(64), now = Date.now();
  const t = await sealChallenge(k, { c: 'abc', p: 'register', u: 'u1', r: 'a.vercel.app' }, now);
  assert((await openChallenge(k, t, 'register', 'u1', 'a.vercel.app', now))?.c === 'abc');
  assert(!await openChallenge(k, t, 'login', 'u1', 'a.vercel.app', now), 'purpose');
  assert(!await openChallenge(k, t, 'register', 'u2', 'a.vercel.app', now), 'person');
  assert(!await openChallenge(k, t, 'register', 'u1', 'b.vercel.app', now), 'address');
  assert(!await openChallenge(k, t, 'register', 'u1', 'a.vercel.app', now + CHALLENGE_MS + 1), 'time');
  assert(!await openChallenge('y'.repeat(64), t, 'register', 'u1', 'a.vercel.app', now), 'key');
  assert(!await openChallenge(k, t.slice(0, -2) + 'AA', 'register', 'u1', 'a.vercel.app', now), 'forged');
});

Deno.test('device names people can recognise', () => {
  assert(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1') === 'iPhone, Safari');
  assert(deviceName('Mozilla/5.0 (Linux; Android 14; SM-A156E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36') === 'Android phone, Chrome');
  assert(deviceName('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0') === 'Windows computer, Edge');
});
