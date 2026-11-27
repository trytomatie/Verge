// Artificer (Tasha's Cauldron of Everything, p. 9). Behaviour: server/rules/classes/artificer.ts. Checklist: docs/classes.md.
//
// Infusions: the picks (`infusions`, `infusions-6`, `infusions-10`, choice key 'infusion') are the infusions known;
// "Infuse Item" puts one on an item in the bag. An infused item is the same inventory line renamed, so the item
// rules read it like any other: "+1 Longsword (Enhanced Weapon)" is a +1 weapon (shared/items.ts findItem), "+1
// Shield (Repulsion Shield)" a +1 shield; the effects items can't carry by themselves (Resistant Armor, Mind
// Sharpener, Enhanced Arcane Focus, Helm of Awareness) are hooks in the server module that look for the name.
// Replicate Magic Item adds the catalog item itself. What is infused is kept in Sheet.choices.infused
// ("<infusion>|<line name>"), oldest first: one infusion too many ends the oldest.
import { msg } from '../i18n/msg.ts';
// these import nothing back (no i18n, no classes), so this is no import cycle
import { ARTISAN } from '../backgrounds.ts';
import { findItem, ITEMS, parseLine } from '../items.ts';
import { ALL_SPELLS, classSpells } from '../spells/index.ts';
import type { Character, Sheet } from '../types.ts';
import { at, feat, mod, preparedHalf, profBonus, classLevel, hasSubclass } from './common.ts';
import type { ClassDef, PickOption } from './types.ts';

const d = (id: string) => () => msg(`hb.${id}.text`);
const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? [v] : []);
const intMod = (c: Character) => mod(c.sheet.abilities.int);

/* ------------------------------------------------------------------ infusions */

export type InfusionKind = 'none' | 'weapon' | 'thrown' | 'ammo' | 'armor' | 'shield' | 'defense' | 'focus' | 'head' | 'feet';
export interface Infusion {
  id: string;
  name: string; // English, also the tag in the infused item's name
  level: number; // artificer level it needs
  kind: InfusionKind; // what item it goes on ('none': no item: Homunculus Servant, Replicate Magic Item)
  plus?: boolean; // the item gets a +1 (+2 for Enhanced Weapon / Defense from artificer level 10)
  item?: string; // Replicate Magic Item: the catalog key it makes
}

const INF = (id: string, name: string, level: number, kind: InfusionKind, o: Partial<Infusion> = {}): Infusion => ({ id, name, level, kind, ...o });

// Replicate Magic Item: the items of TCE's table up to level 14 that the catalog has (shared/magic/data.ts)
const REPLICATE: [number, string][] = [
  ...['alchemy-jug', 'bag-of-holding', 'cap-of-water-breathing', 'goggles-of-night', 'rope-of-climbing', 'sending-stones', 'wand-of-magic-detection', 'wand-of-secrets'].map(k => [2, k] as [number, string]),
  ...['boots-of-elvenkind', 'cloak-of-elvenkind', 'cloak-of-the-manta-ray', 'eyes-of-charming', 'gloves-of-thievery', 'lantern-of-revealing', 'pipes-of-haunting', 'ring-of-water-walking'].map(k => [6, k] as [number, string]),
  ...['boots-of-striding-and-springing', 'boots-of-the-winterlands', 'bracers-of-archery', 'brooch-of-shielding', 'cloak-protection', 'eyes-of-the-eagle', 'gauntlets-of-ogre-power', 'gloves-of-missile-snaring',
    'gloves-of-swimming-and-climbing', 'hat-of-disguise', 'headband-of-intellect', 'helm-of-telepathy', 'medallion-of-thoughts', 'necklace-of-adaptation', 'periapt-of-wound-closure', 'pipes-of-the-sewers',
    'ring-of-jumping', 'ring-of-mind-shielding', 'slippers-of-spider-climbing', 'winged-boots'].map(k => [10, k] as [number, string]),
  ...['amulet-of-health', 'arcane-propulsion-arm', 'belt-of-hill-giant-strength', 'boots-of-levitation', 'boots-of-speed', 'bracers-of-defense', 'cloak-of-the-bat', 'dimensional-shackles', 'gem-of-seeing',
    'horn-of-blasting', 'ring-of-free-action', 'ring-of-protection', 'ring-of-the-ram'].map(k => [14, k] as [number, string]),
];

export const INFUSIONS: Infusion[] = [
  INF('enhanced-arcane-focus', 'Enhanced Arcane Focus', 2, 'focus'),
  INF('enhanced-defense', 'Enhanced Defense', 2, 'defense', { plus: true }),
  INF('enhanced-weapon', 'Enhanced Weapon', 2, 'weapon', { plus: true }),
  INF('homunculus-servant', 'Homunculus Servant', 2, 'none'),
  INF('mind-sharpener', 'Mind Sharpener', 2, 'armor'),
  INF('repeating-shot', 'Repeating Shot', 2, 'ammo', { plus: true }),
  INF('returning-weapon', 'Returning Weapon', 2, 'thrown', { plus: true }),
  INF('boots-of-the-winding-path', 'Boots of the Winding Path', 6, 'feet'),
  INF('radiant-weapon', 'Radiant Weapon', 6, 'weapon', { plus: true }),
  INF('repulsion-shield', 'Repulsion Shield', 6, 'shield', { plus: true }),
  INF('resistant-armor', 'Resistant Armor', 6, 'armor'),
  INF('spell-refueling-ring', 'Spell-Refueling Ring', 6, 'none'),
  INF('helm-of-awareness', 'Helm of Awareness', 10, 'head'),
  ...REPLICATE.filter(([, k]) => ITEMS[k]).map(([lvl, k]) => INF(`replicate-${k}`, `Replicate Magic Item: ${ITEMS[k].name}`, lvl, 'none', { item: k })),
];
export const INFUSION: Record<string, Infusion> = Object.fromEntries(INFUSIONS.map(i => [i.id, i]));
const upTo = (lvl: number) => INFUSIONS.filter(i => i.level <= lvl).map(i => i.id);

/** Resistant Armor: the damage types to pick from. */
export const RESIST_TYPES = ['acid', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'poison', 'psychic', 'radiant', 'thunder'];
/** Infusions known (TCE table) and items infused at once (+2 for an Armorer from level 9: Armor Modifications). */
export const infusionsKnown = at({ 2: 4, 6: 6, 10: 8, 14: 10, 18: 12 });
export const infusedMaxAt = at({ 2: 2, 6: 3, 10: 4, 14: 5, 18: 6 });
export const infusedMax = (c: Character) => infusedMaxAt(classLevel(c.sheet, 'artificer')) + (hasSubclass(c.sheet, 'armorer') && classLevel(c.sheet, 'artificer') >= 9 ? 2 : 0);
/** The infusions this artificer knows (its picks). */
export const knownInfusions = (sh: Sheet) => ['infusions', 'infusions-6', 'infusions-10', 'infusions-14', 'infusions-18'].flatMap(k => asList(sh.choices?.[k]));
/** What it has infused now, oldest first. */
export const infusedOf = (sh: Sheet) => asList(sh.choices?.infused).map(x => ({ inf: x.slice(0, x.indexOf('|')), line: x.slice(x.indexOf('|') + 1) }));

/** The bonus an infusion with a plus gives at this artificer level. */
export const plusOf = (inf: Infusion, level: number) => (!inf.plus ? 0 : level >= 10 && (inf.id === 'enhanced-weapon' || inf.id === 'enhanced-defense') ? 2 : 1);
/** The name an item gets: "+1 Longsword (Enhanced Weapon)", "Studded leather (Resistant Armor: fire)", "Quarterstaff
 *  (Enhanced Arcane Focus II)" (+2 to spell attacks; a "+N" there would make the staff a +N weapon). */
export function infusedName(inf: Infusion, base: string, level: number, type?: string) {
  const plus = plusOf(inf, level), focus2 = inf.id === 'enhanced-arcane-focus' && level >= 10;
  return `${plus ? `+${plus} ` : ''}${base} (${inf.name}${focus2 ? ' II' : ''}${type ? `: ${type}` : ''})`;
}
/** The plain item an infused name came from. */
export const baseName = (name: string) => name.replace(/^\+\d+\s+/, '').replace(/\s*\([^)]*\)\s*$/, '');
/** Does an item name carry this infusion? */
export const carries = (name: string, inf: string) => name.includes(`(${INFUSION[inf]?.name}`);

