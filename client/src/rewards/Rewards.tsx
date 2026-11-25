// Reward popups (server/rewards.ts): the BG3-style reward window a player sees when the DM or the AI grants
// loot or a quest reward: title, flavour text, square icons in a grid (items, spells, gold, XP, levels, with
// their tooltips) and free text lines, revealed with a bloom flash, light rays and gold sparks. A choice
// reward lets the player pick n and Take them; a pending choice waits behind a small button.
// The DM's side (prepared rewards, the editor) is RewardPanel.tsx in the DM screen's Rewards tab.
import { useEffect, useState, type ReactElement } from 'react';
import { errorText, t } from '../../../shared/i18n/index.ts';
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

export const lineKey = (l: RewardLine, i: number) => `${i}:${l.kind}:${l.name || l.n}`;
const SYM = { gold: ['icon_lib_treasure_gold_coins', 'icon_item_coin'], xp: ['icon_item_book', 'icon_item_scroll'], level: ['icon_lib_clothing_crown', 'icon_item_gem'], text: ['icon_item_scroll', 'icon_item_book'] } as const;
const symSrc = (k: keyof typeof SYM) => SYM[k].map(kitIcon).find(Boolean) || '/assets/icons/generic_item.png';

/** A line's icon, label (for screen readers and the DM list) and tooltip. */
export function lineParts(l: RewardLine): { src: string; big: boolean; label: string; tip: () => ReactElement } {
  if (l.kind === 'text') return { src: symSrc('text'), big: true, label: l.name!, tip: () => <TipBox title={l.name!} src={symSrc('text')} big /> };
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
    if (!pc) return;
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
