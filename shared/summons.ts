// Creatures summoning spells bring (SpellDef.summon, server/rules/control.ts summon): the druid's beast and
// elemental stat blocks (shared/classes/druid.ts) plus the SRD 5.1 creatures the other spells call. A summon is
// a real library creature: the campaign's own library entry of that name wins, else one is made from here.
import type { Attack, Character, NpcTemplate, Sheet } from './types.ts';
import { BEASTS, ELEMENTALS, crText, type Beast } from './classes/druid.ts';

export interface Summonable extends Beast {
  group: string; // 'familiar' | 'steed' | 'undead' | 'ghoul' | 'minor elemental' | 'fey' | 'insect'
  int?: number;
  wis?: number;
  cha?: number;
  type?: string; // the library type ("beast", "undead"...)
  sprite?: string; // sprite id (assets/sprites/index.json) the made library entry gets
}

const atk = (name: string, bonus: number, damage: string): Attack => ({ name, bonus, damage });
type Row = Omit<Summonable, 'group'>;
const of = (group: string, rows: Row[]): Summonable[] => rows.map(r => ({ ...r, group }));

export const SUMMONS: Summonable[] = [
  // Find Familiar's forms (PHB p. 240; summonable('familiar') adds the frog and the weasel kept below), sprites
  // fam-<id> (tools/pixellab/critter.mjs; FAM_SPRITES)
  ...of('familiar', [
    { id: 'bat', name: 'Bat', cr: 0, size: 0.5, ac: 12, hp: 1, speed: 30, fly: true, str: 2, dex: 15, con: 8, attacks: [atk('Bite', 0, '1 piercing')], type: 'beast' },
    { id: 'owl', name: 'Owl', cr: 0, size: 0.5, ac: 11, hp: 1, speed: 60, fly: true, str: 3, dex: 13, con: 8, attacks: [atk('Talons', 3, '1 slashing')], skills: { perception: 3, stealth: 3 }, type: 'beast' },
    { id: 'rat', name: 'Rat', cr: 0, size: 0.5, ac: 10, hp: 1, speed: 20, str: 2, dex: 11, con: 9, attacks: [atk('Bite', 0, '1 piercing')], type: 'beast' },
    { id: 'raven', name: 'Raven', cr: 0, size: 0.5, ac: 12, hp: 1, speed: 50, fly: true, str: 2, dex: 14, con: 8, attacks: [atk('Beak', 4, '1 piercing')], type: 'beast' },
    { id: 'hawk', name: 'Hawk', cr: 0, size: 0.5, ac: 13, hp: 1, speed: 60, fly: true, str: 5, dex: 16, con: 8, attacks: [atk('Talons', 5, '1 slashing')], type: 'beast' },
    { id: 'spider', name: 'Spider', cr: 0, size: 0.5, ac: 12, hp: 1, speed: 20, str: 2, dex: 14, con: 8, attacks: [atk('Bite', 4, '1 piercing')], type: 'beast' },
    { id: 'poisonous-snake', name: 'Poisonous Snake', cr: 0.125, size: 0.5, ac: 13, hp: 2, speed: 30, swim: true, str: 2, dex: 16, con: 11, attacks: [atk('Bite', 5, '1 piercing')], type: 'beast' },
    { id: 'cat', name: 'Cat', cr: 0, size: 0.5, ac: 12, hp: 2, speed: 40, str: 3, dex: 15, con: 10, attacks: [atk('Claws', 0, '1 slashing')], skills: { perception: 3, stealth: 4 }, type: 'beast' },
    { id: 'octopus', name: 'Octopus', cr: 0, size: 0.5, ac: 12, hp: 3, speed: 30, swim: true, str: 4, dex: 15, con: 11, attacks: [atk('Tentacles', 4, '1 bludgeoning')], skills: { perception: 2, stealth: 4 }, type: 'beast' },
    { id: 'quipper', name: 'Quipper', cr: 0, size: 0.5, ac: 13, hp: 1, speed: 40, swim: true, str: 2, dex: 16, con: 9, attacks: [atk('Bite', 5, '1 piercing')], type: 'beast' },
    { id: 'crab', name: 'Crab', cr: 0, size: 0.5, ac: 11, hp: 2, speed: 20, swim: true, str: 2, dex: 11, con: 10, attacks: [atk('Claw', 0, '1 bludgeoning')], skills: { stealth: 2 }, type: 'beast' },
    { id: 'lizard', name: 'Lizard', cr: 0, size: 0.5, ac: 10, hp: 2, speed: 20, str: 2, dex: 11, con: 10, attacks: [atk('Bite', 0, '1 piercing')], type: 'beast' },
    { id: 'sea-horse', name: 'Sea Horse', cr: 0, size: 0.5, ac: 11, hp: 1, speed: 20, swim: true, str: 1, dex: 12, con: 8, attacks: [], skills: { stealth: 5 }, type: 'beast' },
  ]),
  // Pact of the Chain (PHB p. 107): the special forms (SRD 5.1); summonable('chain') adds the sprite and every
  // Find Familiar form.
  // shortcut: stings and claws hit for their weapon damage only (the poison riders, Invisibility, shapechanging
  // and Magic Resistance are the DM's), and nonmagical-weapon resistances aren't kept
  ...of('chain', [
    { id: 'imp', name: 'Imp', cr: 1, size: 0.5, ac: 13, hp: 10, speed: 40, fly: true, str: 6, dex: 17, con: 13, int: 11, wis: 12, cha: 14, attacks: [atk('Sting', 5, '1d4+3 piercing')], skills: { deception: 4, insight: 3, persuasion: 4, stealth: 5 }, resist: ['cold'], immune: ['fire', 'poison'], type: 'fiend' },
    { id: 'quasit', name: 'Quasit', cr: 1, size: 0.5, ac: 13, hp: 7, speed: 40, str: 5, dex: 17, con: 10, int: 7, wis: 10, cha: 10, attacks: [atk('Claws', 4, '1d4+3 piercing')], skills: { stealth: 5 }, resist: ['cold', 'fire', 'lightning'], immune: ['poison'], type: 'fiend' },
    { id: 'pseudodragon', name: 'Pseudodragon', cr: 0.25, size: 0.5, ac: 13, hp: 7, speed: 60, fly: true, str: 6, dex: 15, con: 13, int: 10, wis: 12, cha: 10, attacks: [atk('Bite', 4, '1d4+2 piercing'), atk('Sting', 4, '1d4+2 piercing')], skills: { perception: 3, stealth: 4 }, type: 'dragon' },
  ]),
  ...of('steed', [
    { id: 'warhorse', name: 'Warhorse', cr: 0.5, size: 2, ac: 11, hp: 19, speed: 60, str: 18, dex: 12, con: 13, attacks: [atk('Hooves', 6, '2d6+4 bludgeoning')], type: 'celestial' },
    { id: 'pony', name: 'Pony', cr: 0.125, size: 1, ac: 10, hp: 11, speed: 40, str: 15, dex: 10, con: 13, attacks: [atk('Hooves', 4, '2d4+2 bludgeoning')], type: 'celestial' },
    { id: 'elk', name: 'Elk', cr: 0.25, size: 2, ac: 10, hp: 13, speed: 50, str: 16, dex: 10, con: 12, attacks: [atk('Ram', 5, '1d6+3 bludgeoning')], type: 'celestial' },
    { id: 'mastiff', name: 'Mastiff', cr: 0.125, size: 1, ac: 12, hp: 5, speed: 40, str: 13, dex: 14, con: 12, attacks: [atk('Bite', 3, '1d6+1 piercing')], type: 'celestial' },
  ]),
  ...of('undead', [
    { id: 'skeleton', name: 'Skeleton', cr: 0.25, size: 1, ac: 13, hp: 13, speed: 30, str: 10, dex: 14, con: 15, int: 6, wis: 8, cha: 5, attacks: [atk('Shortsword', 4, '1d6+2 piercing'), atk('Shortbow', 4, '1d6+2 piercing')], vulnerable: ['bludgeoning'], immune: ['poison'], type: 'undead' },
    { id: 'zombie', name: 'Zombie', cr: 0.25, size: 1, ac: 8, hp: 22, speed: 20, str: 13, dex: 6, con: 16, int: 3, wis: 6, cha: 5, attacks: [atk('Slam', 3, '1d6+1 bludgeoning')], immune: ['poison'], type: 'undead' },
  ]),
  ...of('ghoul', [
    { id: 'ghoul', name: 'Ghoul', cr: 1, size: 1, ac: 12, hp: 22, speed: 30, str: 13, dex: 15, con: 10, int: 7, wis: 10, cha: 6, attacks: [atk('Claws', 4, '2d4+2 slashing'), atk('Bite', 2, '2d6+2 piercing')], immune: ['poison'], type: 'undead' },
  ]),
  ...of('minor elemental', [
    { id: 'magma-mephit', name: 'Magma Mephit', cr: 0.5, size: 0.5, ac: 11, hp: 22, speed: 30, fly: true, str: 8, dex: 12, con: 12, attacks: [atk('Claws', 3, '1d4+1 slashing')], immune: ['fire', 'poison'], vulnerable: ['cold'], type: 'elemental' },
    { id: 'ice-mephit', name: 'Ice Mephit', cr: 0.5, size: 0.5, ac: 11, hp: 21, speed: 30, fly: true, str: 7, dex: 13, con: 10, attacks: [atk('Claws', 3, '1d4+1 slashing')], immune: ['cold', 'poison'], vulnerable: ['fire'], type: 'elemental' },
    { id: 'dust-mephit', name: 'Dust Mephit', cr: 0.5, size: 0.5, ac: 12, hp: 17, speed: 30, fly: true, str: 5, dex: 14, con: 10, attacks: [atk('Claws', 4, '1d4+2 slashing')], immune: ['poison'], vulnerable: ['fire'], type: 'elemental' },
    { id: 'azer', name: 'Azer', cr: 2, size: 1, ac: 17, hp: 39, speed: 30, str: 17, dex: 12, con: 15, attacks: [atk('Warhammer', 5, '1d8+3 bludgeoning')], immune: ['fire', 'poison'], type: 'elemental' },
  ]),
  ...of('fey', [
    { id: 'sprite', name: 'Sprite', cr: 0.25, size: 0.5, ac: 15, hp: 2, speed: 40, fly: true, str: 3, dex: 18, con: 10, int: 14, wis: 13, cha: 11, attacks: [atk('Longsword', 2, '1 slashing'), atk('Shortbow', 6, '1 piercing')], type: 'fey' },
    { id: 'blink-dog', name: 'Blink Dog', cr: 0.25, size: 1, ac: 13, hp: 22, speed: 40, str: 12, dex: 17, con: 12, attacks: [atk('Bite', 3, '1d6+1 piercing')], type: 'fey' },
    { id: 'satyr', name: 'Satyr', cr: 0.5, size: 1, ac: 14, hp: 31, speed: 40, str: 12, dex: 16, con: 11, int: 12, wis: 10, cha: 14, attacks: [atk('Ram', 3, '2d4+1 bludgeoning'), atk('Shortsword', 5, '1d6+3 piercing')], type: 'fey' },
    { id: 'dryad', name: 'Dryad', cr: 1, size: 1, ac: 11, hp: 22, speed: 30, str: 10, dex: 12, con: 11, int: 14, wis: 15, cha: 18, attacks: [atk('Club', 2, '1d4 bludgeoning')], type: 'fey' },
  ]),
  // magic items (server/rules/item-powers.ts): the gray Bag of Tricks' beasts the druid list lacks, the Hat of
  // Vermin's frog, the Pipes of the Sewers' rats
  ...of('tricks', [
    { id: 'weasel', name: 'Weasel', cr: 0, size: 0.5, ac: 13, hp: 1, speed: 30, str: 3, dex: 16, con: 8, attacks: [atk('Bite', 5, '1 piercing')], skills: { perception: 3, stealth: 5 }, type: 'beast' },
    { id: 'giant-rat', name: 'Giant Rat', cr: 0.125, size: 1, ac: 12, hp: 7, speed: 30, str: 7, dex: 15, con: 11, attacks: [atk('Bite', 4, '1d4+2 piercing')], pack: true, type: 'beast' },
    { id: 'badger', name: 'Badger', cr: 0, size: 0.5, ac: 10, hp: 3, speed: 20, str: 4, dex: 11, con: 12, attacks: [atk('Bite', 2, '1 piercing')], type: 'beast' },
    { id: 'giant-elk', name: 'Giant Elk', cr: 2, size: 3, ac: 14, hp: 42, speed: 60, str: 19, dex: 16, con: 14, attacks: [atk('Ram', 6, '2d6+4 bludgeoning')], type: 'beast' },
  ]),
  ...of('vermin', [
    { id: 'frog', name: 'Frog', cr: 0, size: 0.5, ac: 11, hp: 1, speed: 20, swim: true, str: 1, dex: 13, con: 8, attacks: [], skills: { perception: 1, stealth: 3 }, type: 'beast' },
  ]),
  ...of('rats', [
    { id: 'swarm-of-rats', name: 'Swarm of Rats', cr: 0.25, size: 1, ac: 10, hp: 24, speed: 30, str: 9, dex: 11, con: 9, attacks: [atk('Bites', 2, '2d6 piercing')], resist: ['bludgeoning', 'piercing', 'slashing'], type: 'beast' },
  ]),
  ...of('insect', [
    { id: 'giant-centipede', name: 'Giant Centipede', cr: 0.25, size: 0.5, ac: 13, hp: 4, speed: 30, str: 5, dex: 14, con: 12, attacks: [atk('Bite', 4, '1d4+2 piercing')], type: 'beast' },
    { id: 'giant-wasp', name: 'Giant Wasp', cr: 0.5, size: 1, ac: 12, hp: 13, speed: 50, fly: true, str: 10, dex: 14, con: 10, attacks: [atk('Sting', 4, '1d6+2 piercing')], type: 'beast' },
  ]),
  // Tasha's: Tiny Servant's animated object, Summon Construct's spirit (its 4th-level numbers; spiritTemplate scales them)
  ...of('servant', [
    { id: 'tiny-servant', name: 'Tiny Servant', cr: 0, size: 0.5, ac: 15, hp: 10, speed: 30, str: 4, dex: 16, con: 10, int: 2, wis: 10, cha: 1, attacks: [atk('Slam', 5, '1d4+3 bludgeoning')], type: 'construct' },
  ]),
  ...of('construct spirit', ['clay', 'metal', 'stone'].map(k => ({
    id: `${k}-construct-spirit`, name: `${k[0].toUpperCase()}${k.slice(1)} Construct Spirit`, cr: 0, size: 1, ac: 17, hp: 40, speed: 30, str: 18, dex: 10, con: 18, int: 14, wis: 11, cha: 5,
    attacks: [atk('Slam', 5, '1d8+8 bludgeoning')], resist: ['poison'], type: 'construct',
  }))),
  // the Staff of the Python's snake (SRD 5.1; shortcut: Constrict's grapple and restraint are the DM's)
  ...of('python', [
    { id: 'giant-constrictor-snake', name: 'Giant Constrictor Snake', cr: 2, size: 3, ac: 12, hp: 60, speed: 30, swim: true, str: 19, dex: 14, con: 12, int: 1, wis: 10, cha: 3, attacks: [atk('Bite', 6, '2d6+4 piercing'), atk('Constrict', 6, '2d8+4 bludgeoning')], skills: { perception: 2 }, type: 'beast' },
  ]),
];