/** Can this inventory item take the infusion? A mundane item of the right kind, not infused already. */
export function fitsInfusion(inf: Infusion, line: string): boolean {
  const name = parseLine(line).name, f = findItem(name);
  if (!f || f.def.rarity || f.magic || /\)\s*$/.test(name)) return false;
  const dd = f.def, prop = (p: string) => !!dd.props?.some(x => x === p || x.startsWith(`${p} `));
  switch (inf.kind) {
    case 'weapon': return dd.type === 'weapon';
    case 'thrown': return dd.type === 'weapon' && prop('thrown');
    case 'ammo': return dd.type === 'weapon' && prop('ammunition');
    case 'armor': return dd.type === 'armor';
    case 'shield': return dd.type === 'shield';
    case 'defense': return dd.type === 'armor' || dd.type === 'shield';
    case 'focus': return dd.key === 'quarterstaff' || /\b(wand|staff|rod)\b/i.test(dd.name);
    case 'head': return dd.wear === 'head';
    case 'feet': return dd.wear === 'feet';
  }
  return false;
}

/** The "Infuse Item" menu: each known infusion of the artificer's level, on each item it fits. */
function infusePicks(c: Character): PickOption[] | undefined {
  const L = classLevel(c.sheet, 'artificer'), out: PickOption[] = [];
  const lines = [...new Set(c.sheet.inventory.map(l => parseLine(l).name))];
  for (const id of knownInfusions(c.sheet)) {
    const inf = INFUSION[id];
    if (!inf || inf.level > L) continue;
    if (inf.kind === 'none') {
      out.push({ id, name: inf.name, nameMsg: msg(`infusion.${id}`) });
      continue;
    }
    for (const line of lines.filter(l => fitsInfusion(inf, l))) {
      if (id === 'resistant-armor') for (const t of RESIST_TYPES) out.push({ id: `${id}|${line}|${t}`, name: `${inf.name}: ${line} (${t})`, nameMsg: msg('art.infuseOnType', { _inf: `infusion.${id}`, item: line, type: t }) });
      else out.push({ id: `${id}|${line}`, name: `${inf.name}: ${line}`, nameMsg: msg('art.infuseOn', { _inf: `infusion.${id}`, item: line }) });
    }
  }
  return out.length ? out : undefined;
}

/* ------------------------------------------------------------------ subclass pieces */

/** Experimental Elixir (Alchemist): the six elixirs (catalog items `experimental-elixir-<id>`), d6 order. */
export const ELIXIRS = ['healing', 'swiftness', 'resilience', 'boldness', 'flight', 'transformation'];
export const elixirsAt = at({ 3: 1, 6: 2, 15: 3 });
/** Armor Model (Armorer). */
export const MODELS = ['guardian', 'infiltrator'];
export const modelOf = (c: Character) => String(c.sheet.choices?.['armor-model'] || 'guardian');
/** Is the Armorer's Arcane Armor on (set by the bar action, kept in Sheet.choices: it outlasts rests)? */
export const arcaneOn = (c: Character) => hasSubclass(c.sheet, 'armorer') && classLevel(c.sheet, 'artificer') >= 3 && c.sheet.choices?.['arcane-armor'] === 'on';
/** Eldritch Cannon (Artillerist): the three kinds; the one on the map is `resources._cannonKind` (index + 1). */
export const CANNONS = ['flamethrower', 'force-ballista', 'protector'];
export const cannonOf = (c: Character) => CANNONS[(c.resources?._cannonKind || 0) - 1];
/** Magical Tinkering: the four tiny effects. */
export const TINKER = ['light', 'sound', 'odor', 'picture'];
/** The companions' character ids (one each, owned by the artificer). */
export const defenderId = (c: Character) => `${c.id}-steel-defender`;
export const homunculusId = (c: Character) => `${c.id}-homunculus`;
export const cannonId = (c: Character) => `${c.id}-cannon`;

/** Spell-Storing Item: the artificer spells of 1st and 2nd level with a casting time of an action, which it doesn't
 *  have prepared (a prepared spell is cast with slots; its bar entry can't be both). */
export function storeOptions(sh: Sheet): string[] {
  const have = new Set(sh.spells.map(s => s.trim().toLowerCase()));
  return classSpells('artificer', 2).filter(k => ALL_SPELLS[k].lvl >= 1 && ALL_SPELLS[k].time === 'action' && !have.has(k));
}
function storePicks(c: Character): PickOption[] | undefined {
  const keys = storeOptions(c.sheet);
  return keys.length ? keys.map(k => ({ id: k, name: k, nameMsg: msg(`sp.${k}`) })) : undefined;
}
/** The spell stored in its item (Sheet.choices['spell-storing-item']). */
export const storedSpell = (sh: Sheet) => String(sh.choices?.['spell-storing-item'] || '');

const menu = (ids: string[], key: string) => (): PickOption[] => ids.map(id => ({ id, name: id, nameMsg: msg(`${key}.${id}`) }));

/** A Steel Defender (Battle Smith), stat block from TCE: HP 2 + INT + 5 x level, the artificer's spell attack. */
export function defenderSheet(c: Character, spellAtk: number): Sheet {
  const L = classLevel(c.sheet, 'artificer'), p = profBonus(c.sheet.level || 1), hp = Math.max(1, 2 + intMod(c) + 5 * L);
  return {
    name: 'Steel Defender', race: 'Construct', level: L,
    abilities: { str: 14, dex: 12, con: 14, int: 4, wis: 10, cha: 6 },
    ac: 15 + (L >= 15 && hasSubclass(c.sheet, 'battle-smith') ? 2 : 0), speed: 40, initBonus: 1, hp: { cur: hp, max: hp, temp: 0 }, // Improved Defender: +2
    saves: { dex: 1 + p, con: 2 + p }, saveProf: ['dex', 'con'], skills: { athletics: 2 + p, perception: 2 * p },
    attacks: [{ name: 'Force-Empowered Rend', bonus: spellAtk, damage: `1d8+${p} force` }],
    spells: [], features: ['Repair', 'Deflect Attack', 'Vigilant'], inventory: [], gold: 0, immune: ['poison'],
    notes: `${c.sheet.name}'s steel defender.`,
  };
}
/** A Homunculus Servant (infusion), TCE: HP 1 + INT + level, Force Strike with the artificer's spell attack. */
export function homunculusSheet(c: Character, spellAtk: number): Sheet {
  const L = classLevel(c.sheet, 'artificer'), p = profBonus(c.sheet.level || 1), hp = Math.max(1, 1 + intMod(c) + L);
  return {
    name: 'Homunculus Servant', race: 'Construct', level: L,
    abilities: { str: 4, dex: 15, con: 12, int: 10, wis: 10, cha: 7 },
    ac: 13, speed: 20, initBonus: 2, hp: { cur: hp, max: hp, temp: 0 },
    saves: { dex: 2 + p }, saveProf: ['dex'], skills: { perception: 2 * p, stealth: 2 + p },
    attacks: [{ name: 'Force Strike', bonus: spellAtk, damage: `1d4+${p} force`, range: '30 ft' }],
    spells: [], features: ['Evasion', 'Channel Magic'], inventory: [], gold: 0, immune: ['poison'],
    notes: `${c.sheet.name}'s homunculus servant (flies 30 ft).`,
  };
}
/** An Eldritch Cannon (Artillerist): AC 18, HP 5 x level; it acts only through the artificer's bonus action. */
export function cannonSheet(c: Character, kind: string): Sheet {
  const L = classLevel(c.sheet, 'artificer'), hp = 5 * L;
  return {
    name: 'Eldritch Cannon', race: 'Object', level: L,
    abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    ac: 18, speed: 15, initBonus: 0, hp: { cur: hp, max: hp, temp: 0 },
    saves: {}, saveProf: [], skills: {}, attacks: [], spells: [], features: [], inventory: [], gold: 0, immune: ['poison', 'psychic'],
    notes: `${c.sheet.name}'s eldritch cannon (${kind}).`,
  };
}

