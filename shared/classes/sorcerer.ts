// Sorcerer (PHB p. 99). Behaviour: server/rules/classes/sorcerer.ts. Checklist: docs/classes.md.
// Metamagic is a cast option: the bar shows `metaOptions(c, spell, slot)` next to the upcast popover and
// sends the picks as `meta: string[]` with the `use` action (see docs/classes.md, Sorcerer).
import type { SpellDef } from '../spells/def.ts';
import type { Character } from '../types.ts';
import { msg } from '../i18n/msg.ts';
import { at, feat, featPicks, mod, classLevel, hasSubclass, levelIn, sheetSlots } from './common.ts';
import type { ClassDef, PickOption } from './types.ts';

const DRAGONS = ['black', 'blue', 'brass', 'bronze', 'copper', 'gold', 'green', 'red', 'silver', 'white'];

/** The damage type of each dragon ancestor (Elemental Affinity). */
export const DRAGON_TYPE: Record<string, string> = { black: 'acid', blue: 'lightning', brass: 'fire', bronze: 'lightning', copper: 'acid', gold: 'fire', green: 'poison', red: 'fire', silver: 'cold', white: 'cold' };

/** The damage type of a Draconic sorcerer's ancestor ('' without a pick). */
export const ancestryType = (c: Character) => DRAGON_TYPE[String([c.sheet.choices?.['dragon-ancestor']].flat()[0])] || '';

/** The Metamagic options a character knows: a sorcerer's two at 3, a third at 10 and a fourth at 17 (metamagic-10 /
 *  -17), plus the feat Metamagic Adept's two (any class), no repeats. */
export function metaKnown(c: Character): string[] {
  const ch = c.sheet.choices || {}, L = levelIn(c.sheet, 'sorcerer');
  const own = L >= 3 ? [ch.metamagic, L >= 10 ? ch['metamagic-10'] : undefined, L >= 17 ? ch['metamagic-17'] : undefined].flat() : [];
  return [...new Set([...own, ...featPicks(c.sheet, 'metamagic-adept', 'metamagic')].filter((x): x is string => !!x))];
}
/** Metamagic Adept's 2 sorcery points (on top of a sorcerer's own). shortcut: one shared pool, so a sorcerer
 *  may also spend them on Font of Magic (TCE: Metamagic only) */
const adeptPoints = (c: Character) => (featPicks(c.sheet, 'metamagic-adept', 'metamagic').length ? 2 : 0);

/** The eight PHB Metamagic options; label `meta.<id>`, description `meta.<id>.text`. */
export const METAMAGIC = ['careful', 'distant', 'empowered', 'extended', 'heightened', 'quickened', 'subtle', 'twinned'];

/** Sorcery points for a spell slot of level 1-5 (Flexible Casting). */
export const SLOT_COST = [0, 2, 3, 5, 6, 7];

/** Sorcery points a Metamagic option costs on a spell of this level (Twinned: the level, cantrips 1). */
export const metaCost = (id: string, spellLvl: number) => (id === 'twinned' ? Math.max(1, spellLvl) : id === 'quickened' ? 2 : id === 'heightened' ? 3 : 1);

/** Does the option fit the spell (cast with that slot)? Twinned: one creature only at that level, not self. */
export function metaFits(id: string, sp: SpellDef, slot = sp.lvl, level = 1): boolean {
  switch (id) {
    case 'careful':
    case 'heightened':
      return !!sp.save;
    case 'distant':
      return (sp.range || 0) >= 5;
    case 'empowered':
      return !!sp.dmg && !!sp.type && sp.kind !== 'heal' && !sp.pool;
    case 'extended':
      return sp.rounds >= 10;
    case 'quickened':
      return sp.time === 'action';
    case 'subtle':
      return true;
    case 'twinned': {
      if (!['atk', 'save', 'heal', 'buff'].includes(sp.kind) || !sp.range || sp.again || sp.noFirst || sp.aura || sp.special) return false;
      const steps = sp.lvl ? Math.max(0, slot - sp.lvl) : 0;
      const n = sp.beams ? (level >= 5 ? 2 : 1) : (sp.count || 1) + steps * (sp.up?.count || 0);
      return n === 1;
    }
  }
  return false;
}

/** The most sorcery points: a sorcerer's level from 2, plus Metamagic Adept's 2. */
export const pointsMax = (c: Character) => (levelIn(c.sheet, 'sorcerer') >= 2 ? levelIn(c.sheet, 'sorcerer') : 0) + adeptPoints(c);
/** Sorcery points left (Font of Magic uses). */
export const pointsLeft = (c: Character) => pointsMax(c) - (c.resources?.['font-of-magic'] || 0);

/** The Metamagic options the bar offers for this spell: the character's picks that fit it, with the cost and
 *  whether the points are there. Empty without Metamagic. One option per spell; Empowered may be added. */
export function metaOptions(c: Character, sp: SpellDef, slot = sp.lvl): { id: string; cost: number; ok: boolean }[] {
  const sh = c.sheet;
  const known = metaKnown(c);
  if (!known.length) return [];
  const left = pointsLeft(c);
  return METAMAGIC.filter(id => known.includes(id) && metaFits(id, sp, slot, classLevel(sh, 'sorcerer'))).map(id => ({ id, cost: metaCost(id, sp.lvl), ok: metaCost(id, sp.lvl) <= left }));
}

const slotsOf = (c: Character) => sheetSlots(c.sheet).map((max, i) => ({ lvl: i + 1, max, used: c.resources?.[`slot${i + 1}`] || 0 }));

