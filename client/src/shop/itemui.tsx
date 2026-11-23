// Shared item pieces: icons (ours first: icon_item_<ico> / icon_<ico>, else the borrowed assets/icons),
// names (catalog items translated, campaign text as written), coins, and the BG3-style item tooltip.
import type { CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import ui from '../../../assets/ui/elements.json';
import borrowed from '../../../assets/icons/index.json';
import { t } from '../../../shared/i18n/index.ts';
import { coins, findItem, parseLine, valueOf, type ItemDef } from '../../../shared/items.ts';
import { diceRange } from '../player/dice.ts';
import { itemIcon } from '../ui.tsx';

const HAVE = new Set(Object.keys((ui as { elements: Record<string, unknown> }).elements));
const OLD = new Set((borrowed as { id: string }[]).map(b => b.id));
const OLD_FOR: Record<string, string> = { potion_healing: 'healing_potion', component_pouch: 'coin_pouch', oil: 'oil_flask', coin: 'gold_coins' };

/** An item line's icon: `big` = ours (40 px, 1:1), else a borrowed ~24 px one. */
export function itemSrc(line: string): { src: string; big: boolean } {
  const d = findItem(line)?.def;
  if (d) {
    for (const id of [`icon_item_${d.ico}`, `icon_${d.ico}`]) if (HAVE.has(id)) return { src: `/assets/ui/1x/${id}.png`, big: true };
    const old = OLD_FOR[d.ico] || d.ico;
    if (OLD.has(old)) return { src: `/assets/icons/${old}.png`, big: false };
  }
  return { src: itemIcon(line), big: false };
}
export const uiIcon = (id: string, fallback: string) => (HAVE.has(id) ? `/assets/ui/1x/${id}.png` : `/assets/icons/${fallback}.png`);

/** The name people see: a catalog item in their language, anything else as written ("Rusty longsword"). */
export function itemName(line: string) {
  const name = parseLine(line).name;
  const f = findItem(name);
  return f && !f.magic && f.def.name.toLowerCase() === name.toLowerCase() ? t(`item.${f.def.key}`) : name;
}

/** gp/sp/cp with coin colours; zero parts left out (0 -> "0 gp"). */
export function Coins({ gp, style }: { gp: number; style?: CSSProperties }) {
  const c = coins(gp);
  const parts = (['gp', 'sp', 'cp'] as const).filter(k => c[k]);
  return (
    <span className="coins" style={style}>
      {(parts.length ? parts : (['gp'] as const)).map(k => <span key={k} className={`coin ${k}`}>{c[k]}<i>{t(`coin.${k}`)}</i></span>)}
    </span>
  );
}

const typeLine = (d: ItemDef) =>
  d.type === 'weapon' ? t('itype.weaponCat', { _cat: `itype.${d.cat}` }) : d.type === 'armor' ? t('itype.armorKind', { _kind: `itype.${d.armor}` }) : t(`itype.${d.type}`);

/** The tooltip of an item line (bar tooltip style), fixed next to `at` (a slot's screen rect). */
export function ItemTip({ line, at, price, lines = [], foot = [] }: { line: string; at: DOMRect; price?: { label: string; gp: number }; lines?: string[]; foot?: string[] }) {
  const f = findItem(line);
  const d = f?.def;
  const ic = itemSrc(line);
  const n = parseLine(line).n;
  const heal = d?.heal && diceRange(d.heal);
  const dmg = d?.dmg && diceRange(d.dmg.split(' ')[0]);
  const props = (d?.props || []).map(p => {
    const [k, ...v] = p.split(' ');
    return t(`iprop.${k}`, { v: v.join(' ') });
  });
  // keep it on screen: right of the slot, or left when there's no room
  const right = at.right + 290 < innerWidth;
  const style: CSSProperties = { position: 'fixed', top: Math.max(8, Math.min(at.top, innerHeight - 260)), left: right ? at.right + 10 : undefined, right: right ? undefined : innerWidth - at.left + 10, bottom: 'auto', transform: 'none' };
  // in document.body: inside a transformed/filtered window (the trade window) `fixed` would be relative to
  // that window and stretch its scroll area (scroll bars on hover)
  return createPortal(
    <div className="win col tip itip" style={style}>
      <img className={`tip-icon ${ic.big ? 'big' : ''}`} src={ic.src} alt="" />
      <b>{itemName(line)}{f?.magic ? ` +${f.magic}` : ''}</b>
      <span className="tip-cat">{d ? typeLine(d) : t('itype.misc')}{n > 1 ? ` · ${t('inv.count', { n })}` : ''}</span>
      {dmg && <span className="tip-big">{t('tip.dmgRange', dmg)} {d!.dmg!.split(' ')[1]}</span>}
      {d?.ac !== undefined && <span className="tip-big">{d.type === 'shield' ? t('inv.acBonus', { ac: d.ac + (f!.magic || 0) }) : t('inv.ac', { ac: d.ac + (f!.magic || 0), dex: d.dexCap === undefined ? t('inv.dexFull') : d.dexCap ? t('inv.dexMax', { n: d.dexCap }) : '' })}</span>}
      {d?.acBonus && <span className="tip-big">{t('inv.acBonus', { ac: d.acBonus })}</span>}
      {heal && <span className="tip-big">{t('tip.healRange', heal)}</span>}
      {props.length > 0 && <span className="dim">{props.join(' · ')}</span>}
      {d?.str && <span>{t('inv.strNeed', { str: d.str })}</span>}
      {d?.stealth && <span>{t('inv.stealthDis')}</span>}
      {lines.map(l => <span key={l} style={{ color: '#ff9a8a' }}>{l}</span>)}
      <span className="col tip-foot">
        <span className="row" style={{ gap: 10 }}>
          {d && <span>{t('inv.weight', { lb: d.wt })}</span>}
          {price ? <span className="row" style={{ gap: 4 }}>{price.label} <Coins gp={price.gp} /></span> : valueOf(line) > 0 && <span className="row" style={{ gap: 4 }}>{t('inv.value')} <Coins gp={valueOf(line)} /></span>}
        </span>
        {foot.map(l => <span key={l} className="dim">{l}</span>)}
      </span>
    </div>,
    document.body,
  );
}