/** Creatures drawn as fam-<id> sprites (tools/pixellab/critter.mjs): every Find Familiar form plus the chain's. */
export const FAM_SPRITES = ['bat', 'owl', 'rat', 'raven', 'hawk', 'spider', 'cat', 'crab', 'frog', 'lizard', 'octopus', 'poisonous-snake', 'quipper', 'sea-horse', 'weasel', 'imp', 'pseudodragon', 'quasit', 'sprite'];
for (const x of SUMMONS) if (FAM_SPRITES.includes(x.id)) x.sprite = `fam-${x.id}`;
/** Find Familiar's forms kept in other groups (the Hat of Vermin's frog, the Bag of Tricks' weasel). */
const FAMILIAR_TOO = ['frog', 'weasel'];

/** The creatures a summon group offers, strongest first: SUMMONS of that group, the druid's beasts ('beast'; Conjure
 *  Fey's beast spirits too) or elementals ('elemental'). */
export function summonable(group: string): Summonable[] {
  const beasts = BEASTS.map(b => ({ ...b, group: 'beast', type: 'beast' }));
  const list = group === 'beast' ? beasts
    : group === 'elemental' ? ELEMENTALS.map(b => ({ ...b, group: 'elemental', type: 'elemental' }))
    : group === 'fey' ? [...SUMMONS.filter(x => x.group === 'fey'), ...beasts]
    : group === 'tricks' ? [...SUMMONS.filter(x => x.group === 'tricks'), ...beasts.filter(b => ['boar', 'panther', 'giant-badger', 'brown-bear'].includes(b.id))]
    : group === 'vermin' ? SUMMONS.filter(x => x.group === 'vermin' || x.id === 'bat' || x.id === 'rat')
    : group === 'familiar' ? SUMMONS.filter(x => x.group === 'familiar' || FAMILIAR_TOO.includes(x.id)).map(x => ({ ...x, group: 'familiar' }))
    : group === 'chain' ? SUMMONS.filter(x => x.group === 'chain' || x.group === 'familiar' || ['sprite', ...FAMILIAR_TOO].includes(x.id)).map(x => ({ ...x, group: 'chain' }))
    : group === 'insect' ? [...SUMMONS.filter(x => x.group === 'insect'), ...BEASTS.filter(b => /spider|scorpion/.test(b.id)).map(b => ({ ...b, group: 'insect', type: 'beast' }))]
    : SUMMONS.filter(x => x.group === group);
  return list.sort((a, b) => b.cr - a.cr || b.hp - a.hp);
}

