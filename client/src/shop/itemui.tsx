// Shared item pieces: icons (ours first: icon_item_<ico> / icon_<ico>, else the borrowed assets/icons),
// names (catalog items translated, campaign text as written), coins, and the BG3-style item tooltip.
import type { CSSProperties } from 'react';
import ui from '../../../assets/ui/elements.json';
import borrowed from '../../../assets/icons/index.json';
import { t } from '../../../shared/i18n/index.ts';
import { coins, findItem, parseLine, valueOf, type ItemDef, type Rarity } from '../../../shared/items.ts';
import { activeItems, chargesLeft, isAttuned, namedType, wearable } from '../../../shared/magic.ts';
import type { Character } from '../../../shared/types.ts';
import { diceRange } from '../player/dice.ts';
import { itemIcon } from '../ui.tsx';
import { PixelTip, TipBox } from '../pixeltip.tsx';

const HAVE = new Set(Object.keys((ui as { elements: Record<string, unknown> }).elements));
const OLD = new Set((borrowed as { id: string }[]).map(b => b.id));
const OLD_FOR: Record<string, string> = { potion_healing: 'healing_potion', component_pouch: 'coin_pouch', oil: 'oil_flask', coin: 'gold_coins' };

/** An item line's icon: `big` = ours (40 px, 1:1), else a borrowed ~24 px one. */
export function itemSrc(line: string): { src: string; big: boolean } {
  const d = findItem(line)?.def;
  if (d) {
    // a magic item's own icon (icon_item_<key>), else its base item's or type's (ico2) until it is drawn
    for (const id of [`icon_item_${d.ico}`, `icon_${d.ico}`, ...(d.ico2 ? [`icon_item_${d.ico2}`, `icon_${d.ico2}`] : [])]) if (HAVE.has(id)) return { src: `/assets/ui/1x/${id}.png`, big: true };
    const old = OLD_FOR[d.ico2 || d.ico] || d.ico2 || d.ico;
    if (OLD.has(old)) return { src: `/assets/icons/${old}.png`, big: false };
  }
  return { src: itemIcon(line), big: false };
}
export const uiIcon = (id: string, fallback: string) => (HAVE.has(id) ? `/assets/ui/1x/${id}.png` : `/assets/icons/${fallback}.png`);

