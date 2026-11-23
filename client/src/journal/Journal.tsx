// The player's Journal (BG3-style, key J or the button by the menu): quests, the party's notes (own ones
// private or shared), people and places the DM revealed, session recaps. A quest added, updated or finished
// (or a new entry) pops a "Journal updated" toast with a pixel flourish and a chime.
import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import type { GameState, PartyNote } from '../../../shared/types.ts';
import type { Me } from '../net.ts';
import { playSfx } from '../sfx.tsx';
import { send } from '../ui.tsx';
import { EntryCard, JournalFrame, KIND_OF, QuestList, QuestPage, type Tab } from './parts.tsx';

export function PlayerJournal({ state, me }: { state: GameState; me: Me }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('quests');
  const pop = useJournalNews(state);
  const [unread, setUnread] = useState(false);
  useEffect(() => void (pop && setUnread(true)), [pop?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'j' || e.key === 'J') setOpen(o => !o);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  useEffect(() => void (open && setUnread(false)), [open]);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button className={`btn journalbtn ${unread ? 'unread' : ''}`} onClick={() => setOpen(o => !o)} title={t('jr.tip')} aria-expanded={open}>{t('jr.title')}</button>
      {pop && <JournalToast key={pop.n} text={pop.text} title={pop.title} />}
      {open && (
        <JournalFrame title={t('jr.title')} tab={tab} setTab={setTab} onClose={close}>
          {tab === 'quests' ? <Quests state={state} /> : tab === 'notes' ? <Notes state={state} me={me} /> : <Entries state={state} tab={tab} />}
        </JournalFrame>
      )}
    </>
  );
}

/** Watches the journal for news: the newest change as a toast text (none on the first state). */
function useJournalNews(state: GameState) {
  const seen = useRef<{ q: Map<string, { changed: number; status: string }>; e: Set<string> } | null>(null);
  const [pop, setPop] = useState<{ text: string; title: string; n: number } | null>(null);
  useEffect(() => {
    const qs = state.journal?.quests || [], es = state.journal?.entries || [];
    const prev = seen.current;
    seen.current = { q: new Map(qs.map(q => [q.id, { changed: q.changed, status: q.status }])), e: new Set(es.map(e => e.id)) };
    if (!prev) return;
    let news: { text: string; title: string } | null = null;
    for (const e of es) if (!prev.e.has(e.id)) news = { text: t('jr.newEntry'), title: e.title };
    for (const q of qs) {
      const p = prev.q.get(q.id);
      if (!p) news = { text: t('jr.newQuest'), title: q.title };
      else if (q.changed > p.changed)
        news = { text: q.status !== p.status && q.status !== 'active' ? t(q.status === 'completed' ? 'jr.questDone' : 'jr.questFailed') : t('jr.updated'), title: q.title };
    }
    if (!news) return;
    setPop(p => ({ ...news!, n: (p?.n || 0) + 1 }));
    playSfx('chime');
  }, [state.journal]);
  useEffect(() => {
    if (!pop) return;
    const id = setTimeout(() => setPop(null), 4200);
    return () => clearTimeout(id);
  }, [pop]);
  return pop;
}

/** "Journal updated": a parchment banner with a pixel book and sparkles. */
function JournalToast({ text, title }: { text: string; title: string }) {
  return (
    <div className="win jr-toast" role="status">
      <span className="jr-book big" aria-hidden="true" />
      <div className="col" style={{ gap: 0 }}>
        <span className="ttl">{text}</span>
        <span className="jr-toast-title">{title}</span>
      </div>
      {[0, 1, 2, 3, 4, 5].map(i => <i key={i} className={`jr-spark s${i}`} aria-hidden="true" />)}
    </div>
  );
}

function Quests({ state }: { state: GameState }) {
  const quests = state.journal?.quests || [];
  const [sel, setSel] = useState<string | undefined>();
  const q = quests.find(x => x.id === sel) || quests.find(x => x.status === 'active') || quests[0];
  return (
    <div className="jr-split">
      <QuestList quests={quests} sel={q?.id} onPick={setSel} />
      {q ? <QuestPage q={q} /> : <span className="dim jr-page">{t('jr.noQuestsYet')}</span>}
    </div>
  );
}

