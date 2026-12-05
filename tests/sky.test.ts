// Farm sky: the background follows the farm's day in Nairobi, stays readable in light and dark, and changes smoothly.
import { describe, expect, it } from 'vitest';
import { nairobiMinute, phaseAt, skyAt } from '../src/lib/sky';

const at = (hhmm: string) => new Date(`2026-12-05T${hhmm}:00+03:00`);
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const everyMinute = Array.from({ length: 1440 }, (_, m) => new Date(Date.UTC(2026, 11, 4, 21, 0) + m * 60_000));   // 00:00 to 23:59 Nairobi

describe('farm sky', () => {
  it('reads Nairobi time whatever the phone says', () => {
    expect(nairobiMinute(new Date('2026-12-05T03:00:00Z'))).toBe(360);
    expect(nairobiMinute(new Date('2026-12-05T22:30:00Z'))).toBe(90);
  });
  it('follows the farm day', () => {
    expect(skyAt(at('04:00')).phase).toBe('night');
    expect(skyAt(at('06:45')).phase).toBe('dawn');
    expect(skyAt(at('12:00')).phase).toBe('day');
    expect(skyAt(at('17:45')).phase).toBe('dusk');
    expect(skyAt(at('20:00')).phase).toBe('night');
    expect(phaseAt(0)).toBe('night');
  });
  it('puts the sun up by day and the moon up by night', () => {
    const noon = skyAt(at('12:30')), night = skyAt(at('00:00'));
    expect(noon.sun).not.toBeNull(); expect(noon.sun!.y).toBeLessThan(15); expect(Math.abs(noon.sun!.x - 50)).toBeLessThan(6);
    expect(noon.moon).toBeNull(); expect(noon.night).toBe(0);
    expect(night.sun).toBeNull(); expect(night.moon).not.toBeNull(); expect(night.night).toBe(1);
    expect(skyAt(at('06:15')).sun!.y).toBeGreaterThan(55);   // low at sunrise
  });
  it('changes smoothly, minute to minute, over the whole day', () => {
    let prev = skyAt(everyMinute[0]);
    for (const d of everyMinute.slice(1)) {
      const k = skyAt(d);
      for (const key of ['top', 'mid'] as const) for (const mode of ['light', 'dark'] as const) {
        const a = prev[mode][key], b = k[mode][key];
        for (const i of [1, 3, 5]) expect(Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16))).toBeLessThanOrEqual(3);
      }
      expect(Math.abs(k.night - prev.night)).toBeLessThanOrEqual(0.021);
      prev = k;
    }
  });
  it('keeps the screen titles readable on the sky at every minute, in light and dark', () => {
    for (const d of everyMinute) {
      const k = skyAt(d);
      for (const c of [k.light.top, k.light.mid]) { expect(contrast('#18201B', c)).toBeGreaterThan(7); expect(contrast('#5E6A62', c)).toBeGreaterThan(3); }
      for (const c of [k.dark.top, k.dark.mid]) { expect(contrast('#EFF3EE', c)).toBeGreaterThan(7); expect(contrast('#9AA59D', c)).toBeGreaterThan(4.5); }
    }
  });
});
