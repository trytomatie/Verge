// The DM's private chat with the AI DM (server/chat.ts): the DM tells it what to do ("three goblins by the
// door"), the AI answers with reply_dm. Lives in a tab next to the Log; players never get state.chat.
import { useEffect, useRef, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import type { GameState } from '../../../shared/types.ts';
import { send } from '../ui.tsx';
import { addJob } from './Jobs.tsx';
import { AiDmStatus, aiDmWhy } from './AppDm.tsx';

const LINK_COLOR: Record<string, string> = { listening: 'var(--ok)', busy: 'var(--gold)', gone: 'var(--ink-dim)', missing: 'var(--ink-dim)' };

/** "AI listening" / "AI at work" / "No AI connected" / "AI switched off", coloured. In heavy mode one dot per
 *  role instead: Dispatcher, Live DM and the workers (hover: what each does). */
export function AiLink({ state }: { state: GameState }) {
  const app = state.aiDm; // the app-run AI DM (server/aidm.ts): its own status instead of the MCP sessions
  if (app) return <span className="ailink" data-link="app" title={[aiDmWhy(app), app.error].filter(Boolean).join(' ') || t('aidm.how.app')} style={{ fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}><AiDmStatus v={app} /></span>;
  const live = (state.aiLink || []).filter(x => x.status !== 'gone');
  const off = state.settings.aiRole === 'off';
  if (!off && state.settings.aiMode === 'heavy') {
    const best = (l: typeof live) => (l.some(x => x.status === 'listening') ? 'listening' : l.length ? 'busy' : 'missing');
    const workers = live.filter(x => x.role === 'worker');
    const parts = [
      { key: 'dispatch', label: t('heavy.role.dispatch'), st: best(live.filter(x => x.role === 'dispatch')), tip: live.filter(x => x.role === 'dispatch') },
      { key: 'live', label: t('heavy.role.live'), st: best(live.filter(x => x.role === 'live')), tip: live.filter(x => x.role === 'live') },
      { key: 'worker', label: workers.length > 1 ? t('heavy.workers', { n: workers.length }) : t('heavy.role.worker'), st: best(workers), tip: workers },
    ];
    return (
      <span className="ailink row" data-link="heavy" style={{ gap: 8, fontSize: 13, whiteSpace: 'nowrap' }}>
        {parts.map(p => (
          <span key={p.key} data-role={p.key} data-status={p.st} style={{ color: LINK_COLOR[p.st] }}
            title={p.tip.map(x => `${x.role === 'worker' ? x.name : p.label}: ${t(`heavy.status.${x.status}`)}${x.doing ? `, ${x.doing}` : ''}`).join('\n') || t('heavy.status.missing')}>
            {p.st === 'missing' ? '○ ' : '● '}{p.label}
          </span>
        ))}
      </span>
    );
  }
  const k = off ? 'off' : live.some(x => x.status === 'listening') ? 'listening' : live.length ? 'busy' : 'none';
  const color = k === 'listening' ? 'var(--ok)' : k === 'busy' ? 'var(--gold)' : 'var(--ink-dim)';
  // a narrow log panel: the text gives way with "…" (the whole of it on hover) instead of being cut mid-word
  return <span className="ailink" data-link={k} title={t(`chat.link.${k}`)} style={{ color, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{k === 'listening' || k === 'busy' ? '● ' : '○ '}{t(`chat.link.${k}`)}</span>;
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
            {l.from === 'dm' && !l.ask && <button type="button" className="chip job-make" style={{ fontSize: 11, marginTop: 2 }} onClick={() => addJob('other', l.text)}>{t('job.makeJob')}</button>}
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
