// The DM screen's Rewards tab (server/rewards.ts): prepared rewards (drafts, DM-only) with their contents as
// small icons and Give / Edit / Duplicate / Delete, a "New reward" button, and below the rewards already given
// (who picked what). The editor is a popup window: title, flavour text, gold, levels, text lines, items and
// spells added through the real Give item / Grant spell pickers in pick mode, who it is for and "pick n";
// Save as draft or Give now. Giving a draft that leaves "for" open asks first (GiveTo).
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { errorText, t } from '../../../shared/i18n/index.ts';
import type { GameState, Id, RewardDraft, RewardLine } from '../../../shared/types.ts';
import { openGiveItem } from '../dm/GiveItem.tsx';
import { openGrantSpell } from '../dm/GrantSpell.tsx';
import { usePixelTip } from '../pixeltip.tsx';
import { Segmented } from '../toggle.tsx';
import { send } from '../ui.tsx';
import { lineKey, lineParts, RewardWindow } from './Rewards.tsx';
import './rewards.css';

type To = 'party' | Id[];
const pcsOf = (s: GameState) => Object.values(s.characters).filter(c => c.kind === 'pc');
const forText = (s: GameState, to?: To) => (to === 'party' ? t('rw.party') : to ? to.map(id => s.characters[id]?.sheet.name || '?').join(', ') : t('rwd.undecided'));

/** A row of small square icons, one per line, each with its tooltip; `onRemove` makes them buttons (click or
 *  right-click removes). */
function Slots({ lines, onRemove, small }: { lines: RewardLine[]; onRemove?: (i: number) => void; small?: boolean }) {
  const tip = usePixelTip();
  return (
    <div className={`row wrap rwd-slots ${small ? 'small' : ''}`} role="list">
      {lines.map((l, i) => {
        const p = lineParts(l), n = l.kind === 'item' ? ((l.n || 1) > 1 ? l.n : 0) : l.kind === 'gold' || l.kind === 'xp' ? l.n : 0;
        const inner = <><img src={p.src} alt="" className={p.big ? '' : 'old'} />{!!n && <span className="n">{n}</span>}</>;
        return onRemove
          ? <button key={lineKey(l, i)} role="listitem" className="islot" aria-label={`${p.label} (${t('rw.remove')})`} onClick={() => onRemove(i)} onContextMenu={e => (e.preventDefault(), onRemove(i))} {...tip.on(p.tip)}>{inner}</button>
          : <span key={lineKey(l, i)} role="listitem" tabIndex={0} className="islot" aria-label={p.label} {...tip.on(p.tip)}>{inner}</span>;
      })}
      {tip.node}
    </div>
  );
}

/** Who gets it: the party or chosen PCs (at least one). */
function GiveTo({ state, title, onGive, onClose }: { state: GameState; title: string; onGive: (to: To) => Promise<string | undefined>; onClose: () => void }) {
  const [party, setParty] = useState(true);
  const [ids, setIds] = useState<Id[]>([]);
  const [error, setError] = useState('');
  const go = async () => {
    if (!party && !ids.length) return setError(t('rwd.noPcs'));
    const e = await onGive(party ? 'party' : ids);
    if (e) setError(e);
    else onClose();
  };
  return createPortal(
    <div className="ce-back rwd-back top" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="win col rwd-who" role="dialog" aria-label={t('rwd.whoTitle')}>
        <div className="row"><span className="ttl grow">{t('rwd.whoTitle')}</span><button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button></div>
        <b>{title}</b>
        <ForPicker state={state} mode={party ? 'party' : 'pcs'} ids={ids} onMode={m => setParty(m === 'party')} onIds={setIds} />
        {error && <span className="dim rwd-err">{error}</span>}
        <div className="row"><span className="grow" /><button className="btn" onClick={onClose}>{t('rwd.cancel')}</button><button className="btn gold" onClick={go}>{t('rwd.give')}</button></div>
      </div>
    </div>,
    document.body,
  );
}

