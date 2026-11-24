// The DM's Notes tab, below the campaign notes: note topics (one secret or plot thread each, written by the
// DM or the AI DM) and past rulings (server/dmtools.ts). DM-only; players never get them (server/view.ts).
import { useEffect, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import type { GameState, NoteTopic } from '../../../shared/types.ts';
import { act } from '../net.ts';
import { Toggle } from '../toggle.tsx';

export function NoteTopics({ state }: { state: GameState }) {
  const topics = [...(state.topics || [])].sort((a, b) => Number(!!a.closed) - Number(!!b.closed) || b.t - a.t); // open first, newest first
  const [title, setTitle] = useState('');
  return (
    <div className="col" data-testid="note-topics">
      <span className="ttl">{t('dmt.topics')}</span>
      <span className="dim" style={{ fontSize: 13 }}>{t('dmt.topicsHint')}</span>
      <form className="row" onSubmit={e => {
        e.preventDefault();
        if (!title.trim()) return;
        void act({ type: 'topicNote', topic: title });
        setTitle('');
      }}>
        <input className="field grow" value={title} maxLength={80} onChange={e => setTitle(e.target.value)} placeholder={t('dmt.newTopicPh')} aria-label={t('dmt.newTopicPh')} />
        <button className="chip" disabled={!title.trim()}>{t('dmt.newTopic')}</button>
      </form>
      {topics.map(x => <TopicRow key={x.id} x={x} />)}
    </div>
  );
}

/** Past rulings (the AI DM's and the gambits ruled), newest first; the DM deletes wrong or outdated ones. */
export function Rulings({ state }: { state: GameState }) {
  const list = [...(state.rulings || [])].reverse();
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, 15);
  return (
    <div className="col" data-testid="rulings">
      <span className="ttl">{t('dmt.rulings')}</span>
      <span className="dim" style={{ fontSize: 13 }}>{list.length ? t('dmt.rulingsHint') : t('dmt.rulingsNone')}</span>
      {shown.map(r => (
        <div key={r.id} className="row" data-ruling={r.id}>
          <span className="grow" title={new Date(r.t).toLocaleString()}>{r.text}</span>
          <button type="button" className="icon-btn" onClick={() => void act({ type: 'rulingRemove', id: r.id })} aria-label={t('dmt.rulingDelete')} title={t('dmt.rulingDelete')}>✕</button>
        </div>
      ))}
      {list.length > 15 && <button type="button" className="chip" onClick={() => setAll(!all)}>{all ? t('dmt.showFewer') : t('dmt.showAll', { n: list.length })}</button>}
    </div>
  );
}

/** One topic: click the title line to open it; title and text save when the field loses focus. */
function TopicRow({ x }: { x: NoteTopic }) {
  const [title, setTitle] = useState(x.title);
  const [text, setText] = useState(x.text);
  const [sure, setSure] = useState(false);
  useEffect(() => setTitle(x.title), [x.title]);
  useEffect(() => setText(x.text), [x.text]);
  const last = x.text.trim().split('\n').filter(Boolean).at(-1) || '';
  return (
    <details className="card" data-topic={x.id} style={{ opacity: x.closed ? 0.6 : 1 }}>
      <summary style={{ cursor: 'pointer' }}>
        <b>{x.title}</b>{x.closed ? <span className="dim"> · {t('dmt.closedTag')}</span> : null}
        {last && <span className="dim"> · {last.length > 60 ? last.slice(0, 57) + '...' : last}</span>}
      </summary>
      <div className="col" style={{ marginTop: 6 }}>
        <input className="field" value={title} maxLength={80} aria-label={t('dmt.topicTitle')} onChange={e => setTitle(e.target.value)}
          onBlur={() => title.trim() && title.trim() !== x.title ? void act({ type: 'topicEdit', id: x.id, title }) : setTitle(x.title)} />
        <textarea className="field" rows={6} value={text} aria-label={t('dmt.topicText')} onChange={e => setText(e.target.value)}
          onBlur={() => text.trim() !== x.text && void act({ type: 'topicEdit', id: x.id, text })} />
        <div className="row">
          <Toggle on={!!x.closed} label={t('dmt.closed')} title={t('dmt.closedTip')} onChange={closed => void act({ type: 'topicEdit', id: x.id, closed })} />
          <span className="grow" />
          <button type="button" className="chip" onClick={() => (sure ? void act({ type: 'topicRemove', id: x.id }) : setSure(true))} onBlur={() => setSure(false)}>
            {sure ? t('dmt.deleteSure') : t('dmt.delete')}
          </button>
        </div>
      </div>
    </details>
  );
}