export const artificer: ClassDef = {
  id: 'artificer',
  name: 'Artificer',
  hitDie: 8,
  primary: ['int'],
  saves: ['con', 'int'],
  armor: ['light', 'medium', 'shields'],
  weapons: ['simple'], // shortcut: firearms aren't in the item catalog, so no firearm proficiency
  tools: ['thieves-tools', 'tinkers-tools', 'artisan'],
  skills: { count: 2, from: ['arcana', 'history', 'investigation', 'medicine', 'nature', 'perception', 'sleight_of_hand'] },
  // TCE: any two simple weapons, a light crossbow and 20 bolts, studded leather or scale mail, thieves' tools and a dungeoneer's pack
  equipment: [['Light crossbow, 20 bolts'], ['Studded leather', 'Scale mail'], ['Dagger, light hammer', 'Mace, dagger'], ["Thieves' tools, dungeoneer's pack"]],
  // half caster rounded up: slots from level 1 (common.slotsFor 'artificer'); prepared = INT + half the level
  spellcasting: { ability: 'int', kind: 'artificer', list: 'artificer', cantrips: at({ 1: 2, 10: 3, 14: 4 }), prepared: preparedHalf, ritual: true },
  // Arcane Armor ignores the armor's Strength requirement (equip.ts takes 10 ft off: given back here); Powered Steps +5 ft
  speed: (c, ft) => {
    if (!arcaneOn(c)) return ft;
    // only armor put on through the paper doll took the 10 ft (a guessed equipment changes no numbers)
    const body = c.sheet.equip?.body ? findItem(c.sheet.equip.body)?.def : undefined;
    return ft + (body?.str && c.sheet.abilities.str < body.str ? 10 : 0) + (modelOf(c) === 'infiltrator' ? 5 : 0);
  },
  // spells without a slot: the Spell-Storing Item's spell (when it isn't prepared too) and Restorative Reagents' Lesser Restoration
  innate: sh => {
    const L = classLevel(sh, 'artificer'), n = Math.max(1, mod(sh.abilities.int)), have = new Set(sh.spells.map(s => s.trim().toLowerCase()));
    const out: { per: number; spells: string[] }[] = [];
    const stored = storedSpell(sh);
    if (L >= 11 && stored && ALL_SPELLS[stored] && !have.has(stored)) out.push({ per: n, spells: [stored] });
    if (L >= 9 && hasSubclass(sh, 'alchemist') && !have.has('lesser restoration')) out.push({ per: n, spells: ['lesser restoration'] });
    // Chemical Mastery (15): Greater Restoration and Heal once each per long rest, no slot
    if (L >= 15 && hasSubclass(sh, 'alchemist')) out.push({ per: 1, spells: ['greater restoration', 'heal'].filter(k => ALL_SPELLS[k]) });
    return out;
  },
  subclassLevel: 3,
  features: [
    feat('magical-tinkering', 'Magical Tinkering', 1, { cost: 'action', picks: menu(TINKER, 'tinker'), text: d('magical-tinkering') }),
    feat('infusions', 'Infusions', 2, { text: L => msg('hb.infusions.text', { known: infusionsKnown(L), max: infusedMaxAt(L) }), choices: { count: 4, options: upTo(2), key: 'infusion' } }),
    feat('infuse-item', 'Infuse Item', 2, { peace: 'err.art.fight', cost: 'action', picks: infusePicks, text: L => msg('hb.infuse-item.text', { n: infusedMaxAt(L) }) }),
    feat('right-tool', 'The Right Tool for the Job', 3, { peace: 'err.art.fight', cost: 'action', picks: menu(ARTISAN, 'prof'), text: d('right-tool') }),
    feat('infusions-6', 'Infusions', 6, { text: d('infusions-6'), choices: { count: 2, options: upTo(6), key: 'infusion' } }),
    feat('tool-expertise', 'Tool Expertise', 6, { text: d('tool-expertise') }),
    feat('flash-of-genius', 'Flash of Genius', 7, { cost: 'reaction', target: 'token', ally: true, rangeFt: 30, max: (_L, c) => Math.max(1, intMod(c)), rest: 'long', text: d('flash-of-genius') }),
    feat('infusions-10', 'Infusions', 10, { text: d('infusions-10'), choices: { count: 2, options: upTo(10), key: 'infusion' } }),
    feat('magic-item-adept', 'Magic Item Adept', 10, { text: d('magic-item-adept') }),
    feat('spell-storing-item', 'Spell-Storing Item', 11, { peace: 'err.art.fight', cost: 'action', picks: storePicks, text: d('spell-storing-item') }),
    feat('infusions-14', 'Infusions', 14, { text: d('infusions-14'), choices: { count: 2, options: upTo(14), key: 'infusion' } }),
    feat('magic-item-savant', 'Magic Item Savant', 14, { text: d('magic-item-savant') }),
    feat('infusions-18', 'Infusions', 18, { text: d('infusions-18'), choices: { count: 2, options: upTo(18), key: 'infusion' } }),
    feat('magic-item-master', 'Magic Item Master', 18, { text: d('magic-item-master') }),
    feat('soul-of-artifice', 'Soul of Artifice', 20, { cost: 'reaction', passive: true, text: d('soul-of-artifice') }),
  ],
  subclasses: [
    {
      id: 'alchemist', name: 'Alchemist', profs: { tools: ['alchemists-supplies'] },
      spells: { 3: ['healing word', 'ray of sickness'], 5: ['flaming sphere', "melf's acid arrow"], 9: ['gaseous form', 'mass healing word'] },
      features: [
        feat('experimental-elixir', 'Experimental Elixir', 3, { cost: 'action', picks: menu(ELIXIRS, 'elixir'), text: L => msg('hb.experimental-elixir.text', { n: elixirsAt(L) }) }),
        feat('alchemical-savant', 'Alchemical Savant', 5, { text: d('alchemical-savant') }),
        feat('restorative-reagents', 'Restorative Reagents', 9, { text: d('restorative-reagents') }),
        feat('chemical-mastery', 'Chemical Mastery', 15, { text: d('chemical-mastery') }),
      ],
    },
    {
      id: 'armorer', name: 'Armorer', profs: { armor: ['heavy'], tools: ['smiths-tools'] },
      spells: { 3: ['magic missile', 'thunderwave'], 5: ['mirror image', 'shatter'], 9: ['hypnotic pattern', 'lightning bolt'] },
      features: [
        feat('arcane-armor', 'Arcane Armor', 3, { cost: 'action', picks: menu(MODELS, 'model'), text: d('arcane-armor') }),
        feat('armor-model', 'Armor Model', 3, { text: d('armor-model'), choices: { count: 1, options: MODELS, key: 'model' } }),
        feat('thunder-gauntlets', 'Thunder Gauntlets', 3, { when: c => modelOf(c) === 'guardian', text: d('thunder-gauntlets') }),
        feat('defensive-field', 'Defensive Field', 3, { cost: 'bonus', when: c => modelOf(c) === 'guardian', max: L => profBonus(L), rest: 'long', text: L => msg('hb.defensive-field.text', { n: L }) }),
        feat('lightning-launcher', 'Lightning Launcher', 3, { when: c => modelOf(c) === 'infiltrator', text: d('lightning-launcher') }),
        feat('powered-steps', 'Powered Steps', 3, { when: c => modelOf(c) === 'infiltrator', text: d('powered-steps') }),
        feat('dampening-field', 'Dampening Field', 3, { when: c => modelOf(c) === 'infiltrator', text: d('dampening-field') }),
        feat('extra-attack-armorer', 'Extra Attack', 5, { cost: 'free', target: 'none', passive: true, text: d('extra-attack-armorer') }),
        feat('armor-modifications', 'Armor Modifications', 9, { text: d('armor-modifications') }),
        feat('perfected-armor-guardian', 'Perfected Armor', 15, { cost: 'reaction', passive: true, target: 'token', rangeFt: 30, when: c => modelOf(c) === 'guardian', max: (_L, c) => profBonus(c.sheet.level || 1), rest: 'long', text: d('perfected-armor-guardian') }),
        feat('perfected-armor-infiltrator', 'Perfected Armor', 15, { when: c => modelOf(c) === 'infiltrator', text: d('perfected-armor-infiltrator') }),
      ],
    },
    {
      id: 'artillerist', name: 'Artillerist', profs: { tools: ['woodcarvers-tools'] },
      spells: { 3: ['shield', 'thunderwave'], 5: ['scorching ray', 'shatter'], 9: ['fireball', 'wind wall'] },
      features: [
        feat('eldritch-cannon', 'Eldritch Cannon', 3, { cost: 'action', picks: menu(CANNONS, 'cannon'), text: d('eldritch-cannon') }),
        feat('cannon-flamethrower', 'Cannon: Flamethrower', 3, { cost: 'bonus', target: 'area', rangeFt: 60, when: c => cannonOf(c) === 'flamethrower', text: L => msg('hb.cannon-flamethrower.text', { dice: L >= 9 ? '3d8' : '2d8' }) }),
        feat('cannon-force-ballista', 'Cannon: Force Ballista', 3, { cost: 'bonus', target: 'token', rangeFt: 180, when: c => cannonOf(c) === 'force-ballista', text: L => msg('hb.cannon-force-ballista.text', { dice: L >= 9 ? '3d8' : '2d8' }) }),
        feat('cannon-protector', 'Cannon: Protector', 3, { cost: 'bonus', when: c => cannonOf(c) === 'protector', text: d('cannon-protector') }),
        feat('arcane-firearm', 'Arcane Firearm', 5, { text: d('arcane-firearm') }),
        feat('explosive-cannon', 'Explosive Cannon', 9, { text: d('explosive-cannon') }),
        feat('cannon-detonate', 'Cannon: Detonate', 9, { cost: 'action', when: c => !!cannonOf(c), text: d('cannon-detonate') }),
        feat('fortified-position', 'Fortified Position', 15, { text: d('fortified-position') }),
      ],
    },
    {
      id: 'battle-smith', name: 'Battle Smith', profs: { weapons: ['martial'], tools: ['smiths-tools'] },
      spells: { 3: ['heroism', 'shield'], 5: ['branding smite', 'warding wind'], 9: ['aura of vitality', 'conjure barrage'] },
      features: [
        feat('battle-ready', 'Battle Ready', 3, { text: d('battle-ready') }),
        feat('steel-defender', 'Steel Defender', 3, { cost: 'action', text: d('steel-defender') }),
        // the defender's own features: on its sheet by name (shared/hotbar.ts featuresOf), never the artificer's
        feat('defender-repair', 'Repair', 3, { cost: 'action', target: 'token', ally: true, max: () => 3, rest: 'long', when: () => false, text: d('defender-repair') }),
        feat('defender-deflect', 'Deflect Attack', 3, { when: () => false, text: d('defender-deflect') }),
        feat('extra-attack-battle-smith', 'Extra Attack', 5, { cost: 'free', target: 'none', passive: true, text: d('extra-attack-battle-smith') }),
        feat('arcane-jolt', 'Arcane Jolt', 9, { cost: 'free', max: (_L, c) => Math.max(1, intMod(c)), rest: 'long', text: d('arcane-jolt') }),
        feat('improved-defender', 'Improved Defender', 15, { text: d('improved-defender') }),
      ],
    },
  ],
  en: {
    'cls.artificer': 'Artificer',
    'sub.alchemist': 'Alchemist',
    'sub.armorer': 'Armorer',
    'sub.artillerist': 'Artillerist',
    'sub.battle-smith': 'Battle Smith',
    'hb.magical-tinkering': 'Magical Tinkering',
    'hb.magical-tinkering.text': 'Touch a tiny object: it sheds light, plays a sound, gives off a smell or shows a picture or a few words (narrated)',
    'hb.infusions': 'Infusions',
    'hb.infusions.text': 'Magical infusions you know ({known}); you can keep up to {max} items infused at once',
    'hb.infusions-6': 'More Infusions',
    'hb.infusions-6.text': 'Two more infusions known (6 in all); three items infused at once',
    'hb.infusions-10': 'More Infusions',
    'hb.infusions-10.text': 'Two more infusions known (8 in all); four items infused at once',
    'hb.infuse-item': 'Infuse Item',
    'hb.infuse-item.text': 'Out of a fight: put an infusion you know on an item in your bag (up to {n} at once; one more ends the oldest)',
    'hb.right-tool': 'The Right Tool for the Job',
    'hb.right-tool.text': "Out of a fight: make one set of artisan's tools with your tinker's tools (the last set you made vanishes)",
    'hb.tool-expertise': 'Tool Expertise',
    'hb.tool-expertise.text': 'Your proficiency bonus is doubled for any ability check that uses your proficiency with a tool (the DM adds it)',
    'hb.flash-of-genius': 'Flash of Genius',
    'hb.flash-of-genius.text': 'Reaction: you or a creature within 30 ft adds your INT modifier to its next ability check or saving throw. A failed save that it would turn into a success uses it by itself',
    'hb.magic-item-adept': 'Magic Item Adept',
    'hb.magic-item-adept.text': 'You can attune to up to four magic items at once; crafting common and uncommon items takes you a quarter of the time and half the gold',
    'hb.spell-storing-item': 'Spell-Storing Item',
    'hb.spell-storing-item.text': "Out of a fight: store a 1st- or 2nd-level artificer spell with a casting time of an action in an item. You cast it from there INT modifier times per long rest without a slot (pick one you don't have prepared)",
    'hb.experimental-elixir': 'Experimental Elixir',
    'hb.experimental-elixir.text': 'After each long rest you brew {n} random elixir(s); with an action and a spell slot you brew the one you choose. They lose their magic at your next long rest',
    'hb.alchemical-savant': 'Alchemical Savant',
    'hb.alchemical-savant.text': 'Your spells that deal acid, fire, necrotic or poison damage add your INT modifier (at least +1) to the damage; your healing spells heal that much more. Added by itself',
    'hb.restorative-reagents': 'Restorative Reagents',
    'hb.restorative-reagents.text': 'You cast Lesser Restoration INT modifier times per long rest without a slot. Your elixirs also give 2d6 + INT temporary hit points (the DM adds them)',
    'hb.arcane-armor': 'Arcane Armor',
    'hb.arcane-armor.text': "Turn the armor you wear into Arcane Armor: no Strength requirement, your model's weapon in your hands (pick the model to switch)",
    'hb.armor-model': 'Armor Model',
    'hb.armor-model.text': 'Guardian: Thunder Gauntlets and Defensive Field. Infiltrator: Lightning Launcher, +5 ft speed, advantage on Stealth',
    'hb.thunder-gauntlets': 'Thunder Gauntlets',
    'hb.thunder-gauntlets.text': 'A melee weapon in your armor: 1d8 thunder with INT. A creature hit has disadvantage on attacks against others than you until your next turn',
    'hb.defensive-field': 'Defensive Field',
    'hb.defensive-field.text': 'Gain {n} temporary hit points (proficiency bonus uses per long rest)',
    'hb.lightning-launcher': 'Lightning Launcher',
    'hb.lightning-launcher.text': 'A ranged weapon in your armor, 90/300 ft: 1d6 lightning with INT; once on each of your turns a hit deals 1d6 lightning more',
    'hb.powered-steps': 'Powered Steps',
    'hb.powered-steps.text': 'Your walking speed is 5 ft higher in Arcane Armor. Added by itself',
    'hb.dampening-field': 'Dampening Field',
    'hb.dampening-field.text': 'Advantage on Stealth checks in Arcane Armor. Added by itself',
    'hb.extra-attack-armorer': 'Extra Attack',
    'hb.extra-attack-armorer.text': 'The Attack action gives you two weapon attacks: after the first, your weapons stay usable for the second',
    'hb.armor-modifications': 'Armor Modifications',
    'hb.armor-modifications.text': 'Your armor counts as separate items for infusions: you can keep two more items infused',
    'hb.eldritch-cannon': 'Eldritch Cannon',
    'hb.eldritch-cannon.text': 'Make a magical cannon next to you for an hour (free once per long rest, else a spell slot). Your bonus action fires it while you are within 60 ft of it',
    'hb.cannon-flamethrower': 'Cannon: Flamethrower',
    'hb.cannon-flamethrower.text': 'A 15 ft cone from the cannon toward the square you aim at: DEX save or {dice} fire, half on a success',
    'hb.cannon-force-ballista': 'Cannon: Force Ballista',
    'hb.cannon-force-ballista.text': 'A spell attack from the cannon at a creature within 120 ft of it: {dice} force and a 5 ft push',
    'hb.cannon-protector': 'Cannon: Protector',
    'hb.cannon-protector.text': 'The cannon and friendly creatures within 10 ft of it gain 1d8 + INT temporary hit points',
    'hb.arcane-firearm': 'Arcane Firearm',
    'hb.arcane-firearm.text': 'Your artificer spells add 1d8 to one damage roll (an attack spell: its first hit). Added by itself',
    'hb.explosive-cannon': 'Explosive Cannon',
    'hb.explosive-cannon.text': "The cannon's damage rolls one d8 more, and you can detonate it",
    'hb.cannon-detonate': 'Cannon: Detonate',
    'hb.cannon-detonate.text': 'The cannon explodes: creatures within 20 ft of it make a DEX save or take 3d8 force, half on a success',
    'hb.battle-ready': 'Battle Ready',
    'hb.battle-ready.text': 'Martial weapons, and your INT modifier instead of STR or DEX for attack and damage rolls with magic weapons. Added by itself',
    'hb.steel-defender': 'Steel Defender',
    'hb.steel-defender.text': 'Call your steel defender to your side (a new one after it was destroyed: free once per long rest, else a spell slot). In a fight it acts right after you',
    'hb.defender-repair': 'Repair',
    'hb.defender-repair.text': 'The defender mends itself or a construct or object next to it: 2d8 + proficiency bonus hit points (3 per long rest)',
    'hb.defender-deflect': 'Deflect Attack',
    'hb.defender-deflect.text': 'Reaction: a creature attacking someone else within 5 ft of the defender has disadvantage. Taken by itself',
    'hb.extra-attack-battle-smith': 'Extra Attack',
    'hb.extra-attack-battle-smith.text': 'The Attack action gives you two weapon attacks: after the first, your weapons stay usable for the second',
    'hb.arcane-jolt': 'Arcane Jolt',
    'hb.arcane-jolt.text': "Ready a jolt: the next hit of your magic weapon or your defender's attack before your next turn deals 2d6 force more (INT modifier uses per long rest). Use again to stand down",
    'infusion.enhanced-arcane-focus': 'Enhanced Arcane Focus',
    'infusion.enhanced-defense': 'Enhanced Defense',
    'infusion.enhanced-weapon': 'Enhanced Weapon',
    'infusion.homunculus-servant': 'Homunculus Servant',
    'infusion.mind-sharpener': 'Mind Sharpener',
    'infusion.repeating-shot': 'Repeating Shot',
    'infusion.returning-weapon': 'Returning Weapon',
    'infusion.boots-of-the-winding-path': 'Boots of the Winding Path',
    'infusion.radiant-weapon': 'Radiant Weapon',
    'infusion.repulsion-shield': 'Repulsion Shield',
    'infusion.resistant-armor': 'Resistant Armor',
    'infusion.spell-refueling-ring': 'Spell-Refueling Ring',
    'infusion.helm-of-awareness': 'Helm of Awareness',
    'infusion.enhanced-arcane-focus.text': 'A rod, staff or wand: +1 to spell attack rolls (+2 from artificer level 10)',
    'infusion.enhanced-defense.text': 'Armor or a shield: +1 AC (+2 from artificer level 10)',
    'infusion.enhanced-weapon.text': 'A simple or martial weapon: +1 to attack and damage rolls (+2 from artificer level 10)',
    'infusion.homunculus-servant.text': 'A tiny construct that obeys you and acts right after you; its Force Strike uses your spell attack',
    'infusion.mind-sharpener.text': 'Armor: when the wearer fails a CON save to keep concentrating, it succeeds instead (4 charges per long rest)',
    'infusion.repeating-shot.text': 'A weapon with ammunition: +1 to attack and damage rolls; it makes its own ammunition and ignores loading',
    'infusion.returning-weapon.text': 'A thrown weapon: +1 to attack and damage rolls; it flies back to the hand after a throw',
    'infusion.boots-of-the-winding-path.text': 'Boots: a bonus action teleports the wearer up to 15 ft back to a square it stood on this turn (narrated)',
    'infusion.radiant-weapon.text': 'A weapon: +1 to attack and damage rolls; it sheds light, and its wielder can blind an attacker as a reaction (narrated)',
    'infusion.repulsion-shield.text': 'A shield: +1 AC; its wearer can push a melee attacker 15 ft away as a reaction (narrated)',
    'infusion.resistant-armor.text': 'Armor: resistance to the damage type you pick',
    'infusion.spell-refueling-ring.text': 'A ring: once per day its wearer regains one spell slot of 3rd level or lower (the DM restores it)',
    'infusion.helm-of-awareness.text': 'A helmet: advantage on initiative rolls; the wearer cannot be surprised',
    'art.infuseOn': '{_inf}: {item}',
    'art.infuseOnType': '{_inf}: {item} ({type})',
    'tinker.light': 'Light',
    'tinker.sound': 'A recorded message or sound',
    'tinker.odor': 'A smell',
    'tinker.picture': 'A picture or a few words',
    'elixir.healing': 'Healing',
    'elixir.swiftness': 'Swiftness',
    'elixir.resilience': 'Resilience',
    'elixir.boldness': 'Boldness',
    'elixir.flight': 'Flight',
    'elixir.transformation': 'Transformation',
    'model.guardian': 'Guardian',
    'model.infiltrator': 'Infiltrator',
    'model.guardian.text': 'Thunder Gauntlets (melee, 1d8 thunder with INT, the creature hit should attack you) and Defensive Field (temporary hit points as a bonus action)',
    'model.infiltrator.text': 'Lightning Launcher (ranged 90/300 ft, 1d6 lightning with INT, +1d6 once a turn), +5 ft speed, advantage on Stealth',
    'cannon.flamethrower': 'Flamethrower',
    'cannon.force-ballista': 'Force Ballista',
    'cannon.protector': 'Protector',
    'cond.elixir-resilience': 'resilient',
    'sh.cond.elixir-resilience': '+1 AC (an Experimental Elixir).',
    'cond.elixir-flight': 'flying (elixir)',
    'sh.cond.elixir-flight': 'Can fly 10 ft a turn (an Experimental Elixir; the DM moves the token through the air).',
    'cond.elixir-transformation': 'transformed',
    'sh.cond.elixir-transformation': 'Body changed as with Alter Self (an Experimental Elixir).',
    'cond.flash-of-genius': 'flash of genius',
    'sh.cond.flash-of-genius': "An artificer's INT modifier is added to the next ability check or saving throw.",
    'cond.jolting': 'jolt ready',
    'sh.cond.jolting': "The next magic weapon hit (yours or your defender's) deals 2d6 force more.",
    'why.thunder-gauntlets': 'Thunder Gauntlets',
    'why.dampening-field': 'Dampening Field',
    'why.deflect-attack': 'Deflect Attack',
    'why.helm-of-awareness': 'Helm of Awareness',
    'extra.battle-ready': 'Battle Ready',
    'extra.lightning-launcher': 'Lightning Launcher',
    'extra.arcane-jolt': 'Arcane Jolt',
    'extra.arcane-firearm': 'Arcane Firearm',
    'log.art.tinker': '{name} tinkers with a small object: {_pick}',
    'log.art.infused': '{name} infuses {item}: {_inf}',
    'log.art.infusionEnds': 'The infusion on {item} fades',
    'log.art.replicated': '{name} makes {item} ({_inf})',
    'log.art.homunculus': '{name} builds a homunculus servant',
    'log.art.tool': "{name} makes {item} with tinker's tools",
    'log.art.flashReady': '{name} gives {target} a flash of genius (+{n} on the next check or save)',
    'log.art.flash': "{name}'s flash of genius turns {target}'s save into a success (+{n})",
    'log.art.stored': '{name} stores {_sp} in an item ({n} uses per long rest)',
    'log.art.elixir': '{name} brews an experimental elixir: {_elixir}',
    'log.art.elixirsFade': "The magic of {name}'s old elixirs fades",
    'log.art.armorOn': "{name}'s armor hums with arcane power ({_model})",
    'log.art.field': '{name} raises a defensive field: {n} temporary hit points',
    'log.art.cannon': '{name} builds an eldritch cannon ({_cannon})',
    'log.art.cannonSlot': '{name} spends a level {slot} spell slot on the cannon',
    'log.art.protector': 'The eldritch cannon shields {names}: {n} temporary hit points',
    'log.art.detonate': 'The eldritch cannon explodes',
    'log.art.defender': "{name}'s steel defender takes its place ({hp} HP)",
    'log.art.defenderSlot': '{name} spends a level {slot} spell slot to rebuild the steel defender',
    'log.art.repair': '{name} repairs {target}',
    'log.art.deflect': '{name} deflects the attack on {target}',
    'log.art.joltOn': '{name} readies an arcane jolt',
    'log.art.joltOff': '{name} stands down the jolt',
    'log.art.mindSharpener': "{name}'s mind sharpener keeps the concentration going",
    'log.art.savant': "Alchemical Savant: +{n} healing for {target}",
    'err.art.fight': 'Not in a fight: it takes longer than that',
    'err.art.pickInfusion': 'Pick an infusion (and the item it goes on)',
    'err.art.unknownInfusion': "You don't know that infusion",
    'err.art.infusionLevel': 'That infusion needs artificer level {n}',
    'err.art.noItemFor': "{item} can't take that infusion",
    'err.art.pickElixir': 'Pick an elixir',
    'err.art.pickTool': "Pick the artisan's tools to make",
    'err.art.pickSpell': 'Pick a 1st- or 2nd-level spell you have with a casting time of an action',
    'err.art.noArmor': 'You need to wear armor for that',
    'err.art.noCannon': 'You have no eldritch cannon on the map',
    'err.art.cannonFar': 'Your cannon is {d} ft away: it must be within 60 ft',
    'err.art.cannonRange': 'The target is {d} ft from the cannon (at most {ft} ft)',
    'err.art.noRoom': 'No free square next to you',
    'err.art.notConstruct': '{name} is no construct or object',
    'err.art.noSlotFor': 'No spell slot left for that',
    'hb.infusions-14': 'More Infusions',
    'hb.infusions-14.text': 'Two more infusions known (10 in all); five items infused at once',
    'hb.infusions-18': 'More Infusions',
    'hb.infusions-18.text': 'Two more infusions known (12 in all); six items infused at once',
    'hb.magic-item-savant': 'Magic Item Savant',
    'hb.magic-item-savant.text': 'You can attune to up to five magic items at once, and you ignore all class, race, spell and level requirements on attuning to or using a magic item',
    'hb.magic-item-master': 'Magic Item Master',
    'hb.magic-item-master.text': 'You can attune to up to six magic items at once',
    'hb.soul-of-artifice': 'Soul of Artifice',
    'hb.soul-of-artifice.text': '+1 to all your saving throws for each magic item you are attuned to. When you drop to 0 hit points and don\'t die outright, your reaction ends one of your infusions and you drop to 1 hit point instead (used by itself)',
    'hb.chemical-mastery': 'Chemical Mastery',
    'hb.chemical-mastery.text': 'You resist acid and poison damage and can\'t be poisoned. You cast Greater Restoration and Heal once each per long rest without a slot',
    'hb.perfected-armor-guardian': 'Perfected Armor (Guardian)',
    'hb.perfected-armor-guardian.text': 'Reaction when a Huge or smaller creature ends its turn within 30 ft of you: it makes a STR save or you pull it up to 25 ft toward you; if it ends next to you, you strike it with your Thunder Gauntlets. Proficiency bonus times per long rest (an online player is asked)',
    'hb.perfected-armor-infiltrator': 'Perfected Armor (Infiltrator)',
    'hb.perfected-armor-infiltrator.text': 'A creature your Lightning Launcher hits glows until the start of your next turn: attacks against it have advantage, and the next attack that hits it deals an extra 1d6 lightning damage',
    'hb.fortified-position': 'Fortified Position',
    'hb.fortified-position.text': 'Eldritch Cannon makes two cannons with one action (one slot); one bonus action fires both. You and your allies within 10 ft of a cannon have half cover: +2 AC and DEX saves',
    'hb.improved-defender': 'Improved Defender',
    'hb.improved-defender.text': 'Arcane Jolt deals or heals 4d6; your steel defender gains +2 AC, and its Deflect Attack deals 1d4 + your INT modifier force damage to the attacker',
    'log.art.soul': '{name} ends an infusion ({item}) and stays up at 1 HP (Soul of Artifice)',
    'log.art.pull': 'Perfected Armor: {name} pulls {target} {ft} ft closer',
    'log.art.pullSave': 'Perfected Armor: {target} rolls {sv} against DC {dc}: {_res}',
    'log.art.deflectHurt': 'Deflect Attack: {target} takes {n} force damage',
    'err.art.noTrigger': 'That reacts to a creature ending its turn near you',
    'why.glowing': 'glowing',
    'extra.glowing': 'glowing',
  },
  de: {
    'cls.artificer': 'Magieschmied',
    'sub.alchemist': 'Alchemist',
    'sub.armorer': 'Rüstungsschmied',
    'sub.artillerist': 'Artillerist',
    'sub.battle-smith': 'Kampfschmied',
    'hb.magical-tinkering': 'Magisches Tüfteln',
    'hb.magical-tinkering.text': 'Berühre einen winzigen Gegenstand: er leuchtet, spielt ein Geräusch ab, verströmt einen Geruch oder zeigt ein Bild oder ein paar Worte (erzählt)',
    'hb.infusions': 'Infusionen',
    'hb.infusions.text': 'Magische Infusionen, die du kennst ({known}); bis zu {max} Gegenstände können gleichzeitig infundiert sein',
    'hb.infusions-6': 'Weitere Infusionen',
    'hb.infusions-6.text': 'Zwei weitere bekannte Infusionen (insgesamt 6); drei Gegenstände gleichzeitig infundiert',
    'hb.infusions-10': 'Weitere Infusionen',
    'hb.infusions-10.text': 'Zwei weitere bekannte Infusionen (insgesamt 8); vier Gegenstände gleichzeitig infundiert',
    'hb.infuse-item': 'Gegenstand infundieren',
    'hb.infuse-item.text': 'Außerhalb eines Kampfes: lege eine bekannte Infusion auf einen Gegenstand in deinem Beutel (bis zu {n} gleichzeitig; einer mehr beendet den ältesten)',
    'hb.right-tool': 'Das richtige Werkzeug',
    'hb.right-tool.text': 'Außerhalb eines Kampfes: stelle mit deinem Tüftlerwerkzeug ein Handwerkszeug her (das zuletzt hergestellte verschwindet)',
    'hb.tool-expertise': 'Werkzeug-Expertise',
    'hb.tool-expertise.text': 'Dein Übungsbonus verdoppelt sich bei jedem Attributswurf mit einem Werkzeug, in dem du geübt bist (der SL rechnet ihn ein)',
    'hb.flash-of-genius': 'Geistesblitz',
    'hb.flash-of-genius.text': 'Reaktion: du oder eine Kreatur in 9 m addiert deinen IN-Modifikator auf ihren nächsten Attributs- oder Rettungswurf. Ein misslungener Rettungswurf, den er zum Erfolg machen würde, nutzt ihn von selbst',
    'hb.magic-item-adept': 'Meister magischer Gegenstände',
    'hb.magic-item-adept.text': 'Du kannst dich auf bis zu vier magische Gegenstände gleichzeitig einstimmen; gewöhnliche und ungewöhnliche Gegenstände herzustellen kostet dich ein Viertel der Zeit und das halbe Gold',
    'hb.spell-storing-item': 'Zauberspeicher',
    'hb.spell-storing-item.text': 'Außerhalb eines Kampfes: speichere einen Magieschmied-Zauber von Grad 1 oder 2 mit einer Aktion als Zeitaufwand in einem Gegenstand. Du wirkst ihn von dort IN-Modifikator Mal pro langer Rast ohne Zauberplatz (wähle einen, den du nicht vorbereitet hast)',
    'hb.experimental-elixir': 'Experimentelles Elixier',
    'hb.experimental-elixir.text': 'Nach jeder langen Rast braust du {n} zufällige(s) Elixier(e); mit einer Aktion und einem Zauberplatz braust du das gewählte. Sie verlieren ihre Magie bei deiner nächsten langen Rast',
    'hb.alchemical-savant': 'Alchemistischer Gelehrter',
    'hb.alchemical-savant.text': 'Deine Zauber mit Säure-, Feuer-, nekrotischem oder Giftschaden addieren deinen IN-Modifikator (mindestens +1) auf den Schaden; deine Heilzauber heilen so viel mehr. Wirkt von selbst',
    'hb.restorative-reagents': 'Heilende Reagenzien',
    'hb.restorative-reagents.text': 'Du wirkst Schwache Genesung IN-Modifikator Mal pro langer Rast ohne Zauberplatz. Deine Elixiere geben außerdem 2W6 + IN temporäre Trefferpunkte (der SL rechnet sie ein)',
    'hb.arcane-armor': 'Arkane Rüstung',
    'hb.arcane-armor.text': 'Verwandle deine getragene Rüstung in eine Arkane Rüstung: keine Stärkeanforderung, die Waffe deines Modells in deinen Händen (wähle das Modell zum Wechseln)',
    'hb.armor-model': 'Rüstungsmodell',
    'hb.armor-model.text': 'Wächter: Donnerhandschuhe und Schutzfeld. Infiltrator: Blitzwerfer, +1,5 m Bewegungsrate, Vorteil auf Heimlichkeit',
    'hb.thunder-gauntlets': 'Donnerhandschuhe',
    'hb.thunder-gauntlets.text': 'Eine Nahkampfwaffe in deiner Rüstung: 1W8 Schallschaden mit IN. Eine getroffene Kreatur hat bis zu deinem nächsten Zug Nachteil auf Angriffe gegen andere als dich',
    'hb.defensive-field': 'Schutzfeld',
    'hb.defensive-field.text': 'Erhalte {n} temporäre Trefferpunkte (Übungsbonus Mal pro langer Rast)',
    'hb.lightning-launcher': 'Blitzwerfer',
    'hb.lightning-launcher.text': 'Eine Fernkampfwaffe in deiner Rüstung, 27/90 m: 1W6 Blitzschaden mit IN; einmal in jedem deiner Züge verursacht ein Treffer 1W6 Blitzschaden mehr',
    'hb.powered-steps': 'Verstärkte Schritte',
    'hb.powered-steps.text': 'Deine Bewegungsrate ist in Arkaner Rüstung um 1,5 m höher. Wirkt von selbst',
    'hb.dampening-field': 'Dämpfungsfeld',
    'hb.dampening-field.text': 'Vorteil auf Heimlichkeitswürfe in Arkaner Rüstung. Wirkt von selbst',
    'hb.extra-attack-armorer': 'Zusätzlicher Angriff',
    'hb.extra-attack-armorer.text': 'Die Aktion Angriff gibt dir zwei Waffenangriffe: nach dem ersten bleiben deine Waffen für den zweiten nutzbar',
    'hb.armor-modifications': 'Rüstungsumbauten',
    'hb.armor-modifications.text': 'Deine Rüstung zählt für Infusionen als mehrere Gegenstände: du kannst zwei Gegenstände mehr infundiert halten',
    'hb.eldritch-cannon': 'Unheimliche Kanone',
    'hb.eldritch-cannon.text': 'Erschaffe neben dir eine magische Kanone für eine Stunde (einmal pro langer Rast kostenlos, sonst ein Zauberplatz). Deine Bonusaktion feuert sie ab, solange du höchstens 18 m von ihr entfernt bist',
    'hb.cannon-flamethrower': 'Kanone: Flammenwerfer',
    'hb.cannon-flamethrower.text': 'Ein 4,5-m-Kegel von der Kanone zum gewählten Feld: GE-Rettungswurf oder {dice} Feuerschaden, halb bei Erfolg',
    'hb.cannon-force-ballista': 'Kanone: Kraftballiste',
    'hb.cannon-force-ballista.text': 'Ein Zauberangriff der Kanone auf eine Kreatur in 36 m von ihr: {dice} Energieschaden und 1,5 m Stoß',
    'hb.cannon-protector': 'Kanone: Beschützer',
    'hb.cannon-protector.text': 'Die Kanone und verbündete Kreaturen in 3 m um sie erhalten 1W8 + IN temporäre Trefferpunkte',
    'hb.arcane-firearm': 'Arkane Feuerwaffe',
    'hb.arcane-firearm.text': 'Deine Magieschmied-Zauber addieren 1W8 auf einen Schadenswurf (ein Angriffszauber: auf seinen ersten Treffer). Wirkt von selbst',
    'hb.explosive-cannon': 'Explosive Kanone',
    'hb.explosive-cannon.text': 'Die Schadenswürfe der Kanone würfeln einen W8 mehr, und du kannst sie sprengen',
    'hb.cannon-detonate': 'Kanone: Sprengen',
    'hb.cannon-detonate.text': 'Die Kanone explodiert: Kreaturen in 6 m um sie machen einen GE-Rettungswurf oder nehmen 3W8 Energieschaden, halb bei Erfolg',
    'hb.battle-ready': 'Kampfbereit',
    'hb.battle-ready.text': 'Kriegswaffen, und dein IN-Modifikator statt ST oder GE für Angriffs- und Schadenswürfe mit magischen Waffen. Wirkt von selbst',
    'hb.steel-defender': 'Stählerner Verteidiger',
    'hb.steel-defender.text': 'Rufe deinen stählernen Verteidiger an deine Seite (ein neuer, nachdem er zerstört wurde: einmal pro langer Rast kostenlos, sonst ein Zauberplatz). Im Kampf handelt er direkt nach dir',
    'hb.defender-repair': 'Reparatur',
    'hb.defender-repair.text': 'Der Verteidiger repariert sich oder ein Konstrukt oder Objekt neben sich: 2W8 + Übungsbonus Trefferpunkte (3 pro langer Rast)',
    'hb.defender-deflect': 'Angriff ablenken',
    'hb.defender-deflect.text': 'Reaktion: eine Kreatur, die jemand anderen in 1,5 m um den Verteidiger angreift, hat Nachteil. Wirkt von selbst',
    'hb.extra-attack-battle-smith': 'Zusätzlicher Angriff',
    'hb.extra-attack-battle-smith.text': 'Die Aktion Angriff gibt dir zwei Waffenangriffe: nach dem ersten bleiben deine Waffen für den zweiten nutzbar',
    'hb.arcane-jolt': 'Arkaner Stoß',
    'hb.arcane-jolt.text': 'Halte einen Stoß bereit: der nächste Treffer deiner magischen Waffe oder deines Verteidigers vor deinem nächsten Zug verursacht 2W6 Energieschaden mehr (IN-Modifikator Mal pro langer Rast). Erneut benutzen zum Abbrechen',
    'infusion.enhanced-arcane-focus': 'Verbesserter arkaner Fokus',
    'infusion.enhanced-defense': 'Verbesserte Verteidigung',
    'infusion.enhanced-weapon': 'Verbesserte Waffe',
    'infusion.homunculus-servant': 'Homunkulus-Diener',
    'infusion.mind-sharpener': 'Geistesschärfer',
    'infusion.repeating-shot': 'Wiederholungsschuss',
    'infusion.returning-weapon': 'Zurückkehrende Waffe',
    'infusion.boots-of-the-winding-path': 'Stiefel des gewundenen Pfades',
    'infusion.radiant-weapon': 'Strahlende Waffe',
    'infusion.repulsion-shield': 'Abstoßungsschild',
    'infusion.resistant-armor': 'Widerstandsrüstung',
    'infusion.spell-refueling-ring': 'Zauberauffüllender Ring',
    'infusion.helm-of-awareness': 'Helm der Wachsamkeit',
    'infusion.enhanced-arcane-focus.text': 'Eine Rute, ein Stab oder ein Zauberstab: +1 auf Zauberangriffswürfe (+2 ab Magieschmied-Stufe 10)',
    'infusion.enhanced-defense.text': 'Rüstung oder ein Schild: +1 RK (+2 ab Magieschmied-Stufe 10)',
    'infusion.enhanced-weapon.text': 'Eine einfache oder Kriegswaffe: +1 auf Angriffs- und Schadenswürfe (+2 ab Magieschmied-Stufe 10)',
    'infusion.homunculus-servant.text': 'Ein winziges Konstrukt, das dir gehorcht und direkt nach dir handelt; sein Kraftschlag nutzt deinen Zauberangriff',
    'infusion.mind-sharpener.text': 'Rüstung: misslingt dem Träger ein KO-Rettungswurf zur Konzentration, gelingt er stattdessen (4 Ladungen pro langer Rast)',
    'infusion.repeating-shot.text': 'Eine Waffe mit Munition: +1 auf Angriffs- und Schadenswürfe; sie erzeugt ihre eigene Munition und ignoriert Laden',
    'infusion.returning-weapon.text': 'Eine Wurfwaffe: +1 auf Angriffs- und Schadenswürfe; nach einem Wurf fliegt sie in die Hand zurück',
    'infusion.boots-of-the-winding-path.text': 'Stiefel: eine Bonusaktion teleportiert den Träger bis zu 4,5 m zurück auf ein Feld, auf dem er in diesem Zug stand (erzählt)',
    'infusion.radiant-weapon.text': 'Eine Waffe: +1 auf Angriffs- und Schadenswürfe; sie leuchtet, und ihr Träger kann einen Angreifer als Reaktion blenden (erzählt)',
    'infusion.repulsion-shield.text': 'Ein Schild: +1 RK; sein Träger kann einen Nahkampfangreifer als Reaktion 4,5 m wegstoßen (erzählt)',
    'infusion.resistant-armor.text': 'Rüstung: Resistenz gegen die gewählte Schadensart',
    'infusion.spell-refueling-ring.text': 'Ein Ring: einmal am Tag erhält sein Träger einen Zauberplatz bis Grad 3 zurück (der SL stellt ihn wieder her)',
    'infusion.helm-of-awareness.text': 'Ein Helm: Vorteil auf Initiativewürfe; der Träger kann nicht überrascht werden',
    'art.infuseOn': '{_inf}: {item}',
    'art.infuseOnType': '{_inf}: {item} ({type})',
    'tinker.light': 'Licht',
    'tinker.sound': 'Eine aufgezeichnete Nachricht oder ein Geräusch',
    'tinker.odor': 'Ein Geruch',
    'tinker.picture': 'Ein Bild oder ein paar Worte',
    'elixir.healing': 'Heilung',
    'elixir.swiftness': 'Schnelligkeit',
    'elixir.resilience': 'Widerstandskraft',
    'elixir.boldness': 'Kühnheit',
    'elixir.flight': 'Flug',
    'elixir.transformation': 'Verwandlung',
    'model.guardian': 'Wächter',
    'model.infiltrator': 'Infiltrator',
    'model.guardian.text': 'Donnerhandschuhe (Nahkampf, 1W8 Schallschaden mit IN, die getroffene Kreatur sollte dich angreifen) und Schutzfeld (temporäre Trefferpunkte als Bonusaktion)',
    'model.infiltrator.text': 'Blitzwerfer (Fernkampf 27/90 m, 1W6 Blitzschaden mit IN, einmal pro Zug +1W6), +1,5 m Bewegungsrate, Vorteil auf Heimlichkeit',
    'cannon.flamethrower': 'Flammenwerfer',
    'cannon.force-ballista': 'Kraftballiste',
    'cannon.protector': 'Beschützer',
    'cond.elixir-resilience': 'widerstandsfähig',
    'sh.cond.elixir-resilience': '+1 RK (ein Experimentelles Elixier).',
    'cond.elixir-flight': 'fliegend (Elixier)',
    'sh.cond.elixir-flight': 'Kann 3 m pro Zug fliegen (ein Experimentelles Elixier; der SL bewegt die Spielfigur durch die Luft).',
    'cond.elixir-transformation': 'verwandelt',
    'sh.cond.elixir-transformation': 'Körper verändert wie durch Selbstverkleidung (ein Experimentelles Elixier).',
    'cond.flash-of-genius': 'Geistesblitz',
    'sh.cond.flash-of-genius': 'Der IN-Modifikator eines Magieschmieds kommt auf den nächsten Attributs- oder Rettungswurf.',
    'cond.jolting': 'Stoß bereit',
    'sh.cond.jolting': 'Der nächste Treffer mit einer magischen Waffe (deiner oder deines Verteidigers) verursacht 2W6 Energieschaden mehr.',
    'why.thunder-gauntlets': 'Donnerhandschuhe',
    'why.dampening-field': 'Dämpfungsfeld',
    'why.deflect-attack': 'Angriff ablenken',
    'why.helm-of-awareness': 'Helm der Wachsamkeit',
    'extra.battle-ready': 'Kampfbereit',
    'extra.lightning-launcher': 'Blitzwerfer',
    'extra.arcane-jolt': 'Arkaner Stoß',
    'extra.arcane-firearm': 'Arkane Feuerwaffe',
    'log.art.tinker': '{name} tüftelt an einem kleinen Gegenstand: {_pick}',
    'log.art.infused': '{name} infundiert {item}: {_inf}',
    'log.art.infusionEnds': 'Die Infusion auf {item} vergeht',
    'log.art.replicated': '{name} stellt {item} her ({_inf})',
    'log.art.homunculus': '{name} baut einen Homunkulus-Diener',
    'log.art.tool': '{name} stellt mit Tüftlerwerkzeug {item} her',
    'log.art.flashReady': '{name} gibt {target} einen Geistesblitz (+{n} auf den nächsten Attributs- oder Rettungswurf)',
    'log.art.flash': 'Der Geistesblitz von {name} macht den Rettungswurf von {target} zum Erfolg (+{n})',
    'log.art.stored': '{name} speichert {_sp} in einem Gegenstand ({n} Mal pro langer Rast)',
    'log.art.elixir': '{name} braut ein experimentelles Elixier: {_elixir}',
    'log.art.elixirsFade': 'Die Magie der alten Elixiere von {name} vergeht',
    'log.art.armorOn': 'Die Rüstung von {name} summt vor arkaner Kraft ({_model})',
    'log.art.field': '{name} baut ein Schutzfeld auf: {n} temporäre Trefferpunkte',
    'log.art.cannon': '{name} baut eine unheimliche Kanone ({_cannon})',
    'log.art.cannonSlot': '{name} gibt einen Zauberplatz von Grad {slot} für die Kanone aus',
    'log.art.protector': 'Die unheimliche Kanone schützt {names}: {n} temporäre Trefferpunkte',
    'log.art.detonate': 'Die unheimliche Kanone explodiert',
    'log.art.defender': 'Der stählerne Verteidiger von {name} nimmt seinen Platz ein ({hp} TP)',
    'log.art.defenderSlot': '{name} gibt einen Zauberplatz von Grad {slot} aus, um den stählernen Verteidiger neu zu bauen',
    'log.art.repair': '{name} repariert {target}',
    'log.art.deflect': '{name} lenkt den Angriff auf {target} ab',
    'log.art.joltOn': '{name} hält einen arkanen Stoß bereit',
    'log.art.joltOff': '{name} bricht den Stoß ab',
    'log.art.mindSharpener': 'Der Geistesschärfer von {name} hält die Konzentration aufrecht',
    'log.art.savant': 'Alchemistischer Gelehrter: +{n} Heilung für {target}',
    'err.art.fight': 'Nicht im Kampf: das dauert länger',
    'err.art.pickInfusion': 'Wähle eine Infusion (und den Gegenstand dafür)',
    'err.art.unknownInfusion': 'Diese Infusion kennst du nicht',
    'err.art.infusionLevel': 'Diese Infusion braucht Magieschmied-Stufe {n}',
    'err.art.noItemFor': '{item} kann diese Infusion nicht aufnehmen',
    'err.art.pickElixir': 'Wähle ein Elixier',
    'err.art.pickTool': 'Wähle das Handwerkszeug, das du herstellst',
    'err.art.pickSpell': 'Wähle einen Zauber von Grad 1 oder 2, den du hast, mit einer Aktion als Zeitaufwand',
    'err.art.noArmor': 'Dafür musst du eine Rüstung tragen',
    'err.art.noCannon': 'Du hast keine unheimliche Kanone auf der Karte',
    'err.art.cannonFar': 'Deine Kanone ist {d} ft entfernt: sie muss höchstens 60 ft entfernt sein',
    'err.art.cannonRange': 'Das Ziel ist {d} ft von der Kanone entfernt (höchstens {ft} ft)',
    'err.art.noRoom': 'Kein freies Feld neben dir',
    'err.art.notConstruct': '{name} ist weder Konstrukt noch Objekt',
    'err.art.noSlotFor': 'Dafür ist kein Zauberplatz mehr übrig',
    'hb.infusions-14': 'Weitere Infusionen',
    'hb.infusions-14.text': 'Zwei weitere bekannte Infusionen (insgesamt 10); fünf Gegenstände gleichzeitig infundiert',
    'hb.infusions-18': 'Weitere Infusionen',
    'hb.infusions-18.text': 'Zwei weitere bekannte Infusionen (insgesamt 12); sechs Gegenstände gleichzeitig infundiert',
    'hb.magic-item-savant': 'Gelehrter magischer Gegenstände',
    'hb.magic-item-savant.text': 'Du kannst dich auf bis zu fünf magische Gegenstände gleichzeitig einstimmen und ignorierst alle Klassen-, Volks-, Zauber- und Stufenanforderungen beim Einstimmen auf und Benutzen von magischen Gegenständen',
    'hb.magic-item-master': 'Großmeister magischer Gegenstände',
    'hb.magic-item-master.text': 'Du kannst dich auf bis zu sechs magische Gegenstände gleichzeitig einstimmen',
    'hb.soul-of-artifice': 'Seele der Kunstfertigkeit',
    'hb.soul-of-artifice.text': '+1 auf alle deine Rettungswürfe für jeden magischen Gegenstand, auf den du eingestimmt bist. Fällst du auf 0 Trefferpunkte, ohne sofort zu sterben, beendet deine Reaktion eine deiner Infusionen und du fällst stattdessen auf 1 Trefferpunkt (von selbst)',
    'hb.chemical-mastery': 'Chemische Meisterschaft',
    'hb.chemical-mastery.text': 'Du bist resistent gegen Säure- und Giftschaden und kannst nicht vergiftet werden. Du wirkst Vollständige Genesung und Heilung je einmal pro langer Rast ohne Zauberplatz',
    'hb.perfected-armor-guardian': 'Vollendete Rüstung (Wächter)',
    'hb.perfected-armor-guardian.text': 'Reaktion, wenn eine höchstens riesige Kreatur ihren Zug im Umkreis von 9 m beendet: Sie macht einen ST-Rettungswurf, oder du ziehst sie bis zu 7,5 m zu dir heran; endet sie neben dir, triffst du sie mit deinen Donnerhandschuhen. Übungsbonus-mal pro langer Rast (Spieler am Tisch werden gefragt)',
    'hb.perfected-armor-infiltrator': 'Vollendete Rüstung (Infiltrator)',
    'hb.perfected-armor-infiltrator.text': 'Eine von deinem Blitzwerfer getroffene Kreatur leuchtet bis zum Beginn deines nächsten Zuges: Angriffe gegen sie haben Vorteil, und der nächste Angriff, der sie trifft, macht zusätzlich 1W6 Blitzschaden',
    'hb.fortified-position': 'Befestigte Stellung',
    'hb.fortified-position.text': 'Unheimliche Kanone erschafft mit einer Aktion (einem Platz) zwei Kanonen; eine Bonusaktion feuert beide. Du und deine Verbündeten im Umkreis von 3 m einer Kanone habt halbe Deckung: +2 RK und GE-Rettungswürfe',
    'hb.improved-defender': 'Verbesserter Verteidiger',
    'hb.improved-defender.text': 'Arkaner Schlag macht oder heilt 4W6; dein Stahlverteidiger erhält +2 RK, und sein Angriff ablenken fügt dem Angreifer 1W4 + deinen IN-Modifikator Energieschaden zu',
    'log.art.soul': '{name} beendet eine Infusion ({item}) und bleibt mit 1 TP stehen (Seele der Kunstfertigkeit)',
    'log.art.pull': 'Vollendete Rüstung: {name} zieht {target} {ft} ft heran',
    'log.art.pullSave': 'Vollendete Rüstung: {target} würfelt {sv} gegen SG {dc}: {_res}',
    'log.art.deflectHurt': 'Angriff ablenken: {target} erleidet {n} Energieschaden',
    'err.art.noTrigger': 'Das reagiert auf eine Kreatur, die ihren Zug in deiner Nähe beendet',
    'why.glowing': 'leuchtend',
    'extra.glowing': 'leuchtend',
  },
};

// Replicate Magic Item: its menu labels come from the catalog's names
for (const i of INFUSIONS.filter(x => x.item)) {
  artificer.en[`infusion.${i.id}`] = `Replicate: ${ITEMS[i.item!].name}`;
  artificer.de[`infusion.${i.id}`] = `Nachbilden: ${ITEMS[i.item!].de}`;
  artificer.en[`infusion.${i.id}.text`] = `Make a ${ITEMS[i.item!].name} (the magic item, with its own rules). It is gone when the infusion ends`;
  artificer.de[`infusion.${i.id}.text`] = `Stelle ${ITEMS[i.item!].de} her (der magische Gegenstand mit seinen eigenen Regeln). Er verschwindet, wenn die Infusion endet`;
}
