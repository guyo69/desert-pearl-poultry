import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BANDS, band, feedInfo, locColor, tankInfo, type Alert, type Band } from '../lib/metrics';
import { dshort, n0, pct, timeOf } from '../lib/format';
import type { Dashboard, Sev } from '../lib/types';
import { Icon } from './icons';
import type { Work } from './work';

export const sevVar = (s: Sev | 'ok') => `var(${s === 'red' ? '--f-none' : s === 'orange' ? '--f-low' : s === 'amber' ? '--f-watch' : s === 'ok' ? '--f-full' : '--info'})`;
/** A status colour as text (11 Dec 2026): the darker "ink" shade of the same colour, readable on white (--f-watch -> --ink-watch). */
export const ink = (v: string) => v.replace('--f-', '--ink-');
/**
 * A list icon's tone (11 Dec 2026, fewer colours): one calm style for every icon, and colour only when it
 * says something: good (on, done), warn (needs a look), bad (failed, removed), off (inactive). Accepts the
 * old colour names (a var or a --name) so screens map onto it.
 */
export const av = (c?: string) => {
  const v = (c ?? '').replace(/^var\(|\)$/g, '');
  return `av${v === '--muted' ? ' off' : v === '--f-none' ? ' bad' : v === '--f-low' || v === '--f-watch' ? ' warn' : v === '--f-full' ? ' good' : ''}`;
};
export const sevClass = (s: Sev | 'ok') => `sev-${s}`;

/**
 * A card that opens (4 Dec 2026): tap or Enter opens its detail, which grows out of it
 * (ui/motion.ts). Buttons and links inside the card keep their own job.
 */
export function tap(onOpen: (() => void) | undefined, label?: string, cls = ''): React.HTMLAttributes<HTMLElement> & { className: string } {
  if (!onOpen) return { className: cls };
  const inner = (e: React.SyntheticEvent) => { const t = (e.target as HTMLElement).closest('button, a, input, select, textarea, label, [role="button"]'); return !!t && t !== e.currentTarget; };
  return {
    className: `${cls} tap`.trim(), role: 'button', tabIndex: 0, 'aria-label': label,
    onClick: (e) => { if (!inner(e)) onOpen(); },
    onKeyDown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onOpen(); } },
  };
}
/** The small arrow on a card that opens. */
export const Opens = () => <span className="opens" aria-hidden="true"><Icon name="back" /></span>;

export function Kpi({ label, value, sub, onOpen }: { label: string; value: ReactNode; sub?: ReactNode; onOpen?: () => void }) {
  return <div {...tap(onOpen, onOpen ? `${label}: open the detail` : undefined, 'kpi')}><div className="lbl">{label}{onOpen && <Opens />}</div><div className="val">{value}</div>{sub != null && <div className="sub">{sub}</div>}</div>;
}
export function Card({ title, aside, children, style, tip, onOpen }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; style?: React.CSSProperties; tip?: string; onOpen?: () => void }) {
  return <section {...tap(onOpen, onOpen && typeof title === 'string' ? `${title}: open the detail` : undefined, 'card')} style={style} data-tip={tip}>
    {(title || aside || onOpen) && <div className="card-h"><h3>{title}{onOpen && <Opens />}</h3>{aside}</div>}{children}</section>;
}
export const LocDot = ({ id }: { id: string }) => <span className="locdot" style={{ background: `var(${locColor(id)})` }} />;
export function Legend({ items }: { items: [string, string][] }) {
  return <div className="legend">{items.map(([c, l]) => <span key={l}><i style={{ background: c.startsWith('--') ? `var(${c})` : c }} />{l}</span>)}</div>;
}
/** A big action button. `work` gives it the colour of its kind of work (ui/work.ts). */
export function Tile({ icon, label, work, onClick }: { icon: string; label: string; work: Work; onClick: () => void }) {
  return <button className={`tile w-${work}`} onClick={onClick} data-tip={`tile:${label}`}><span className="ic"><Icon name={icon} /></span>{label}</button>;
}
/** Nothing to show yet: say what to do, and offer the button that does it. */
/**
 * A table wider than the phone (11 Dec 2026): the first column stays put while the rest swipes,
 * and a short line says what is further right until it has been seen.
 */
