// The calendar clock (state.time + state.clock, shared/time.ts): just the day and the time. A small card with the
// day big (with the month and weekday when the campaign has a calendar) and the time of day on a sky-coloured band.
// On by default in the top-left corner; the DM drags it (snapping to the corners and the top middle), sizes it and
// hides it (placeClock), and every screen (player, DM map, stream page) shows it at the same spot: x / y are
// fractions of the free room, so it never leaves the screen.
// A change of time (state.time.n) plays a short card swap: the old card shears out, the new one slams in, the
// digits roll and a flash crosses it; with Reduce effects (juice.ts) or prefers-reduced-motion a plain crossfade.
// While it shows, the time plaque stands down (the announcement in the middle stays: it is the story beat).
import { useEffect, useLayoutEffect, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { t } from '../../shared/i18n/index.ts';
import { calDate, CLOCK_SIZES, clockShown, clockSpot, hasTime, timeIcon, type ClockSpot, type TimeOfDay } from '../../shared/time.ts';
import type { GameState } from '../../shared/types.ts';
import { useJuice } from './juice.ts';
import { UiIcon } from './toggle.tsx';
import { send } from './ui.tsx';
import './clock.css';

export const CLOCK_ANIM_MS = 950;
const SNAP_PX = 36;
const SNAPS: [number, number][] = [[0, 0], [0.5, 0], [1, 0], [0, 1], [1, 1]];

/** Room kept free around the clock per screen, so no spot covers the fixed HUD: on the player's screen the top row
 *  (the AI badge, Journal / Menu) and the right-hand column (Dice / Draw / Emote, the log tab); on the DM's map the
 *  quick bar (left). */
export type ClockWhere = 'player' | 'dm' | 'stream';
const insetsOf = (where: ClockWhere) =>
  where === 'dm' ? { t: 8, r: 8, b: 8, l: 72 } : where === 'stream' ? { t: 16, r: 16, b: 16, l: 16 } : { t: 48, r: 110, b: 8, l: 8 };

/** What the card shows for a time. */
export function clockFace(tm: TimeOfDay) {
  const cd = tm.day ? calDate(tm.day, tm.cal) : undefined;
  const tod = tm.text || (tm.of ? t(`time.of.${tm.of}`) : '');
  return {
    big: cd ? String(cd.date) : '',
    top: cd ? cd.month || t('clock.day') : '',
    weekday: cd?.weekday || '',
    tod,
    sky: tm.text ? 'own' : tm.of || 'none',
    icon: timeIcon(tm),
  };
}
type Face = ReturnType<typeof clockFace>;

function Card({ face, phase }: { face: Face; phase: 'now' | 'in' | 'out' }) {
  return (
    <div className={`clock-card clock-${phase}`} data-sky={face.sky} aria-hidden={phase === 'out' || undefined}>
      <div className="clock-main">
        <div className="clock-flash-clip"><div className="clock-flash" /></div>
        {face.big ? (
          <>
            {face.top && <span className="clock-top">{face.top}</span>}
            <span className="clock-big" data-testid={phase === 'out' ? undefined : 'clock-date'}>
              {face.big.split('').map((d, i) => <span key={i} className="clock-digit" style={{ animationDelay: `${120 + i * 70}ms` }}>{d}</span>)}
            </span>
            {face.weekday && <span className="clock-weekday" data-testid={phase === 'out' ? undefined : 'clock-weekday'}>{face.weekday}</span>}
          </>
        ) : (
          <span className="clock-word">{face.tod}</span>
        )}
      </div>
      {face.big && face.tod && (
        <div className="clock-band">
          {face.icon && <UiIcon id={face.icon} />}
          <span className="clock-tod" data-testid={phase === 'out' ? undefined : 'clock-tod'}>{face.tod}</span>
        </div>
      )}
    </div>
  );
}

/** The widget, absolutely placed in its container (the player's screen, the DM's map frame, the stream page). */
export function CalendarClock({ state, where, dm }: { state: GameState; where: ClockWhere; dm?: boolean }) {
  const tm = state.time;
  const shown = clockShown(state);
  const juice = useJuice();
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ W: 0, H: 0, w: 0, h: 0, q: 0 });
  const [drag, setDrag] = useState<{ left: number; top: number; px: number; py: number; l0: number; t0: number; moved: boolean } | null>(null);
  // a drop sent, shown until the table's clock changes (`base` = the clock it was made on)
  const [pending, setPending] = useState<{ spot: ClockSpot; base: string } | null>(null);
  const base = JSON.stringify(state.clock || null);
  const spot = pending && pending.base === base ? pending.spot : clockSpot(state.clock);

  // the swap: on a new time (n) the time from before plays out while the new one comes in (never on load)
  const n = tm?.n || 0;
  const [swap, setSwap] = useState<{ n: number; tm?: TimeOfDay; prev?: TimeOfDay }>({ n, tm });
  if (swap.n !== n) setSwap({ n, tm, prev: hasTime(swap.tm) && hasTime(tm) ? swap.tm : undefined }); // React's "adjust state on a prop change"
  useEffect(() => {
    if (!swap.prev) return;
    const id = setTimeout(() => setSwap(s => (s.n === swap.n ? { n: s.n, tm: s.tm } : s)), CLOCK_ANIM_MS);
    return () => clearTimeout(id);
  }, [swap.prev, swap.n]);

  // measure the room and the card (the card's own box: transforms don't count)
  useLayoutEffect(() => {
    const room = el?.parentElement;
    if (!el || !room) return;
    // the DM's quick bar grows a second column on a short map: the clock keeps right of it (q = its right edge)
    const qb = where === 'dm' ? room.querySelector<HTMLElement>('.quickbar') : null;
    const read = () => setBox(b => {
      const m = { W: room.clientWidth, H: room.clientHeight, w: el.offsetWidth, h: el.offsetHeight, q: qb ? qb.offsetLeft + qb.offsetWidth : 0 };
      return m.W === b.W && m.H === b.H && m.w === b.w && m.h === b.h && m.q === b.q ? b : m;
    });
    const ro = new ResizeObserver(read);
    ro.observe(room);
    ro.observe(el);
    if (qb) ro.observe(qb);
    read();
    return () => ro.disconnect();
  }, [el, where]);

  if (!shown || !tm) return null;
  const face = clockFace(tm);
  const prev = swap.prev && swap.n === n ? clockFace({ ...swap.prev, cal: tm.cal }) : null;
  const ins = (i => ({ ...i, l: Math.max(i.l, box.q + 8) }))(insetsOf(where));
  const spanX = Math.max(0, box.W - ins.l - ins.r - box.w), spanY = Math.max(0, box.H - ins.t - ins.b - box.h);
  const left = drag ? drag.left : ins.l + spot.x * spanX, top = drag ? drag.top : ins.t + spot.y * spanY;
  // small screens: one size down, so it never fills a phone
  const small = Math.min(box.W || 9999, box.H || 9999) < 560;
  const size = small ? CLOCK_SIZES[Math.max(0, CLOCK_SIZES.indexOf(spot.size) - 1)] : spot.size;

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dm || e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.stopPropagation(); // not a click on the map under it
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ left, top, px: e.clientX, py: e.clientY, l0: left, t0: top, moved: false });
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const dx = e.clientX - drag.px, dy = e.clientY - drag.py;
    const l = Math.min(ins.l + spanX, Math.max(ins.l, drag.l0 + dx)), tp = Math.min(ins.t + spanY, Math.max(ins.t, drag.t0 + dy));
    setDrag({ ...drag, left: l, top: tp, moved: drag.moved || Math.abs(dx) + Math.abs(dy) > 4 });
  };
  const up = () => {
    if (!drag) return;
    setDrag(null);
    if (!drag.moved) return;
    let x = spanX ? (drag.left - ins.l) / spanX : 0, y = spanY ? (drag.top - ins.t) / spanY : 0;
    const near = SNAPS.find(([sx, sy]) => Math.hypot((sx - x) * spanX, (sy - y) * spanY) < SNAP_PX);
    if (near) [x, y] = near;
    x = Math.round(x * 1000) / 1000;
    y = Math.round(y * 1000) / 1000;
    setPending({ spot: { ...spot, x, y }, base });
    send({ type: 'placeClock', x, y });
  };
  const place = (p: Partial<ClockSpot>) => (setPending({ spot: { ...spot, ...p }, base }), send({ type: 'placeClock', ...p }));

  return (
    <div ref={setEl} className={`calclock size-${size} juice-${juice}${dm ? ' calclock-dm' : ''}${drag?.moved ? ' dragging' : ''}`} role="status" aria-label={t('clock.label')}
      title={dm ? t('clock.drag') : undefined} data-where={where} style={{ left, top, visibility: box.W ? undefined : 'hidden' }}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}>
      <div className="clock-stack">
        {prev && <Card key={`o${n}`} face={prev} phase="out" />}
        <Card key={`n${n}`} face={face} phase={prev ? 'in' : 'now'} />
      </div>
      {dm && (
        <div className="clock-tools row" role="group" aria-label={t('clock.label')}>
          {CLOCK_SIZES.map(z => (
            <button key={z} className="chip" aria-pressed={spot.size === z} title={t(`clock.size.${z}`)} aria-label={t(`clock.size.${z}`)} onClick={() => place({ size: z })}>{z.toUpperCase()}</button>
          ))}
          <button className="chip" title={t('clock.hide')} aria-label={t('clock.hide')} onClick={() => place({ hidden: true })}>×</button>
        </div>
      )}
    </div>
  );
}
