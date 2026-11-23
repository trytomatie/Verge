// The DM's "Give item…" picker (token menu and character card): every catalog item, magic items included, as
// square slots, searchable (English or German) and filtered by rarity / magic only, the item tooltip on hover,
// a quantity, and whether to put it on and attune it at once. Sends grantItem {char, item, qty, equip, attune}
// (a name not in the list is given as written); the character's bag below takes items away (ungrantItem).
// Opened through openGiveItem(charId); GiveItemHost is mounted once on the DM screen. Looks: grant-spell.css.
// Pick mode (openGiveItem({ pick })): no character; "Add" hands {name, n} to the callback (the reward editor)
// instead of granting, and the picker stays open for more.
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../../shared/i18n/index.ts';
import { ITEM_LIST, parseLine, type ItemDef } from '../../../shared/items.ts';
import { RARITIES } from '../../../shared/magic/data.ts';
import type { Character, GameState, Id } from '../../../shared/types.ts';
import { usePixelTip } from '../pixeltip.tsx';
import { ItemTipBox, itemName, itemSrc, RARITY_COLOR } from '../shop/itemui.tsx';
import { send } from '../ui.tsx';
import './grant-spell.css';

const RANK = Object.fromEntries(RARITIES.map((r, i) => [r, i + 1]));
const ALL = [...ITEM_LIST].sort((a, b) => (RANK[a.rarity || ''] || 0) - (RANK[b.rarity || ''] || 0) || a.name.localeCompare(b.name));
const shown = (d: ItemDef) => t(`item.${d.key}`);

export type PickedItem = { name: string; n: number };
type Open = Id | { pick: (item: PickedItem) => void };
let opener: ((o: Open | null) => void) | null = null;
/** Opens the picker for a character, or in pick mode ({ pick }) to choose items for something else. */
export const openGiveItem = (o: Open) => opener?.(o);

export function GiveItemHost({ state }: { state: GameState }) {
  const [open, setOpen] = useState<Open | null>(null);
  useEffect(() => {
    opener = setOpen;
    return () => void (opener = null);
  }, []);
  if (open && typeof open === 'object') return <GiveItem onPick={open.pick} onClose={() => setOpen(null)} />;
  const c = open ? state.characters[open] : undefined;
  if (!c) return null;
  return <GiveItem key={c.id} c={c} onClose={() => setOpen(null)} />;
}

