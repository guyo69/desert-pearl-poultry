// Farm sky (5 Dec 2026): the background follows the farm's day in Nairobi.
// Dawn at collection time, full day at the counters, dusk at close, night after
// about 19:30. Pure: the colours, the sun and moon and how much of the night has
// come, for any moment, in light and in dark mode. The screen part is ui/Sky.tsx.

export type Phase = 'night' | 'dawn' | 'day' | 'dusk';
export interface SkyColours { top: string; mid: string; glow: string; cloud: string; star: string }
export interface SkyState {
  phase: Phase;
  /** minutes since midnight, Nairobi time */
  minute: number;
  light: SkyColours;
  dark: SkyColours;
  /** 0 by day, 1 at full night: how much the stars and moon show */
  night: number;
  /** where the sun or moon sits in the sky box, in % of its width and height; null when below the horizon */
  sun: { x: number; y: number } | null;
  moon: { x: number; y: number } | null;
}

/** The sky at each part of the farm's day. Light mode stays light enough for dark text, dark mode dark enough for light text. */
const PALETTE: Record<Phase, { light: SkyColours; dark: SkyColours }> = {
  night: { light: { top: '#c8cee6', mid: '#e3e4ef', glow: '#ffffff', cloud: '#eef0f8', star: '#6f78a8' },
           dark: { top: '#0b1527', mid: '#0e1a1c', glow: '#dfe8ff', cloud: '#1b2638', star: '#d6defa' } },
  dawn: { light: { top: '#f5cfb2', mid: '#f6e7d4', glow: '#ffd38a', cloud: '#fff4ea', star: '#a88f86' },
          dark: { top: '#2b1d2f', mid: '#1b1c1f', glow: '#e0924f', cloud: '#3a2a35', star: '#b9a3b0' } },
  day: { light: { top: '#a8d5f1', mid: '#e1f0f7', glow: '#fff0b3', cloud: '#ffffff', star: '#8fb3c9' },
         dark: { top: '#0f2a3b', mid: '#10201d', glow: '#c9b27a', cloud: '#1d3546', star: '#9fc2d8' } },
  dusk: { light: { top: '#e4b5c1', mid: '#f4dbc8', glow: '#ffbe78', cloud: '#fde9e1', star: '#9a7f98' },
          dark: { top: '#2d1a28', mid: '#1c1a18', glow: '#e27a4c', cloud: '#3b2533', star: '#c2a5b6' } },
};

/** Minutes since midnight in Nairobi (UTC+3 all year), whatever the phone's own time zone. */
export const nairobiMinute = (d: Date) => ((d.getUTCHours() + 3) % 24) * 60 + d.getUTCMinutes();

/** The day's turning points (Nairobi sunrise is about 06:30 and sunset about 18:45 all year). */
const KEYS: [number, Phase][] = [[0, 'night'], [330, 'night'], [390, 'dawn'], [510, 'day'], [990, 'day'], [1110, 'dusk'], [1170, 'night'], [1440, 'night']];
export const SUNRISE = 390, SUNSET = 1125;

const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
export function mix(a: string, b: string, t: number): string {
  const x = hex(a), y = hex(b);
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
const mixSet = (a: SkyColours, b: SkyColours, t: number): SkyColours =>
  ({ top: mix(a.top, b.top, t), mid: mix(a.mid, b.mid, t), glow: mix(a.glow, b.glow, t), cloud: mix(a.cloud, b.cloud, t), star: mix(a.star, b.star, t) });

/** The part of the day a minute belongs to (for labels and tests). */
export function phaseAt(m: number): Phase {
  if (m < 330 || m >= 1170) return 'night';
  if (m < 450) return 'dawn';
  if (m < 1050) return 'day';
  return 'dusk';
}

export function skyAt(d: Date): SkyState {
  const m = nairobiMinute(d);
  let i = 0;
  while (i < KEYS.length - 2 && m >= KEYS[i + 1][0]) i++;
  const [m0, p0] = KEYS[i], [m1, p1] = KEYS[i + 1];
  const t = m1 > m0 ? (m - m0) / (m1 - m0) : 0;
  const light = mixSet(PALETTE[p0].light, PALETTE[p1].light, t), dark = mixSet(PALETTE[p0].dark, PALETTE[p1].dark, t);
  // night: full from 19:30 to 05:30, fading across dawn and dusk
  const night = m < 330 || m >= 1170 ? 1 : m < 420 ? 1 - (m - 330) / 90 : m >= 1080 ? (m - 1080) / 90 : 0;
  // the sun and moon travel across the right part of the sky, clear of the screen titles on the left
  const arc = (f: number) => ({ x: 64 + f * 32, y: 62 - Math.sin(Math.PI * f) * 52 });
  const sun = m >= SUNRISE - 15 && m <= SUNSET + 15 ? arc(Math.min(1, Math.max(0, (m - SUNRISE) / (SUNSET - SUNRISE)))) : null;
  const sinceSet = (m - SUNSET + 1440) % 1440, nightLen = 1440 - (SUNSET - SUNRISE);
  const moon = sinceSet <= nightLen ? arc(sinceSet / nightLen) : null;
  return { phase: phaseAt(m), minute: m, light, dark, night: Math.round(night * 100) / 100, sun, moon };
}
