// Picks the pixel icon for a hotbar entry. Our own icons (art/ui -> assets/ui/1x/icon_<id>.png, 40x40) come
// first: a spell uses icon_<snake name> when it is drawn, then the OURS list; anything not drawn yet falls
// back to the borrowed 24 px item icons (assets/icons).
import items from '../../assets/icons/index.json' with { type: 'json' };
import ui from '../../assets/ui/elements.json' with { type: 'json' };
import type { HotbarEntry, Throwable } from '../../shared/rules-api.ts';
import { SPELLS } from '../../shared/spells.ts';
import { ITEMS } from '../../shared/items.ts';
import { FEAT_ACTIONS } from '../../shared/feats.ts';

// name fragment -> icon id (ours); the first match whose icon exists wins; weapons are matched by name too
const OURS: [string, string][] = [
  // Xanathar's / Tasha's spells (no own icons drawn yet: the nearest drawn ones; before the weapons: "sword burst")
  ['booming blade', 'dmg_thunder'], ['green-flame blade', 'flame_blade'], ['create bonfire', 'lib_place_campfire'], ['frostbite', 'dmg_cold'],
  ['lightning lure', 'lib_element_lightning'], ['magic stone', 'rock'], ['sword burst', 'blade_barrier'], ['absorb elements', 'item_ioun_stone_absorption'],
  ['catapult', 'lib_nature_rock_boulder'], ['snare', 'lib_weapon_net'], ['caustic brew', 'lib_element_acid'], ['pyrotechnics', 'lib_magic_star_burst'],
  ['skywrite', 'lib_nature_cloud_rain'], ['warding wind', 'wind_wall'], ['catnap', 'lib_emote_sleepy'], ['flame arrows', 'lib_weapon_arrows'],
  ['intellect fortress', 'item_ring_of_mind_shielding'], ['tiny servant', 'unseen_servant'], ['elemental bane', 'lib_magic_curse'],
  ['summon construct', 'item_manual_of_golems'], ['skill empowerment', 'feat_skill_expert'], ['transmute rock', 'stone_shape'],
  // artificer features and companions (no own icons drawn yet: library icons)
  ['infuse item', 'lib_magic_rune_stone'], ['magical tinkering', 'lib_tool_tongs'], ['right tool', 'lib_tool_anvil'], ['flash of genius', 'skill_insight'],
  ['spell-storing', 'item_ring_of_spell_storing'], ['experimental elixir', 'lib_alchemy_elixir'], ['arcane armor', 'item_plate_armor'], ['defensive field', 'lib_magic_shield_aura'],
  ['eldritch cannon', 'lib_magic_star_burst'], ['flamethrower', 'dmg_fire'], ['force ballista', 'lib_weapon_bolts'], ['cannon: protector', 'lib_magic_shield_aura'],
  ['detonate', 'lib_magic_star_burst'], ['steel defender', 'item_armor_1'], ['repair', 'mending'], ['arcane jolt', 'lib_element_lightning'],
  ['thunder gauntlets', 'dmg_thunder'], ['lightning launcher', 'dmg_lightning'], ['force strike', 'magic_missile'],
  ['longsword', 'longsword'], ['greatsword', 'longsword'], ['rapier', 'shortsword'], ['scimitar', 'shortsword'], ['shortsword', 'shortsword'], ['short sword', 'shortsword'],
  ['sword', 'longsword'], ['dagger', 'dagger'], ['knife', 'dagger'], ['greataxe', 'greataxe'], ['battleaxe', 'greataxe'], ['handaxe', 'handaxe'], ['axe', 'handaxe'],
  ['mace', 'mace'], ['club', 'mace'], ['hammer', 'mace'], ['staff', 'quarterstaff'], ['spear', 'spear'], ['javelin', 'spear'], ['trident', 'spear'],
  ['crossbow', 'crossbow'], ['bow', 'shortbow'], ['sling', 'sling'], ['unarmed', 'fist'], ['fist', 'fist'], ['throw', 'throw'], ['throw', 'dagger'],
  ['dash', 'dash'], ['stand up', 'cond_prone'], ['dodge', 'dodge'], ['disengage', 'disengage'], ['hide', 'hide'], ['help', 'help'], ['shove', 'shove'], ['grapple', 'grapple'], ['door', 'dm_sfx_door'], ['door', 'item_key'],
  ['rage', 'rage'], ['second wind', 'second_wind'], ['sneak attack', 'sneak_attack'], ['action surge', 'action_surge'], ['death save', 'death_save'],
  ['fire bolt', 'fire_bolt'], ['magic missile', 'magic_missile'], ['burning hands', 'burning_hands'], ['cure wounds', 'cure_wounds'], ['healing word', 'healing_word'],
  ['bless', 'bless'], ['sacred flame', 'sacred_flame'], ['guidance', 'guidance'], ['shield', 'shield_spell'], ['sleep', 'sleep'], ['thunderwave', 'thunderwave'], ['mage hand', 'mage_hand'],
];

