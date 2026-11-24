// Fight replay: after a fight, players and the DM step back through it turn by turn. The steps come from the
// server filtered for this viewer (net.ts getFight, server/view.ts fightFor); the screen's own map draws them
// (shared/replay.ts replayState is handed to MapView instead of the live state), so tokens walk from step to
// step and hits show their numbers like in the fight.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GameEvent } from '../../../shared/protocol.ts';
import { errorText, t } from '../../../shared/i18n/index.ts';
import { replayState, stepEvents } from '../../../shared/replay.ts';
import type { Fight, FightInfo, GameState, Id } from '../../../shared/types.ts';
import { getFight, type Me } from '../net.ts';
import { LogList, toast } from '../ui.tsx';

const STEP_MS = 1300; // one step while playing
const SEEN_KEY = 'verge.replaySeen'; // the newest fight whose "watch again" button was put away

/** The map's send while replaying: the past can't be changed. */
export const noSend = async () => ({ ok: false });

export function useReplay(state: GameState | null, me: Me) {
  const [fight, setFight] = useState<Fight | null>(null);
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const subs = useRef(new Set<(e: GameEvent) => void>());
  /** The map's event source while replaying (the live table's events would hit the wrong tokens). */
  const subscribe = useCallback((f: (e: GameEvent) => void) => {
    subs.current.add(f);
    return () => void subs.current.delete(f);
  }, []);

  const open = useCallback(async (id: Id) => {
    const r = await getFight(id);
    if (!r.ok) return toast(errorText(r));
    setFight(r.data as Fight);
    setI(0);
    setPlaying(true);
  }, []);
  const close = useCallback(() => (setFight(null), setPlaying(false)), []);
  const last = fight ? fight.frames.length - 1 : 0;
  const go = useCallback((to: number) => {
    if (!fight) return;
    const n = Math.max(0, Math.min(fight.frames.length - 1, to));
    // one step forward: the hits and heals of that step pop up over the tokens
    if (n === i + 1) for (const e of stepEvents(fight, fight.frames[i], fight.frames[n], me.role === 'dm')) subs.current.forEach(f => f(e));
    setI(n);
  }, [fight, i, me.role]);

  useEffect(() => {
    if (!playing || !fight) return;
    if (i >= last) return setPlaying(false);
    const timer = setTimeout(() => go(i + 1), STEP_MS);
    return () => clearTimeout(timer);
  }, [playing, fight, i, last, go]);

  // a new fight starts: back to the live table
  const fighting = !!state?.combat;
  useEffect(() => {
    if (fighting) close();
  }, [fighting, close]);

  // keys while it is open (before the screen's own: Esc must not open the menu, arrows must not walk)
  useEffect(() => {
    if (!fight) return;
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select')) return;
      if (e.key === 'ArrowLeft') go(i - 1), setPlaying(false);
      else if (e.key === 'ArrowRight') go(i + 1), setPlaying(false);
      else if (e.key === ' ') i >= last ? (setI(0), setPlaying(true)) : setPlaying(p => !p);
      else if (e.key === 'Escape') close();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, [fight, i, last, go, close]);

  const view = useMemo(() => (fight && state ? replayState(state, fight, i) : null), [state, fight, i]);
  return { fight, i, last, playing, setPlaying, setI, go, open, close, view, subscribe };
}
export type Replay = ReturnType<typeof useReplay>;

const readSeen = () => {
  try {
    return localStorage.getItem(SEEN_KEY) || '';
  } catch {
    return '';
  }
};

/** "Watch the fight again" after a fight, until it is watched or put away (or the next fight starts). */
export function ReplayOffer({ state, rp }: { state: GameState; rp: Replay }) {
  const [seen, setSeen] = useState(readSeen);
  const latest = state.fightList?.at(-1);
  if (state.combat || rp.fight || !latest || latest.id === seen) return null;
  const put = () => {
    try {
      localStorage.setItem(SEEN_KEY, latest.id);
    } catch {}
    setSeen(latest.id);
  };
  return (
    <div className="row replay-offer">
      <button className="btn" onClick={() => (put(), rp.open(latest.id))} title={t('replay.watchTip')}>{t('replay.watch')}</button>
      <button className="icon-btn" onClick={put} aria-label={t('replay.close')}>✕</button>
    </div>
  );
}

/** The past fights to pick from (the DM's initiative panel). */
export function FightPicker({ list, rp }: { list: FightInfo[]; rp: Replay }) {
  return (
    <div className="col" style={{ gap: 3 }} aria-label={t('replay.past')}>
      <span className="dim">{t('replay.past')}</span>
      {list.slice().reverse().map(f => (
        <button key={f.id} className="chip" style={{ textAlign: 'left' }} onClick={() => rp.open(f.id)} title={t('replay.watchTip')}>{t('replay.item', { scene: f.name, rounds: f.rounds })}</button>
      ))}
    </div>
  );
}

/** The controls over the map while replaying: whose turn, back / play or pause / next, close, and the
 *  step's log lines. `over`: on top of the map (the DM's screen). */
export function ReplayBar({ rp, over }: { rp: Replay; over?: boolean }) {
  const { fight, i, last, playing } = rp;
  if (!fight) return null;
  const fr = fight.frames[i];
  const who = fr?.turn ? fight.cast[fr.turn]?.name : undefined;
  return (
    <div className={`win col replay-bar ${over ? 'over' : ''}`} role="region" aria-label={t('replay.title', { scene: fight.name })} title={t('replay.keys')}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
        <span className="ttl">{t('replay.title', { scene: fight.name })}</span>
        <button className="icon-btn" onClick={rp.close} aria-label={t('replay.close')}>✕</button>
      </div>
      <div className="row" style={{ gap: 8 }}>
        <span>{t('replay.round', { round: fr?.round || 1 })}</span>
        <b className="grow">{who ? t('replay.turn', { name: who }) : i === last ? t('replay.end') : ''}</b>
        <span className="dim replay-step">{t('replay.step', { n: i + 1, total: last + 1 })}</span>
      </div>
      <div className="row" style={{ gap: 6 }}>
        <button className="btn" disabled={i <= 0} onClick={() => (rp.setPlaying(false), rp.go(i - 1))}>{t('replay.back')}</button>
        <button className="btn gold grow" onClick={() => (i >= last ? (rp.setI(0), rp.setPlaying(true)) : rp.setPlaying(!playing))}>{playing ? t('replay.pause') : t('replay.play')}</button>
        <button className="btn" disabled={i >= last} onClick={() => (rp.setPlaying(false), rp.go(i + 1))}>{t('replay.next')}</button>
      </div>
      <div className="replay-log col">
        <LogList entries={fr?.log || []} />
      </div>
    </div>
  );
}
