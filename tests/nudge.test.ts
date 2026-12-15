import { describe, expect, it } from 'vitest';
import { MAX_ASKS, askAfterSave, checkKind, phoneState, batterySteps, brandOf, dismissed, gapDays, isIos, isOpera, nudgeKind, readNudge, unblockSteps } from '../src/lib/nudge';

const DAY = 86_400_000, now = Date.UTC(2026, 11, 15, 16);
const fresh = { n: 0, at: 0 };

describe('reminders nudge, Duolingo style', () => {
  it('shows from the first visit, with no save needed', () => {
    expect(nudgeKind('off', now, fresh, false, false)).toBe('off');
  });
  it('stops for good once reminders are on', () => {
    expect(nudgeKind('on', now, fresh, false, true)).toBeNull();
  });
  it('backs off 2, 7, 14, 30 and 30 days after each Not now', () => {
    expect([1, 2, 3, 4, 5].map(gapDays)).toEqual([2, 7, 14, 30, 30]);
    let s = dismissed(fresh, now);
    expect(nudgeKind('off', now + 1 * DAY, s, false, false)).toBeNull();
    expect(nudgeKind('off', now + 2 * DAY, s, false, false)).toBe('off');
    s = dismissed(s, now);
    expect(nudgeKind('off', now + 6 * DAY, s, false, false)).toBeNull();
    expect(nudgeKind('off', now + 7 * DAY, s, false, false)).toBe('off');
  });
  it('asks six times at most', () => {
    expect(MAX_ASKS).toBe(6);
    expect(nudgeKind('off', now + 400 * DAY, { n: 5, at: now }, false, false)).toBe('off');
    expect(nudgeKind('off', now + 400 * DAY, { n: 6, at: now }, false, false)).toBeNull();
  });
  it('the ask after a save follows the same back-off, and only when one tap turns reminders on', () => {
    expect(askAfterSave('off', now, fresh)).toBe(true);
    expect(askAfterSave('off', now + DAY, dismissed(fresh, now))).toBe(false);
    expect(askAfterSave('denied', now, fresh)).toBe(false);
    expect(askAfterSave('unsupported', now, fresh)).toBe(false);
    expect(askAfterSave('on', now, fresh)).toBe(false);
  });
  it('carries over a Not now from before v1.3.0', () => {
    expect(readNudge((k) => (k === 'dpv-remind-later' ? String(now) : null))).toEqual({ n: 1, at: now });
    expect(readNudge(() => null)).toEqual(fresh);
    expect(readNudge((k) => (k === 'dpv-nudge' ? JSON.stringify({ n: 3, at: now }) : String(now - DAY)))).toEqual({ n: 3, at: now });
    expect(readNudge((k) => (k === 'dpv-nudge' ? '{bad' : null))).toEqual(fresh);
  });
  it('a phone that blocked notifications gets the steps to allow them', () => {
    expect(nudgeKind('denied', now, fresh, false, true)).toBe('blocked');
    expect(unblockSteps(false, true)).toMatch(/Settings, then Apps, then Desert Pearl/);
    expect(unblockSteps(false, false)).toMatch(/left of the web address/);
    expect(unblockSteps(true, true)).toMatch(/iPhone's Settings/);
  });
  it('an iPhone in Safari is told to add the app to the Home Screen', () => {
    expect(nudgeKind('unsupported', now, fresh, true, false)).toBe('install');
    expect(nudgeKind('unsupported', now, fresh, true, true)).toBeNull();
    expect(nudgeKind('unsupported', now, fresh, false, false)).toBeNull();
  });
  it('knows iPhones, Opera, and the phone makers common in Kenya', () => {
    expect(isIos('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe(true);
    expect(isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', true)).toBe(true);
    expect(isIos('Mozilla/5.0 (Linux; Android 14; K)')).toBe(false);
    expect(isOpera('Mozilla/5.0 (Linux; Android 13; K) Chrome/130.0 Mobile Safari/537.36 OPR/86.0')).toBe(true);
    expect(isOpera('Mozilla/5.0 (Linux; Android 13; K) Chrome/130.0 Mobile Safari/537.36')).toBe(false);
    expect(brandOf('SM-A145F')).toBe('samsung');
    expect(brandOf('TECNO KI5k')).toBe('tecno');
    expect(brandOf('Infinix X6525')).toBe('infinix');
    expect(brandOf('itel A665L')).toBe('itel');
    expect(brandOf('Redmi Note 13')).toBe('xiaomi');
    expect(brandOf('CPH2591')).toBe('oppo');
    expect(brandOf('Pixel 8')).toBe('other');
    expect(brandOf('')).toBeNull();
  });
  it('the words follow the app rules', () => {
    const all = [unblockSteps(true, true), unblockSteps(false, true), unblockSteps(false, false),
      ...(['samsung', 'tecno', 'infinix', 'itel', 'xiaomi', 'oppo', 'other'] as const).flatMap(batterySteps)];
    for (const t of all) expect(t).not.toMatch(/—|!|n\/a/);
  });
  it('says so when reminders are on but not arriving, with the same back-off', () => {
    expect(checkKind(true, now, fresh)).toBe('check');
    expect(checkKind(false, now, fresh)).toBeNull();
    expect(checkKind(true, now + DAY, dismissed(fresh, now))).toBeNull();
    expect(checkKind(true, now + 2 * DAY, dismissed(fresh, now))).toBe('check');
    expect(checkKind(true, now, { n: 6, at: 0 })).toBeNull();
  });
  it('tells the farm system how reminders stand on the phone', () => {
    expect(phoneState('on', false, true)).toBe('on');
    expect(phoneState('off', false, false)).toBe('off');
    expect(phoneState('denied', true, true)).toBe('blocked');
    expect(phoneState('unsupported', true, false)).toBe('install');
    expect(phoneState('unsupported', false, false)).toBe('unsupported');
  });
});
