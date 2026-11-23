// Reward popups (server/rewards.ts): the BG3-style reward window a player sees when the DM or the AI grants
// loot or a quest reward: title, flavour text, square icons in a grid (items, spells, gold, XP, levels, with
// their tooltips) and free text lines, revealed with a bloom flash, light rays and gold sparks. A choice
// reward lets the player pick n and Take them; a pending choice waits behind a small button.
// The DM's composer (RewardPanel) sits in the DM screen's Rewards tab.
import { useEffect, useState, type ReactElement } from 'react';
import { errorText, t } from '../../../shared/i18n/index.ts';
import { ITEM_LIST } from '../../../shared/items.ts';
import type { HotbarEntry } from '../../../shared/rules-api.ts';
import { SPELLS, spellKey, title as spellTitle } from '../../../shared/spells.ts';
import type { GameState, Id, Reward, RewardLine } from '../../../shared/types.ts';
import { SpellTip } from '../create/tips.tsx';
import { iconFor } from '../icons.ts';
import { kitIcon, TipBox, usePixelTip } from '../pixeltip.tsx';
import { Coins, itemName, itemSrc, ItemTipBox } from '../shop/itemui.tsx';
import { send } from '../ui.tsx';
import './rewards.css';

const SEEN = 'verge.rewardsSeen';
const loadSeen = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(SEEN) || '[]') || [];
  } catch {
    return [];
  }
};
const saveSeen = (ids: string[]) => {
  try {
    localStorage.setItem(SEEN, JSON.stringify(ids.slice(-100)));
  } catch {
    /* private mode */
  }
};

/** My PC in a reward that still has to make its pick (choice rewards), if any. */
export const pendingPc = (r: Reward) => (r.choose ? r.to.find(id => !r.taken?.[id]) : undefined);

/** The reward to pop up: the newest one this browser hasn't shown yet (older unseen ones are only marked seen,
 *  so a new device doesn't open a stack of windows); `pending` = choice rewards still waiting for a pick. */
