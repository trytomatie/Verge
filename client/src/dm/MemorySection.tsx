// The DM card's "Memory" section: what a character remembers (server/memory.ts), DM-only. Facts (add,
// edit by clicking the text, pin, delete), feelings about each PC (slider -100..100 and a label) and the
// summary of who they are to the party. Copies of a library NPC share their template's memory.
import { useEffect, useRef, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { memKey } from '../../../shared/memory.ts';
import type { Character, Feeling, GameState, MemoryFact } from '../../../shared/types.ts';
import { act } from '../net.ts';
import { Toggle } from '../toggle.tsx';
import './memory.css';

export function MemorySection({ state, c }: { state: GameState; c: Character }) {
  const m = state.memory?.[memKey(c)];
  const tpl = c.libraryId ? state.library[c.libraryId] : undefined;
  const pcs = Object.values(state.characters).filter(x => x.kind === 'pc' && x.id !== c.id);
  // feelings about non-PCs (the AI may record those too) get a row as well
  const others = Object.keys(m?.feelings || {}).map(id => state.characters[id]).filter(x => x && x.kind !== 'pc' && x.id !== c.id);
  const facts = [...(m?.facts || [])].reverse(); // newest first
  const [text, setText] = useState('');
  return (
    <div className="sh-sec mem" aria-label={t('mem.title')} data-testid="memory">
      <span className="ttl">{t('mem.title')}</span>
      <div className="sh-div" />
      {tpl && <span className="mem-hint">{t('mem.shared', { name: tpl.sheet.name })}</span>}
      <Summary c={c} value={m?.summary || ''} />
      {[...pcs, ...others].length > 0 && <span className="mem-sub">{t('mem.feelings')}</span>}
      {[...pcs, ...others].map(p => <FeelRow key={p.id} c={c} who={p} f={m?.feelings[p.id]} />)}
      <span className="mem-sub">{t('mem.facts')}</span>
      {m?.earlier && <p className="mem-earlier"><b>{t('mem.earlier')}:</b> {m.earlier}</p>}
      {facts.map(f => <FactRow key={f.id} state={state} c={c} f={f} />)}
      {!facts.length && !m?.earlier && <span className="mem-hint">{t('mem.none')}</span>}
      <form className="row mem-add" onSubmit={e => {
        e.preventDefault();
        if (!text.trim()) return;
        void act({ type: 'memoryRemember', char: c.id, text });
        setText('');
      }}>
        <input className="field grow" value={text} onChange={e => setText(e.target.value)} placeholder={t('mem.addPh')} aria-label={t('mem.addPh')} maxLength={300} />
        <button className="chip" disabled={!text.trim()}>{t('mem.add')}</button>
      </form>
    </div>
  );
}

/** The summary: saved when the field loses focus. */
function Summary({ c, value }: { c: Character; value: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <label className="col mem-summary">
      <span className="mem-sub">{t('mem.summary')}</span>
      <textarea className="field" rows={2} value={v} maxLength={600} placeholder={t('mem.summaryPh')} onChange={e => setV(e.target.value)}
        onBlur={() => v.trim() !== value && void act({ type: 'memorySummary', char: c.id, summary: v })} />
    </label>
  );
}

/** How the character feels about one other: the slider and label are sent a moment after the last change. */
function FeelRow({ c, who, f }: { c: Character; who: Character; f?: Feeling }) {
  const cur = { score: f?.score ?? 0, label: f?.label ?? '' };
  const sig = JSON.stringify(cur);
  const [v, setV] = useState(cur);
  useEffect(() => setV(cur), [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (JSON.stringify(v) === sig) return;
    const id = setTimeout(() => void act({ type: 'memoryFeel', char: c.id, toward: who.id, score: v.score, label: v.label }), 400);
    return () => clearTimeout(id);
  }, [v]); // eslint-disable-line react-hooks/exhaustive-deps
  const tone = v.score > 0 ? 'pos' : v.score < 0 ? 'neg' : '';
  return (
    <div className="row mem-feel">
      <span className="mem-who" title={who.sheet.name}>{who.sheet.name}</span>
      <input type="range" min={-100} max={100} step={5} value={v.score} onChange={e => setV({ ...v, score: Number(e.target.value) })} aria-label={t('mem.score', { name: c.sheet.name, who: who.sheet.name })} />
      <span className={`mem-score ${tone}`}>{v.score > 0 ? `+${v.score}` : v.score}</span>
      <input className="field mem-label" value={v.label} maxLength={40} placeholder={t('mem.feelLabelPh')} onChange={e => setV({ ...v, label: e.target.value })} aria-label={t('mem.feelLabel', { who: who.sheet.name })} />
      <button type="button" className="icon-btn" disabled={!f} onClick={() => void act({ type: 'memoryFeel', char: c.id, toward: who.id, clear: true })} aria-label={t('mem.feelClear', { who: who.sheet.name })} title={t('mem.feelClear', { who: who.sheet.name })}>✕</button>
    </div>
  );
}

/** One fact: the pin switch, the text (click to edit, Enter saves, Esc cancels) and delete. */
function FactRow({ state, c, f }: { state: GameState; c: Character; f: MemoryFact }) {
  const [edit, setEdit] = useState<string | null>(null);
  const cancelled = useRef(false); // Esc: the blur that follows must not save
  const start = () => ((cancelled.current = false), setEdit(f.text));
  const save = () => {
    if (!cancelled.current && edit !== null && edit.trim() && edit.trim() !== f.text) void act({ type: 'memoryEdit', char: c.id, fact: f.id, text: edit });
    setEdit(null);
  };
  const about = (f.about || []).map(id => state.characters[id]?.sheet.name).filter(Boolean).join(', ');
  return (
    <div className={`row mem-fact ${f.pin ? 'pinned' : ''}`} data-fact={f.id}>
      <Toggle on={!!f.pin} label={t('mem.pin')} title={t('mem.pinTip')} className="mem-pin" onChange={pin => void act({ type: 'memoryEdit', char: c.id, fact: f.id, pin })} />
      {edit === null ? (
        <span className="mem-text grow" role="button" tabIndex={0} title={`${new Date(f.t).toLocaleDateString()} · ${t('mem.edit')}`}
          onClick={start} onKeyDown={e => e.key === 'Enter' && start()}>
          {f.text}{about && <span className="mem-about"> ({about})</span>}
        </span>
      ) : (
        <input className="field grow" autoFocus value={edit} maxLength={300} aria-label={t('mem.edit')} onChange={e => setEdit(e.target.value)} onBlur={save}
          onKeyDown={e => (e.key === 'Enter' ? save() : e.key === 'Escape' ? ((cancelled.current = true), setEdit(null)) : undefined)} />
      )}
      <button type="button" className="icon-btn" onClick={() => void act({ type: 'memoryForget', char: c.id, fact: f.id })} aria-label={t('mem.delete')} title={t('mem.delete')}>✕</button>
    </div>
  );
}