export function WideTable({ hint, children }: { hint: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const check = () => setMore(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
    check();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(check) : null;
    ro?.observe(el); el.addEventListener('scroll', check, { passive: true });
    return () => { ro?.disconnect(); el.removeEventListener('scroll', check); };
  }, []);
  return <><div className="tblw sticky1" ref={box}>{children}</div>
    {more && <p className="swipe-hint"><Icon name="swap" />{hint}</p>}</>;
}

export function Empty({ children, icon, action }: { children: ReactNode; icon?: string; action?: ReactNode }) {
  return <div className="empty">{icon && <Icon name={icon} />}<span>{children}</span>{action}</div>;
}
export function Delta({ a, b, invert, pts }: { a: number; b: number; invert?: boolean; pts?: boolean }) {
  if (!Number.isFinite(a) || !Number.isFinite(b) || (!pts && !b)) return <span className="muted">–</span>;
  const d = pts ? a - b : (a - b) / Math.abs(b);
  if (Math.abs(d) < (pts ? 0.002 : 0.005)) return <span className="muted">steady</span>;
  const good = invert ? d < 0 : d > 0;
  return <span className={good ? 'up' : 'down'}>{d > 0 ? '▲' : '▼'} {pts ? `${(Math.abs(d) * 100).toFixed(1)} pts` : pct(Math.abs(d))}</span>;
}
export function RangeSeg({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return <div className="seg" role="group" aria-label="Chart range">{[7, 14, 30].map((n) => <button key={n} aria-pressed={value === n} onClick={() => onChange(n)}>{n} days</button>)}</div>;
}
/** Choices in one row that scrolls sideways when they do not fit (11 Dec 2026); the chosen one scrolls into view. */
export function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return <div className="seg" role="group">{options.map(([k, l]) => <button key={k} aria-pressed={value === k}
    onClick={(e) => { onChange(k); e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); }}>{l}</button>)}</div>;
}

export function AlertList({ list, limit }: { list: Alert[]; limit?: number }) {
  if (!list.length) return <Empty icon="check">Nothing needs attention.</Empty>;
  return <div className="alerts">{list.slice(0, limit ?? 99).map((a, i) => (
    <div className="alert" key={i}><span className="stripe" style={{ background: sevVar(a.sev) }} /><div style={{ minWidth: 0 }}><b>{a.title}</b><p>{a.body}</p></div></div>
  ))}</div>;
}

const SCALE: [string, string, string][] = [['none', 'No buffer', 'under 25%'], ['low', 'Low', '25–49%'], ['watch', 'Watch', '50–74%'], ['good', 'Good', '75–99%'], ['full', 'Full', '100%+']];
/** Five-band gauge used for both the feed store and the water tank. */
function Gauge({ level, b, label }: { level: number; b: Band; label: string }) {
  const pos = (Math.max(0, Math.min(1.25, level)) / 1.25) * 100;
  const order = [4, 3, 2, 1, 0];
  return (
    <div className="gauge" role="img" aria-label={`${label} ${pct(level, 0)}, ${b.label}`}>
      <div className="bands">{order.map((k) => <i key={k} className={BANDS[k] === b ? 'on' : ''} style={{ background: `var(${BANDS[k].color})` }} />)}</div>
      <div className="mark" style={{ left: `${pos}%`, borderColor: `var(${b.color})` }} />
      {/* name above, range below, each on one line so nothing breaks mid-number on a phone (12 Dec 2026); the band it is in stands out */}
      <div className="scale" aria-hidden="true">{SCALE.map(([k, name, range]) => <span key={k} className={b.key === k ? 'on' : ''}><b>{name}</b><small>{range}</small></span>)}</div>
    </div>
  );
}