const have = new Set(Object.keys((ui as { elements: Record<string, unknown> }).elements));
const BORROWED: Record<string, string> = { dash: 'boots', dodge: 'shield', hide: 'cloak', help: 'gloves', shove: 'gloves', fire: 'torch', cure: 'healing_potion', bless: 'holy_symbol' };

/** "Hunter's Mark" -> "hunter_s_mark": a spell's own icon is icon_<snake>. */
export const snake = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
/** A feature's short icon id: the name after its last colon, without "(ritual)". */
export const featIcon = (name: string) => `icon_${snake(name.replace(/\s*\(ritual\)/i, '').split(':').pop()!)}`;
/** A condition's icon id: 'concentrating:Hex' -> icon_cond_concentrating, 'guided-strike' -> icon_cond_guided_strike. */
export const condIcon = (cond: string) => (k => `icon_cond_${({ dash: 'dashing', dodge: 'dodging' } as Record<string, string>)[k] ?? k}`)(snake(cond.split(':')[0]));
/** A feat's icon id (shared/feats.ts id): 'great-weapon-master' -> icon_feat_great_weapon_master. */
export const featIconOf = (featId: string) => `icon_feat_${snake(featId)}`;

export function iconFor(e: HotbarEntry): { src: string; big: boolean } {
  const n = e.name.toLowerCase(), own = `icon_${snake(n)}`;
  if (e.icon && have.has(e.icon)) return { src: `/assets/ui/1x/${e.icon}.png`, big: true }; // chosen in the Creature Creator
  const item = e.id?.startsWith('item:') ? ITEMS[e.id.slice(5)] : undefined; // a potion from the bag (shared/items.ts)
  if (item) {
    const mine = [`icon_item_${item.ico}`, `icon_${item.ico}`].find(x => have.has(x));
    return mine ? { src: `/assets/ui/1x/${mine}.png`, big: true } : { src: `/assets/icons/${item.ico === 'potion_healing' ? 'healing_potion' : item.ico}.png`, big: false };
  }
  if ((e.kind === 'spell' || SPELLS[n.trim()]) && have.has(own)) return { src: `/assets/ui/1x/${own}.png`, big: true };
  // a class feature: icon_<snake name>, else its part after the colon ("Maneuver: Parry" -> icon_parry, "Beast Sense (ritual)" -> icon_beast_sense)
  if (e.kind === 'feature') {
    const feat = FEAT_ACTIONS.find(a => e.id === `feat:${a.id}`)?.feat; // a feat's action ("Polearm Strike") shows the feat's icon
    const f = [feat && featIconOf(feat), own, featIcon(n)].find(x => x && have.has(x));
    if (f) return { src: `/assets/ui/1x/${f}.png`, big: true };
  }
  const id = OURS.find(([k, id]) => n.includes(k) && have.has(`icon_${id}`))?.[1];
  if (id) return { src: `/assets/ui/1x/icon_${id}.png`, big: true };
  let old: string | undefined;
  if (e.kind === 'weapon') old = (items as { id: string; keywords: string[] }[]).find(i => i.keywords.some(k => n.includes(k)))?.id;
  old ??= Object.entries(BORROWED).find(([k]) => n.includes(k))?.[1];
  old ??= e.kind === 'spell' ? 'spellbook' : 'generic_item';
  return { src: `/assets/icons/${old}.png`, big: false };
}

// a throwable's icon name (shared/hotbar.ts: ours or a borrowed item id) -> our icon
const THROWN: Record<string, string> = {
  throw: 'throw', flask: 'flask', poison_vial: 'flask', mana_potion: 'flask', rock: 'rock', gem: 'rock', generic_item: 'rock', torch: 'torch', oil: 'oil', oil_flask: 'oil',
};

/** A throwable's icon: ours (icon_flask, icon_rock, ...) when drawn, else the borrowed item icon, else a weapon by its name. */
export function throwIconFor(o: Pick<Throwable, 'name' | 'icon'>): { src: string; big: boolean } {
  const ours = o.icon && THROWN[o.icon];
  if (ours && have.has(`icon_${ours}`)) return { src: `/assets/ui/1x/icon_${ours}.png`, big: true };
  return o.icon ? { src: `/assets/icons/${o.icon}.png`, big: false } : iconFor({ name: o.name, kind: 'weapon' } as HotbarEntry);
}
