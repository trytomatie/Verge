// The look builder (Dimraeth-style): a live preview that walks and turns, one row per shape slot with ◀ ▶
// to step through its variants, a row of colour swatches per colour slot, and Random. The value is the
// look's sprite id (shared/look.ts); the preview bakes it in the browser like the map does.
import { useEffect, useRef, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { COLOR_SLOTS, LOOK_SLOTS, lookId, optionsOf, parseLook, randomLook, CELL_H, CELL_W, type ColorSlot, type ShapeSlot } from '../../../shared/look.ts';
import { loadLooks, lookSheet } from '../map/looks.ts';
import { animOf } from '../map/anim.ts';

const TURN = ['down', 'left', 'up', 'right'] as const;
const SCALE = 3;

/** A small pixel triangle (the UI kit has no arrow). */
const Arrow = ({ dir }: { dir: 'l' | 'r' }) => (
  <svg width="10" height="14" viewBox="0 0 5 7" shapeRendering="crispEdges" aria-hidden>
    <path d={dir === 'l' ? 'M4 0h1v7h-1zM3 1h1v5h-1zM2 2h1v3h-1zM1 3h1v1h-1z' : 'M0 0h1v7h-1zM1 1h1v5h-1zM2 2h1v3h-1zM3 3h1v1h-1z'} fill="currentColor" />
  </svg>
);

/** The baked look walking on the spot, at an integer scale. */
export function LookPreview({ id, facing, scale = SCALE }: { id: string; facing: (typeof TURN)[number]; scale?: number }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => void loadLooks().then(() => setReady(true)), []);
  useEffect(() => {
    const sheet = ready ? lookSheet(id) : null;
    const g = cv.current?.getContext('2d');
    if (!sheet || !g) return;
    g.imageSmoothingEnabled = false;
    const frames = animOf(sheet.info.anims, 'walk', facing) || [];
    let i = 0;
    const draw = () => {
      const c = frames[i++ % Math.max(1, frames.length)];
      g.clearRect(0, 0, CELL_W * scale, CELL_H * scale);
      if (c) g.drawImage(sheet.canvas, c[0], c[1], CELL_W, CELL_H, 0, 0, CELL_W * scale, CELL_H * scale);
    };
    draw();
    const h = setInterval(draw, 160);
    return () => clearInterval(h);
  }, [id, facing, ready, scale]);
  return <canvas ref={cv} className="lb-canvas" width={CELL_W * scale} height={CELL_H * scale} />;
}

export function LookBuilder({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const look = parseLook(value);
  const [turn, setTurn] = useState(0);
  const set = (k: ShapeSlot | ColorSlot, v: string) => onChange(lookId({ ...look, [k]: v }));
  const step = (k: ShapeSlot, d: number) => { const o = optionsOf(k); set(k, o[(o.indexOf(look[k]) + d + o.length) % o.length]); };
  const slotName = (k: string) => t(`look.slot.${k}`);
  return (
    <div className="lb">
      <div className="col lb-stage">
        <LookPreview id={value} facing={TURN[turn]} />
        <div className="row lb-turn">
          <button type="button" className="chip" aria-label={t('look.turnL')} title={t('look.turnL')} onClick={() => setTurn((turn + 1) % 4)}><Arrow dir="l" /></button>
          <button type="button" className="chip" onClick={() => onChange(lookId(randomLook()))}>{t('look.random')}</button>
          <button type="button" className="chip" aria-label={t('look.turnR')} title={t('look.turnR')} onClick={() => setTurn((turn + 3) % 4)}><Arrow dir="r" /></button>
        </div>
      </div>
      <div className="col lb-rows">
        {(Object.keys(LOOK_SLOTS) as ShapeSlot[]).map(k => {
          const one = LOOK_SLOTS[k].length < 2;
          return (
            <div key={k} className="lb-row">
              <span className="lb-k">{slotName(k)}</span>
              <button type="button" className="chip lb-arrow" disabled={one} aria-label={`${t('look.prev')}: ${slotName(k)}`} onClick={() => step(k, -1)}><Arrow dir="l" /></button>
              <span className="lb-v" aria-live="polite">{t(`look.opt.${k}.${look[k]}`)}</span>
              <button type="button" className="chip lb-arrow" disabled={one} aria-label={`${t('look.next')}: ${slotName(k)}`} onClick={() => step(k, 1)}><Arrow dir="r" /></button>
            </div>
          );
        })}
        {(Object.keys(COLOR_SLOTS) as ColorSlot[]).map(k => (
          <div key={k} className="lb-row">
            <span className="lb-k">{slotName(k)}</span>
            <div className="lb-swatches" role="radiogroup" aria-label={slotName(k)}>
              {Object.entries(COLOR_SLOTS[k]).map(([v, ramp]) => (
                <button key={v} type="button" role="radio" aria-checked={look[k] === v} className={`lb-swatch ${look[k] === v ? 'on' : ''}`} title={t(`look.opt.${k}.${v}`)} aria-label={t(`look.opt.${k}.${v}`)}
                  style={{ background: `linear-gradient(${ramp[3]} 0 50%, ${ramp[2]} 50% 75%, ${ramp[1]} 75%)` }} onClick={() => set(k, v)} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