const mod = (n: number) => Math.floor((n - 10) / 2);
const SIZE: NpcTemplate['size'][] = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'];
/** A library entry for a summonable creature (side and owner are set when it is summoned). */
export function summonTemplate(x: Summonable, side: Character['side']): NpcTemplate {
  const sheet: Sheet = {
    name: x.name, level: Math.max(1, Math.round(x.cr)), abilities: { str: x.str, dex: x.dex, con: x.con, int: x.int ?? 3, wis: x.wis ?? 12, cha: x.cha ?? 6 },
    ac: x.ac, speed: x.speed, initBonus: mod(x.dex), hp: { cur: x.hp, max: x.hp, temp: 0 }, saves: {}, saveProf: [], skills: { ...(x.skills || {}) },
    attacks: x.attacks.map(a => ({ ...a })), spells: [], features: x.multi ? [`Multiattack. The ${x.name.toLowerCase()} makes ${x.attacks.length} attacks.`] : [], inventory: [], gold: 0,
    ...(x.sprite ? { sprite: x.sprite } : {}), ...(x.resist ? { resist: [...x.resist] } : {}), ...(x.immune ? { immune: [...x.immune] } : {}), ...(x.vulnerable ? { vulnerable: [...x.vulnerable] } : {}),
  };
  const size = x.size <= 0.5 ? 'tiny' : x.size >= 3 ? 'huge' : x.size >= 2 ? 'large' : 'medium';
  return { id: `summon-${x.id}`, side, sheet, size: SIZE.includes(size) ? size : 'medium', type: x.type || x.group, cr: x.cr === 0.125 ? '1/8' : crText(x.cr) };
}

