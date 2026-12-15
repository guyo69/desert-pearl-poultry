// Reminders that arrive (v1.4.0): one-time codes, receipts and the Staff list status.
import { newCode, notReaching, readReceipt, reminderStatus, sha256Hex, type Phone, type Send } from '../_shared/reminders.ts';
function assert(v: unknown, msg = 'assertion failed'): asserts v { if (!v) throw new Error(msg); }
function assertEquals(a: unknown, b: unknown, msg = '') { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg} ${JSON.stringify(a)} != ${JSON.stringify(b)}`); }

const now = Date.parse('2026-12-15T18:00:00Z');
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const send = (sub: number, min: number, received: boolean, accepted = true): Send => ({ subscription_id: sub, sent_at: ago(min), accepted, received_at: received ? ago(min - 1) : null });
const phone = (sub: number | null, state = 'on', firstMin = 10_000, seenMin = 60): Phone => ({ phone: 'abcdefgh12', state, subscription_id: sub, first_seen: ago(firstMin), seen_at: ago(seenMin) });

Deno.test('a code travels in the push; only its hash is kept', async () => {
  const c = await newCode();
  assert(/^[0-9a-f]{32}$/.test(c.code));
  assertEquals(c.hash, await sha256Hex(c.code));
  assert(c.hash !== c.code);
  assert((await newCode()).code !== c.code, 'a new code every push');
});

Deno.test('only a well-formed receipt is read', () => {
  const tok = 'a'.repeat(32);
  assertEquals(readReceipt({ sid: 5, tok }), { sid: 5, tok });
  for (const bad of [null, 'x', { sid: '5', tok }, { sid: 0, tok }, { sid: -1, tok }, { sid: 1.5, tok }, { sid: 5, tok: 'A'.repeat(32) }, { sid: 5, tok: 'a'.repeat(31) }, { sid: 5 }]) {
    assertEquals(readReceipt(bad), null);
  }
});

Deno.test('not reaching: the last three accepted sends older than 15 minutes, none received', () => {
  const since = ago(10_000);
  assert(notReaching([send(1, 300, false), send(1, 200, false), send(1, 100, false)], 1, since, now));
  assert(!notReaching([send(1, 300, false), send(1, 200, true), send(1, 100, false)], 1, since, now), 'one arrived');
  assert(!notReaching([send(1, 200, false), send(1, 100, false)], 1, since, now), 'only two so far');
  assert(!notReaching([send(1, 300, false), send(1, 200, false), send(1, 5, false)], 1, since, now), 'the newest is too fresh to judge');
  assert(notReaching([send(1, 900, true), send(1, 300, false), send(1, 200, false), send(1, 100, false)], 1, since, now), 'an older receipt does not count');
  assert(!notReaching([send(1, 300, false), send(1, 200, false, false), send(1, 100, false)], 1, since, now), 'refused by the push service is not a missed receipt');
  assert(!notReaching([send(1, 300, false), send(1, 200, false), send(1, 100, false)], 1, ago(250), now), 'sends before the phone first reported are not judged');
  assert(!notReaching([send(2, 300, false), send(2, 200, false), send(2, 100, false)], 1, since, now), 'another phone');
});

Deno.test('the Staff list status', () => {
  const lost = [send(1, 300, false), send(1, 200, false), send(1, 100, false)];
  assertEquals(reminderStatus([{ id: 1 }], [phone(1)], [send(1, 100, true)], now), { status: 'on', last_received: ago(99) });
  assertEquals(reminderStatus([{ id: 1 }], [phone(1)], lost, now).status, 'not_reaching');
  assertEquals(reminderStatus([{ id: 1 }], [], lost, now).status, 'on', 'a phone on an older version is not judged');
  assertEquals(reminderStatus([{ id: 1 }, { id: 2 }], [phone(1), phone(2)], [...lost, send(2, 100, true)], now).status, 'on', 'one phone still gets them');
  assertEquals(reminderStatus([], [phone(null, 'blocked')], [], now).status, 'blocked');
  assertEquals(reminderStatus([], [phone(null, 'install')], [], now).status, 'install');
  assertEquals(reminderStatus([], [phone(null, 'off')], [], now).status, 'off');
  assertEquals(reminderStatus([], [], [], now), { status: 'off', last_received: null });
  assertEquals(reminderStatus([], [phone(null, 'blocked', 99_999, 90 * 1440)], [], now).status, 'off', 'a phone not seen for 60 days is left out');
});