/** Font of Magic's menu (feature `picks`, sent as `item`): the slot levels it can make, cost as the hint. */
export const slotPicks = (c: Character): PickOption[] =>
  slotsOf(c).filter(s => s.max && s.lvl <= 5).map(s => ({ id: String(s.lvl), name: `Level ${s.lvl} slot`, nameMsg: msg('pick.slot', { slot: s.lvl }), hint: msg('pick.slotCost', { n: SLOT_COST[s.lvl] }) }));

/** Flexible Casting's menu: the slot levels with a slot left, the points gained as the hint. */
export const pointPicks = (c: Character): PickOption[] =>
  slotsOf(c).filter(s => s.max - s.used > 0).map(s => ({ id: String(s.lvl), name: `Level ${s.lvl} slot`, nameMsg: msg('pick.slot', { slot: s.lvl }), hint: msg('pick.slotGain', { n: s.lvl }) }));

/** Draconic Presence (Draconic 18): the aura charms or frightens (label `presence.<id>`). */
export const PRESENCE = ['charm', 'fear'];
/** Draconic Resilience: 13 + DEX without armour (guessed from the inventory, no armour tracking yet). */
const ARMOR = /\b(leather|studded|hide armou?r|chain|scale mail|breastplate|half plate|ring mail|splint|plate armou?r|shield)\b/i;
/** Does the sheet wear armour (worn on the paper doll, else guessed from the inventory; Dragon Wings)? */
export const wearsArmor = (c: Character) => !!c.sheet.equip?.body || ARMOR.test(c.sheet.inventory.join('\n'));

