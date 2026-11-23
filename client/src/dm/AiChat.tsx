// The DM's private chat with the AI DM (server/chat.ts): the DM tells it what to do ("three goblins by the
// door"), the AI answers with reply_dm. Lives in a tab next to the Log; players never get state.chat.
import { useEffect, useRef, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import type { GameState } from '../../../shared/types.ts';
import { send } from '../ui.tsx';

/** "AI listening" / "AI at work" / "No AI connected" / "AI switched off", coloured. */
export function AiLink({ state }: { state: GameState }) {
  const k = state.settings.aiRole === 'off' ? 'off' : state.aiLink || 'none';
  const color = k === 'listening' ? 'var(--ok)' : k === 'busy' ? 'var(--gold)' : 'var(--ink-dim)';
  return <span className="ailink" data-link={k} style={{ color, fontSize: 13, whiteSpace: 'nowrap' }}>{k === 'listening' || k === 'busy' ? '● ' : '○ '}{t(`chat.link.${k}`)}</span>;
}

export function AiChat({ state }: { state: GameState }) {
  const lines = state.chat || [];
  const [text, setText] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const last = lines.at(-1);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [last?.n]);
  const go = async () => {
    const v = text.trim();
    if (!v) return;
    const r = await send({ type: 'dmChat', text: v });
    if (r.ok) setText('');
  };
  return (
    <div className="col grow aichat" style={{ minHeight: 0, gap: 4 }}>
      <div ref={box} className="scroll grow col" style={{ gap: 4, paddingRight: 4 }}>
        {!lines.length && <span className="dim" style={{ fontSize: 13 }}>{t('chat.empty')}</span>}
        {lines.map(l => (
          <div key={l.n} className={`chat-line ${l.from}`} style={{ alignSelf: l.from === 'dm' ? 'flex-end' : 'flex-start', maxWidth: '85%', textAlign: l.from === 'dm' ? 'right' : 'left' }}>
            <span className="dim" style={{ fontSize: 11 }}>{t(l.from === 'dm' ? 'chat.you' : 'chat.ai')}{l.ask ? ` · ${t(l.from === 'dm' ? 'chat.answer' : 'chat.question')}` : ''}</span>
            <div style={{ fontSize: 14, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', padding: '3px 7px', border: `var(--s) solid ${l.from === 'dm' ? 'var(--gold-dim)' : '#4a6a4a'}`, background: l.from === 'dm' ? 'rgba(214, 178, 106, .10)' : 'rgba(79, 191, 58, .08)' }}>{l.text}</div>
          </div>
        ))}
        {last?.from === 'dm' && !last.ask && <span className="dim" style={{ fontSize: 11, alignSelf: 'flex-end' }}>{t('chat.waiting')}</span>}
      </div>
      <form className="row" style={{ gap: 4 }} onSubmit={e => (e.preventDefault(), go())}>
        <textarea id="dm-ai-chat" className="field grow" rows={1} style={{ resize: 'none' }} placeholder={t('chat.ph')} aria-label={t('chat.label')} value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => {
            e.stopPropagation(); // typing here never reaches the table's hotkeys
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), go());
          }} />
        <button className="chip" type="submit" disabled={!text.trim()}>{t('chat.send')}</button>
      </form>
    </div>
  );
}
