// Container transform (4 Dec 2026): what opens grows out of what was tapped, and
// closes back into it. A form or a card's detail grows from the tile or card; a
// screen opens from the tab or card that led to it. The tap's position is kept
// for a moment; whatever opens next uses it. Off with reduced motion.

export interface Origin { el: Element; rect: DOMRect; at: number }
let last: Origin | null = null;
/** The most meaningful thing tapped: a card that opens, else the button or link. */
const PICK = '.tap, button, a, [role="button"], summary';

export function startOrigins() {
  const rec = (e: Event) => {
    const t = e.target instanceof Element ? e.target : null;
    const el = t?.closest('.tap') ?? t?.closest(PICK);
    if (el) last = { el, rect: el.getBoundingClientRect(), at: performance.now() };
  };
  document.addEventListener('click', rec, true);
  return () => document.removeEventListener('click', rec, true);
}

/** The tap that just happened, if it was within the last moment (screens and forms may take a beat to load). */
export function takeOrigin(maxAge = 1500): Origin | null {
  if (!last || performance.now() - last.at > maxAge) return null;
  const o = last; last = null;
  return o;
}

const still = () => typeof window === 'undefined' || !window.matchMedia || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const EASE = 'cubic-bezier(.2,.8,.2,1)';
const usable = (r: DOMRect) => r.width > 4 && r.height > 4;

/** The origin's place now, if it is still on screen (for closing back into it). */
export function whereNow(o: Origin | null): DOMRect | null {
  if (!o || !o.el.isConnected) return null;
  const r = o.el.getBoundingClientRect();
  return usable(r) && r.bottom > 0 && r.top < innerHeight ? r : null;
}

/** A sheet or panel grows out of the tapped element: its box moves and scales from there, its contents fade in once it is nearly open. */
export function growFrom(el: HTMLElement | null, o: Origin | null, ms = 400) {
  if (!el || !o || still() || !el.animate || !usable(o.rect)) return;
  const r = el.getBoundingClientRect();
  if (!usable(r)) return;
  el.style.animation = 'none';
  const sx = o.rect.width / r.width, sy = o.rect.height / r.height;
  el.animate([
    { transformOrigin: '0 0', transform: `translate(${o.rect.left - r.left}px, ${o.rect.top - r.top}px) scale(${sx}, ${sy})` },
    { transformOrigin: '0 0', transform: 'none' },
  ], { duration: ms, easing: EASE });
  for (const c of Array.from(el.children)) c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms * 0.55, delay: ms * 0.4, easing: 'ease-out', fill: 'backwards' });
}

/** The sheet goes back into the element it came from; resolves when done (at once with reduced motion). */
export function shrinkTo(el: HTMLElement | null, to: DOMRect | null, ms = 280): Promise<void> {
  if (!el || !to || still() || !el.animate) return Promise.resolve();
  const r = el.getBoundingClientRect();
  if (!usable(r)) return Promise.resolve();
  for (const c of Array.from(el.children)) c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms * 0.45, easing: 'ease-in', fill: 'forwards' });
  const a = el.animate([
    { transformOrigin: '0 0', transform: 'none', opacity: 1 },
    { transformOrigin: '0 0', transform: `translate(${to.left - r.left}px, ${to.top - r.top}px) scale(${to.width / r.width}, ${to.height / r.height})`, opacity: 0.3 },
  ], { duration: ms, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'forwards' });
  return a.finished.then(() => undefined, () => undefined);
}

/**
 * A screen opens out of the tab or card that led to it: the page is revealed from that
 * element's box outwards (no stretching of the text), as a container transform.
 */
export function revealFrom(el: HTMLElement | null, o: Origin | null, ms = 420) {
  if (!el || !o || still() || !el.animate || !usable(o.rect)) return;
  const r = el.getBoundingClientRect();
  if (!usable(r)) return;
  const vh = innerHeight, top = Math.max(0, o.rect.top - r.top), left = Math.max(0, o.rect.left - r.left);
  const right = Math.max(0, r.right - o.rect.right), bottom = Math.max(0, r.bottom - o.rect.bottom);
  // the part of the page below the screen is never seen: end the reveal at the screen's bottom edge
  const shown = Math.max(0, r.bottom - Math.max(vh, o.rect.bottom));
  el.style.animation = 'none';
  el.animate([
    { clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px round 18px)`, opacity: 0.35 },
    { clipPath: `inset(0px 0px ${shown}px 0px round 0px)`, opacity: 1, offset: 0.999 },
    { clipPath: 'none', opacity: 1 },
  ], { duration: ms, easing: EASE });
}
