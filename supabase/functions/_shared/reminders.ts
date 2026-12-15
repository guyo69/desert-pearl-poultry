// Reminders that arrive (15 Dec 2026, v1.4.0): one-time codes on every push,
// and how reminders stand for each person on the owner's Staff list.
// no import of util.ts: it reads the function's settings when loaded, and this file is tested on its own
const hex = (buf: ArrayBuffer | Uint8Array) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const randomHex = (bytes: number) => hex(crypto.getRandomValues(new Uint8Array(bytes)));

export async function sha256Hex(s: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
}

/** A one-time code for one push: the code goes in the push, only its hash is kept. */
export async function newCode(): Promise<{ code: string; hash: string }> {
  const code = randomHex(16);
  return { code, hash: await sha256Hex(code) };
}

/** A receipt as the phone sends it: { sid: number, tok: 32 hex characters }. */
export function readReceipt(v: unknown): { sid: number; tok: string } | null {
  if (!v || typeof v !== 'object') return null;
  const { sid, tok } = v as Record<string, unknown>;
  if (typeof sid !== 'number' || !Number.isSafeInteger(sid) || sid <= 0) return null;
  if (typeof tok !== 'string' || !/^[0-9a-f]{32}$/.test(tok)) return null;
  return { sid, tok };
}

export interface Send { subscription_id: number | null; sent_at: string; accepted: boolean | null; received_at: string | null }
export interface Phone { phone: string; state: string; subscription_id: number | null; first_seen: string; seen_at: string }
export type ReminderStatus = 'on' | 'off' | 'blocked' | 'install' | 'not_reaching';

const QUIET_MS = 15 * 60_000;

/** Same rule as _push_not_reaching in migration 40: the last three accepted sends, each older than 15 minutes, none received. */
export function notReaching(sends: Send[], sub: number, since: string, now: number): boolean {
  const from = Date.parse(since);
  const last3 = sends
    .filter((s) => s.subscription_id === sub && s.accepted && Date.parse(s.sent_at) >= from && Date.parse(s.sent_at) < now - QUIET_MS)
    .sort((a, b) => Date.parse(b.sent_at) - Date.parse(a.sent_at)).slice(0, 3);
  return last3.length === 3 && last3.every((s) => !s.received_at);
}

/**
 * One person's reminders, from their phones' subscriptions, what each phone
 * last said, and the sends of the last 30 days. Phones not seen for 60 days are left out.
 */
export function reminderStatus(subs: { id: number }[], phones: Phone[], sends: Send[], now: number): { status: ReminderStatus; last_received: string | null } {
  const recent = phones.filter((p) => Date.parse(p.seen_at) > now - 60 * 86_400_000);
  const last = sends.map((s) => s.received_at).filter((x): x is string => !!x).sort((a, b) => Date.parse(a) - Date.parse(b)).pop() ?? null;
  if (subs.length) {
    // a subscription is judged only once a phone running this version has reported it (older versions sent no receipts)
    const judged = subs.map((s) => recent.find((p) => p.subscription_id === s.id)).map((p, i) => p ? notReaching(sends, subs[i].id, p.first_seen, now) : false);
    return { status: judged.every(Boolean) ? 'not_reaching' : 'on', last_received: last };
  }
  const states = recent.sort((a, b) => Date.parse(b.seen_at) - Date.parse(a.seen_at)).map((p) => p.state);
  const status: ReminderStatus = states.includes('blocked') ? 'blocked' : states.includes('install') ? 'install' : 'off';
  return { status, last_received: last };
}
