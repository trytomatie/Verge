// Interface juice, the visible part: the juice level on <html data-juice> (CSS turns motion off under
// 'reduced'), the "denied" shake of the action bar, and what a player's own character gains: coins popping
// toward the gold counter (the bag's, else the Inventory button), item icons flying into the Inventory button,
// and a burst of light with a fanfare on a level. Under 'reduced' nothing flies or shakes: short fades and the
// sounds only. Pure helpers: logic.ts.
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import type { Character } from '../../../shared/types.ts';
import { juiceLevel, useJuice } from '../juice.ts';
import { cue } from '../audio/bank.ts';
import { itemSrc, uiIcon } from '../shop/itemui.tsx';
import { coinCount, gainsOf, heldOf, MAX_FLY_ITEMS } from './logic.ts';
import { juiceSound } from './sounds.ts';
import { DENIED } from './denied.ts';
import './fx.css';

/** Keeps <html data-juice="full|reduced"> in step with the setting (mount once). */
export function useJuiceRoot() {
  const level = useJuice();
  useEffect(() => void document.documentElement.setAttribute('data-juice', level), [level]);
}

/* ------------------------------------------------------------------- denied */


/** Shakes `ref` (the action bar) with a soft tick on every denial; under 'reduced' a short red flash. */
export function useDeniedShake(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const on = () => {
      juiceSound('denied');
      const el = ref.current;
      if (!el) return;
      const cls = juiceLevel() === 'full' ? 'fx-deny' : 'fx-deny-soft';
      el.classList.remove('fx-deny', 'fx-deny-soft');
      void el.offsetWidth; // restart the animation on a second denial
      el.classList.add(cls);
      setTimeout(() => el.classList.remove(cls), 320);
    };
    addEventListener(DENIED, on);
    return () => removeEventListener(DENIED, on);
  }, [ref]);
}

/* -------------------------------------------------------------------- gains */

type Fly = { n: number; kind: 'coin' | 'item' | 'label'; src?: string; text?: string; from: [number, number]; to: [number, number]; delay: number; soft: boolean };
let seq = 0;

/** Where gains fly to: the gold counter when the bag is open (data-fx="gold"), else the Inventory button. */
function targetOf(kind: 'gold' | 'item'): [number, number] {
  const pick = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].find(el => el.offsetParent !== null);
  const el = (kind === 'gold' && pick('[data-fx="gold"]')) || pick('[data-fx="inventory"]');
  const r = el?.getBoundingClientRect();
  if (!r || r.top > innerHeight - 8) return [innerWidth / 2, innerHeight - 12]; // the bar slid away: its handle
  return [r.left + r.width / 2, r.top + r.height / 2];
}

function bump(kind: 'gold' | 'item', delay: number) {
  setTimeout(() => {
    const el = [...document.querySelectorAll<HTMLElement>(kind === 'gold' ? '[data-fx="gold"], [data-fx="inventory"]' : '[data-fx="inventory"]')].find(e => e.offsetParent !== null);
    if (!el) return;
    el.classList.remove('fx-bump');
    void el.offsetWidth;
    el.classList.add('fx-bump');
    setTimeout(() => el.classList.remove('fx-bump'), 260);
  }, delay);
}

const FLY_MS = 380; // a coin or an item's flight (CSS .fx-fly)

/** Watches the player's own character and plays its gains (mount once on the player screen). */
export function GainFx({ c }: { c: Character }) {
  const prev = useRef(heldOf(c));
  const [flies, setFlies] = useState<Fly[]>([]);
  const [levelBurst, setLevelBurst] = useState(0);
  const now = heldOf(c);
  const sig = `${now.id}|${now.gold}|${now.level}|${now.levelUps}|${now.inventory.join('\u0001')}`;

  useEffect(() => {
    const g = gainsOf(prev.current, now);
    prev.current = now;
    const soft = juiceLevel() !== 'full';
    const add: Fly[] = [];
    const mid: [number, number] = [innerWidth / 2, innerHeight * 0.42];
    if (g.gold > 0) {
      const to = targetOf('gold');
      cue('coin'); // the map plays it too for a token on the scene; the cue's cooldown keeps it to one
      const n = soft ? 0 : coinCount(g.gold);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        add.push({ n: ++seq, kind: 'coin', from: [mid[0] + Math.cos(a) * 40, mid[1] + Math.sin(a) * 24], to, delay: i * 30, soft });
      }
      add.push({ n: ++seq, kind: 'label', text: `+${g.gold} ${t('coin.gp')}`, from: to, to, delay: soft ? 0 : FLY_MS, soft });
      bump('gold', soft ? 0 : FLY_MS + n * 30);
    }
    if (g.items.length) {
      const to = targetOf('item');
      g.items.slice(0, MAX_FLY_ITEMS).forEach((name, i) => {
        const delay = i * 90 + (g.gold > 0 ? 120 : 0);
        add.push({ n: ++seq, kind: 'item', src: itemSrc(name).src, from: soft ? to : [mid[0] + (i - (Math.min(g.items.length, MAX_FLY_ITEMS) - 1) / 2) * 52, mid[1]], to, delay, soft });
        juiceSound('pickup', { delay: delay + (soft ? 0 : FLY_MS) });
      });
      bump('item', (soft ? 0 : FLY_MS) + (g.items.length - 1) * 90);
    }
    if (g.level) {
      juiceSound('fanfare');
      setLevelBurst(x => x + 1);
    }
    if (!add.length) return;
    setFlies(f => [...f, ...add]);
    const ids = new Set(add.map(x => x.n));
    setTimeout(() => setFlies(f => f.filter(x => !ids.has(x.n))), 1400 + add.length * 90);
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="fx-layer" aria-hidden="true">
      {flies.map(f => {
        const st = { left: f.from[0], top: f.from[1], '--dx': `${f.to[0] - f.from[0]}px`, '--dy': `${f.to[1] - f.from[1]}px`, animationDelay: `${f.delay}ms` } as CSSProperties;
        if (f.kind === 'label') return <b key={f.n} className="fx-label" style={st}>{f.text}</b>;
        if (f.kind === 'coin') return <img key={f.n} className="fx-fly fx-coin" src={uiIcon('icon_item_coin', 'gold_coins')} alt="" style={st} />;
        return <img key={f.n} className={`fx-fly fx-item ${f.soft ? 'soft' : ''}`} src={f.src} alt="" style={st} />;
      })}
      {levelBurst > 0 && <LevelBurst key={levelBurst} onDone={() => setLevelBurst(0)} />}
    </div>
  );
}

/** The level-up celebration: a burst of light from the middle, rays, and the words (about 1.6 s). */
function LevelBurst({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const id = setTimeout(onDone, 1700);
    return () => clearTimeout(id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="fx-level" data-testid="fx-level">
      <div className="fx-level-light" />
      <div className="fx-level-rays" />
      <b className="fx-level-text">{t('lv.btn')}</b>
    </div>
  );
}
