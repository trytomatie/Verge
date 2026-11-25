// The BG3-style bag (the Inventory in the player's drawer and on the DM's cards): gold and weight on top,
// a grid of square slots (the bar's slot frames) with item icons and stack counts, the item tooltip,
// a right-click menu (drink, use, equip, give, drop) and drag: onto the bar's Custom page (potions), onto the
// paper doll (equip). `doll` adds the Equipment panel beside it.
import { type DragEvent, useState } from 'react';
import { t, tm } from '../../../shared/i18n/index.ts';
import { defOf, parseLine, weightOf, SLOTS } from '../../../shared/items.ts';
import { equipOf, fits, slotFor, wornCount } from '../../../shared/equip.ts';
import { isAttuned, scrollSpell } from '../../../shared/magic.ts';
import { itemEntries } from '../../../shared/hotbar.ts';
import type { HotbarEntry } from '../../../shared/rules-api.ts';
import type { Character, GameState } from '../../../shared/types.ts';
import { nameOf, USE_EVENT } from '../player/bar.tsx';
import { TokenMenu, type MenuItem } from '../tokenmenu.tsx';
import { send } from '../ui.tsx';
import { Equipment } from './Equipment.tsx';
import { Coins, ItemTip, itemName, itemSrc, uiIcon } from './itemui.tsx';

/** The line being dragged out of a bag (dragover can't read dataTransfer, the doll's preview needs it). */
export const drag: { line?: string; char?: string } = {};
export const ITEM_TYPE = 'application/x-verge-item';
export const SLOT_TYPE = 'application/x-verge-slot';
export const DRAG_EVENT = 'verge-itemdrag'; // on window when a bag drag starts or ends (the doll lights fitting slots)

/** The right-click menu of an item line for character c. */
export function itemMenu(state: GameState, c: Character, line: string): MenuItem[] {
  const d = defOf(line), { n } = parseLine(line), out: MenuItem[] = [];
  const eq = equipOf(c.sheet);
  if (d?.heal || d?.potion) out.push({ id: 'drink', label: t('inv.drink'), icon: itemSrc(line).src, on: () => void send({ type: 'use', char: c.id, action: `item:${d.key}` }) });
  // Use: the item's bar entries (a charged item's powers, its spells, a scroll's spell); one with a target or a
  // "which one?" goes to the owner's bar to be aimed there, the others are used right away
  const uses = d ? itemEntries(c, state).filter(e => (e.id === `item:${d.key}` && !d.heal && !d.potion) || e.id.startsWith(`item:${d.key}@`) || (e.id.startsWith(`item:${d.key}|`) && (d.type !== 'scroll' || e.id === `item:${d.key}|${scrollSpell(line)}`))) : [];
  const run = (e: HotbarEntry) => {
    const ask = new CustomEvent<{ char: string; id: string; done?: boolean }>(USE_EVENT, { detail: { char: c.id, id: e.id } });
    if (e.target !== 'self' || e.picks) dispatchEvent(ask);
    if (!ask.detail.done) void send({ type: 'use', char: c.id, action: e.id });
  };
  const useItem = (e: HotbarEntry): MenuItem => ({ id: `use:${e.id}`, label: nameOf(e), hint: e.uses ? `${e.uses.left}/${e.uses.max}` : undefined, disabled: e.disabledMsg ? tm(e.disabledMsg) : e.disabled, on: () => run(e) });
  if (uses.length === 1) out.push({ ...useItem(uses[0]), label: t('inv.use'), icon: itemSrc(line).src });
  else if (uses.length) out.push({ id: 'use', label: t('inv.use'), icon: itemSrc(line).src, sub: uses.map(useItem) });
  if (d?.attune) {
    const on = isAttuned(c.sheet, line);
    out.push({ id: 'attune', label: on ? t('inv.unattune') : t('inv.attune'), hint: `${c.sheet.attuned?.length || 0}/3`, on: () => void send({ type: 'attune', char: c.id, item: line, on: !on }) });
  }
  const worn = SLOTS.find(s => eq[s] === parseLine(line).name);
  if (worn) out.push({ id: 'unequip', label: t('inv.unequip'), on: () => void send({ type: 'unequip', char: c.id, slot: worn }) });
  else if (d && slotFor(eq, d)) out.push({ id: 'equip', label: t('inv.equip'), on: () => void send({ type: 'equip', char: c.id, item: line }) });
  const pcs = Object.values(state.characters).filter(x => x.kind === 'pc' && x.id !== c.id);
  const give = (qty: number) => pcs.map(p => ({ id: `give:${p.id}:${qty}`, label: p.sheet.name, on: () => void send({ type: 'giveItem', from: c.id, to: p.id, item: line, qty }) }));
  if (pcs.length) out.push({ id: 'give', label: t('inv.give'), sub: give(1), sep: true });
  if (pcs.length && n > 1) out.push({ id: 'giveAll', label: t('inv.giveAll', { n }), sub: give(n) });
  out.push({ id: 'drop', label: t('inv.drop'), on: () => void send({ type: 'dropItem', char: c.id, item: line, qty: 1 }), sep: !pcs.length });
  if (n > 1) out.push({ id: 'dropAll', label: t('inv.dropAll', { n }), on: () => void send({ type: 'dropItem', char: c.id, item: line, qty: n }) });
  return out;
}