export function useRewardPopup(state: GameState) {
  const [open, setOpen] = useState<Id | null>(null);
  const list = state.rewards || [];
  const sig = list.map(r => r.id).join();
  useEffect(() => {
    const seen = loadSeen();
    const fresh = list.filter(r => !seen.includes(r.id));
    if (!fresh.length) return;
    saveSeen([...seen, ...fresh.map(r => r.id)]);
    setOpen(fresh[fresh.length - 1].id);
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  return { reward: open ? list.find(r => r.id === open) : undefined, open: setOpen, pending: list.filter(r => pendingPc(r)) };
}

const lineKey = (l: RewardLine, i: number) => `${i}:${l.kind}:${l.name || l.n}`;
const SYM = { gold: ['icon_lib_treasure_gold_coins', 'icon_item_coin'], xp: ['icon_item_book', 'icon_item_scroll'], level: ['icon_lib_clothing_crown', 'icon_item_gem'] } as const;
const symSrc = (k: keyof typeof SYM) => SYM[k].map(kitIcon).find(Boolean) || '/assets/icons/generic_item.png';

/** A line's icon, label (for screen readers and the DM list) and tooltip. */
function lineParts(l: RewardLine): { src: string; big: boolean; label: string; tip: () => ReactElement } {
  if (l.kind === 'item') {
    const line = (l.n || 1) > 1 ? `${l.name} (${l.n})` : l.name!;
    const ic = itemSrc(line);
    return { ...ic, label: itemName(line), tip: () => <ItemTipBox line={line} /> };
  }
  if (l.kind === 'spell') {
    const k = spellKey(l.name!), ic = iconFor({ name: k, kind: 'spell' } as HotbarEntry);
    return { ...ic, label: SPELLS[k] ? t(`sp.${k}`) : spellTitle(k), tip: () => <SpellTip k={k} /> };
  }
  const kind = l.kind as keyof typeof SYM;
  const label = l.kind === 'gold' ? `${l.n} ${t('coin.gp')}` : l.kind === 'xp' ? t('rw.xp', { n: l.n! }) : t(l.n === 1 ? 'rw.levels' : 'rw.levelsN', { n: l.n! });
  const body = l.kind === 'gold' ? <><Coins gp={l.n!} /><span className="dim">{t('rw.goldTip')}</span></> : <span className="dim">{t(l.kind === 'xp' ? 'rw.xpTip' : 'rw.levelTip')}</span>;
  return { src: symSrc(kind), big: true, label, tip: () => <TipBox title={label} src={symSrc(kind)} big>{body}</TipBox> };
}

/** The reward window. `pc` = which of the player's PCs picks (choice rewards); DM previews pass none. */
export function RewardWindow({ r, state, onClose, preview }: { r: Reward; state: GameState; onClose: () => void; preview?: boolean }) {
  const pc = preview ? undefined : pendingPc(r);
  const [picks, setPicks] = useState<number[]>([]);
  const [error, setError] = useState('');
  const tip = usePixelTip();
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopImmediatePropagation(), onClose());
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, [onClose]);
  useEffect(() => setPicks([]), [r.id]);
  const icons = r.lines.map((l, i) => ({ l, i })).filter(x => x.l.kind !== 'text');
  const texts = r.lines.filter(l => l.kind === 'text');
  const mine = r.to.find(id => r.taken?.[id]);
  const took = mine ? r.taken![mine] : [];
  const choosing = !!r.choose && !!pc;
  const toggle = (i: number) => setPicks(p => (p.includes(i) ? p.filter(x => x !== i) : r.choose === 1 ? [i] : p.length < r.choose! ? [...p, i] : p));
  const take = async () => {
    const res = await send({ type: 'rewardTake', id: r.id, char: pc, picks });
    if (!res.ok) return setError(errorText(res) || t('err.refused'));
    onClose();
  };
  const several = r.to.length > 1 && pc;
  return (
    <div className="rw-back" onMouseDown={e => e.target === e.currentTarget && !choosing && onClose()}>
      <div className="rw-stage">
        <div className="rw-rays" aria-hidden="true" />
        <div className="win col rw-win" role="dialog" aria-label={r.title}>
          <span className="rw-kicker">{t('rw.kicker')}</span>
          <span className="ttl rw-title">{r.title}</span>
          {r.text && <p className="rw-text">{r.text}</p>}
          {r.choose && (choosing || !preview) && <span className="rw-choose">{t('rw.chooseN', { n: r.choose })}{several ? ` · ${t('rw.forPc', { name: state.characters[pc!]?.sheet.name || '' })}` : ''}</span>}
          {icons.length > 0 && (
            <div className="rw-grid" role={choosing ? 'group' : 'list'}>
              {icons.map(({ l, i }, n) => {
                const p = lineParts(l), on = picks.includes(i) || took.includes(i);
                const cls = `islot rw-slot ${on ? 'on' : ''} ${r.choose && !choosing && took.length && !took.includes(i) ? 'off' : ''}`;
                const inner = (
                  <>
                    <img src={p.src} alt="" className={p.big ? '' : 'old'} />
                    {l.kind === 'item' && (l.n || 1) > 1 && <span className="n">{l.n}</span>}
                    {(l.kind === 'gold' || l.kind === 'xp') && <span className="n">{l.n}</span>}
                  </>
                );
                return choosing
                  ? <button key={lineKey(l, i)} className={cls} style={{ animationDelay: `${0.45 + n * 0.09}s` }} aria-label={p.label} aria-pressed={on} onClick={() => toggle(i)} {...tip.on(p.tip)}>{inner}</button>
                  : <span key={lineKey(l, i)} role="listitem" tabIndex={0} className={cls} style={{ animationDelay: `${0.45 + n * 0.09}s` }} aria-label={p.label} {...tip.on(p.tip)}>{inner}</span>;
              })}
            </div>
          )}
          {texts.length > 0 && <ul className="rw-lines">{texts.map((l, i) => <li key={i}>{l.name}</li>)}</ul>}
          {error && <span className="dim" style={{ color: '#fca5a5' }}>{error}</span>}
          <div className="row rw-buttons">
            {choosing && <button className="btn gold" disabled={picks.length !== r.choose} onClick={take}>{t('rw.take')}</button>}
            <button className={`btn ${choosing ? '' : 'gold'}`} onClick={onClose}>{choosing ? t('rw.later') : t('rw.continue')}</button>
          </div>
        </div>
        {[0, 1, 2, 3, 4, 5, 6, 7].map(i => <i key={i} className={`rw-spark s${i}`} aria-hidden="true" />)}
      </div>
      {tip.node}
    </div>
  );
}

/** A small button while a choice reward waits for this player's pick; opens it again. */
export function PendingReward({ pending, onOpen }: { pending: Reward[]; onOpen: (id: Id) => void }) {
  if (!pending.length) return null;
  const r = pending[pending.length - 1];
  return (
    <button className="win rw-pending" onClick={() => onOpen(r.id)} title={r.title}>
      <img src={symSrc('gold')} alt="" />
      <span>{t('rw.waiting')}</span>
    </button>
  );
}

/* ------------------------------------------------------------------ the DM's composer */

type Kind = RewardLine['kind'];
const KINDS: Kind[] = ['item', 'spell', 'gold', 'xp', 'level', 'text'];
const SPELL_KEYS = Object.keys(SPELLS).sort();

/** Compose a reward: title, flavour text, lines (item and spell pickers with the names in this language),
 *  for the party or chosen PCs, optionally a choice of n; the list below shows who picked what. */
