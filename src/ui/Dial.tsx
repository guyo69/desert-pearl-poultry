// The floating button (11 Dec 2026). Tapped, it opens the person's main jobs (a speed dial),
// the most used one nearest the thumb. While the page scrolls down it shrinks to a round +, so
// it stops covering figures and buttons; scrolling back up brings the label back.
import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';

export interface Job { icon: string; label: string; go: () => void }

export function Dial({ jobs, label = 'Record' }: { jobs: Job[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const [mini, setMini] = useState(false);
  const btn = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  // shrink while scrolling down, grow again when scrolling up or near the top
  useEffect(() => {
    let last = scrollY, raf = 0;
    const on = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => {
      const y = scrollY; setMini(y > 80 && y >= last); last = y; }); };
    addEventListener('scroll', on, { passive: true });
    return () => { removeEventListener('scroll', on); cancelAnimationFrame(raf); };
  }, []);
  // Esc closes and returns to the button; the first job takes focus when it opens
  useEffect(() => {
    if (!open) return;
    (menu.current?.querySelector('button') as HTMLButtonElement | null)?.focus({ preventScroll: true });
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); btn.current?.focus(); } };
    addEventListener('keydown', k, true);
    return () => removeEventListener('keydown', k, true);
  }, [open]);
  if (!jobs.length) return null;
  // the first job is the main one: it sits at the bottom, nearest the thumb
  const shown = [...jobs].reverse();
  return <>
    {open && <div className="dial-scrim" onClick={() => setOpen(false)} />}
    {open && <div className="dial" role="menu" aria-label="Main jobs" ref={menu}>
      {shown.map((j, i) => <button key={j.label} type="button" role="menuitem" className={`tap${i === shown.length - 1 ? ' main' : ''}`}
        style={{ animationDelay: `${(shown.length - 1 - i) * 28}ms` }} onClick={() => { setOpen(false); j.go(); }}>
        <span className="dial-l">{j.label}</span><span className="dial-i"><Icon name={j.icon} /></span></button>)}
    </div>}
    <button ref={btn} type="button" className={`fab${mini && !open ? ' mini' : ''}${open ? ' open' : ''}`} data-tip="fab"
      aria-haspopup="menu" aria-expanded={open} aria-label={open ? 'Close' : `${label}: your main jobs`} onClick={() => setOpen((o) => !o)}>
      <Icon name={open ? 'x' : 'plus'} /><span className="fab-l">{label}</span>
    </button>
  </>;
}
