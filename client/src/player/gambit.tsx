// The player's gambits on their screen: a "waiting for the DM" card while one sits in the DM's queue, then
// the ruling (allowed or refused, with the DM's words and the check) once it arrives. The ruling's log lines
// carry `ruling` (server/rules/combat.ts, rule); only rulings made after the page opened pop up.
import { useEffect, useRef, useState } from 'react';
// With the AI DM running the whole table, the AI's grants to PCs wait for a player's OK: the server sends this
// player only the ones they may decide (server/aigrants.ts grantDeciders, server/view.ts); first answer wins.
import { t, tm } from '../../../shared/i18n/index.ts';
import type { GameState, Id, LogEntry } from '../../../shared/types.ts';
import { logText, send } from '../ui.tsx';

const SHOW_MS = 12000;

const CAST_MS = 6000; // how long a cast note's card shows

export function GambitStatus({ state, held }: { state: GameState; held: Id[] }) {
  const since = useRef(state.log.at(-1)?.n ?? 0); // older rulings stay in the log
  const [gone, setGone] = useState<Id[]>([]); // rulings closed by click or time
  // a player only gets their own queue items (view.ts)
  // a cast note (the spell is already cast) only shows a moment, or until clicked: the DM may answer it in the story
  // and never rule on it; a gambit waits for its ruling
  const waiting = state.queue.filter(q => (q.kind === 'creative' || q.kind === 'cast') && held.includes((q.data as { char?: Id } | undefined)?.char || '') && !gone.includes(q.id));
  const castKey = waiting.filter(q => q.kind === 'cast').map(q => q.id).join();
  useEffect(() => {
    const ids = castKey ? castKey.split(',') : [];
    if (!ids.length) return;
    const timer = setTimeout(() => setGone(g => [...g, ...ids]), CAST_MS);
    return () => clearTimeout(timer);
  }, [castKey]);
  const groups = new Map<Id, LogEntry[]>();
  for (const e of state.log) {
    if (!e.ruling || e.n <= since.current || !held.includes(e.ruling.char) || gone.includes(e.ruling.queue)) continue;
    groups.set(e.ruling.queue, [...(groups.get(e.ruling.queue) || []), e]);
  }
  const shown = [...groups.entries()].slice(-2);
  const key = shown.map(([id]) => id).join();
  useEffect(() => {
    if (!shown.length) return;
    const ids = shown.map(([id]) => id);
    const timer = setTimeout(() => setGone(g => [...g, ...ids]), SHOW_MS);
    return () => clearTimeout(timer);
  }, [key]);
  const asks = state.queue.filter(q => q.kind === 'aiGrant');
  if (!waiting.length && !shown.length && !asks.length) return null;
  return (
    <div className="col gambits" role="status" aria-live="polite">
      {asks.map(q => (
        <div key={q.id} className="win col gambit wait" title={t('aigrant.askTip')} data-slot="grant-ask">
          <span className="ttl">{t('aigrant.ask')}</span>
          <span>{tm((q.data as { msg?: string } | undefined)?.msg || q.text)}</span>
          <div className="row wrap" style={{ gap: 4 }}>
            <button className="chip" onClick={() => send({ type: 'aiGrantDecide', id: q.id, ok: true })}>{t('dm.allow')}</button>
            <button className="chip" onClick={() => send({ type: 'aiGrantDecide', id: q.id, ok: false })}>{t('dm.no')}</button>
          </div>
        </div>
      ))}
      {waiting.map(q => q.kind === 'cast' ? (
        <button key={q.id} className="win col gambit wait" onClick={() => setGone(g => [...g, q.id])} title={t('ui.close')}>
          <span className="ttl">{t('pl.castSent')}</span>
          <span className="dim">{q.text}</span>
        </button>
      ) : (
        <div key={q.id} className="win col gambit wait">
          <span className="ttl">{t('pl.gambitWait')}<span className="gambit-dots" aria-hidden="true"><i /><i /><i /></span></span>
          <span className="dim">{q.text}</span>
        </div>
      ))}
      {shown.map(([id, lines]) => {
        const yes = lines[0].ruling!.allowed;
        return (
          <button key={id} className={`win col gambit ${yes ? 'yes' : 'no'}`} onClick={() => setGone(g => [...g, id])} title={t('ui.close')}>
            <span className="ttl">{t(yes ? 'pl.gambitYes' : 'pl.gambitNo')}</span>
            {lines.map(e => <span key={e.n}>{logText(e)}</span>)}
          </button>
        );
      })}
    </div>
  );
}
