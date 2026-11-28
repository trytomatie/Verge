// The conversation window: one window for the whole exchange with an NPC. It opens when you use Talk on
// a creature (you say the first words) or when an NPC speaks to the party (state.talk), shows the lines
// said since it opened, the NPC's answer options and a box for your own words, and stays open after you
// speak so the answer lands in the same place.
import { useEffect, useRef, useState } from 'react';
import { skillLabel } from '../../../shared/spells.ts';
import { t } from '../../../shared/i18n/index.ts';
import type { Character, GameState, Id } from '../../../shared/types.ts';
import { charOfToken, Portrait, send } from '../ui.tsx';
import { Speech } from '../speech.tsx';

const SHOWN = 8; // lines of the exchange kept in view
const OFF_KEY = 'verge.talkwin'; // where the window was dragged to (px from its usual spot)

export function Conversation({ state, mine, talkTo, onClose }: { state: GameState; mine: Character; talkTo: { id: Id; name: string } | null; onClose: () => void }) {
  const tk = state.talk;
  const [text, setText] = useState('');
  // closed with ✕ while an NPC talk is open: hidden until the NPC says something new
  const [hiddenAt, setHiddenAt] = useState<string | null>(null);
  const lineKey = tk ? `${tk.id}:${tk.line}` : '';
  // the exchange starts at the log entry current when the window opened
  const from = useRef<number | null>(null);
  const open = !!talkTo || (!!tk && hiddenAt !== lineKey);
  if (open && from.current === null) from.current = Math.max(0, state.logN - (talkTo ? 0 : 1));
  if (!open) from.current = null;
  const end = useRef<HTMLDivElement>(null);
  const lines = open ? state.log.filter(e => e.kind === 'say' && e.n > from.current!).slice(-SHOWN) : [];
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [lines.length]);
  // the conversation ended on the server (a farewell, the last line read, a fight...): the window goes for everyone
  const was = useRef(tk?.id);
  useEffect(() => {
    if (was.current && !tk) onClose();
    was.current = tk?.id;
  }, [tk, onClose]);
  // dragged by its top row to anywhere on screen; the spot is kept for the next conversation
  const [off, setOff] = useState<{ x: number; y: number }>(() => {
    try {
      const o = JSON.parse(localStorage.getItem(OFF_KEY) || '');
      return typeof o?.x === 'number' && typeof o?.y === 'number' ? o : { x: 0, y: 0 };
    } catch {
      return { x: 0, y: 0 };
    }
  });
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    const box = e.currentTarget.parentElement!.getBoundingClientRect();
    const start = { px: e.clientX, py: e.clientY, ...off };
    let last = off;
    const move = (ev: PointerEvent) => {
      // keep at least the top row on screen
      const dx = Math.max(-box.left - box.width + 80, Math.min(innerWidth - box.right + box.width - 80, ev.clientX - start.px));
      const dy = Math.max(-box.top, Math.min(innerHeight - box.top - 40, ev.clientY - start.py));
      setOff((last = { x: start.x + dx, y: start.y + dy }));
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      localStorage.setItem(OFF_KEY, JSON.stringify(last));
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    e.preventDefault();
  };
  if (!open) return null;

  const npcName = tk?.npc || talkTo?.name || '';
  const npcTok = tk?.tokenId || talkTo?.id;
  const npc = npcTok ? charOfToken(state, npcTok) : undefined;
  const forMe = !tk || !tk.to || tk.to === mine.id;
  const close = () => {
    if (tk) setHiddenAt(lineKey);
    setText('');
    onClose();
  };
  const submit = () => {
    const s = text.trim();
    if (!s) return;
    // in an NPC's talk your words answer it; otherwise they're addressed to the one you picked ("Wen → Snikkle")
    send(tk ? { type: 'talkReply', text: s } : { type: 'say', text: s, to: talkTo!.id });
    setText('');
  };
  return (
    <form className="win col talkwin" role="dialog" aria-label={t('pl.talkTitle', { name: npcName })} onSubmit={e => (e.preventDefault(), submit())}
      style={off.x || off.y ? { transform: `translate(calc(-50% + ${off.x}px), ${off.y}px)` } : undefined}>
      <div className="row talkwin-head" style={{ gap: 10, alignItems: 'center' }} onPointerDown={drag} onDoubleClick={() => (setOff({ x: 0, y: 0 }), localStorage.removeItem(OFF_KEY))} title={t('pl.talkMove')}>
        {npc && <Portrait c={npc} size={48} />}
        <span className="ttl grow">{npcName}</span>
        <button type="button" className="icon-btn" onClick={close} aria-label={t('ui.close')}>✕</button>
      </div>
      <div className="col talklines">
        {lines.map(e => (
          <div key={e.n} className={String(e.who || '').startsWith(mine.sheet.name) ? 'talkline me' : 'talkline'}>
            <span className="dim">{String(e.who || '').replace(/ → .*/, '')}</span> <Speech text={e.text} />
          </div>
        ))}
        {!lines.length && <span className="dim">{t('pl.talkTo', { name: npcName })}</span>}
        <div ref={end} />
      </div>
      {tk && forMe && tk.options.map((o, i) => (
        <button key={i} type="button" className={o.end ? 'chip cursor farewell' : 'chip cursor'} style={{ textAlign: 'left' }} title={o.end ? t('pl.talkFarewell') : undefined} onClick={() => send({ type: 'talkReply', choice: i })}>
          {o.skill && <span className="ttl" style={{ fontSize: 10 }}>[{skillLabel(o.skill)}{o.dc ? ` ${t('dm.dc')} ${o.dc}` : ''}] </span>}{o.text}
        </button>
      ))}
      {tk?.end && (
        <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
          <span className="dim grow">{t('pl.talkOver')}</span>
          <button type="button" className="btn gold" autoFocus onClick={close}>{t('ui.close')}</button>
        </div>
      )}
      {tk && !tk.end && !forMe && <span className="dim">{t('pl.answering', { name: String(state.characters[tk.to!]?.sheet.name) })}</span>}
      {!tk?.end && <>
      <textarea autoFocus className="field" rows={2} maxLength={500} placeholder={tk?.options.length && forMe ? t('pl.ownWords') : t('pl.talkTo', { name: npcName })} value={text} onChange={e => setText(e.target.value)}
        onKeyDown={e => {
          e.stopPropagation(); // typing must not trigger WASD / hotbar keys
          if (e.key === 'Escape') close();
          if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), submit());
        }} />
      <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}>
        <span className="dim grow">{t('pl.talkHint')}</span>
        <button className="btn gold" disabled={!text.trim()}>{t('pl.talkSend')}</button>
      </div>
      </>}
    </form>
  );
}
