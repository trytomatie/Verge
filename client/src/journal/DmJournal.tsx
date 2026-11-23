// The DM's Journal panel (button in the top bar): write and reveal quests, read the notes players shared,
// approve "met this NPC" suggestions, write people and places, and end the session (the AI writes the recap
// from the log through an aiRequest of kind 'recap'; the DM can edit it or write one).
import { useCallback, useEffect, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import type { GameState, JournalEntry, Quest } from '../../../shared/types.ts';
import { send } from '../ui.tsx';
import { OPEN_REF, type JobRef } from '../dm/Jobs.tsx';
import { EntryCard, JournalFrame, KIND_OF, QuestList, QuestPage, type Tab } from './parts.tsx';

const NEXT = { open: 'done', done: 'failed', failed: 'open' } as const;

export function DmJournalButton({ state }: { state: GameState }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('quests');
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    // a finished job's Open on a quest (client/src/dm/Jobs.tsx)
    const go = (e: Event) => (e as CustomEvent<JobRef>).detail.type === 'quest' && (setTab('quests'), setOpen(true));
    window.addEventListener(OPEN_REF, go);
    return () => window.removeEventListener(OPEN_REF, go);
  }, []);
  const sugg = state.journal?.suggest?.length || 0;
  return (
    <>
      <button className={`chip jr-dmbtn ${sugg ? 'on' : ''}`} onClick={() => setOpen(true)} title={t('jr.dmTip')}>
        {t('jr.title')}{sugg ? ` (${sugg})` : ''}
      </button>
      {open && (
        <JournalFrame title={t('jr.dmTitle')} tab={tab} setTab={setTab} onClose={close} badge={{ people: sugg }}>
          {tab === 'quests' ? <DmQuests state={state} /> : tab === 'notes' ? <SharedNotes state={state} /> : <DmEntries state={state} tab={tab} />}
        </JournalFrame>
      )}
    </>
  );
}

function DmQuests({ state }: { state: GameState }) {
  const quests = state.journal?.quests || [];
  const [sel, setSel] = useState<string | 'new' | undefined>();
  const q = quests.find(x => x.id === sel);
  return (
    <div className="jr-split">
      <div className="col" style={{ minHeight: 0, gap: 6 }}>
        <button className="btn gold" onClick={() => setSel('new')}>{t('jr.newQuest')}</button>
        <QuestList quests={quests} sel={q?.id} onPick={setSel} extra={x => x.hidden && <span className="jr-hidden">{t('jr.hidden')}</span>} />
      </div>
      {sel === 'new' ? <QuestEditor key="new" onSaved={setSel} /> : q ? <QuestEditor key={q.id} q={q} onSaved={setSel} /> : <span className="dim jr-page">{t('jr.pickQuest')}</span>}
    </div>
  );
}

/** Edits a quest (or makes a new one); objectives tick on click (open -> done -> failed); the preview shows
 *  the quest as players see it. */