type Mode = 'party' | 'pcs' | 'ask';
function ForPicker({ state, mode, ids, ask, onMode, onIds }: { state: GameState; mode: Mode; ids: Id[]; ask?: boolean; onMode: (m: Mode) => void; onIds: (ids: Id[]) => void }) {
  const opts: { v: Mode; label: string }[] = [{ v: 'party', label: t('rw.party') }, { v: 'pcs', label: t('rwd.forPcs') }];
  if (ask) opts.push({ v: 'ask', label: t('rwd.forAsk') });
  return (
    <div className="col" style={{ gap: 4 }}>
      <Segmented label={t('rw.to')} value={mode} onChange={onMode} options={opts} />
      {mode === 'pcs' && (
        <div className="row wrap">
          {pcsOf(state).map(c => (
            <label key={c.id} className="row" style={{ gap: 3 }}><input type="checkbox" checked={ids.includes(c.id)} onChange={() => onIds(ids.includes(c.id) ? ids.filter(x => x !== c.id) : [...ids, c.id])} />{c.sheet.name}</label>
          ))}
        </div>
      )}
    </div>
  );
}

/** The reward editor popup, for a new reward or a draft. */
function RewardEditor({ state, draft, onClose }: { state: GameState; draft?: RewardDraft; onClose: () => void }) {
  const lines0 = draft?.lines || [];
  const sum = (k: RewardLine['kind']) => lines0.filter(l => l.kind === k).reduce((a, l) => a + (l.n || 0), 0);
  const [id, setId] = useState(draft?.id);
  const [title, setTitle] = useState(draft?.title || '');
  const [text, setText] = useState(draft?.text || '');
  const [gold, setGold] = useState(String(sum('gold') || ''));
  const [levels, setLevels] = useState(String(sum('level') || ''));
  const [slots, setSlots] = useState<RewardLine[]>(lines0.filter(l => l.kind === 'item' || l.kind === 'spell'));
  const [texts, setTexts] = useState<string[]>(lines0.filter(l => l.kind === 'text').map(l => l.name!));
  const xp = lines0.filter(l => l.kind === 'xp'); // kept as is (the AI may add XP; the editor has no field for it)
  const [line, setLine] = useState('');
  const [mode, setMode] = useState<Mode>(draft?.to === 'party' ? 'party' : draft?.to ? 'pcs' : draft ? 'ask' : 'party');
  const [ids, setIds] = useState<Id[]>(Array.isArray(draft?.to) ? draft.to : []);
  const [choose, setChoose] = useState(draft?.choose || 0);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);

  const g = Number(gold), lv = Math.round(Number(levels));
  const lines: RewardLine[] = [...slots, ...(g > 0 ? [{ kind: 'gold' as const, n: g }] : []), ...xp, ...(lv > 0 ? [{ kind: 'level' as const, n: lv }] : []), ...texts.map(name => ({ kind: 'text' as const, name }))];
  const pickable = lines.filter(l => l.kind !== 'text').length;
  const to: To | undefined = mode === 'party' ? 'party' : mode === 'pcs' ? ids : undefined;

  const addItem = () => openGiveItem({ pick: it => setSlots(s => [...s, { kind: 'item', name: it.name, n: it.n }]) });
  const addSpell = () => openGrantSpell({ pick: sp => setSlots(s => [...s, sp.per === undefined ? { kind: 'spell', name: sp.name } : { kind: 'spell', name: sp.name, per: sp.per }]) });
  const addLine = () => {
    if (!line.trim()) return;
    setTexts([...texts, line.trim()]);
    setLine('');
  };
  /** Saves the draft (new or edited): its id, or the refusal. */
  const save = async (): Promise<{ id?: Id; error?: string }> => {
    if (mode === 'pcs' && !ids.length) return { error: t('rwd.noPcs') };
    const r = await send({ type: 'rewardDraft', id, title, text, lines, to, choose: choose && choose < pickable ? choose : undefined });
    if (!r.ok) return { error: errorText(r) || t('err.refused') };
    const nid = id || (r.data as { id: Id }).id;
    setId(nid);
    return { id: nid };
  };
  const give = async (who?: To): Promise<string | undefined> => {
    const s = await save();
    if (!s.id) return s.error;
    const r = await send({ type: 'rewardDraftGive', id: s.id, to: who });
    if (!r.ok) return errorText(r) || t('err.refused');
    onClose();
  };
  const giveNow = async () => {
    if (mode === 'ask') return setAsking(true);
    setError((await give()) || '');
  };
  const saveDraft = async () => {
    const s = await save();
    if (s.id) onClose();
    else setError(s.error || '');
  };
  const heading = draft ? t('rwd.edit') : t('rw.new');
  return createPortal(
    <div className="ce-back rwd-back">
      <div className="win col rwd-ed" role="dialog" aria-label={heading}>
        <div className="row"><span className="ttl grow">{heading}</span><button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button></div>
        <input className="field" maxLength={80} placeholder={t('rw.namePh')} aria-label={t('rw.name')} value={title} onChange={e => setTitle(e.target.value)} />
        <textarea className="field" rows={2} maxLength={1000} placeholder={t('rw.textPh')} aria-label={t('rw.textPh')} value={text} onChange={e => setText(e.target.value)} />
        <div className="row wrap">
          <label className="row" style={{ gap: 4 }}>{t('rwd.gold')} <input className="field" style={{ width: 70 }} inputMode="decimal" value={gold} onChange={e => setGold(e.target.value)} aria-label={t('rwd.gold')} /></label>
          <label className="row" style={{ gap: 4 }}>{t('rwd.levels')} <input className="field" style={{ width: 44 }} inputMode="numeric" value={levels} onChange={e => setLevels(e.target.value)} aria-label={t('rwd.levels')} /></label>
          <span className="grow" />
          <button className="btn" onClick={addItem}>{t('rwd.addItem')}</button>
          <button className="btn" onClick={addSpell}>{t('rwd.addSpell')}</button>
        </div>
        {slots.length > 0 ? <Slots lines={slots} onRemove={i => setSlots(slots.filter((_, j) => j !== i))} /> : <span className="dim">{t('rwd.noSlots')}</span>}
        {slots.length > 0 && <span className="dim rwd-hint">{t('rwd.slotsHint')}</span>}
        <span className="ttl">{t('rwd.lines')}</span>
        {texts.map((x, i) => (
          <div key={`${i}:${x}`} className="row rwd-line"><span className="grow">{x}</span><button className="icon-btn" aria-label={`${t('rw.remove')}: ${x}`} onClick={() => setTexts(texts.filter((_, j) => j !== i))}>✕</button></div>
        ))}
        <div className="row">
          <input className="field grow" maxLength={120} value={line} placeholder={t('rwd.linePh')} aria-label={t('rwd.lines')} onChange={e => setLine(e.target.value)} onKeyDown={e => e.key === 'Enter' && addLine()} />
          <button className="btn" onClick={addLine}>{t('rwd.addLine')}</button>
        </div>
        <ForPicker state={state} mode={mode} ids={ids} ask onMode={setMode} onIds={setIds} />
        <label className="row">
          {t('rw.choose')}
          <select className="field" value={choose < pickable ? choose : 0} aria-label={t('rw.choose')} onChange={e => setChoose(Number(e.target.value))}>
            <option value={0}>{t('rw.all')}</option>
            {Array.from({ length: Math.max(0, pickable - 1) }, (_, i) => <option key={i} value={i + 1}>{i + 1} {t('rw.ofN', { n: pickable })}</option>)}
          </select>
        </label>
        {error && <span className="dim rwd-err">{error}</span>}
        <div className="row">
          <span className="grow" />
          <button className="btn" onClick={saveDraft}>{t('rwd.save')}</button>
          <button className="btn gold" disabled={!lines.length} onClick={giveNow}>{t('rwd.giveNow')}</button>
        </div>
      </div>
      {asking && <GiveTo state={state} title={title || t('rw.kicker')} onGive={give} onClose={() => setAsking(false)} />}
    </div>,
    document.body,
  );
}