export const sorcerer: ClassDef = {
  id: 'sorcerer',
  name: 'Sorcerer',
  hitDie: 6,
  primary: ['cha'],
  saves: ['con', 'cha'],
  armor: [],
  weapons: ['dagger', 'dart', 'sling', 'quarterstaff', 'light-crossbow'],
  tools: [],
  skills: { count: 2, from: ['arcana', 'deception', 'insight', 'intimidation', 'persuasion', 'religion'] },
  equipment: [['Light crossbow, 20 bolts', 'A simple weapon'], ['Component pouch', 'Arcane focus'], ["Dungeoneer's pack", "Explorer's pack"], ['Two daggers']],
  spellcasting: {
    ability: 'cha',
    kind: 'full',
    list: 'sorcerer',
    cantrips: at({ 1: 4, 4: 5, 10: 6 }),
    known: at({ 1: 2, 2: 3, 3: 4, 4: 5, 5: 6, 6: 7, 7: 8, 8: 9, 9: 10, 10: 11, 11: 12, 13: 13, 15: 14, 17: 15 }),
  },
  ac: (c, ac) => {
    let v = ac;
    if (hasSubclass(c.sheet, 'draconic') && !ARMOR.test(c.sheet.inventory.join('\n'))) v = Math.max(v, 13 + mod(c.sheet.abilities.dex));
    return v + (c.conditions.includes('spectral-shield') ? 2 : 0); // Wild Magic Surge 51-52
  },
  // Distant Spell: the server sets 'distant' on the caster for the length of the cast
  spellRange: (c, _key, ft) => (c.conditions.includes('distant') && ft >= 5 ? (ft === 5 ? 30 : ft * 2) : ft),
  subclassLevel: 1,
  features: [
    feat('font-of-magic', 'Font of Magic', 2, { cost: 'bonus', max: (L, c) => (L < 2 ? 0 : pointsMax(c)), rest: 'long', picks: slotPicks, text: () => msg('hb.font-of-magic.text') }),
    feat('flexible-casting', 'Flexible Casting', 2, { cost: 'free', picks: pointPicks, text: () => msg('hb.flexible-casting.text') }),
    feat('metamagic', 'Metamagic', 3, { choices: { count: 2, options: METAMAGIC, key: 'meta' }, text: () => msg('hb.metamagic.text') }),
    // Choice.count is fixed, so the third option (level 10; the fourth at 17) is its own pick with the same key:
    // options already known aren't offered and the server refuses them (create.ts pickedBefore).
    feat('metamagic-10', 'Metamagic (third option)', 10, { choices: { count: 1, options: METAMAGIC, key: 'meta' }, text: () => msg('hb.metamagic-10.text') }),
    feat('metamagic-17', 'Metamagic (fourth option)', 17, { choices: { count: 1, options: METAMAGIC, key: 'meta' }, text: () => msg('hb.metamagic-17.text') }),
    feat('sorcerous-restoration', 'Sorcerous Restoration', 20, { text: () => msg('hb.sorcerous-restoration.text') }),
  ],
  subclasses: [
    {
      id: 'draconic', name: 'Draconic Bloodline', hpPerLevel: 1,
      features: [
        feat('dragon-ancestor', 'Dragon Ancestor', 1, { choices: { count: 1, options: DRAGONS, key: 'dragon' }, text: () => msg('hb.dragon-ancestor.text') }),
        feat('draconic-resilience', 'Draconic Resilience', 1, { text: () => msg('hb.draconic-resilience.text') }),
        feat('elemental-affinity', 'Elemental Affinity', 6, { cost: 'free', text: () => msg('hb.elemental-affinity.text') }),
        feat('dragon-wings', 'Dragon Wings', 14, { cost: 'bonus', text: () => msg('hb.dragon-wings.text') }),
        feat('draconic-presence', 'Draconic Presence', 18, { cost: 'action', picks: () => PRESENCE.map(id => ({ id, name: id, nameMsg: msg(`presence.${id}`) })), text: () => msg('hb.draconic-presence.text') }),
      ],
    },
    {
      id: 'wild-magic', name: 'Wild Magic',
      features: [
        feat('wild-magic-surge', 'Wild Magic Surge', 1, { text: () => msg('hb.wild-magic-surge.text') }),
        feat('tides-of-chaos', 'Tides of Chaos', 1, { cost: 'free', max: () => 1, rest: 'long', text: () => msg('hb.tides-of-chaos.text') }),
        feat('bend-luck', 'Bend Luck', 6, { cost: 'reaction', target: 'token', rangeFt: 60, text: () => msg('hb.bend-luck.text') }),
        feat('controlled-chaos', 'Controlled Chaos', 14, { text: () => msg('hb.controlled-chaos.text') }),
        feat('spell-bombardment', 'Spell Bombardment', 18, { text: () => msg('hb.spell-bombardment.text') }),
      ],
    },
  ],
  en: {
    'cls.sorcerer': 'Sorcerer',
    'sub.draconic': 'Draconic Bloodline',
    'sub.wild-magic': 'Wild Magic',
    'hb.font-of-magic': 'Font of Magic',
    'hb.font-of-magic.text': 'Sorcery points (your level, back on a long rest). Bonus action: make a spell slot (1st 2, 2nd 3, 3rd 5, 4th 6, 5th 7 points); it fades on a long rest',
    'hb.flexible-casting': 'Flexible Casting',
    'hb.flexible-casting.text': 'Spend a spell slot to gain sorcery points equal to its level (up to your maximum)',
    'hb.metamagic': 'Metamagic',
    'hb.metamagic.text': 'Bend a spell as you cast it with sorcery points: one option per spell (Empowered may join another)',
    'hb.dragon-ancestor': 'Dragon Ancestor',
    'hb.dragon-ancestor.text': 'Pick a dragon ancestor (its damage type matters later). You speak, read and write Draconic; double proficiency on CHA checks with dragons',
    'hb.draconic-resilience': 'Draconic Resilience',
    'hb.draconic-resilience.text': '+1 max HP per sorcerer level; without armour your AC is 13 + DEX',
    'hb.wild-magic-surge': 'Wild Magic Surge',
    'hb.wild-magic-surge.text': 'After you cast a spell of 1st level or higher, roll a d20: on a 1 the Wild Magic table strikes',
    'hb.tides-of-chaos': 'Tides of Chaos',
    'hb.tides-of-chaos.text': 'Advantage on your next attack, check or save. Comes back after your next 1st+ level spell, which surges for sure',
    'hb.metamagic-10': 'Metamagic: third option',
    'hb.metamagic-10.text': 'Learn one more Metamagic option',
    'hb.elemental-affinity': 'Elemental Affinity',
    'hb.elemental-affinity.text': 'Spells of your ancestor\'s damage type add your CHA modifier to their damage (by itself). Right after casting one: 1 sorcery point for resistance to that type for an hour',
    'hb.bend-luck': 'Bend Luck',
    'hb.bend-luck.text': 'Reaction, 2 sorcery points: a creature\'s next attack roll, check or save gets +1d4 (ally) or -1d4 (foe) this turn',
    'hb.metamagic-17': 'Metamagic: fourth option',
    'hb.metamagic-17.text': 'Learn one more Metamagic option',
    'hb.sorcerous-restoration': 'Sorcerous Restoration',
    'hb.sorcerous-restoration.text': 'When you finish a short rest, you regain 4 spent sorcery points (by itself)',
    'hb.dragon-wings': 'Dragon Wings',
    'hb.dragon-wings.text': 'Bonus action: dragon wings grow from your back and you fly at your walking speed until you dismiss them (use it again). Not while you wear armour',
    'hb.draconic-presence': 'Draconic Presence',
    'hb.draconic-presence.text': '5 sorcery points: for a minute (concentration) hostile creatures that start their turn within 60 ft of you make a WIS save or are charmed (awe) or frightened (fear) by you until the aura ends. One that saves is immune to it for a day',
    'hb.controlled-chaos': 'Controlled Chaos',
    'hb.controlled-chaos.text': 'A wild magic surge rolls on the table twice; the engine keeps the roll that doesn\'t hurt you (the first when both are fine)',
    'hb.spell-bombardment': 'Spell Bombardment',
    'hb.spell-bombardment.text': 'Once a turn, when a damage die of your spell rolls its highest number, roll that die once more and add it (by itself)',
    'presence.charm': 'Awe (charmed)',
    'presence.fear': 'Fear (frightened)',
    'cond.dragon-wings': 'dragon wings',
    'sh.cond.dragon-wings': 'Flies at its walking speed on dragon wings (Dragon Wings)',
    'sp.draconic presence': 'Draconic Presence',
    'err.wingsArmor': 'Dragon Wings can\'t grow while you wear armour',
    'err.presencePoints': 'Draconic Presence needs 5 sorcery points, you have {left}',
    'log.wingsOn': 'spreads dragon wings and takes to the air',
    'log.wingsOff': 'folds the dragon wings away',
    'log.presence': 'radiates a draconic aura for a minute: {_kind} (5 sorcery points)',
    'log.presenceSave': 'Draconic Presence: {target} rolls {sv} against DC {dc}: {_res}',
    'log.chaos': 'Controlled Chaos: {a} or {b}, keeps {n}',
    'log.bombard': 'Spell Bombardment: one more d{sides}',
    'log.restoration': 'Sorcerous Restoration: regains {n} sorcery points',
    'cond.affinity-resist': 'elemental resistance',
    'sh.cond.affinity-resist': 'Resistance to your dragon ancestor\'s damage type for an hour (Elemental Affinity)',
    'err.affinityNone': 'Cast a damaging spell of your ancestor\'s type first (this turn)',
    'err.affinityPoints': 'Elemental Affinity needs 1 sorcery point',
    'err.bendPoints': 'Bend Luck needs 2 sorcery points, you have {left}',
    'err.bendSelf': 'Bend Luck works on other creatures',
    'log.affinity': 'resists {type} damage for an hour (Elemental Affinity, 1 sorcery point)',
    'log.bendReady': 'bends the luck of {target} (2 sorcery points)',
    'log.bend': 'Bend Luck: {target} {n}',
    'meta.careful': 'Careful Spell',
    'meta.careful.text': 'Up to CHA mod (min 1) friendly creatures automatically succeed on the save (1 point)',
    'meta.distant': 'Distant Spell',
    'meta.distant.text': 'Double the range; touch spells reach 30 ft (1 point)',
    'meta.empowered': 'Empowered Spell',
    'meta.empowered.text': 'Reroll up to CHA mod (min 1) low damage dice (1 point; can join another option)',
    'meta.extended': 'Extended Spell',
    'meta.extended.text': 'Double a duration of 1 minute or more (1 point)',
    'meta.heightened': 'Heightened Spell',
    'meta.heightened.text': 'One target has disadvantage on its first save against the spell (3 points)',
    'meta.quickened': 'Quickened Spell',
    'meta.quickened.text': 'Cast a 1-action spell as a bonus action (2 points)',
    'meta.subtle': 'Subtle Spell',
    'meta.subtle.text': 'Cast without words or gestures: nobody sees you cast (1 point)',
    'meta.twinned': 'Twinned Spell',
    'meta.twinned.text': 'A single-target spell hits a second creature (points = spell level, cantrip 1)',
    'dragon.black': 'Black (acid)',
    'dragon.blue': 'Blue (lightning)',
    'dragon.brass': 'Brass (fire)',
    'dragon.bronze': 'Bronze (lightning)',
    'dragon.copper': 'Copper (acid)',
    'dragon.gold': 'Gold (fire)',
    'dragon.green': 'Green (poison)',
    'dragon.red': 'Red (fire)',
    'dragon.silver': 'Silver (cold)',
    'dragon.white': 'White (cold)',
    'pick.slot': 'Level {slot} slot',
    'pick.slotCost': '{n} sorcery points',
    'pick.slotGain': '+{n} sorcery points',
    'cond.tides': 'tides of chaos',
    'cond.surging': 'surging',
    'cond.surge-regen': 'regenerating',
    'cond.third-eye': 'third eye',
    'cond.surge-quick': 'quick casting',
    'cond.spectral-shield': 'spectral shield',
    'cond.surge-resist': 'resists all damage',
    'cond.pierce-vulnerable': 'vulnerable to piercing',
    'cond.potted-plant': 'potted plant',
    'cond.surge-dis': 'next spell: disadvantage on saves',
    'cond.surge-max': 'next spell: maximum damage',
    'cond.surge-action': 'one more action',
    'sh.cond.tides': 'Advantage on your next attack, ability check or saving throw (Tides of Chaos)',
    'sh.cond.surging': 'Wild magic: roll on the surge table at the start of each turn for a minute',
    'sh.cond.surge-regen': 'Regain 5 HP at the start of each of your turns for a minute',
    'sh.cond.third-eye': 'Advantage on Wisdom (Perception) checks for a minute',
    'sh.cond.surge-quick': 'Spells that take an action take a bonus action for a minute',
    'sh.cond.spectral-shield': '+2 AC and immune to magic missile for a minute',
    'sh.cond.surge-resist': 'Half damage from everything for a minute',
    'sh.cond.pierce-vulnerable': 'Double damage from piercing for a minute',
    'sh.cond.potted-plant': 'A potted plant until your next turn: incapacitated, double damage',
    'sh.cond.surge-dis': 'Saves against your next spell with a save have disadvantage',
    'sh.cond.surge-max': 'Your next damaging spell does maximum damage',
    'sh.cond.surge-action': 'You may take one more action this turn',
    'err.metaUnknown': 'You don\'t know the Metamagic "{id}"',
    'err.metaOne': 'Only one Metamagic option per spell (Empowered may join another)',
    'err.metaFit': '{_meta} doesn\'t work on this spell',
    'err.metaPoints': '{_meta} needs {n} sorcery points, you have {left}',
    'err.twinTwo': 'Twinned Spell needs two different creatures',
    'err.sorcSlotLevel': 'Pick a slot level from 1 to 5',
    'err.sorcNoSlot': 'No spell slot of level {slot} left',
    'err.sorcFull': 'Your sorcery points are full',
    'err.sorcPoints': 'A level {slot} slot costs {n} sorcery points, you have {left}',
    'err.sorcNoSlotKind': 'You have no spell slots of level {slot}',
    'log.metamagic': 'uses {_meta} ({n} sorcery points)',
    'log.toPoints': 'turns a level {slot} spell slot into {n} sorcery points',
    'log.toSlot': 'turns {n} sorcery points into a level {slot} spell slot',
    'log.tides': 'calls on the Tides of Chaos (advantage on the next roll)',
    'log.tidesBack': 'Tides of Chaos: the magic surges and the tide returns',
    'log.surgeCalm': 'Wild Magic: {n}, nothing happens',
    'log.surge': 'WILD MAGIC SURGE ({n}): {_text}',
    'log.surgeSlot': 'gets back a level {slot} spell slot',
    'log.surgePoints': 'regains all sorcery points',
    'log.surgeTeleport': 'vanishes and reappears elsewhere',
    'why.tides': 'Tides of Chaos',
    'why.heightened': 'Heightened Spell',
    'why.wild magic': 'wild magic',
    'why.third eye': 'third eye',
    'surge.1': 'For a minute, roll on this table at the start of each of your turns',
    'surge.2': 'For a minute you see invisible creatures in your line of sight',
    'surge.3': 'A modron appears next to you and leaves after a minute',
    'surge.4': 'A fireball (3rd level) bursts centred on you',
    'surge.5': 'Magic missile (5th level, 7 darts) flies at the nearest foe',
    'surge.6': 'Your height changes by a d10 in inches (odd: shrink, even: grow)',
    'surge.7': 'You cast confusion centred on yourself',
    'surge.8': 'For a minute you regain 5 HP at the start of each of your turns',
    'surge.9': 'You grow a long beard of feathers until you sneeze',
    'surge.10': 'Grease spreads around you: DEX save or fall prone',
    'surge.11': 'Saves against your next spell with a save in the next minute have disadvantage',
    'surge.12': 'Your skin turns bright blue',
    'surge.13': 'A third eye opens on your forehead: advantage on Perception for a minute',
    'surge.14': 'For a minute your 1-action spells take only a bonus action',
    'surge.15': 'You teleport up to 60 ft',
    'surge.16': 'You slip to the Astral Plane until the end of your next turn',
    'surge.17': 'Your next damaging spell in the next minute does maximum damage',
    'surge.18': 'You age or grow younger by a d10 in years',
    'surge.19': '1d6 flumphs appear around you, frightened of you',
    'surge.20': 'You regain 2d10 hit points',
    'surge.21': 'You become a potted plant until your next turn: helpless, double damage',
    'surge.22': 'For a minute you can teleport 20 ft as a bonus action each turn',
    'surge.23': 'You cast levitate on yourself',
    'surge.24': 'A unicorn appears next to you and leaves after a minute',
    'surge.25': 'For a minute you can\'t speak; pink bubbles float from your mouth',
    'surge.26': 'A spectral shield guards you for a minute: +2 AC, immune to magic missile',
    'surge.27': 'You can\'t get drunk for 5d6 days',
    'surge.28': 'Your hair falls out and grows back within a day',
    'surge.29': 'For a minute, loose flammable things you touch catch fire',
    'surge.30': 'You regain your lowest spent spell slot',
    'surge.31': 'For a minute you must shout when you speak',
    'surge.32': 'A fog cloud billows out around you',
    'surge.33': 'Lightning strikes up to three foes within 30 ft (4d10)',
    'surge.34': 'You are frightened of the nearest creature until the end of your next turn',
    'surge.35': 'Everyone within 30 ft turns invisible for a minute (until they attack or cast)',
    'surge.36': 'You resist all damage for a minute',
    'surge.37': 'A random creature within 60 ft is poisoned for 1d4 hours',
    'surge.38': 'You glow for a minute; whoever ends a turn next to you is blinded',
    'surge.39': 'You cast polymorph on yourself: fail the save and you are a sheep',
    'surge.40': 'Butterflies and petals swirl around you for a minute',
    'surge.41': 'You take one extra action right now',
    'surge.42': 'Necrotic energy bites everyone within 30 ft (1d10 each); you heal the total',
    'surge.43': 'You cast mirror image',
    'surge.44': 'A random creature within 60 ft gains fly',
    'surge.45': 'You turn invisible and silent for a minute (until you attack or cast)',
    'surge.46': 'If you die within a minute, you come back in a new body',
    'surge.47': 'You grow one size larger for a minute',
    'surge.48': 'You and everyone within 30 ft are vulnerable to piercing for a minute',
    'surge.49': 'Faint ethereal music follows you for a minute',
    'surge.50': 'You regain all spent sorcery points',
  },
  de: {
    'cls.sorcerer': 'Zauberer',
    'sub.draconic': 'Drakonische Blutlinie',
    'sub.wild-magic': 'Wilde Magie',
    'hb.font-of-magic': 'Quelle der Magie',
    'hb.font-of-magic.text': 'Zauberpunkte (deine Stufe, zurück nach einer langen Rast). Bonusaktion: einen Zauberplatz erschaffen (Grad 1: 2, 2: 3, 3: 5, 4: 6, 5: 7 Punkte); er vergeht bei einer langen Rast',
    'hb.flexible-casting': 'Flexibles Zaubern',
    'hb.flexible-casting.text': 'Gib einen Zauberplatz auf und erhalte Zauberpunkte in Höhe seines Grades (bis zu deinem Maximum)',
    'hb.metamagic': 'Metamagie',
    'hb.metamagic.text': 'Forme einen Zauber beim Wirken mit Zauberpunkten: eine Option pro Zauber (Verstärkt darf hinzukommen)',
    'hb.dragon-ancestor': 'Drachenvorfahr',
    'hb.dragon-ancestor.text': 'Wähle einen Drachenvorfahren (seine Schadensart zählt später). Du sprichst, liest und schreibst Drakonisch; doppelter Übungsbonus auf CHA-Würfe mit Drachen',
    'hb.draconic-resilience': 'Drakonische Widerstandskraft',
    'hb.draconic-resilience.text': '+1 max. TP pro Zaubererstufe; ohne Rüstung ist deine RK 13 + GE',
    'hb.wild-magic-surge': 'Woge wilder Magie',
    'hb.wild-magic-surge.text': 'Nach einem Zauber ab Grad 1 wirfst du einen W20: Bei einer 1 schlägt die Tabelle der wilden Magie zu',
    'hb.tides-of-chaos': 'Gezeiten des Chaos',
    'hb.tides-of-chaos.text': 'Vorteil auf deinen nächsten Angriff, Attributs- oder Rettungswurf. Kehrt nach deinem nächsten Zauber ab Grad 1 zurück, der dann sicher eine Woge auslöst',
    'hb.metamagic-10': 'Metamagie: dritte Option',
    'hb.metamagic-10.text': 'Lerne eine weitere Metamagie-Option',
    'hb.elemental-affinity': 'Elementare Affinität',
    'hb.elemental-affinity.text': 'Zauber mit der Schadensart deines Vorfahren addieren deinen CHA-Modifikator zum Schaden (von selbst). Direkt danach: 1 Zauberpunkt für eine Stunde Resistenz gegen diese Art',
    'hb.bend-luck': 'Glück beugen',
    'hb.bend-luck.text': 'Reaktion, 2 Zauberpunkte: Der nächste Angriffs-, Attributs- oder Rettungswurf einer Kreatur erhält in diesem Zug +1W4 (Verbündete) oder -1W4 (Feinde)',
    'hb.metamagic-17': 'Metamagie: vierte Option',
    'hb.metamagic-17.text': 'Lerne eine weitere Metamagie-Option',
    'hb.sorcerous-restoration': 'Zauberische Erholung',
    'hb.sorcerous-restoration.text': 'Nach einer kurzen Rast erhältst du 4 verbrauchte Zauberpunkte zurück (von selbst)',
    'hb.dragon-wings': 'Drachenschwingen',
    'hb.dragon-wings.text': 'Bonusaktion: Drachenschwingen wachsen dir aus dem Rücken, und du fliegst mit deiner Gehgeschwindigkeit, bis du sie wieder einziehst (noch einmal nutzen). Nicht in Rüstung',
    'hb.draconic-presence': 'Drakonische Präsenz',
    'hb.draconic-presence.text': '5 Zauberpunkte: Eine Minute lang (Konzentration) machen feindliche Kreaturen, die ihren Zug im Umkreis von 18 m beginnen, einen WE-Rettungswurf oder sind von dir bezaubert (Ehrfurcht) oder verängstigt (Furcht), bis die Aura endet. Wer ihn besteht, ist einen Tag lang immun',
    'hb.controlled-chaos': 'Kontrolliertes Chaos',
    'hb.controlled-chaos.text': 'Eine Woge wilder Magie würfelt zweimal auf der Tabelle; das Spiel behält den Wurf, der dir nicht schadet (den ersten, wenn beide harmlos sind)',
    'hb.spell-bombardment': 'Zauberbombardement',
    'hb.spell-bombardment.text': 'Einmal pro Zug: Zeigt ein Schadenswürfel deines Zaubers seine höchste Zahl, wirf diesen Würfel noch einmal und addiere ihn (von selbst)',
    'presence.charm': 'Ehrfurcht (bezaubert)',
    'presence.fear': 'Furcht (verängstigt)',
    'cond.dragon-wings': 'Drachenschwingen',
    'sh.cond.dragon-wings': 'Fliegt mit seiner Gehgeschwindigkeit auf Drachenschwingen (Drachenschwingen)',
    'sp.draconic presence': 'Drakonische Präsenz',
    'err.wingsArmor': 'Drachenschwingen wachsen nicht, solange du Rüstung trägst',
    'err.presencePoints': 'Drakonische Präsenz braucht 5 Zauberpunkte, du hast {left}',
    'log.wingsOn': 'breitet Drachenschwingen aus und erhebt sich in die Luft',
    'log.wingsOff': 'faltet die Drachenschwingen ein',
    'log.presence': 'strahlt eine Minute lang eine drakonische Aura aus: {_kind} (5 Zauberpunkte)',
    'log.presenceSave': 'Drakonische Präsenz: {target} würfelt {sv} gegen SG {dc}: {_res}',
    'log.chaos': 'Kontrolliertes Chaos: {a} oder {b}, behält {n}',
    'log.bombard': 'Zauberbombardement: noch ein W{sides}',
    'log.restoration': 'Zauberische Erholung: erhält {n} Zauberpunkte zurück',
    'cond.affinity-resist': 'Elementarresistenz',
    'sh.cond.affinity-resist': 'Eine Stunde Resistenz gegen die Schadensart deines Drachenvorfahren (Elementare Affinität)',
    'err.affinityNone': 'Wirke zuerst einen Schadenszauber mit der Schadensart deines Vorfahren (in diesem Zug)',
    'err.affinityPoints': 'Elementare Affinität braucht 1 Zauberpunkt',
    'err.bendPoints': 'Glück beugen braucht 2 Zauberpunkte, du hast {left}',
    'err.bendSelf': 'Glück beugen wirkt nur auf andere Kreaturen',
    'log.affinity': 'widersteht eine Stunde lang {type}-Schaden (Elementare Affinität, 1 Zauberpunkt)',
    'log.bendReady': 'beugt das Glück von {target} (2 Zauberpunkte)',
    'log.bend': 'Glück beugen: {target} {n}',
    'meta.careful': 'Vorsichtiger Zauber',
    'meta.careful.text': 'Bis zu CHA-Mod (mind. 1) befreundete Kreaturen bestehen den Rettungswurf automatisch (1 Punkt)',
    'meta.distant': 'Weitreichender Zauber',
    'meta.distant.text': 'Doppelte Reichweite; Berührungszauber reichen 9 m (1 Punkt)',
    'meta.empowered': 'Verstärkter Zauber',
    'meta.empowered.text': 'Wirf bis zu CHA-Mod (mind. 1) niedrige Schadenswürfel neu (1 Punkt; darf zu einer anderen Option)',
    'meta.extended': 'Verlängerter Zauber',
    'meta.extended.text': 'Verdopple eine Wirkungsdauer ab 1 Minute (1 Punkt)',
    'meta.heightened': 'Intensivierter Zauber',
    'meta.heightened.text': 'Ein Ziel hat Nachteil auf seinen ersten Rettungswurf gegen den Zauber (3 Punkte)',
    'meta.quickened': 'Beschleunigter Zauber',
    'meta.quickened.text': 'Wirke einen Zauber mit 1 Aktion als Bonusaktion (2 Punkte)',
    'meta.subtle': 'Unauffälliger Zauber',
    'meta.subtle.text': 'Wirke ohne Worte und Gesten: Niemand sieht dich zaubern (1 Punkt)',
    'meta.twinned': 'Doppelter Zauber',
    'meta.twinned.text': 'Ein Zauber mit einem Ziel trifft eine zweite Kreatur (Punkte = Grad, Zaubertrick 1)',
    'dragon.black': 'Schwarz (Säure)',
    'dragon.blue': 'Blau (Blitz)',
    'dragon.brass': 'Messing (Feuer)',
    'dragon.bronze': 'Bronze (Blitz)',
    'dragon.copper': 'Kupfer (Säure)',
    'dragon.gold': 'Gold (Feuer)',
    'dragon.green': 'Grün (Gift)',
    'dragon.red': 'Rot (Feuer)',
    'dragon.silver': 'Silber (Kälte)',
    'dragon.white': 'Weiß (Kälte)',
    'pick.slot': 'Platz des Grades {slot}',
    'pick.slotCost': '{n} Zauberpunkte',
    'pick.slotGain': '+{n} Zauberpunkte',
    'cond.tides': 'Gezeiten des Chaos',
    'cond.surging': 'wogend',
    'cond.surge-regen': 'regeneriert',
    'cond.third-eye': 'drittes Auge',
    'cond.surge-quick': 'schnelles Zaubern',
    'cond.spectral-shield': 'Geisterschild',
    'cond.surge-resist': 'widersteht allem Schaden',
    'cond.pierce-vulnerable': 'anfällig für Stichschaden',
    'cond.potted-plant': 'Topfpflanze',
    'cond.surge-dis': 'nächster Zauber: Nachteil auf Rettungswürfe',
    'cond.surge-max': 'nächster Zauber: maximaler Schaden',
    'cond.surge-action': 'eine weitere Aktion',
    'sh.cond.tides': 'Vorteil auf deinen nächsten Angriff, Attributs- oder Rettungswurf (Gezeiten des Chaos)',
    'sh.cond.surging': 'Wilde Magie: eine Minute lang zu Beginn jedes Zuges auf der Wogentabelle würfeln',
    'sh.cond.surge-regen': 'Eine Minute lang zu Beginn jedes deiner Züge 5 TP zurück',
    'sh.cond.third-eye': 'Eine Minute lang Vorteil auf Weisheit (Wahrnehmung)',
    'sh.cond.surge-quick': 'Eine Minute lang brauchen Zauber mit einer Aktion nur eine Bonusaktion',
    'sh.cond.spectral-shield': 'Eine Minute lang +2 RK und immun gegen Magisches Geschoss',
    'sh.cond.surge-resist': 'Eine Minute lang halber Schaden von allem',
    'sh.cond.pierce-vulnerable': 'Eine Minute lang doppelter Stichschaden',
    'sh.cond.potted-plant': 'Bis zu deinem nächsten Zug eine Topfpflanze: kampfunfähig, doppelter Schaden',
    'sh.cond.surge-dis': 'Rettungswürfe gegen deinen nächsten Zauber mit Rettungswurf haben Nachteil',
    'sh.cond.surge-max': 'Dein nächster Schadenszauber macht maximalen Schaden',
    'sh.cond.surge-action': 'Du darfst in diesem Zug eine weitere Aktion ausführen',
    'err.metaUnknown': 'Du kennst die Metamagie „{id}“ nicht',
    'err.metaOne': 'Nur eine Metamagie-Option pro Zauber (Verstärkt darf hinzukommen)',
    'err.metaFit': '{_meta} wirkt bei diesem Zauber nicht',
    'err.metaPoints': '{_meta} braucht {n} Zauberpunkte, du hast {left}',
    'err.twinTwo': 'Doppelter Zauber braucht zwei verschiedene Kreaturen',
    'err.sorcSlotLevel': 'Wähle einen Platzgrad von 1 bis 5',
    'err.sorcNoSlot': 'Kein Zauberplatz des Grades {slot} mehr übrig',
    'err.sorcFull': 'Deine Zauberpunkte sind voll',
    'err.sorcPoints': 'Ein Platz des Grades {slot} kostet {n} Zauberpunkte, du hast {left}',
    'err.sorcNoSlotKind': 'Du hast keine Zauberplätze des Grades {slot}',
    'log.metamagic': 'nutzt {_meta} ({n} Zauberpunkte)',
    'log.toPoints': 'wandelt einen Zauberplatz des Grades {slot} in {n} Zauberpunkte',
    'log.toSlot': 'wandelt {n} Zauberpunkte in einen Zauberplatz des Grades {slot}',
    'log.tides': 'ruft die Gezeiten des Chaos (Vorteil auf den nächsten Wurf)',
    'log.tidesBack': 'Gezeiten des Chaos: Die Magie wogt und die Flut kehrt zurück',
    'log.surgeCalm': 'Wilde Magie: {n}, nichts geschieht',
    'log.surge': 'WOGE WILDER MAGIE ({n}): {_text}',
    'log.surgeSlot': 'erhält einen Zauberplatz des Grades {slot} zurück',
    'log.surgePoints': 'erhält alle Zauberpunkte zurück',
    'log.surgeTeleport': 'verschwindet und taucht woanders auf',
    'why.tides': 'Gezeiten des Chaos',
    'why.heightened': 'Intensivierter Zauber',
    'why.wild magic': 'wilde Magie',
    'why.third eye': 'drittes Auge',
    'surge.1': 'Eine Minute lang würfelst du zu Beginn jedes deiner Züge auf dieser Tabelle',
    'surge.2': 'Eine Minute lang siehst du unsichtbare Kreaturen in deiner Sichtlinie',
    'surge.3': 'Ein Modron erscheint neben dir und geht nach einer Minute wieder',
    'surge.4': 'Ein Feuerball (Grad 3) explodiert mit dir im Zentrum',
    'surge.5': 'Magisches Geschoss (Grad 5, 7 Pfeile) fliegt auf den nächsten Feind',
    'surge.6': 'Deine Größe ändert sich um einen W10 in Zoll (ungerade: kleiner, gerade: größer)',
    'surge.7': 'Du wirkst Verwirrung mit dir im Zentrum',
    'surge.8': 'Eine Minute lang erhältst du zu Beginn jedes deiner Züge 5 TP zurück',
    'surge.9': 'Dir wächst ein langer Federbart, bis du niest',
    'surge.10': 'Schmiere breitet sich um dich aus: GE-Rettungswurf oder liegend',
    'surge.11': 'Rettungswürfe gegen deinen nächsten Zauber mit Rettungswurf in der nächsten Minute haben Nachteil',
    'surge.12': 'Deine Haut färbt sich leuchtend blau',
    'surge.13': 'Ein drittes Auge öffnet sich auf deiner Stirn: eine Minute Vorteil auf Wahrnehmung',
    'surge.14': 'Eine Minute lang brauchen deine Zauber mit 1 Aktion nur eine Bonusaktion',
    'surge.15': 'Du teleportierst dich bis zu 18 m weit',
    'surge.16': 'Du gleitest bis zum Ende deines nächsten Zuges auf die Astralebene',
    'surge.17': 'Dein nächster Schadenszauber in der nächsten Minute macht maximalen Schaden',
    'surge.18': 'Du alterst oder verjüngst dich um einen W10 in Jahren',
    'surge.19': '1W6 Flumphs erscheinen um dich und fürchten dich',
    'surge.20': 'Du erhältst 2W10 Trefferpunkte zurück',
    'surge.21': 'Du wirst bis zu deinem nächsten Zug eine Topfpflanze: hilflos, doppelter Schaden',
    'surge.22': 'Eine Minute lang kannst du dich jede Runde als Bonusaktion 6 m teleportieren',
    'surge.23': 'Du wirkst Schweben auf dich selbst',
    'surge.24': 'Ein Einhorn erscheint neben dir und geht nach einer Minute wieder',
    'surge.25': 'Eine Minute lang kannst du nicht sprechen; rosa Blasen steigen aus deinem Mund',
    'surge.26': 'Ein Geisterschild schützt dich eine Minute: +2 RK, immun gegen Magisches Geschoss',
    'surge.27': 'Du kannst 5W6 Tage lang nicht betrunken werden',
    'surge.28': 'Deine Haare fallen aus und wachsen binnen eines Tages nach',
    'surge.29': 'Eine Minute lang fangen lose brennbare Dinge, die du berührst, Feuer',
    'surge.30': 'Du erhältst deinen niedrigsten verbrauchten Zauberplatz zurück',
    'surge.31': 'Eine Minute lang musst du schreien, wenn du sprichst',
    'surge.32': 'Eine Nebelwolke quillt um dich auf',
    'surge.33': 'Blitze treffen bis zu drei Feinde im Umkreis von 9 m (4W10)',
    'surge.34': 'Du fürchtest dich bis zum Ende deines nächsten Zuges vor der nächsten Kreatur',
    'surge.35': 'Alle im Umkreis von 9 m werden eine Minute unsichtbar (bis sie angreifen oder zaubern)',
    'surge.36': 'Du bist eine Minute lang gegen allen Schaden resistent',
    'surge.37': 'Eine zufällige Kreatur im Umkreis von 18 m ist 1W4 Stunden vergiftet',
    'surge.38': 'Du leuchtest eine Minute; wer seinen Zug neben dir beendet, wird geblendet',
    'surge.39': 'Du wirkst Verwandlung auf dich: Scheiterst du am Rettungswurf, bist du ein Schaf',
    'surge.40': 'Schmetterlinge und Blütenblätter wirbeln eine Minute um dich',
    'surge.41': 'Du erhältst sofort eine zusätzliche Aktion',
    'surge.42': 'Nekrotische Energie trifft alle im Umkreis von 9 m (je 1W10); du heilst die Summe',
    'surge.43': 'Du wirkst Spiegelbilder',
    'surge.44': 'Eine zufällige Kreatur im Umkreis von 18 m erhält Fliegen',
    'surge.45': 'Du wirst eine Minute unsichtbar und lautlos (bis du angreifst oder zauberst)',
    'surge.46': 'Stirbst du innerhalb einer Minute, kehrst du in einem neuen Körper zurück',
    'surge.47': 'Du wirst für eine Minute eine Größenkategorie größer',
    'surge.48': 'Du und alle im Umkreis von 9 m seid eine Minute anfällig für Stichschaden',
    'surge.49': 'Leise ätherische Musik begleitet dich eine Minute',
    'surge.50': 'Du erhältst alle verbrauchten Zauberpunkte zurück',
  },
};