/** The name people see: a catalog item in their language, anything else as written ("Rusty longsword"). */
export function itemName(line: string) {
  const name = parseLine(line).name;
  const f = findItem(name);
  return f && f.def.name.toLowerCase() === name.toLowerCase() ? t(`item.${f.def.key}`) : name;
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

/** BG3-like rarity colours (the name and the rarity line in tooltips and lists). */
export const RARITY_COLOR: Record<Rarity, string> = { common: '#d8d2c4', uncommon: '#5fcf4f', rare: '#4f9bef', 'very rare': '#b26ff0', legendary: '#f0a830', artifact: '#ef6a3a' };
/** "Requires attunement by a cleric or a paladin", translated. */
export function attuneText(d: ItemDef) {
  if (!d.attune) return '';
  if (d.attune === true) return t('inv.needsAttune');
  const [kind, list = ''] = d.attune.split(':');
  const who = kind === 'caster' ? t('attune.caster') : kind === 'cls' ? list.split(',').map(c => t(`cls.${c}`)).join(' / ') : t(`attune.${list}`);
  return t('inv.attuneBy', { who });
}

const typeLine = (d: ItemDef) =>
  d.mtype && !['weapon', 'armor', 'shield', 'potion', 'scroll', 'ammo'].includes(d.mtype) ? t(`itype.${d.mtype}`) :
  d.type === 'weapon' ? t('itype.weaponCat', { _cat: `itype.${d.cat}` }) : d.type === 'armor' ? t('itype.armorKind', { _kind: `itype.${d.armor}` }) : t(`itype.${d.type}`);

/** The tooltip of an item line (bar tooltip style), floating next to `at` (a slot's screen rect). */
export function ItemTip({ at, ...p }: ItemTipProps & { at: DOMRect }) {
  return <PixelTip at={at}><ItemTipBox {...p} /></PixelTip>;
}

type ItemTipProps = { line: string; price?: { label: string; gp: number }; lines?: string[]; foot?: string[]; c?: Character };
/** A magic item's lines in the tooltip: attunement (and whether this creature is), charges, spells, the rules text. */
function MagicLines({ d, line, c }: { d: ItemDef; line: string; c?: Character }) {
  const k = `item.${d.key}.text`, text = t(k);
  const out: { s: string; col?: string; cls?: string }[] = [];
  if (d.attune) out.push({ s: c && isAttuned(c.sheet, line) ? `${t('inv.attuned')} (${c.sheet.attuned!.length}/3)` : attuneText(d), col: c && isAttuned(c.sheet, line) ? '#9fe08a' : '#e8c66a' });
  if (d.charges) out.push({ s: `${t('inv.charges', { n: c ? chargesLeft(c, d) : d.charges.max, max: d.charges.max })}${d.charges.regain ? ` · ${t('inv.regain', { dice: d.charges.regain })}` : ''}` });
  if (d.spells?.length) out.push({ s: t('inv.casts', { list: d.spells.map(x => t(`sp.${x.key}`)).join(', ') }), cls: 'dim' });
  const named = d.fx?.resist?.includes('named') || d.potion?.conds?.includes('resist:named') ? namedType(line) : undefined;
  if (named) out.push({ s: t('inv.resistType', { type: named }), cls: 'dim' });
  if (c && d.rarity && !d.potion && !d.heal && d.type !== 'scroll' && !activeItems(c.sheet).some(([, x]) => x.key === d.key))
    out.push({ s: t('inv.notWorking', { why: [wearable(d) && t('inv.wearIt'), d.attune && !isAttuned(c.sheet, line) && t('inv.attuneIt')].filter(Boolean).join(', ') }), col: '#ff9a8a' });
  if (text !== k) out.push({ s: text, cls: 'tip-text' });
  return <>{out.map(x => <span key={x.s} className={x.cls} style={x.col ? { color: x.col } : x.cls === 'tip-text' ? { maxWidth: 300, whiteSpace: 'normal' } : undefined}>{x.s}</span>)}</>;
}

/** The framed box of an item tooltip (also stacked several at once: character creation's equipment picks). */
export function ItemTipBox({ line, price, lines = [], foot = [], c }: ItemTipProps) {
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
  return (
    <TipBox title={<span style={d?.rarity ? { color: RARITY_COLOR[d.rarity] } : undefined}>{itemName(line)}{f?.magic && !d?.plus ? ` +${f.magic}` : ''}</span>} src={ic.src} big={ic.big}
      cat={<>{d ? typeLine(d) : t('itype.misc')}{d?.rarity && <>{' · '}<span style={{ color: RARITY_COLOR[d.rarity] }}>{t(`rarity.${d.rarity}`)}</span></>}{n > 1 ? ` · ${t('inv.count', { n })}` : ''}</>}>
      {dmg && <span className="tip-big">{t('tip.dmgRange', dmg)} {d!.dmg!.split(' ')[1]}</span>}
      {d?.ac !== undefined && <span className="tip-big">{d.type === 'shield' ? t('inv.acBonus', { ac: d.ac + (f!.magic || 0) }) : t('inv.ac', { ac: d.ac + (f!.magic || 0), dex: d.dexCap === undefined ? t('inv.dexFull') : d.dexCap ? t('inv.dexMax', { n: d.dexCap }) : '' })}</span>}
      {d?.acBonus && <span className="tip-big">{t('inv.acBonus', { ac: d.acBonus })}</span>}
      {heal && <span className="tip-big">{t('tip.healRange', heal)}</span>}
      {d?.rider && <span className="tip-big">+ {d.rider}</span>}
      {props.length > 0 && <span className="dim">{props.join(' · ')}</span>}
      {d && <MagicLines d={d} line={line} c={c} />}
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
    </TipBox>
  );
}
