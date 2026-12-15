// Reminders nudge, Duolingo style (15 Dec 2026, v1.3.0). Ask at a moment of
// value (right after a save), then a card on Home that backs off each time the
// person says Not now: 2, 7, 14, 30 and 30 days, and never again after the 6th.
// It stops for good once reminders are on. Everything here is per phone.

export type PushState = 'unsupported' | 'denied' | 'on' | 'off';
/** off: one tap turns reminders on. blocked: the phone refused them, show how to allow. install: iPhone in Safari, add to Home Screen first.
 *  check: reminders are on but the last three did not arrive (v1.4.0). */
export type NudgeKind = 'off' | 'blocked' | 'install' | 'check';
export interface NudgeState { n: number; at: number }

export const NUDGE_KEY = 'dpv-nudge';
const OLD_KEY = 'dpv-remind-later';          // v1.1.0 to v1.2.1: the time of the last Not now
export const GAP_DAYS = [2, 7, 14, 30, 30];
export const MAX_ASKS = GAP_DAYS.length + 1; // the first ask and five more
const DAY = 86_400_000;

/** How long the nudge stays hidden after the nth Not now (n from 1). */
export const gapDays = (n: number) => GAP_DAYS[Math.min(Math.max(n, 1), GAP_DAYS.length) - 1];

export function nudgeKind(state: PushState, now: number, s: NudgeState, ios: boolean, standalone: boolean): NudgeKind | null {
  if (state === 'on' || s.n >= MAX_ASKS) return null;
  if (s.n > 0 && now - s.at < gapDays(s.n) * DAY) return null;
  if (state === 'off') return 'off';
  if (state === 'denied') return 'blocked';
  if (state === 'unsupported' && ios && !standalone) return 'install';
  return null;
}

/** Reminders are on but not arriving: the same back-off decides when to say so. */
export function checkKind(notReaching: boolean, now: number, s: NudgeState): NudgeKind | null {
  if (!notReaching || s.n >= MAX_ASKS) return null;
  if (s.n > 0 && now - s.at < gapDays(s.n) * DAY) return null;
  return 'check';
}

/** What the phone tells the farm system about reminders on it (v1.4.0). */
export type PhoneState = 'on' | 'off' | 'blocked' | 'install' | 'unsupported';
export const phoneState = (state: PushState, ios: boolean, standalone: boolean): PhoneState =>
  state === 'denied' ? 'blocked' : state === 'unsupported' && ios && !standalone ? 'install' : state;

/** The ask after a save is only for a phone that can turn reminders on with one tap. */
export const askAfterSave = (state: PushState, now: number, s: NudgeState) => nudgeKind(state, now, s, false, false) === 'off';

export const dismissed = (s: NudgeState, now: number): NudgeState => ({ n: s.n + 1, at: now });

export function readNudge(get: (k: string) => string | null): NudgeState {
  try {
    const j = JSON.parse(get(NUDGE_KEY) || 'null');
    if (j && typeof j.n === 'number' && typeof j.at === 'number') return { n: j.n, at: j.at };
  } catch { /* fall through */ }
  const old = Number(get(OLD_KEY) || 0);
  return old > 0 ? { n: 1, at: old } : { n: 0, at: 0 };
}

export const isIos = (ua: string, touchMac = false) => /iPhone|iPad|iPod/.test(ua) || (touchMac && /Macintosh/.test(ua));
export const isOpera = (ua: string) => /\bOPR\/|Opera|OPiOS|OPT\//.test(ua);

/** How to allow notifications again on this phone, in the words the phone uses. */
export function unblockSteps(ios: boolean, standalone: boolean): string {
  if (ios) return "Open the iPhone's Settings, then Notifications, then Desert Pearl, and turn on Allow Notifications.";
  if (standalone) return "Open the phone's Settings, then Apps, then Desert Pearl, then Notifications, and allow them.";
  return 'Tap the small icon to the left of the web address, then Permissions (or Site settings), then Notifications, and choose Allow.';
}

/** Phone makers whose battery settings can stop reminders (dontkillmyapp.com). */
export type Brand = 'samsung' | 'tecno' | 'infinix' | 'itel' | 'xiaomi' | 'oppo' | 'other';
export const BRANDS: [Brand, string][] = [['samsung', 'Samsung'], ['tecno', 'Tecno'], ['infinix', 'Infinix'], ['itel', 'itel'], ['xiaomi', 'Xiaomi or Redmi'], ['oppo', 'Oppo'], ['other', 'Other']];

/** The maker from the phone model that Chrome reports (e.g. "SM-A145F", "TECNO KI5k", "Infinix X6525"). */
export function brandOf(model: string): Brand | null {
  const m = model.trim();
  if (!m) return null;
  if (/^SM-|^Galaxy|samsung/i.test(m)) return 'samsung';
  if (/^TECNO/i.test(m)) return 'tecno';
  if (/^Infinix/i.test(m)) return 'infinix';
  if (/^itel/i.test(m)) return 'itel';
  if (/^(Redmi|POCO|Mi |Xiaomi|M2\d{3}|2\d{3}[A-Z0-9]{4,})/i.test(m)) return 'xiaomi';
  if (/^(CPH|OPPO|RMX)/i.test(m)) return 'oppo';
  return 'other';
}

/** Steps so the phone does not stop reminders to save battery. The names differ a little between phones. */
export function batterySteps(b: Brand): string[] {
  switch (b) {
    case 'samsung': return ["Open Settings, then Apps, then Chrome.", "Tap Battery and choose Unrestricted.", "Do the same for Desert Pearl if it is in the list."];
    case 'tecno': case 'infinix': case 'itel': return [
      "Open Settings, then Battery (or Phone Master), and turn off power saving for Chrome.",
      "In Phone Master, allow Chrome to start on its own (Auto-start).",
      "Turn off Block push notifications when screen is off, and Sleep when screen is off.",
    ];
    case 'xiaomi': return ["Open Settings, then Apps, then Manage apps, then Chrome.", "Turn on Autostart.", "Tap Battery saver and choose No restrictions."];
    case 'oppo': return ["Open Settings, then Battery, then the list of apps.", "Tap Chrome and allow background activity and auto launch."];
    default: return ["Open Settings, then Apps, then Chrome.", "Tap Battery and allow it to run in the background with no restrictions."];
  }
}