export function RewardPanel({ state }: { state: GameState }) {
  const [edit, setEdit] = useState<RewardDraft | 'new' | null>(null);
  const [giving, setGiving] = useState<RewardDraft | null>(null);
  const [view, setView] = useState<Id | null>(null);
  const [error, setError] = useState('');
  const drafts = state.rewardDrafts || [];
  const giveDraft = async (d: RewardDraft, to?: To) => {
    const r = await send({ type: 'rewardDraftGive', id: d.id, to });
    return r.ok ? undefined : errorText(r) || t('err.refused');
  };
  const give = async (d: RewardDraft) => {
    if (!d.to) return setGiving(d);
    setError((await giveDraft(d)) || '');
  };
  const duplicate = async (d: RewardDraft) => {
    const r = await send({ type: 'rewardDraft', title: t('rwd.copyTitle', { title: d.title }), text: d.text, lines: d.lines, to: d.to, choose: d.choose });
    setError(r.ok ? '' : errorText(r) || t('err.refused'));
  };
  const viewing = view ? state.rewards?.find(r => r.id === view) : undefined;
  return (
    <div className="col rw-panel">
      <button className="btn gold" onClick={() => setEdit('new')}>{t('rw.new')}</button>
      <span className="ttl">{t('rwd.drafts')}</span>
      {!drafts.length && <span className="dim">{t('rwd.noDrafts')}</span>}
      {error && <span className="dim rwd-err">{error}</span>}
      {drafts.map(d => (
        <div key={d.id} className="col chip rw-row rwd-row" aria-label={d.title} role="group">
          <div className="row"><b className="grow">{d.title}</b><span className="dim">{forText(state, d.to)}{d.choose ? ` · ${t('rw.chooseN', { n: d.choose })}` : ''}</span></div>
          {d.lines.length ? <Slots lines={d.lines} small /> : <span className="dim">{t('rwd.empty')}</span>}
          <div className="row wrap">
            <button className="btn gold" disabled={!d.lines.length} onClick={() => give(d)}>{t('rwd.give')}</button>
            <button className="btn" onClick={() => setEdit(d)}>{t('rwd.editBtn')}</button>
            <button className="btn" onClick={() => duplicate(d)}>{t('rwd.duplicate')}</button>
            <button className="btn" onClick={() => send({ type: 'rewardDraftRemove', id: d.id })}>{t('rwd.delete')}</button>
          </div>
        </div>
      ))}
      <span className="ttl">{t('rw.list')}</span>
      {!state.rewards?.length && <span className="dim">{t('rw.none')}</span>}
      {[...(state.rewards || [])].reverse().map(r => (
        <div key={r.id} className="col chip rw-row">
          <div className="row">
            <button className="icon-btn grow" style={{ textAlign: 'left' }} onClick={() => setView(r.id)}><b>{r.title}</b></button>
            <span className="dim">{r.party ? t('rw.party') : r.to.map(id => state.characters[id]?.sheet.name || '?').join(', ')}</span>
            <button className="icon-btn" onClick={() => send({ type: 'rewardRemove', id: r.id })} aria-label={t('rw.remove')}>✕</button>
          </div>
          {r.choose && r.to.map(id => {
            const nm = state.characters[id]?.sheet.name || '?', p = r.taken?.[id];
            return <span key={id} className="dim">{p ? t('rw.chose', { name: nm, picks: p.map(i => lineParts(r.lines[i]).label).join(', ') }) : t('rw.notChosen', { name: nm })}</span>;
          })}
        </div>
      ))}
      {edit && <RewardEditor key={edit === 'new' ? 'new' : edit.id} state={state} draft={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} />}
      {giving && <GiveTo state={state} title={giving.title} onGive={to => giveDraft(giving, to)} onClose={() => setGiving(null)} />}
      {viewing && <RewardWindow r={viewing} state={state} preview onClose={() => setView(null)} />}
    </div>
  );
}
