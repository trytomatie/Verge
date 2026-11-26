// Dice-roll overlay, mounted once for both screens: my rolls tumble big above the action bar (3D, pixelated),
// other people's visible rolls show as small chips. Never takes input (pointer-events: none).
import { useEffect, useRef, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import type { GameState } from '../../../shared/types.ts';
import type { Me } from '../net.ts';
import { onEvent } from '../net.ts';
import { CELL, diceScene, HEIGHT, TUMBLE } from './dice3d.ts';
import './dice.css';
import { isMine, outcome, shownRoll, type ShownRoll } from './roll.ts';
import { cue } from '../audio/bank.ts';
import { rollCues } from '../audio/cues.ts';
import { juiceSound } from '../uifx/sounds.ts';

type RollEv = Extract<GameEvent, { type: 'roll' }>;
type Item = Omit<RollEv, 'dice'> & ShownRoll & { n: number };
const MAX_DICE = 8; // shortcut: bigger pools (8d6 fireball) show their first 8 dice; the total is still right
const HOLD = 1800, HOLD_QUEUED = 700, FADE = 350;
const MAX_QUEUE = 4;
let seq = 0;

export function DiceOverlay({ state, me }: { state: GameState; me: Me }) {
  const ctx = useRef({ state, me });
  ctx.current = { state, me };
  const [queue, setQueue] = useState<Item[]>([]);
  const [chips, setChips] = useState<Item[]>([]);

  useEffect(
    () =>
      onEvent(e => {
        if (e.type !== 'roll' || e.token) return; // rolls tied to a token (initiative) spin over its head on the map instead
        const item: Item = { ...e, ...shownRoll(e.expr, e.dice, e.total), n: ++seq };
        // a burst of rolls (a fight on the stream page) keeps the one playing and the newest few
        if (isMine(ctx.current.state, ctx.current.me, e.who)) return setQueue(q => (q.length >= MAX_QUEUE ? [q[0], ...q.slice(2 - MAX_QUEUE), item] : [...q, item]));
        cue('dice.roll', { n: rollCues(item.dice, item.nat).n, gain: 0.35 }); // someone else's roll: a quieter clatter
        setChips(c => [...c.slice(-2), item]);
        setTimeout(() => setChips(c => c.filter(x => x.n !== item.n)), 4500);
      }),
    [],
  );

  const done = () => setQueue(q => q.slice(1));
  return (
    <div className="dice-layer">
      {queue[0] && <BigRoll key={queue[0].n} r={queue[0]} queued={queue.length > 1} onDone={done} />}
      <div className="dice-chips">
        {chips.map(c => (
          <div key={c.n} className={`win dice-chip ${c.nat ? `nat${c.nat}` : ''}`}>
            <span className="dim">{c.who}</span> {t('dice.result', { label: c.label, total: c.total })}{c.res && ` · ${outcome(c)}`}
          </div>
        ))}
      </div>
    </div>
  );
}

const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function BigRoll({ r, queued, onDone }: { r: Item; queued: boolean; onDone: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<'roll' | 'shown' | 'fade'>(still() ? 'shown' : 'roll');
  const queuedRef = useRef(queued);
  queuedRef.current = queued;
  const dice = r.dice.slice(0, MAX_DICE);
  const snd = rollCues(r.dice, r.nat);

  useEffect(() => void cue('dice.roll', { n: snd.n }), []); // the clatter as the dice tumble
  useEffect(() => {
    if (phase !== 'shown') return;
    juiceSound('clack'); // the dice settle
    if (snd.sting) cue(snd.sting); // the d20 sting as it lands: a bright chime (20), a dull thud (1)
  }, [phase === 'shown']); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!canvas.current || !dice.length) return void setPhase('shown');
    let sc: ReturnType<typeof diceScene>;
    try {
      sc = diceScene(canvas.current, dice);
    } catch {
      return void setPhase('shown'); // no WebGL: just the numbers
    }
    let raf = 0;
    const t0 = performance.now();
    if (still()) sc.frame(TUMBLE);
    else
      raf = requestAnimationFrame(function tick(now) {
        if (sc.frame(now - t0)) raf = requestAnimationFrame(tick);
        else setPhase('shown');
      });
    return () => {
      cancelAnimationFrame(raf);
      sc.dispose();
    };
  }, []);

  useEffect(() => {
    if (phase === 'roll') return;
    const id = setTimeout(() => (phase === 'shown' ? setPhase('fade') : onDone()), phase === 'shown' ? (queuedRef.current ? HOLD_QUEUED : HOLD) : FADE);
    return () => clearTimeout(id);
  }, [phase]);

  const scale = dice.length <= 4 ? 2 : 1;
  // the bonus: the total minus the dice that count (shown after the dice land, so "15" reads "+3 = 18")
  const kept = dice.filter(d => !d.dropped);
  const mod = r.total - kept.reduce((s, d) => s + d.value, 0);
  return (
    <>
    {r.nat === 1 && phase !== 'roll' && <div className="dice-desat" />}
    <div className={`dice-big ${phase} ${r.nat ? `nat${r.nat}` : ''} ${scale === 1 ? 'small' : ''}`}>
      <div className="dice-stage" style={{ width: CELL * dice.length * scale, height: HEIGHT * scale }}>
        <canvas ref={canvas} width={CELL * dice.length} height={HEIGHT} />
        {phase !== 'roll' &&
          dice.map((d, i) => (
            <b key={i} className={`dice-num ${d.dropped ? 'dropped' : ''}`} style={{ left: (i + 0.5) * CELL * scale, top: HEIGHT * 0.7 * scale }}>
              {d.value}
            </b>
          ))}
        {r.nat === 20 && phase !== 'roll' && (
          <div className="dice-burst" style={{ left: (dice.findIndex(d => d.sides === 20 && !d.dropped) + 0.5) * CELL * scale, top: HEIGHT * 0.7 * scale }}>
            {Array.from({ length: 10 }, (_, i) => <i key={i} style={{ '--a': `${i * 36}deg` } as React.CSSProperties} />)}
          </div>
        )}
        {phase !== 'roll' && (mod !== 0 || kept.length > 1) && (
          <b className="dice-total" style={{ left: CELL * dice.length * scale + 8, top: HEIGHT * 0.7 * scale }}>
            {mod !== 0 && <span className="dice-mod">{mod > 0 ? `+${mod}` : mod}</span>}= {r.total}
          </b>
        )}
      </div>
      <div className="win dice-result">
        {r.secret && <span className="dim">{t('dice.secret')} · </span>}
        {phase === 'roll' ? r.label : t('dice.result', { label: r.label, total: r.total })}
        {r.nat && phase !== 'roll' && <span className="dice-nat">{t(r.nat === 20 ? 'dice.nat20' : 'dice.nat1')}</span>}
        {r.res && phase !== 'roll' && <span className={`dice-res ${r.res}`}>{outcome(r)}</span>}
      </div>
    </div>
    </>
  );
}