export function FeedCard({ D, actions, onOpen }: { D: Dashboard; actions?: ReactNode; onOpen?: () => void }) {
  const f = feedInfo(D);
  return (
    <section {...tap(onOpen, 'Feed buffer: open the feed screen', 'card feed')} aria-label={onOpen ? undefined : 'Feed buffer'}>
      <div className="head">
        <div><div className="muted" style={{ fontSize: 13, fontWeight: 600 }}>Feed buffer · Layers feed{onOpen && <Opens />}</div>
          <div className="bigpct" style={{ color: `var(${ink(f.band.color)})` }}>{pct(f.level, 0)}</div>
          <div className="kg">{n0(f.stockBags)} bags in store of {n0(f.targetBags)}-bag weekly buffer</div></div>
        {f.needsCount ? <span className="chip sev-amber"><span className="dot" />Needs a count</span>
          : <span className={`chip ${sevClass(f.band.sev)}`}><span className="dot" />{f.band.label}</span>}
      </div>
      <Gauge level={f.level} b={f.band} label="Feed level" />
      {/* the buffer stops at 0 (16 Dec 2026): below that the book is missing deliveries or a count, so no days left or order figure */}
      {f.needsCount ? <div className="facts">
        <div><b>{n0(f.gapBags)} bags</b><span>given out with no delivery or count on the book</span></div>
        <div><b>{f.dailyBags.toFixed(1)} bags</b><span>used a day, last 7 days</span></div>
        <div><b>Count the store</b><span>before ordering, so the buffer starts from what is there</span></div>
      </div>
      : <div className="facts">
        <div><b>{f.cover.toFixed(1)} days</b><span>of feed at {f.dailyBags.toFixed(1)} bags/day{f.estimated ? ' (plan)' : ''}</span></div>
        <div><b>{f.bags ? `${f.bags} bags` : 'None'}</b><span>to order for full buffer</span></div>
        <div><b>{f.level < 0.25 ? 'Now' : dshort(f.noneDate)}</b><span>{f.level < 0.25 ? 'below the 25% reserve' : 'falls below the 25% reserve if not restocked'}</span></div>
      </div>}
      {actions && <div className="row-btns" style={{ marginTop: 14 }}>{actions}</div>}
    </section>
  );
}

export function TankCard({ D, actions, onOpen }: { D: Dashboard; actions?: ReactNode; onOpen?: () => void }) {
  const t = tankInfo(D);
  if (!t) return (
    <section className="card"><div className="card-h" style={{ margin: 0 }}><div><h3>Water tank</h3><div className="muted" style={{ fontSize: 13.5 }}>No reading yet. Record the tank level to start tracking.</div></div>{actions}</div></section>
  );
  const b = band(t.level);
  const read = `Water tank · read ${dshort(t.at.slice(0, 10)) === dshort(D.today) ? `today ${timeOf(t.at)}` : dshort(t.at.slice(0, 10))}`;
  // more drunk since the last reading than the reading (16 Dec 2026): the tank was refilled without a reading, so no level is shown
  if (t.needsReading) return (
    <section {...tap(onOpen, 'Water tank: open the water screen', 'card feed')} aria-label={onOpen ? undefined : 'Water tank'}>
      <div className="head">
        <div><div className="muted" style={{ fontSize: 13, fontWeight: 600 }}>{read}{onOpen && <Opens />}</div>
          <div className="bigpct" style={{ color: 'var(--ink-watch)', fontSize: 32 }}>Read the tank</div>
          <div className="kg">Last reading {n0(t.reading)} L of {n0(t.cap)} L</div>
          <div className="muted" style={{ fontSize: 12.5 }}>{n0(t.drunk)} L drunk since, as much as the reading or more</div></div>
        <span className="chip sev-amber"><span className="dot" />Needs a reading</span>
      </div>
      <div className="facts">
        <div><b>{n0(t.drunk)} L</b><span>drunk since the last reading</span></div>
        <div><b>{n0(t.daily)} L</b><span>average daily intake</span></div>
        <div><b>Read the tank</b><span>it was probably refilled without a reading</span></div>
      </div>
      {actions && <div className="row-btns" style={{ marginTop: 14 }}>{actions}</div>}
    </section>
  );
  return (
    <section {...tap(onOpen, 'Water tank: open the water screen', 'card feed')} aria-label={onOpen ? undefined : 'Water tank'}>
      <div className="head">
        <div><div className="muted" style={{ fontSize: 13, fontWeight: 600 }}>{read}{onOpen && <Opens />}</div>
          <div className="bigpct" style={{ color: `var(${ink(b.color)})` }}>{pct(t.level, 0)}</div>
          <div className="kg">{n0(t.litres)} L of {n0(t.cap)} L</div>
          {t.drunk > 0 && <div className="muted" style={{ fontSize: 12.5 }}>Reading {n0(t.reading)} L, less {n0(t.drunk)} L drunk since</div>}</div>
        <span className={`chip ${sevClass(b.sev)}`}><span className="dot" />{b.label}</span>
      </div>
      <Gauge level={t.level} b={b} label="Tank level" />
      <div className="facts">
        <div><b>{t.cover != null ? `${t.cover.toFixed(1)} days` : '–'}</b><span>of drinking water{t.daily ? ` at ${n0(t.daily)} L/day` : ''}</span></div>
        <div><b>{n0(Math.max(0, t.cap - t.litres))} L</b><span>to fill the tank</span></div>
        <div><b>{n0(t.daily)} L</b><span>average daily intake</span></div>
      </div>
      {actions && <div className="row-btns" style={{ marginTop: 14 }}>{actions}</div>}
    </section>
  );
}