const SPIRIT_TRAIT: Record<string, string> = {
  clay: 'Berserk Lashing. When the spirit takes damage, it makes a slam attack against a random creature within 5 feet of it (its reaction).',
  metal: 'Heated Body. A creature that touches the spirit or hits it with a melee attack while within 5 feet of it takes 1d10 fire damage.',
  stone: 'Stony Lethargy. A creature starting its turn within 10 feet of the spirit makes a Wisdom save against the caster\'s spell DC or its speed is halved until the start of its next turn.',
};
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five'];
/** Summon Construct's spirit cast with this slot (Tasha's): AC 13 + the level, 40 HP + 15 a level above 4th, slams at
 *  the caster's spell attack bonus for 1d8 + 4 + the level, half the level of them per action. */
export function spiritTemplate(x: Summonable, slot: number, spellAtk: number, side: Character['side']): NpcTemplate {
  const kind = x.id.split('-')[0];
  const t = summonTemplate({ ...x, ac: 13 + slot, hp: 40 + 15 * Math.max(0, slot - 4), attacks: [atk('Slam', spellAtk, `1d8+${4 + slot} bludgeoning`)] }, side);
  t.sheet.features = [`Multiattack. The spirit makes ${WORDS[Math.floor(slot / 2)] || Math.floor(slot / 2)} slam attacks.`, SPIRIT_TRAIT[kind]].filter(Boolean);
  t.condImmune = ['charmed', 'exhaustion', 'frightened', 'incapacitated', 'paralyzed', 'petrified', 'poisoned'];
  return t;
}

/** How many creatures of this CR a "conjure" spell brings (PHB: one of CR 2, two of CR 1, four of CR 1/2, eight
 *  of CR 1/4 or lower), times `more` for a higher slot. */
export function summonCount(top: number, cr: number, n = 1, mult = 1) {
  const k = top === 2 ? (cr <= 0.25 ? 8 : cr <= 0.5 ? 4 : cr <= 1 ? 2 : 1) : 1;
  return Math.max(1, Math.round(k * n * mult));
}
