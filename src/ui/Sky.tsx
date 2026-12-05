// Farm sky (5 Dec 2026): a fixed layer behind every screen whose sky follows the
// farm's day in Nairobi (lib/sky.ts). Only colour and slow transforms: the clouds
// drift with transform alone, nothing blurred is moved, and the sky is repainted
// once a minute. It stops when the app is in the background and keeps still for
// people who turn motion off.
import { useEffect, useRef } from 'react';
import { skyAt } from '../lib/sky';

/** Fixed star positions (the same on every phone), drawn once as one background. */
const STARS = (() => {
  let s = 11; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  // stars stay off the left of the sky, where the screen titles sit, except in the strip behind the top bar
  const star = (x: number, y: number) => { const z = r() < 0.2 ? 1.6 : 1; return `radial-gradient(${z}px ${z}px at ${x.toFixed(1)}% ${y.toFixed(1)}%, var(--sk-star) 99%, transparent)`; };
  return [...Array.from({ length: 34 }, () => star(60 + r() * 40, r() * 46)), ...Array.from({ length: 10 }, () => star(r() * 60, r() * 7))].join(',');
})();

export function Sky({ now }: { now?: () => Date }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const paint = () => {
      const b = el.current; if (!b) return;
      const k = skyAt(now ? now() : new Date()), st = b.style;
      for (const [mode, c] of [['l', k.light], ['d', k.dark]] as const) {
        st.setProperty(`--sk${mode}-top`, c.top); st.setProperty(`--sk${mode}-mid`, c.mid); st.setProperty(`--sk${mode}-glow`, c.glow);
        st.setProperty(`--sk${mode}-cloud`, c.cloud); st.setProperty(`--sk${mode}-star`, c.star);
      }
      st.setProperty('--sk-night', String(k.night));
      st.setProperty('--sun-x', `${k.sun?.x ?? -50}%`); st.setProperty('--sun-y', `${k.sun?.y ?? 120}%`); st.setProperty('--sun-on', k.sun ? '1' : '0');
      st.setProperty('--moon-x', `${k.moon?.x ?? -50}%`); st.setProperty('--moon-y', `${k.moon?.y ?? 120}%`); st.setProperty('--moon-on', k.moon ? '1' : '0');
      b.dataset.phase = k.phase;
    };
    paint();
    const every = window.setInterval(paint, 60_000);
    const vis = () => { document.documentElement.toggleAttribute('data-bg-paused', document.visibilityState !== 'visible'); if (document.visibilityState === 'visible') paint(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(every); document.removeEventListener('visibilitychange', vis); document.documentElement.removeAttribute('data-bg-paused'); };
  }, [now]);
  return <div className="sky" ref={el} aria-hidden="true">
    <div className="sky-box">
      <i className="sky-stars" style={{ backgroundImage: STARS }} />
      <i className="sky-sun" /><i className="sky-moon" />
      <i className="sky-cloud c1" /><i className="sky-cloud c2" /><i className="sky-cloud c3" />
    </div>
  </div>;
}