/** Horizontal comparison bars (categories), with an optional faint "previous" bar. */
export function BarList({ rows, format }: { rows: { key: string; label: React.ReactNode; value: number; prev?: number; color: string; note?: React.ReactNode }[]; format: (v: number) => string }) {
  const max = Math.max(1e-9, ...rows.map((r) => Math.max(r.value, r.prev ?? 0)));
  return <div className="barlist">{rows.map((r) => (
    <div className="br" key={r.key}>
      <div className="br-h"><span>{r.label}</span><b>{format(r.value)}</b></div>
      <div className="br-track"><span style={{ width: `${(r.value / max) * 100}%`, background: r.color.startsWith('--') ? `var(${r.color})` : r.color }} /></div>
      {r.prev != null && <div className="br-track prev"><span style={{ width: `${(r.prev / max) * 100}%` }} /></div>}
      {r.note && <div className="br-note">{r.note}</div>}
    </div>))}</div>;
}

/* ---------------- loading skeletons ---------------- */
export function Skel({ w = '100%', h = 13, mt = 0, r }: { w?: number | string; h?: number; mt?: number; r?: number }) {
  return <span className="skel" style={{ width: w, height: h, marginTop: mt, borderRadius: r }} aria-hidden="true" />;
}
/** Rows shaped like a list of records while it loads. */
export function SkelList({ n = 5 }: { n?: number }) {
  return <div className="list" aria-busy="true" aria-label="Loading">{Array.from({ length: n }, (_, i) => <div className="li" key={i}>
    <Skel w={32} h={32} r={9} /><div className="mid"><Skel w={`${55 + ((i * 17) % 30)}%`} h={14} /><Skel w={`${35 + ((i * 23) % 30)}%`} h={11} mt={7} /></div><Skel w={56} h={14} /></div>)}</div>;
}
/** The whole app's first load: bars, tiles and cards in their places. */
export function AppSkeleton() {
  return <div className="boot" aria-busy="true" aria-label="Loading the farm data">
    <div className="boot-bar"><Skel w={28} h={28} r={8} /><div style={{ flex: 1, display: 'grid', justifyItems: 'center', gap: 6 }}><Skel w={120} h={15} /><Skel w={160} h={10} /></div><Skel w={28} h={28} r={8} /></div>
    <main style={{ animation: 'none' }}>
      <div className="tiles">{Array.from({ length: 6 }, (_, i) => <div className="tile skel-tile" key={i}><Skel w={38} h={38} r={11} /><Skel w="70%" h={13} /></div>)}</div>
      <div className="grid2"><div className="card"><Skel w="40%" h={16} /><Skel w="60%" h={30} mt={14} /><Skel w="100%" h={8} mt={14} r={99} /></div>
        <div className="card"><Skel w="35%" h={16} /><SkelList n={3} /></div></div>
      <div className="card"><Skel w="30%" h={16} /><SkelList n={5} /></div>
    </main></div>;
}
