// Picks a pixel icon (assets/icons, 24x24) for a hotbar entry: weapons by the icon keywords, actions,
// spells and features by a small table. shortcut: borrowed item icons stand in for actions and spells
// until we draw proper ones with the art pipeline.
import index from '../../assets/icons/index.json';
import type { HotbarEntry } from '../../shared/rules-api.ts';

const BY: Record<string, string> = {
  dash: 'boots', dodge: 'shield', disengage: 'rope', hide: 'cloak', help: 'gloves', shove: 'gloves', grapple: 'rope',
  'unarmed strike': 'gloves', 'sneak attack': 'dagger', rage: 'greataxe', 'second wind': 'healing_potion', 'action surge': 'boots',
  fire: 'torch', burning: 'torch', flame: 'candle', missile: 'wand', ray: 'wand', cure: 'healing_potion', heal: 'healing_potion',
  bless: 'holy_symbol', guidance: 'holy_symbol', bane: 'poison_vial', sleep: 'bedroll', shield: 'shield', 'mage hand': 'gloves',
  light: 'lantern', 'spare the dying': 'healers_kit', thunder: 'crystal_ball', misty: 'cloak', hex: 'amulet', mark: 'amulet',
};

export function iconFor(e: HotbarEntry): string {
  const n = e.name.toLowerCase();
  let id: string | undefined;
  if (e.kind === 'weapon') id = (index as { id: string; keywords: string[] }[]).find(i => i.keywords.some(k => n.includes(k)))?.id;
  id ??= Object.entries(BY).find(([k]) => n.includes(k))?.[1];
  id ??= e.kind === 'spell' ? 'spellbook' : e.kind === 'weapon' ? 'shortsword' : 'generic_item';
  return `/assets/icons/${id}.png`;
}