const COLS = 6;

export function Bag({ state, c, readOnly, doll }: { state: GameState; c: Character; readOnly?: boolean; doll?: boolean }) {
  const s = c.sheet;
  const [tip, setTip] = useState<{ line: string; at: DOMRect } | null>(null);
  const [menu, setMenu] = useState<{ line: string; x: number; y: number } | null>(null);
  const wt = weightOf(s.inventory), cap = s.abilities.str * 15;
  const slots = Math.max(COLS * 4, Math.ceil((s.inventory.length + 1) / COLS) * COLS);
  const start = (ev: DragEvent, line: string) => {
    const d = defOf(line);
    drag.line = line;
    drag.char = c.id;
    ev.dataTransfer.setData(ITEM_TYPE, line);
    if (d?.heal || d?.potion) ev.dataTransfer.setData('text/plain', JSON.stringify({ id: `item:${d.key}` })); // the bar's Custom page takes it
    ev.dataTransfer.effectAllowed = 'copyMove';
    setTip(null);
    dispatchEvent(new Event(DRAG_EVENT));
  };
  // an equipped item dragged back onto the bag comes off
  const dropOn = readOnly ? {} : {
    onDragOver: (ev: DragEvent) => ev.dataTransfer.types.includes(SLOT_TYPE) && ev.preventDefault(),
    onDrop: (ev: DragEvent) => {
      const slot = SLOTS.find(s => s === ev.dataTransfer.getData(SLOT_TYPE));
      if (slot) send({ type: 'unequip', char: c.id, slot });
    },
  };
  const bag = (
    <div className="bag col" {...dropOn}>
      <div className="row bag-head">
        <span className="row" data-fx="gold" style={{ gap: 4 }}>{/* where gained coins fly (uifx/fx.tsx) */}
          <img className="sym" src={uiIcon('icon_item_coin', 'gold_coins')} alt="" />
          <Coins gp={s.gold || 0} />
        </span>
        <span className="grow" />
        <span className={wt > cap ? 'bag-over' : 'dim'} title={t('inv.weightTip')}>{t('inv.load', { lb: wt, cap })}</span>
      </div>
      <div className="bag-grid" role="list" aria-label={t('pl.inventory')}>
        {Array.from({ length: slots }, (_, i) => {
          const line = s.inventory[i];
          if (line === undefined) return <span key={i} className="islot empty" />;
          const { n } = parseLine(line), worn = wornCount(s, line), ic = itemSrc(line);
          const left = n - worn;
          return (
            <button key={i} role="listitem" className={`islot ${left <= 0 ? 'on' : ''}`} aria-label={itemName(line)}
              draggable={!readOnly} onDragStart={ev => start(ev, line)} onDragEnd={() => ((drag.line = undefined), dispatchEvent(new Event(DRAG_EVENT)))}
              onMouseEnter={ev => setTip({ line, at: ev.currentTarget.getBoundingClientRect() })} onMouseLeave={() => setTip(null)}
              onContextMenu={ev => { ev.preventDefault(); if (!readOnly) (setTip(null), setMenu({ line, x: ev.clientX, y: ev.clientY })); }}
              onClick={ev => { if (!readOnly) (setTip(null), setMenu({ line, x: ev.clientX, y: ev.clientY })); }}>
              <img src={ic.src} alt="" className={ic.big ? '' : 'old'} />
              {left > 1 && <span className="n">{left}</span>}
              {worn > 0 && <span className="k">{t('inv.worn')}</span>}
              {isAttuned(s, line) && <span className="k" style={{ left: 'auto', right: -4, color: '#e8c66a' }} title={t('inv.attuned')}>✦</span>}
            </button>
          );
        })}
      </div>
      {tip && <ItemTip line={tip.line} at={tip.at} c={c} foot={readOnly ? [] : [t('inv.hint')]} />}
      {menu && <TokenMenu at={{ x: menu.x, y: menu.y }} title={itemName(menu.line)} items={itemMenu(state, c, menu.line)} onClose={() => setMenu(null)} />}
    </div>
  );
  if (!doll) return bag;
  return (
    <div className="row bagdoll">
      <Equipment c={c} readOnly={readOnly} />
      {bag}
    </div>
  );
}

/** Does an item line fit any slot (for the drag highlight)? */
export const fitsAny = (line: string) => {
  const d = defOf(line);
  return !!d && SLOTS.some(s => fits(d, s));
};