export function RewardPanel({ state }: { state: GameState }) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [lines, setLines] = useState<RewardLine[]>([]);
  const [kind, setKind] = useState<Kind>('item');
  const [name, setName] = useState('');
  const [n, setN] = useState('1');
  const [to, setTo] = useState<Id[]>([]); // none = the party
  const [choose, setChoose] = useState(0);
  const [error, setError] = useState('');
  const [view, setView] = useState<Id | null>(null);
  const pcs = Object.values(state.characters).filter(c => c.kind === 'pc');
  const named = kind === 'item' || kind === 'spell' || kind === 'text';
  const pickable = lines.filter(l => l.kind !== 'text').length;

  const add = () => {
    const num = Number(n);
    if (named && !name.trim()) return;
    if (kind === 'spell' && !SPELLS[spellKey(name)]) return setError(t('rw.noSpell', { name }));
    if (!named && !(num > 0)) return;
    setLines([...lines, kind === 'item' ? { kind, name: name.trim(), n: Math.max(1, Math.round(num) || 1) } : named ? { kind, name: name.trim() } : { kind, n: num }]);
    setName('');
    setN('1');
    setError('');
  };
  const give = async () => {
    const r = await send({ type: 'reward', title, text, lines, to: to.length ? to : undefined, choose: choose || undefined });
    if (!r.ok) return setError(errorText(r) || t('err.refused'));
    setTitle('');
    setText('');
    setLines([]);
    setChoose(0);
    setError('');
  };
  const viewing = view ? state.rewards?.find(r => r.id === view) : undefined;
  return (
    <div className="col rw-panel">
      <span className="ttl">{t('rw.new')}</span>
      <input className="field" maxLength={80} placeholder={t('rw.namePh')} aria-label={t('rw.name')} value={title} onChange={e => setTitle(e.target.value)} />
      <textarea className="field" rows={2} maxLength={1000} placeholder={t('rw.textPh')} aria-label={t('rw.textPh')} value={text} onChange={e => setText(e.target.value)} />
      <div className="row">
        <select className="field" style={{ minWidth: 110 }} aria-label={t('rw.kind')} value={kind} onChange={e => (setKind(e.target.value as Kind), setName(''))}>
          {KINDS.map(k => <option key={k} value={k}>{t(`rw.k.${k}`)}</option>)}
        </select>
        {named && <input className="field grow" list={kind === 'item' ? 'rw-items' : kind === 'spell' ? 'rw-spells' : undefined} value={name} aria-label={t(`rw.k.${kind}`)} placeholder={t(`rw.k.${kind}`)} onChange={e => setName(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} />}
        {(kind === 'item' || !named) && <input className="field" style={{ width: named ? 44 : 80 }} inputMode="decimal" value={n} aria-label={t('shop.qty')} onChange={e => setN(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} />}
        <button className="btn" onClick={add}>{t('rw.add')}</button>
      </div>
      <datalist id="rw-items">{ITEM_LIST.map(d => <option key={d.key} value={d.name}>{t(`item.${d.key}`)}</option>)}</datalist>
      <datalist id="rw-spells">{SPELL_KEYS.map(k => <option key={k} value={spellTitle(k)}>{t(`sp.${k}`)}</option>)}</datalist>
      {lines.length > 0 && (
        <div className="row wrap rw-draft">
          {lines.map((l, i) => {
            const label = l.kind === 'text' ? `"${l.name}"` : lineParts(l).label;
            return <button key={lineKey(l, i)} className="chip" title={t('rw.remove')} onClick={() => setLines(lines.filter((_, j) => j !== i))}>{label} ✕</button>;
          })}
        </div>
      )}
      <div className="row wrap">
        <span>{t('rw.to')}</span>
        <label className="row" style={{ gap: 3 }}><input type="checkbox" checked={!to.length} onChange={() => setTo([])} />{t('rw.party')}</label>
        {pcs.map(c => (
          <label key={c.id} className="row" style={{ gap: 3 }}><input type="checkbox" checked={to.includes(c.id)} onChange={() => setTo(to.includes(c.id) ? to.filter(x => x !== c.id) : [...to, c.id])} />{c.sheet.name}</label>
        ))}
      </div>
      <label className="row">
        {t('rw.choose')}
        <select className="field" value={choose} aria-label={t('rw.choose')} onChange={e => setChoose(Number(e.target.value))}>
          <option value={0}>{t('rw.all')}</option>
          {Array.from({ length: Math.max(0, pickable - 1) }, (_, i) => <option key={i} value={i + 1}>{i + 1} {t('rw.ofN', { n: pickable })}</option>)}
        </select>
      </label>
      {error && <span className="dim" style={{ color: '#fca5a5' }}>{error}</span>}
      <button className="btn gold" disabled={!lines.length} onClick={give}>{t('rw.give')}</button>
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
      {viewing && <RewardWindow r={viewing} state={state} preview onClose={() => setView(null)} />}
    </div>
  );
}
