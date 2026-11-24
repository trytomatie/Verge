// The player's gambits on their screen: a "waiting for the DM" card while one sits in the DM's queue, then
// the ruling (allowed or refused, with the DM's words and the check) once it arrives. The ruling's log lines
// carry `ruling` (server/rules/combat.ts, rule); only rulings made after the page opened pop up.
import { useEffect, useRef, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import type { GameState, Id, LogEntry } from '../../../shared/types.ts';
import { logText } from '../ui.tsx';

const SHOW_MS = 12000;

export function GambitStatus({ state, held }: { state: GameState; held: Id[] }) {
  const since = useRef(state.log.at(-1)?.n ?? 0); // older rulings stay in the log
  const [gone, setGone] = useState<Id[]>([]); // rulings closed by click or time
  // a player only gets their own queue items (view.ts)
  const waiting = state.queue.filter(q => (q.kind === 'creative' || q.kind === 'cast') && held.includes((q.data as { char?: Id } | undefined)?.char || ''));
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
  if (!waiting.length && !shown.length) return null;
  return (
    <div className="col gambits" role="status" aria-live="polite">
      {waiting.map(q => (
        <div key={q.id} className="win col gambit wait">
          <span className="ttl">{t(q.kind === 'cast' ? 'pl.castWait' : 'pl.gambitWait')}<span className="gambit-dots" aria-hidden="true"><i /><i /><i /></span></span>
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
