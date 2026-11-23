// The AI DM's questions to the DM (server/ask.ts, MCP ask_dm), like Claude Code's question dialog: a pixel
// window with the question, its context, 1-3 suggested answers as big rows (keys 1-3 pick one), a box for an
// own answer (Enter sends) and "Later" (it stays open in the DM queue, AskQueueCards, and can be reopened).
// Open questions come one after another; a new one plays a chime on the DM's screen only. Players never get
// state.asks (viewFor). AskDmHost is mounted once on the DM screen.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../../shared/i18n/index.ts';
import type { DmAsk, GameState } from '../../../shared/types.ts';
import { playSfx } from '../sfx.tsx';
import { send } from '../ui.tsx';
import './ask.css';

const openOf = (s: GameState) => (s.asks || []).filter(q => q.status === 'open');

// "Later" ids live here (this browser tab), so the queue cards can reopen one.
const later = new Set<string>();
let bump: (() => void) | null = null;
let force: ((id: string) => void) | null = null;
/** Opens a question again (queue card). */
export const openAskDm = (id: string) => force?.(id);

export function AskDmHost({ state }: { state: GameState }) {
  const [, setTick] = useState(0);
  const [shown, setShown] = useState<string | null>(null);
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    bump = () => setTick(n => n + 1);
    force = id => (later.delete(id), setShown(id), setTick(n => n + 1));
    return () => void ((bump = null), (force = null));
  }, []);
  const open = openOf(state);
  // a chime for questions that arrive while the screen is open (not for the ones there at load)
  useEffect(() => {
    const ids = open.map(q => q.id);
    if (seen.current && ids.some(id => !seen.current!.has(id))) playSfx('chime');
    seen.current = new Set([...(seen.current || []), ...ids]);
  }, [open.map(q => q.id).join()]);
  const q = open.find(x => x.id === shown) || open.find(x => !later.has(x.id));
  if (!q) return null;
  const waiting = open.filter(x => !later.has(x.id) || x.id === q.id);
  return <AskWin key={q.id} q={q} n={waiting.indexOf(q) + 1} count={waiting.length} onLater={() => (later.add(q.id), setShown(null), bump?.())} />;
}

function AskWin({ q, n, count, onLater }: { q: DmAsk; n: number; count: number; onLater: () => void }) {
  const [text, setText] = useState('');
  const answer = (a: { choice?: number; text?: string }) => void send({ type: 'answerAsk', id: q.id, ...a });
  const own = () => text.trim() && answer({ text: text.trim() });
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest?.('input, textarea, select');
      if (e.key === 'Escape') return e.stopPropagation(), onLater();
      if (typing) return;
      const k = Number(e.key);
      if (k >= 1 && k <= q.options.length && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.stopPropagation();
        e.preventDefault();
        answer({ choice: k });
      }
    };
    addEventListener('keydown', key, true); // before the table's hotkeys
    return () => removeEventListener('keydown', key, true);
  }, [q.id, onLater]);
  return createPortal(
    <div className="ce-back ask-back">
      <div className="win col ask" role="dialog" aria-label={t('ask.title')}>
        <div className="row">
          <span className="ttl grow">{t('ask.title')}</span>
          {count > 1 && <span className="dim">{t('ask.of', { n, count })}</span>}
        </div>
        <div className="ask-q">{q.question}</div>
        {q.context && <div className="dim ask-ctx">{q.context}</div>}
        <div className="col ask-opts" role="list">
          {q.options.map((o, i) => (
            <button key={i} role="listitem" className="ask-opt row" onClick={() => answer({ choice: i + 1 })}>
              <span className="ask-k">{i + 1}</span>
              <span className="col grow" style={{ gap: 2, minWidth: 0 }}>
                <b>{o.label}</b>
                {o.description && <span className="dim">{o.description}</span>}
              </span>
            </button>
          ))}
        </div>
        <form className="row" style={{ gap: 6 }} onSubmit={e => (e.preventDefault(), own())}>
          <input className="field grow" value={text} placeholder={t('ask.own')} aria-label={t('ask.own')} onChange={e => setText(e.target.value)}
            onKeyDown={e => e.key !== 'Escape' && e.stopPropagation()} />
          <button className="btn" type="submit" disabled={!text.trim()}>{t('ask.send')}</button>
        </form>
        <div className="row">
          <span className="dim grow" style={{ fontSize: 12 }}>{t('ask.keys', { count: q.options.length })}</span>
          <button className="chip" onClick={onLater}>{t('ask.later')}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** The open questions as DM queue cards; "Answer" opens the popup again. */
export function AskQueueCards({ state }: { state: GameState }) {
  return (
    <>
      {openOf(state).map(q => (
        <div key={q.id} className="card ask-card">
          <span><b>{t('chat.ai')}: </b>{t('chat.question')}</span>
          <span className="dim">{q.question}</span>
          <button className="chip" onClick={() => openAskDm(q.id)}>{t('ask.answer')}</button>
        </div>
      ))}
    </>
  );
}

export const openAskCount = (s: GameState) => openOf(s).length;