function QuestEditor({ q, onSaved }: { q?: Quest; onSaved: (id?: string) => void }) {
  const [f, setF] = useState({ title: q?.title || '', giver: q?.giver || '', text: q?.text || '', rewards: q?.rewards || '', dm: q?.dm || '', objectives: '' });
  const [update, setUpdate] = useState('');
  const [newObj, setNewObj] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF(p => ({ ...p, [k]: e.target.value }));
  const save = async () => {
    if (!q) {
      const r = await send({ type: 'questAdd', ...f, objectives: f.objectives.split('\n'), hidden: true });
      if (r.ok) onSaved((r.data as { id: string }).id);
      return;
    }
    const { objectives: _o, ...fields } = f;
    const r = await send({ type: 'questUpdate', id: q.id, ...fields, update: update || undefined });
    if (r.ok) setUpdate('');
  };
  const field = (k: keyof typeof f, rows = 1) => (
    <label className="ce-l"><span>{t(`jr.f.${k}`)}</span>
      {rows > 1 ? <textarea className="field" rows={rows} value={f[k]} onChange={set(k)} /> : <input className="field" value={f[k]} onChange={set(k)} />}
    </label>
  );
  return (
    <div className="jr-edit scroll" onKeyDown={e => e.stopPropagation()}>
      <div className="col" style={{ gap: 6 }}>
        {field('title')}
        {field('giver')}
        {field('text', 3)}
        {!q && field('objectives', 3)}
        {field('rewards')}
        {field('dm', 2)}
        {q && (
          <>
            <label className="ce-l"><span>{t('jr.f.update')}</span><input className="field" value={update} placeholder={t('jr.updatePh')} onChange={e => setUpdate(e.target.value)} /></label>
            <form className="row" onSubmit={e => (e.preventDefault(), newObj.trim() && send({ type: 'questUpdate', id: q.id, addObjectives: [newObj] }).then(r => r.ok && setNewObj('')))}>
              <input className="field grow" value={newObj} placeholder={t('jr.addObjective')} onChange={e => setNewObj(e.target.value)} aria-label={t('jr.addObjective')} />
              <button className="chip">+</button>
            </form>
            <div className="row wrap" style={{ gap: 4 }}>
              <select className="field" value={q.status} onChange={e => send({ type: 'questUpdate', id: q.id, status: e.target.value })} aria-label={t('jr.f.status')}>
                {(['active', 'completed', 'failed'] as const).map(s => <option key={s} value={s}>{t(`jr.status.${s}`)}</option>)}
              </select>
              <button className={`chip ${q.hidden ? '' : 'on'}`} onClick={() => send({ type: 'questReveal', id: q.id, hidden: !q.hidden })} title={t('jr.revealTip')}>{q.hidden ? t('jr.reveal') : t('jr.visible')}</button>
              <span className="grow" />
              <button className="chip" onClick={() => send({ type: 'questRemove', id: q.id }).then(r => r.ok && onSaved())}>{t('jr.delete')}</button>
            </div>
          </>
        )}
        <button className="btn gold" disabled={!f.title.trim()} onClick={save}>{q ? t('jr.save') : t('jr.createHidden')}</button>
      </div>
      {q && (
        <div className="col jr-preview">
          <span className="jr-group">{t('jr.preview')}</span>
          <QuestPage q={q} onObjective={id => send({ type: 'questObjective', id: q.id, objective: id, state: NEXT[q.objectives.find(o => o.id === id)!.state] })} />
          {q.objectives.length > 0 && (
            <div className="row wrap" style={{ gap: 4 }}>
              {q.objectives.map((o, i) => <button key={o.id} className="chip jr-small" onClick={() => send({ type: 'questUpdate', id: q.id, removeObjective: o.id })} title={t('jr.removeObjective')}>✕ {i + 1}</button>)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SharedNotes({ state }: { state: GameState }) {
  const notes = state.journal?.notes || [];
  return (
    <div className="col scroll jr-cards">
      <span className="dim">{t('jr.dmNotesHint')}</span>
      {notes.map(n => (
        <div key={n.id} className="card">
          <span className="ttl">{n.title || t('jr.untitled')}</span>
          <span className="dim jr-small">{t('jr.sharedBy', { name: state.players[n.owner]?.name || '?' })}</span>
          <span className="jr-text">{n.text}</span>
        </div>
      ))}
    </div>
  );
}

function DmEntries({ state, tab }: { state: GameState; tab: Tab }) {
  const kind = KIND_OF[tab];
  const j = state.journal;
  const list = (j?.entries || []).filter(e => e.kind === kind);
  if (kind === 'recap') list.reverse();
  const [edit, setEdit] = useState<string | null>(null);
  return (
    <div className="col scroll jr-cards">
      {kind === 'person' && j?.suggest?.map(s => (
        <div key={s.libraryId} className="card jr-suggest row">
          <span className="grow">{t('jr.met', { name: s.name })}</span>
          <button className="btn gold" onClick={() => send({ type: 'journalEntry', kind: 'person', libraryId: s.libraryId })}>{t('jr.addPerson')}</button>
          <button className="chip" onClick={() => send({ type: 'journalDismiss', libraryId: s.libraryId })}>{t('jr.dismiss')}</button>
        </div>
      ))}
      {kind === 'recap' && <EndSession state={state} />}
      {edit === 'new' ? <EntryEditor key="new" state={state} kind={kind} onDone={() => setEdit(null)} /> : <button className="btn" onClick={() => setEdit('new')}>{t(`jr.new.${kind}`)}</button>}
      {list.map(e => edit === e.id ? <EntryEditor key={e.id} state={state} kind={kind} e={e} onDone={() => setEdit(null)} /> : (
        <EntryCard key={e.id} e={e}>
          <div className="row wrap" style={{ gap: 4 }}>
            {e.hidden && <span className="jr-hidden">{t('jr.hidden')}</span>}
            <span className="grow" />
            <button className="chip" onClick={() => send({ type: 'journalEntry', id: e.id, hidden: !e.hidden })}>{e.hidden ? t('jr.reveal') : t('jr.hide')}</button>
            <button className="chip" onClick={() => setEdit(e.id)}>{t('jr.edit')}</button>
            <button className="chip" onClick={() => send({ type: 'journalEntry', id: e.id, remove: true })}>{t('jr.delete')}</button>
          </div>
        </EntryCard>
      ))}
    </div>
  );
}

function EntryEditor({ state, kind, e, onDone }: { state: GameState; kind: JournalEntry['kind']; e?: JournalEntry; onDone: () => void }) {
  const [title, setTitle] = useState(e?.title || '');
  const [text, setText] = useState(e?.text || '');
  const [lib, setLib] = useState('');
  const [hidden, setHidden] = useState(kind !== 'recap');
  const save = async () => {
    const r = e ? await send({ type: 'journalEntry', id: e.id, title, text }) : await send({ type: 'journalEntry', kind, title, text: text || undefined, libraryId: lib || undefined, hidden });
    if (r.ok) onDone();
  };
  return (
    <div className="card col" onKeyDown={ev => ev.stopPropagation()}>
      {kind === 'person' && !e && (
        <select className="field" value={lib} onChange={ev => setLib(ev.target.value)} aria-label={t('jr.fromLibrary')}>
          <option value="">{t('jr.fromLibrary')}</option>
          {Object.values(state.library).map(n => <option key={n.id} value={n.id}>{n.sheet.name}</option>)}
        </select>
      )}
      <input className="field" placeholder={t('jr.f.title')} value={title} onChange={ev => setTitle(ev.target.value)} aria-label={t('jr.f.title')} />
      <textarea className="field" rows={kind === 'recap' ? 8 : 3} placeholder={t('jr.f.text')} value={text} onChange={ev => setText(ev.target.value)} aria-label={t('jr.f.text')} />
      <div className="row" style={{ gap: 4 }}>
        {!e && <button className={`chip ${hidden ? '' : 'on'}`} onClick={() => setHidden(h => !h)}>{hidden ? t('jr.hidden') : t('jr.visible')}</button>}
        <span className="grow" />
        <button className="chip" onClick={onDone}>{t('pl.cancel')}</button>
        <button className="btn gold" disabled={!(title.trim() || lib || (kind === 'recap' && text.trim()))} onClick={save}>{t('jr.save')}</button>
      </div>
    </div>
  );
}

/** "End session": asks the AI DM for a recap of the log since the last one (aiRequest kind 'recap'). */
function EndSession({ state }: { state: GameState }) {
  const last = Math.max(0, ...(state.journal?.entries || []).filter(e => e.kind === 'recap').map(e => e.upTo || 0));
  const req = [...(state.requests || [])].reverse().find(r => r.kind === 'recap');
  const ai = state.settings.aiRole !== 'off';
  const ask = () => send({ type: 'aiRequest', kind: 'recap', text: `End of session: write a recap (log #${last + 1} to #${state.logN}) for the players, in their words: what happened, who they met, open threads.` });
  return (
    <div className="card col">
      <div className="row wrap">
        <span className="grow dim">{ai ? t('jr.endHint') : t('jr.endNoAi')}</span>
        <button className="btn gold" disabled={!ai || req?.status === 'open'} onClick={ask}>{t('jr.endSession')}</button>
      </div>
      {req && <span className={`ce-status ${req.status}`}>{t(`jr.req.${req.status}`)}{req.reason ? `: ${req.reason}` : ''}</span>}
    </div>
  );
}