function GiveItem({ c, onPick, onClose }: { c?: Character; onPick?: (item: PickedItem) => void; onClose: () => void }) {
  const [added, setAdded] = useState('');
  const [q, setQ] = useState('');
  const [rarity, setRarity] = useState('');
  const [magic, setMagic] = useState(false);
  const [pick, setPick] = useState<ItemDef | null>(null);
  const [qty, setQty] = useState('1');
  const [equip, setEquip] = useState(false);
  const [attune, setAttune] = useState(false);
  const tip = usePixelTip();
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return ALL.filter(d => (!magic || d.rarity) && (!rarity || d.rarity === rarity) && (!s || d.name.toLowerCase().includes(s) || shown(d).toLowerCase().includes(s) || d.key.includes(s)));
  }, [q, rarity, magic]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    addEventListener('keydown', esc, true);
    return () => removeEventListener('keydown', esc, true);
  }, [onClose]);

  const choose = (d: ItemDef) => {
    setPick(d);
    setAttune(!!d.attune);
  };
  const custom = !pick && q.trim() && !list.length ? q.trim() : '';
  const give = async () => {
    const item = pick ? pick.name : custom;
    if (!item) return;
    if (onPick || !c) {
      onPick?.({ name: item, n: Math.max(1, Math.round(Number(qty)) || 1) });
      setAdded(pick ? shown(pick) : item);
      return setPick(null);
    }
    const r = await send({ type: 'grantItem', char: c.id, item, qty: Math.max(1, Number(qty) || 1), equip: equip || undefined, attune: (pick?.attune && attune) || undefined });
    if (r.ok) setPick(null);
  };
  const heading = c ? t('give.to', { name: c.sheet.name }) : t('rwd.pickItem');
  return createPortal(
    <div className="ce-back gsp-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="win col gsp" role="dialog" aria-label={heading}>
        {tip.node}
        <div className="row">
          <span className="ttl grow">{heading}</span>
          <span className="dim">{list.length}</span>
          <button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button>
        </div>
        <div className="row wrap" style={{ gap: 4 }}>
          <input className="field grow" autoFocus value={q} placeholder={t('give.search')} onChange={e => (setQ(e.target.value), setPick(null))} aria-label={t('give.search')} />
          <select className="field" value={rarity} onChange={e => setRarity(e.target.value)} aria-label={t('give.rarity')}>
            <option value="">{t('give.any')}</option>
            {RARITIES.map(r => <option key={r} value={r}>{t(`rarity.${r}`)}</option>)}
          </select>
          <label className="row" style={{ gap: 4 }}><input type="checkbox" checked={magic} onChange={e => setMagic(e.target.checked)} />{t('give.magic')}</label>
        </div>
        <div className="gsp-grid scroll" role="listbox" aria-label={t('give.title')}>
          {list.map(d => {
            const ic = itemSrc(d.name);
            return (
              <button key={d.key} role="option" aria-selected={pick?.key === d.key} aria-label={shown(d)} className={`islot ${pick?.key === d.key ? 'on' : ''}`}
                style={d.rarity ? { filter: `drop-shadow(0 0 2px ${RARITY_COLOR[d.rarity]})` } : undefined}
                onClick={() => choose(d)} onDoubleClick={() => (choose(d), setTimeout(() => document.getElementById('giv-go')?.click()))} {...tip.on(() => <ItemTipBox line={d.name} />)}>
                <img src={ic.src} alt="" loading="lazy" className={ic.big ? '' : 'old'} />
              </button>
            );
          })}
          {!list.length && <span className="dim">{t('give.none')}</span>}
        </div>
        <div className="gsp-foot col">
          <div className="row" style={{ gap: 8 }}>
            {pick ? <><img className="gsp-ico" src={itemSrc(pick.name).src} alt="" /><b className="grow" style={pick.rarity ? { color: RARITY_COLOR[pick.rarity] } : undefined}>{shown(pick)}</b></>
              : custom ? <span className="grow">{t(c ? 'give.custom' : 'rwd.customItem', { name: custom })}</span>
              : <span className="dim grow">{added ? t('rwd.added', { name: added }) : t('give.search')}</span>}
            <label className="row" style={{ gap: 4 }}>{t('give.qty')} <input className="field" style={{ width: 52 }} value={qty} onChange={e => setQty(e.target.value)} aria-label={t('give.qty')} /></label>
            {c && <label className="row" style={{ gap: 4 }}><input type="checkbox" checked={equip} onChange={e => setEquip(e.target.checked)} />{t('give.equip')}</label>}
            {c && pick?.attune && <label className="row" style={{ gap: 4 }}><input type="checkbox" checked={attune} onChange={e => setAttune(e.target.checked)} />{t('give.attune')}</label>}
            <button id="giv-go" className="btn" disabled={!pick && !custom} onClick={give}>{t(c ? 'give.give' : 'rwd.add')}</button>
          </div>
          {c && <div className="row wrap" style={{ gap: 4 }}>
            {c.sheet.inventory.map(line => (
              <span key={line} className="chip row" style={{ gap: 4 }} {...tip.on(() => <ItemTipBox line={line} c={c} />)}>
                <img src={itemSrc(line).src} alt="" style={{ width: 20, height: 20, imageRendering: 'pixelated' }} />
                {itemName(line)}{parseLine(line).n > 1 ? ` (${parseLine(line).n})` : ''}
                <button className="icon-btn" aria-label={t('give.remove')} title={t('give.remove')} onClick={() => send({ type: 'ungrantItem', char: c.id, item: line, qty: 1 })}>✕</button>
              </span>
            ))}
          </div>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
