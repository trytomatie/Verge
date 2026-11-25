// The paper doll (BG3 style): the portrait in the middle, equipment slots around it. Drag an item from the
// bag onto a slot (only fitting ones light up), drag it off or right-click to take it off. While dragging
// over a slot it previews AC and attacks before -> after, computed with the server's own rules (shared/equip.ts).
import { type DragEvent, useEffect, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { defOf, type Slot } from '../../../shared/items.ts';
import { equipItem, equipOf, fits, warnings } from '../../../shared/equip.ts';
import type { Attack, Character } from '../../../shared/types.ts';
import { acOf } from '../../../shared/spells.ts';
import { Portrait, send } from '../ui.tsx';
import { drag, DRAG_EVENT, ITEM_TYPE, SLOT_TYPE } from './Bag.tsx';
import { ItemTip, itemName, itemSrc } from './itemui.tsx';

// the faint silhouette in an empty slot (borrowed icons, dimmed)
const GHOST: Record<Slot, string> = { head: 'helmet', amulet: 'amulet', cloak: 'cloak', body: 'leather_armor', hands: 'gloves', feet: 'boots', ring1: 'ring', ring2: 'ring', main: 'longsword', off: 'shield', ranged: 'shortbow' };
const LEFT: Slot[] = ['head', 'cloak', 'body', 'hands', 'feet'];
const RIGHT: Slot[] = ['amulet', 'ring1', 'ring2'];
const BOTTOM: Slot[] = ['main', 'off', 'ranged'];

const atkText = (a: Attack) => `${a.name}${a.hand ? ` (${t('eq.offHand')})` : ''} ${a.bonus >= 0 ? '+' : ''}${a.bonus} · ${a.damage}`;

/** AC and attacks if `line` went into `slot` (or the slot emptied): null when it doesn't fit. */
function preview(c: Character, slot: Slot, line?: string) {
  const copy = structuredClone(c);
  if (equipItem(copy, slot, line)) return null;
  const before = new Set(c.sheet.attacks.map(atkText)), after = new Set(copy.sheet.attacks.map(atkText));
  return {
    ac: [acOf(c), acOf(copy)] as const,
    speed: [c.sheet.speed, copy.sheet.speed] as const,
    lost: [...before].filter(x => !after.has(x)),
    got: [...after].filter(x => !before.has(x)),
    warn: warnings(copy.sheet, equipOf(copy.sheet)).filter(w => !warnings(c.sheet, equipOf(c.sheet)).includes(w)),
  };
}

export function Equipment({ c, readOnly }: { c: Character; readOnly?: boolean }) {
  const eq = equipOf(c.sheet);
  const [over, setOver] = useState<Slot | null>(null);
  const [tip, setTip] = useState<{ line: string; at: DOMRect } | null>(null);
  const [, redraw] = useState(0);
  useEffect(() => {
    const f = () => (redraw(n => n + 1), !drag.line && setOver(null));
    addEventListener(DRAG_EVENT, f);
    return () => removeEventListener(DRAG_EVENT, f);
  }, []);
  const dragging = drag.char === c.id ? drag.line : undefined;
  const pv = over && dragging ? preview(c, over, dragging) : null;
  const warn = warnings(c.sheet, eq);

  const slot = (s: Slot) => {
    const line = eq[s];
    const d = dragging ? defOf(dragging) : undefined;
    const ok = !!d && fits(d, s);
    const ic = line ? itemSrc(line) : null;
    return (
      <button key={s} className={`islot eqslot ${line ? '' : 'ghost'} ${ok ? 'fit' : ''} ${over === s ? 'on' : ''}`} aria-label={`${t(`slot.${s}`)}${line ? `: ${itemName(line)}` : ''}`}
        draggable={!readOnly && !!line}
        onDragStart={ev => { ev.dataTransfer.setData(SLOT_TYPE, s); setTip(null); }}
        onDragEnter={() => ok && setOver(s)}
        onDragOver={(ev: DragEvent) => { if (!readOnly && ev.dataTransfer.types.includes(ITEM_TYPE) && ok) (ev.preventDefault(), over !== s && setOver(s)); }}
        onDragLeave={() => setOver(o => (o === s ? null : o))}
        onDrop={ev => { ev.preventDefault(); setOver(null); const it = ev.dataTransfer.getData(ITEM_TYPE); if (it && !readOnly) send({ type: 'equip', char: c.id, item: it, slot: s }); }}
        onContextMenu={ev => { ev.preventDefault(); if (line && !readOnly) send({ type: 'unequip', char: c.id, slot: s }); }}
        onMouseEnter={ev => line && setTip({ line, at: ev.currentTarget.getBoundingClientRect() })} onMouseLeave={() => setTip(null)}
        title={line ? undefined : t(`slot.${s}`)}>
        {ic ? <img src={ic.src} alt="" className={ic.big ? '' : 'old'} /> : <img src={`/assets/icons/${GHOST[s]}.png`} alt="" className="old ghosticon" />}
      </button>
    );
  };

  return (
    <div className="col doll" aria-label={t('eq.title')}>
      <div className="row doll-main">
        <div className="col doll-col">{LEFT.map(slot)}</div>
        <div className="col doll-mid">
          <Portrait c={c} size={112} />
          <div className="row doll-stats">
            <span className="sh-tag">{t('card.ac')} {pv ? <b className={pv.ac[1] > pv.ac[0] ? 'gain' : pv.ac[1] < pv.ac[0] ? 'loss' : ''}>{pv.ac[0]} → {pv.ac[1]}</b> : <b>{acOf(c)}</b>}</span>
            {pv && pv.speed[0] !== pv.speed[1] && <span className="sh-tag loss">{t('card.speed')} {pv.speed[0]} → {pv.speed[1]}</span>}
          </div>
        </div>
        <div className="col doll-col">{RIGHT.map(slot)}</div>
      </div>
      <div className="row doll-hands">{BOTTOM.map(slot)}</div>
      {pv && (pv.got.length > 0 || pv.lost.length > 0 || pv.warn.length > 0) && (
        <div className="col doll-pv">
          {pv.lost.map(x => <span key={x} className="loss">− {x}</span>)}
          {pv.got.map(x => <span key={x} className="gain">+ {x}</span>)}
          {pv.warn.map(w => <span key={w} className="loss">{t(w)}</span>)}
        </div>
      )}
      {!pv && warn.length > 0 && <div className="col doll-pv">{warn.map(w => <span key={w} className="loss">{t(w)}</span>)}</div>}
      {tip && <ItemTip line={tip.line} at={tip.at} c={c} foot={readOnly ? [] : [t('eq.hintOff')]} />}
    </div>
  );
}
