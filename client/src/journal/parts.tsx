// Pieces both journals use (the player's Journal window and the DM's Journal panel): the modal frame with
// its tabs, a quest's page, a person/place/recap card.
import { useEffect, type ReactNode } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import type { Character, JournalEntry, Quest } from '../../../shared/types.ts';
import { Portrait } from '../ui.tsx';

export const TABS = ['quests', 'notes', 'people', 'places', 'recap'] as const;
export type Tab = (typeof TABS)[number];
export const KIND_OF: Record<string, JournalEntry['kind']> = { people: 'person', places: 'place', recap: 'recap' };

/** The journal's modal: a book-like window with tabs; Esc (or J for players) closes it. */
export function JournalFrame({ title, tab, setTab, onClose, badge, children }: { title: string; tab: Tab; setTab: (t: Tab) => void; onClose: () => void; badge?: Partial<Record<Tab, number>>; children: ReactNode }) {
  useEffect(() => {
    // capture: runs before the screens' own Esc handling (which would open the options menu)
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, [onClose]);
  return (
    <div className="jr-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="win col jr" role="dialog" aria-label={title}>
        <div className="row jr-head">
          <span className="jr-book" aria-hidden="true" />
          <span className="ttl jr-title">{title}</span>
          <span className="grow" />
          <button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button>
        </div>
        <div className="row jr-tabs" role="tablist">
          {TABS.map(x => (
            <button key={x} role="tab" aria-selected={tab === x} className={`tab ${tab === x ? 'on' : ''}`} onClick={() => setTab(x)}>
              {t(`jr.tab.${x}`)}{badge?.[x] ? <b className="jr-badge">{badge[x]}</b> : null}
            </button>
          ))}
        </div>
        <div className="jr-body">{children}</div>
      </div>
    </div>
  );
}

/** Quests grouped by status, for the list on the left. */
export function QuestList({ quests, sel, onPick, extra }: { quests: Quest[]; sel?: string; onPick: (id: string) => void; extra?: (q: Quest) => ReactNode }) {
  return (
    <div className="col jr-list scroll">
      {(['active', 'completed', 'failed'] as const).map(st => {
        const qs = quests.filter(q => q.status === st);
        if (!qs.length) return null;
        return (
          <div key={st} className="col" style={{ gap: 2 }}>
            <span className="jr-group">{t(`jr.status.${st}`)}</span>
            {qs.map(q => (
              <button key={q.id} className={`jr-item ${st} ${sel === q.id ? 'on' : ''}`} onClick={() => onPick(q.id)}>
                <span className={sel === q.id ? 'cursor' : ''}>{q.title}</span>
                {extra?.(q)}
              </button>
            ))}
          </div>
        );
      })}
      {!quests.length && <span className="dim">{t('jr.noQuests')}</span>}
    </div>
  );
}

const MARK = { open: '', done: '✓', failed: '✕' };

/** A quest's page: giver, status, description, objectives, rewards, and its story (newest first). */
export function QuestPage({ q, onObjective }: { q: Quest; onObjective?: (id: string) => void }) {
  return (
    <div className="col jr-page scroll">
      <div className="row" style={{ alignItems: 'baseline' }}>
        <span className="ttl jr-qtitle">{q.title}</span>
        <span className={`jr-stamp ${q.status}`}>{t(`jr.status.${q.status}`)}</span>
      </div>
      {q.giver && <span className="dim">{t('jr.giver', { name: q.giver })}</span>}
      {q.text && <p className="jr-text">{q.text}</p>}
      {q.objectives.length > 0 && (
        <div className="col" style={{ gap: 3 }}>
          <span className="jr-group">{t('jr.objectives')}</span>
          {q.objectives.map(o => {
            const box = <span className={`jr-box ${o.state}`} aria-hidden="true">{MARK[o.state]}</span>;
            return onObjective ? (
              <button key={o.id} className={`jr-obj ${o.state}`} onClick={() => onObjective(o.id)} title={t('jr.cycleTip')}>{box}<span>{o.text}</span></button>
            ) : (
              <div key={o.id} className={`jr-obj ${o.state}`} aria-label={`${o.text}: ${t(`jr.obj.${o.state}`)}`}>{box}<span>{o.text}</span></div>
            );
          })}
        </div>
      )}
      {q.rewards && <div className="col" style={{ gap: 2 }}><span className="jr-group">{t('jr.rewards')}</span><span className="jr-reward">{q.rewards}</span></div>}
      {q.updates.length > 0 && (
        <div className="col" style={{ gap: 3 }}>
          <span className="jr-group">{t('jr.updates')}</span>
          {[...q.updates].reverse().map((u, i) => <div key={i} className="jr-update"><span className="dim">{new Date(u.t).toLocaleDateString()}</span> {u.text}</div>)}
        </div>
      )}
    </div>
  );
}

/** A person, place or recap: portrait (people), title and text. */
export function EntryCard({ e, children }: { e: JournalEntry; children?: ReactNode }) {
  const face = e.kind === 'person' ? ({ id: e.id, kind: 'npc', side: 'neutral', sheet: { name: e.title, portrait: e.portrait }, conditions: [] } as unknown as Character) : undefined;
  return (
    <div className={`card jr-entry ${e.kind}${e.hidden ? ' hidden' : ''}`}>
      <div className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
        {face && <Portrait c={face} size={64} />}
        <div className="col grow" style={{ gap: 2 }}>
          <span className="ttl">{e.title}</span>
          {e.text && <span className="jr-text">{e.text}</span>}
        </div>
      </div>
      {children}
    </div>
  );
}