function Entries({ state, tab }: { state: GameState; tab: Tab }) {
  const list = (state.journal?.entries || []).filter(e => e.kind === KIND_OF[tab]);
  if (tab === 'recap') list.reverse(); // newest session first
  return (
    <div className="col scroll jr-cards">
      {list.map(e => <EntryCard key={e.id} e={e} />)}
      {!list.length && <span className="dim">{t(`jr.empty.${tab}`)}</span>}
    </div>
  );
}

/** Your notes (private or shared with the party) and the ones others shared; you edit only your own. */
function Notes({ state, me }: { state: GameState; me: Me }) {
  const notes = state.journal?.notes || [];
  const [sel, setSel] = useState<string | 'new' | undefined>();
  const cur = notes.find(n => n.id === sel);
  return (
    <div className="jr-split">
      <div className="col jr-list scroll">
        <button className="btn gold" onClick={() => setSel('new')}>{t('jr.newNote')}</button>
        {notes.map(n => (
          <button key={n.id} className={`jr-item ${sel === n.id ? 'on' : ''}`} onClick={() => setSel(n.id)}>
            <span className={sel === n.id ? 'cursor' : ''}>{n.title || n.text.slice(0, 40)}</span>
            <span className="dim jr-small">{n.owner === me.id ? (n.shared ? t('jr.shared') : t('jr.private')) : state.players[n.owner]?.name || '?'}</span>
          </button>
        ))}
        {!notes.length && <span className="dim">{t('jr.noNotes')}</span>}
      </div>
      {sel === 'new' ? <NoteEditor key="new" onDone={id => setSel(id)} /> : cur ? (
        cur.owner === me.id ? <NoteEditor key={cur.id} note={cur} onDone={id => setSel(id)} /> : (
          <div className="col jr-page scroll">
            <span className="ttl">{cur.title}</span>
            <span className="dim">{t('jr.sharedBy', { name: state.players[cur.owner]?.name || '?' })}</span>
            <p className="jr-text">{cur.text}</p>
          </div>
        )
      ) : <span className="dim jr-page">{t('jr.notesHint')}</span>}
    </div>
  );
}

function NoteEditor({ note, onDone }: { note?: PartyNote; onDone: (id?: string) => void }) {
  const [title, setTitle] = useState(note?.title || '');
  const [text, setText] = useState(note?.text || '');
  const [shared, setShared] = useState(!!note?.shared);
  const save = async () => {
    const r = note ? await send({ type: 'noteUpdate', id: note.id, title, text, shared }) : await send({ type: 'noteAdd', title, text, shared });
    if (r.ok) onDone(note?.id || (r.data as { id: string }).id);
  };
  const dirty = !note || title !== note.title || text !== note.text || shared !== !!note.shared;
  return (
    <div className="col jr-page" onKeyDown={e => e.stopPropagation()}>
      <input className="field" placeholder={t('jr.noteTitle')} value={title} maxLength={120} onChange={e => setTitle(e.target.value)} aria-label={t('jr.noteTitle')} />
      <textarea className="field grow jr-area" placeholder={t('jr.noteText')} value={text} maxLength={4000} onChange={e => setText(e.target.value)} aria-label={t('jr.noteText')} />
      <div className="row wrap">
        <button className={`chip ${shared ? 'on' : ''}`} aria-pressed={shared} onClick={() => setShared(s => !s)} title={t('jr.shareTip')}>{shared ? t('jr.sharedOn') : t('jr.privateOn')}</button>
        <span className="grow" />
        {note && <button className="chip" onClick={() => send({ type: 'noteUpdate', id: note.id, remove: true }).then(r => r.ok && onDone())}>{t('jr.delete')}</button>}
        <button className="btn gold" disabled={!dirty || !(title.trim() || text.trim())} onClick={save}>{t('jr.save')}</button>
      </div>
    </div>
  );
}
