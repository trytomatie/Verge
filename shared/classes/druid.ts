// Druid (PHB p. 64). Behaviour: server/rules/classes/druid.ts. Checklist: docs/classes.md.
import { msg } from '../i18n/msg.ts';
import type { Attack, Character } from '../types.ts';
import { TERRAINS, at, feat, nonEmpty, preparedFull, recoveryPicks, classLevel, hasSubclass, levelIn } from './common.ts';
import type { ClassDef, PickOption } from './types.ts';

/** Circle of the Land: circle spells by the chosen terrain (Sheet.choices['circle-spells']) and druid level. */
export const CIRCLE_SPELLS: Record<string, Record<number, string[]>> = {
  arctic: { 3: ['hold person', 'spike growth'], 5: ['sleet storm', 'slow'], 7: ['freedom of movement', 'ice storm'], 9: ['commune with nature', 'cone of cold'] },
  coast: { 3: ['mirror image', 'misty step'], 5: ['water breathing', 'water walk'], 7: ['control water', 'freedom of movement'], 9: ['conjure elemental', 'scrying'] },
  desert: { 3: ['blur', 'silence'], 5: ['create food and water', 'protection from energy'], 7: ['blight', 'hallucinatory terrain'], 9: ['insect plague', 'wall of stone'] },
  forest: { 3: ['barkskin', 'spider climb'], 5: ['call lightning', 'plant growth'], 7: ['divination', 'freedom of movement'], 9: ['commune with nature', 'tree stride'] },
  grassland: { 3: ['invisibility', 'pass without trace'], 5: ['daylight', 'haste'], 7: ['divination', 'freedom of movement'], 9: ['dream', 'insect plague'] },
  mountain: { 3: ['spider climb', 'spike growth'], 5: ['lightning bolt', 'meld into stone'], 7: ['stone shape', 'stoneskin'], 9: ['passwall', 'wall of stone'] },
  swamp: { 3: ['darkness', "melf's acid arrow"], 5: ['water walk', 'stinking cloud'], 7: ['freedom of movement', 'locate creature'], 9: ['insect plague', 'scrying'] },
  underdark: { 3: ['spider climb', 'web'], 5: ['gaseous form', 'stinking cloud'], 7: ['greater invisibility', 'stone shape'], 9: ['cloudkill', 'insect plague'] },
};

/** Spells of plants that hold creatures back: Land's Stride gives advantage on saves against them. */
export const PLANT_SPELLS = ['entangle', 'grasping vine', 'wall of thorns'];

/** The druid cantrips (PHB p. 207), the options of the Circle of the Land's Bonus Cantrip. */
export const DRUID_CANTRIPS = ['druidcraft', 'guidance', 'mending', 'poison spray', 'produce flame', 'resistance', 'shillelagh', 'thorn whip'];

/** A Wild Shape form (stats from the SRD 5.1 stat blocks). */
export interface Beast {
  id: string; // label key `beast.<id>`
  name: string;
  cr: number;
  size: number; // squares (Large = 2, Huge = 3)
  ac: number;
  hp: number;
  speed: number;
  swim?: boolean; // has a swim speed (Wild Shape: from druid level 4)
  fly?: boolean; // has a fly speed (from druid level 8)
  str: number;
  dex: number;
  con: number;
  attacks: Attack[];
  multi?: boolean; // Multiattack: every attack in `attacks` as one action
  skills?: Record<string, number>;
  pack?: boolean; // Pack Tactics
  rider?: string; // the attack that carries `prone` / `poison` (default 'Bite')
  prone?: number; // a rider hit: STR save of this DC or knocked prone
  poison?: number; // a rider hit: CON save of this DC, `poisonDice` poison (half on a success)
  poisonDice?: string; // default '2d8'
  elemental?: boolean; // an elemental (Elemental Wild Shape), not a beast
  resist?: string[]; // damage types taken at half (Sheet.resist while in the form)
  immune?: string[];
  vulnerable?: string[];
  sprite?: string; // assets/sprites id, when one is drawn
}

const atk = (name: string, bonus: number, damage: string): Attack => ({ name, bonus, damage });
// shortcut: no beast sprites in assets/sprites yet, so forms keep the druid's sprite; set `sprite` when drawn
export const BEASTS: Beast[] = [
  { id: 'cat', name: 'Cat', cr: 0, size: 1, ac: 12, hp: 2, speed: 40, str: 3, dex: 15, con: 10, attacks: [atk('Claws', 0, '1 slashing')], skills: { perception: 3, stealth: 4 } },
  { id: 'wolf', name: 'Wolf', cr: 0.25, size: 1, ac: 13, hp: 11, speed: 40, str: 12, dex: 15, con: 12, attacks: [atk('Bite', 4, '2d4+2 piercing')], skills: { perception: 3, stealth: 4 }, pack: true, prone: 11 },
  { id: 'panther', name: 'Panther', cr: 0.25, size: 1, ac: 12, hp: 13, speed: 50, str: 14, dex: 15, con: 10, attacks: [atk('Bite', 4, '1d6+2 piercing'), atk('Claw', 4, '1d4+2 slashing')], skills: { perception: 4, stealth: 6 } },
  { id: 'boar', name: 'Boar', cr: 0.25, size: 1, ac: 11, hp: 11, speed: 40, str: 13, dex: 11, con: 12, attacks: [atk('Tusk', 3, '1d6+1 slashing')] },
  { id: 'giant-badger', name: 'Giant Badger', cr: 0.25, size: 1, ac: 10, hp: 13, speed: 30, str: 13, dex: 10, con: 15, attacks: [atk('Bite', 3, '1d6+1 piercing'), atk('Claws', 3, '2d4+1 slashing')], multi: true },
  { id: 'riding-horse', name: 'Riding Horse', cr: 0.25, size: 2, ac: 10, hp: 13, speed: 60, str: 16, dex: 10, con: 12, attacks: [atk('Hooves', 5, '2d4+3 bludgeoning')] },
  { id: 'black-bear', name: 'Black Bear', cr: 0.5, size: 1, ac: 11, hp: 19, speed: 40, str: 15, dex: 10, con: 14, attacks: [atk('Bite', 3, '1d6+2 piercing'), atk('Claws', 3, '2d4+2 slashing')], multi: true, skills: { perception: 3 } },
  { id: 'ape', name: 'Ape', cr: 0.5, size: 1, ac: 12, hp: 19, speed: 30, str: 16, dex: 14, con: 14, attacks: [atk('Fist', 5, '1d6+3 bludgeoning'), atk('Fist', 5, '1d6+3 bludgeoning')], multi: true, skills: { athletics: 5, perception: 3 } },
  { id: 'crocodile', name: 'Crocodile', cr: 0.5, size: 2, ac: 12, hp: 19, speed: 20, swim: true, str: 15, dex: 10, con: 13, attacks: [atk('Bite', 4, '1d10+2 piercing')], skills: { stealth: 2 } },
  { id: 'brown-bear', name: 'Brown Bear', cr: 1, size: 2, ac: 11, hp: 34, speed: 40, str: 19, dex: 10, con: 16, attacks: [atk('Bite', 6, '1d8+4 piercing'), atk('Claws', 6, '2d6+4 slashing')], multi: true, skills: { perception: 3 } },
  { id: 'dire-wolf', name: 'Dire Wolf', cr: 1, size: 2, ac: 14, hp: 37, speed: 50, str: 17, dex: 15, con: 15, attacks: [atk('Bite', 5, '2d6+3 piercing')], skills: { perception: 3, stealth: 4 }, pack: true, prone: 13 },
  { id: 'giant-spider', name: 'Giant Spider', cr: 1, size: 2, ac: 14, hp: 26, speed: 30, str: 14, dex: 16, con: 12, attacks: [atk('Bite', 5, '1d8+3 piercing')], skills: { stealth: 7 }, poison: 11 },
  { id: 'giant-eagle', name: 'Giant Eagle', cr: 1, size: 2, ac: 13, hp: 26, speed: 10, fly: true, str: 16, dex: 17, con: 13, attacks: [atk('Beak', 5, '1d6+3 piercing'), atk('Talons', 5, '2d6+3 slashing')], multi: true, skills: { perception: 4 } },
  // Circle of the Moon from level 6 (CR 2), 9 (CR 3), 12 (CR 4)
  { id: 'polar-bear', name: 'Polar Bear', cr: 2, size: 2, ac: 12, hp: 42, speed: 40, swim: true, str: 20, dex: 10, con: 16, attacks: [atk('Bite', 7, '1d8+5 piercing'), atk('Claws', 7, '2d6+5 slashing')], multi: true, skills: { perception: 3 } },
  { id: 'saber-toothed-tiger', name: 'Saber-Toothed Tiger', cr: 2, size: 2, ac: 12, hp: 52, speed: 40, str: 18, dex: 14, con: 15, attacks: [atk('Bite', 6, '1d10+5 piercing'), atk('Claw', 6, '2d6+5 slashing')], skills: { perception: 3, stealth: 6 } },
  { id: 'rhinoceros', name: 'Rhinoceros', cr: 2, size: 2, ac: 11, hp: 45, speed: 40, str: 21, dex: 8, con: 15, attacks: [atk('Gore', 7, '2d8+5 bludgeoning')] },
  { id: 'giant-scorpion', name: 'Giant Scorpion', cr: 3, size: 2, ac: 15, hp: 52, speed: 40, str: 15, dex: 13, con: 15, attacks: [atk('Claw', 4, '1d8+2 bludgeoning'), atk('Claw', 4, '1d8+2 bludgeoning'), atk('Sting', 4, '1d10+2 piercing')], multi: true, rider: 'Sting', poison: 12, poisonDice: '4d10' },
  { id: 'ankylosaurus', name: 'Ankylosaurus', cr: 3, size: 3, ac: 15, hp: 68, speed: 30, str: 19, dex: 11, con: 15, attacks: [atk('Tail', 7, '4d6+4 bludgeoning')], rider: 'Tail', prone: 14 },
  { id: 'elephant', name: 'Elephant', cr: 4, size: 3, ac: 12, hp: 76, speed: 40, str: 22, dex: 9, con: 17, attacks: [atk('Gore', 8, '3d8+6 piercing'), atk('Stomp', 8, '3d10+6 bludgeoning')] },
];

/** Elemental Wild Shape (Circle of the Moon, level 10): two Wild Shape uses at once (SRD 5.1 stat blocks;
 *  "from nonmagical attacks" isn't told apart, like stat blocks: shared/statblock.ts). */
const BPS = ['nonmagical bludgeoning', 'nonmagical piercing', 'nonmagical slashing']; // MM: from nonmagical attacks
export const ELEMENTALS: Beast[] = [
  { id: 'air-elemental', name: 'Air Elemental', cr: 5, size: 2, ac: 15, hp: 90, speed: 90, fly: true, str: 14, dex: 20, con: 14, attacks: [atk('Slam', 8, '2d8+5 bludgeoning'), atk('Slam', 8, '2d8+5 bludgeoning')], multi: true, elemental: true, resist: ['lightning', 'thunder', ...BPS], immune: ['poison'] },
  { id: 'earth-elemental', name: 'Earth Elemental', cr: 5, size: 2, ac: 17, hp: 126, speed: 30, str: 20, dex: 8, con: 20, attacks: [atk('Slam', 8, '2d8+5 bludgeoning'), atk('Slam', 8, '2d8+5 bludgeoning')], multi: true, elemental: true, resist: BPS, immune: ['poison'], vulnerable: ['thunder'] },
  { id: 'fire-elemental', name: 'Fire Elemental', cr: 5, size: 2, ac: 13, hp: 102, speed: 50, str: 10, dex: 17, con: 16, attacks: [atk('Touch', 6, '2d6+3 fire'), atk('Touch', 6, '2d6+3 fire')], multi: true, elemental: true, resist: BPS, immune: ['fire', 'poison'] },
  { id: 'water-elemental', name: 'Water Elemental', cr: 5, size: 2, ac: 14, hp: 114, speed: 30, swim: true, str: 18, dex: 14, con: 18, attacks: [atk('Slam', 7, '2d8+4 bludgeoning'), atk('Slam', 7, '2d8+4 bludgeoning')], multi: true, elemental: true, resist: ['acid', ...BPS], immune: ['poison'] },
];
export const beastOf = (id: string | undefined) => BEASTS.find(b => b.id === id) || ELEMENTALS.find(b => b.id === id);

/** Highest beast CR a druid may become (PHB p. 66; Circle Forms p. 69). */
export const wildShapeCr = (level: number, moon: boolean) => (moon ? (level >= 6 ? Math.floor(level / 3) : 1) : level >= 8 ? 1 : level >= 4 ? 0.5 : 0.25);

/** Why a beast isn't allowed at this level ('' = allowed): its CR, a swim speed before 4, a fly speed before 8. */
export const formRefusal = (b: Beast, level: number, moon: boolean) => (b.cr > wildShapeCr(level, moon) ? 'cr' : b.swim && level < 4 ? 'swim' : b.fly && level < 8 ? 'fly' : '');

/** Natural Recovery: slot levels a druid of this level gets back (half the level, rounded up). */
export const naturalRecovery = (level: number) => Math.ceil(level / 2);

/** The bar's form menu: the beasts allowed now (name, CR / AC / HP / speed as the hint). */
export const formPicks = (c: Character): PickOption[] => {
  const level = classLevel(c.sheet, 'druid'), moon = hasSubclass(c.sheet, 'moon');
  return BEASTS.filter(b => !formRefusal(b, level, moon)).map(b => ({ id: b.id, name: b.name, nameMsg: msg(`beast.${b.id}`), hint: msg('hb.wild-shape.hint', { cr: crText(b.cr), ac: b.ac, hp: b.hp, speed: b.speed }) }));
};

export const crText = (cr: number) => (cr === 0.125 ? '1/8' : cr === 0.25 ? '1/4' : cr === 0.5 ? '1/2' : String(cr));

/** Wild Shape uses left (Combat and Elemental Wild Shape spend the same pool, counted under 'wild-shape'). */
const shapesLeft = (c: Character) => Math.max(0, 2 - (c.resources?.['wild-shape'] || 0));

/** The bar's menu for Elemental Wild Shape. */
export const elementalPicks = (): PickOption[] =>
  ELEMENTALS.map(b => ({ id: b.id, name: b.name, nameMsg: msg(`beast.${b.id}`), hint: msg('hb.wild-shape.hint', { cr: crText(b.cr), ac: b.ac, hp: b.hp, speed: b.speed }) }));

export const druid: ClassDef = {
  id: 'druid',
  name: 'Druid',
  hitDie: 8,
  primary: ['wis'],
  saves: ['int', 'wis'],
  armor: ['light', 'medium', 'shields'], // nonmetal only
  weapons: ['club', 'dagger', 'dart', 'javelin', 'mace', 'quarterstaff', 'scimitar', 'sickle', 'sling', 'spear'],
  tools: ['herbalism-kit'],
  skills: { count: 2, from: ['arcana', 'animal_handling', 'insight', 'medicine', 'nature', 'perception', 'religion', 'survival'] },
  equipment: [['Wooden shield', 'A simple weapon'], ['Scimitar', 'A simple melee weapon'], ["Leather armor, explorer's pack, druidic focus"]],
  spellcasting: { ability: 'wis', kind: 'full', list: 'druid', cantrips: at({ 1: 2, 4: 3, 10: 4 }), prepared: preparedFull, ritual: true },
  subclassLevel: 2,
  features: [
    feat('druidic', 'Druidic', 1, { text: () => msg('hb.druidic.text') }),
    // the pick is the favourite form, used when `use` names none (`item` names one: id or name)
    feat('wild-shape', 'Wild Shape', 2, {
      cost: 'action', target: 'self', max: () => 2, rest: 'short', when: c => !c.form, picks: formPicks, text: L => msg('hb.wild-shape.text', { cr: crText(wildShapeCr(L, false)) }),
      choices: { count: 1, options: BEASTS.map(b => b.id), key: 'beast' },
    }),
    feat('revert-form', 'Revert Form', 2, { cost: 'bonus', target: 'self', when: c => !!c.form, text: () => msg('hb.revert-form.text') }),
    feat('beast-multiattack', 'Beast Multiattack', 2, { cost: 'action', target: 'token', when: c => !!beastOf(c.form?.id)?.multi, text: () => msg('hb.beast-multiattack.text') }),
    // the Wild Shape table steps (PHB p. 66): sheet and level-up screen; the limits are in wildShapeCr / formRefusal
    feat('wild-shape-4', 'Wild Shape Improvement', 4, { text: () => msg('hb.wild-shape-4.text') }),
    feat('wild-shape-8', 'Wild Shape Improvement', 8, { text: () => msg('hb.wild-shape-8.text') }),
    feat('timeless-body-druid', 'Timeless Body', 18, { text: () => msg('hb.timeless-body-druid.text') }),
    // the druid's spells stay on the bar in Wild Shape; spells with material components are refused (server casting)
    feat('beast-spells', 'Beast Spells', 18, { text: () => msg('hb.beast-spells.text') }),
    // Wild Shape spends no uses; spells lose their V and S components (Silence), material ones work in beast shape
    feat('archdruid', 'Archdruid', 20, { text: () => msg('hb.archdruid.text') }),
  ],
  // Thousand Forms (Moon 14): Alter Self at will
  innate: sh => (hasSubclass(sh, 'moon') && levelIn(sh, 'druid') >= 14 ? [{ per: 0, spells: ['alter self'] }] : []),
  subclasses: [
    {
      id: 'land', name: 'Circle of the Land',
      // the bonus cantrip and the terrain's circle spells, always prepared (shared/classes/index.ts alwaysPrepared)
      pickSpells: sh => {
        const ch = sh.choices || {};
        const out: Record<number, string[]> = { ...CIRCLE_SPELLS[ch['circle-spells'] as string] };
        if (typeof ch['land-cantrip'] === 'string') out[2] = [...(out[2] || []), ch['land-cantrip']];
        return out;
      },
      features: [
        feat('land-cantrip', 'Bonus Cantrip', 2, { text: () => msg('hb.land-cantrip.text'), choices: { count: 1, options: DRUID_CANTRIPS, key: 'sp' } }),
        feat('natural-recovery', 'Natural Recovery', 2, { peace: 'err.druid.inFight', cost: 'free', target: 'self', max: () => 1, rest: 'long', picks: c => nonEmpty(recoveryPicks(c, naturalRecovery(classLevel(c.sheet, 'druid')))), text: L => msg('hb.natural-recovery.text', { n: naturalRecovery(L) }) }),
        feat('circle-spells', 'Circle Spells', 3, { text: () => msg('hb.circle-spells.text'), choices: { count: 1, options: TERRAINS, key: 'terrain' } }),
        // advantage against plant spells by itself; the bar entry tells the DM you walk through terrain unhindered
        feat('lands-stride-druid', "Land's Stride", 6, { cost: 'free', target: 'self', text: () => msg('hb.lands-stride-druid.text') }),
        // poison damage, poisoned and diseased by itself; the bar entry shakes off a fey's or elemental's charm / fear (DM checks the source)
        feat('natures-ward', "Nature's Ward", 10, { cost: 'free', target: 'self', text: () => msg('hb.natures-ward.text') }),
        // a beast or plant attacking the druid makes a WIS save first (server/rules/classes/druid.ts rolled)
        feat('natures-sanctuary', "Nature's Sanctuary", 14, { text: () => msg('hb.natures-sanctuary.text') }),
      ],
    },
    {
      id: 'moon', name: 'Circle of the Moon',
      features: [
        // shares the Wild Shape uses (counted under 'wild-shape'), so its own count stays 0
        feat('combat-wild-shape', 'Combat Wild Shape', 2, { cost: 'bonus', target: 'self', when: c => !c.form, picks: formPicks, max: (_L, c) => shapesLeft(c), text: () => msg('hb.combat-wild-shape.text') }),
        feat('moon-mending', 'Combat Wild Shape: Mending', 2, { cost: 'bonus', target: 'self', when: c => !!c.form, text: () => msg('hb.moon-mending.text') }),
        feat('circle-forms', 'Circle Forms', 2, { text: L => msg('hb.circle-forms.text', { cr: crText(wildShapeCr(L, true)) }) }),
        feat('primal-strike', 'Primal Strike', 6, { text: () => msg('hb.primal-strike.text') }),
        // two Wild Shape uses at once (a bonus action through Combat Wild Shape); counts as 1 while both are free
        feat('elemental-wild-shape', 'Elemental Wild Shape', 10, { cost: 'bonus', target: 'self', when: c => !c.form, picks: elementalPicks, max: (_L, c) => Math.floor(shapesLeft(c) / 2), text: () => msg('hb.elemental-wild-shape.text') }),
        // Alter Self at will (the class's innate spells above)
        feat('thousand-forms', 'Thousand Forms', 14, { text: () => msg('hb.thousand-forms.text') }),
      ],
    },
  ],
  en: {
    'cls.druid': 'Druid',
    'sub.land': 'Circle of the Land',
    'sub.moon': 'Circle of the Moon',
    'hb.druidic': 'Druidic',
    'hb.druidic.text': 'You speak the secret druid tongue and can leave hidden messages only druids notice',
    'hb.wild-shape': 'Wild Shape',
    'hb.wild-shape.text': 'Become a beast you have seen (CR {cr} or lower, no swimmers before level 4, no fliers before 8): its body and HP on top of yours, your mind; no spells',
    'hb.wild-shape.hint': 'CR {cr} · AC {ac} · {hp} HP · {speed} ft',
    'hb.revert-form': 'Revert Form',
    'hb.revert-form.text': 'Drop your beast shape and return to your own body',
    'hb.beast-multiattack': 'Beast Multiattack',
    'hb.beast-multiattack.text': 'In a beast shape with Multiattack: make all of its attacks at one creature',
    'hb.land-cantrip': 'Bonus Cantrip',
    'hb.land-cantrip.text': 'You learn one extra druid cantrip',
    'hb.natural-recovery': 'Natural Recovery',
    'hb.natural-recovery.text': 'Out of a fight, meditating as on a short rest: regain spent spell slots worth up to {n} levels (none of 6th level or higher)',
    'hb.circle-spells': 'Circle Spells',
    'hb.circle-spells.text': "Your land grants spells that are always prepared and don't count against your prepared spells",
    'hb.combat-wild-shape': 'Combat Wild Shape',
    'hb.combat-wild-shape.text': 'Wild Shape as a bonus action (uses your Wild Shape charges)',
    'hb.moon-mending': 'Combat Wild Shape: Mending',
    'hb.moon-mending.text': 'In beast shape: spend a spell slot to heal 1d8 per slot level',
    'hb.circle-forms': 'Circle Forms',
    'hb.circle-forms.text': 'Your Wild Shape can become beasts up to CR {cr}',
    'hb.wild-shape-4': 'Wild Shape Improvement',
    'hb.wild-shape-4.text': 'Wild Shape: beasts up to CR 1/2, and forms that swim',
    'hb.wild-shape-8': 'Wild Shape Improvement',
    'hb.wild-shape-8.text': 'Wild Shape: beasts up to CR 1, and forms that fly',
    'hb.lands-stride-druid': "Land's Stride",
    'hb.lands-stride-druid.text': 'Nonmagical difficult terrain and plants cost you no extra movement and their thorns don\'t hurt you (tell the DM with this button); advantage on saves against magical plants that hold you (Entangle, Grasping Vine, Wall of Thorns)',
    'hb.natures-ward': "Nature's Ward",
    'hb.natures-ward.text': "Immune to poison and disease (poison damage, poisoned, diseased). Fey and elementals can't charm or frighten you: this button ends such a charm or fear (the DM checks who caused it)",
    'hb.primal-strike': 'Primal Strike',
    'hb.primal-strike.text': "Your attacks in beast shape count as magical against resistance to nonmagical attacks",
    'hb.elemental-wild-shape': 'Elemental Wild Shape',
    'hb.elemental-wild-shape.text': 'Spend two Wild Shape uses at once to become an air, earth, fire or water elemental (CR 5, its resistances and immunities). Whirlwind, Earth Glide, Fire Form and Whelm are up to the DM',
    'hb.timeless-body-druid': 'Timeless Body',
    'hb.timeless-body-druid.text': 'You age only 1 year for every 10 that pass, and magic cannot age you',
    'hb.beast-spells': 'Beast Spells',
    'hb.beast-spells.text': "You can cast your spells in Wild Shape, except those with material components",
    'hb.archdruid': 'Archdruid',
    'hb.archdruid.text': 'Wild Shape as often as you like. Your spells need no verbal or somatic components, nor material ones without a cost (in beast shape too)',
    'hb.natures-sanctuary': "Nature's Sanctuary",
    'hb.natures-sanctuary.text': 'A beast or plant that attacks you makes a WIS save against your spell DC: on a failure the attack misses (it may pick another target), on a success it is immune for 24 hours',
    'hb.thousand-forms': 'Thousand Forms',
    'hb.thousand-forms.text': 'You can cast Alter Self at will',
    'log.druid.sanctuary': "Nature's Sanctuary: {target} rolls WIS {sv} vs DC {dc}, {_res}",
    'err.druid.beastCast': "You can't cast spells in beast shape",
    'err.druid.beastMaterial': "In beast shape you can't provide material components",
    'beast.polar-bear': 'Polar Bear',
    'beast.saber-toothed-tiger': 'Saber-Toothed Tiger',
    'beast.rhinoceros': 'Rhinoceros',
    'beast.giant-scorpion': 'Giant Scorpion',
    'beast.ankylosaurus': 'Ankylosaurus',
    'beast.elephant': 'Elephant',
    'beast.air-elemental': 'Air Elemental',
    'beast.earth-elemental': 'Earth Elemental',
    'beast.fire-elemental': 'Fire Elemental',
    'beast.water-elemental': 'Water Elemental',
    'log.druid.stride': "moves through difficult terrain and plants unhindered (Land's Stride)",
    'log.druid.ward': "shakes off being {_conds}: fey and elementals can't do that to them (Nature's Ward; DM: check the source)",
    'err.druid.notElemental': 'Not an elemental: {beast}',
    'err.druid.twoUses': 'Elemental Wild Shape needs two Wild Shape uses',
    'err.druid.notCharmed': 'Not charmed or frightened',
    'beast.cat': 'Cat',
    'beast.wolf': 'Wolf',
    'beast.panther': 'Panther',
    'beast.boar': 'Boar',
    'beast.giant-badger': 'Giant Badger',
    'beast.riding-horse': 'Riding Horse',
    'beast.black-bear': 'Black Bear',
    'beast.ape': 'Ape',
    'beast.crocodile': 'Crocodile',
    'beast.brown-bear': 'Brown Bear',
    'beast.dire-wolf': 'Dire Wolf',
    'beast.giant-spider': 'Giant Spider',
    'beast.giant-eagle': 'Giant Eagle',
    'log.druid.shape': 'takes the shape of: {_beast}',
    'log.druid.revert': 'returns to their own form',
    'log.druid.dropped': 'is knocked out of beast shape ({n} damage carries over)',
    'log.druid.recovery': 'regains spell slots by meditating (levels {slots})',
    'err.druid.notBeast': '{name} is not in a beast shape',
    'err.druid.already': '{name} is already in a beast shape',
    'err.druid.noBeast': 'No such beast: {beast}',
    'err.druid.cr': 'That beast is too strong for your Wild Shape yet (CR {cr} at most)',
    'err.druid.swim': 'Swimming forms come at druid level 4',
    'err.druid.fly': 'Flying forms come at druid level 8',
    'err.druid.noMulti': 'This shape has no Multiattack',
    'err.druid.noneSpent': 'No spent spell slots to recover',
    'err.druid.badSlots': 'Pick spent slots worth up to {n} levels in total (none of 6th level or higher)',
    'err.druid.inFight': 'Not during a fight',
    'err.druid.noSlot': 'No spell slot left',
    'why.pack tactics': 'pack tactics',
    'why.lands stride': "land's stride",
    'extra.poison': 'poison',
  },
  de: {
    'cls.druid': 'Druide',
    'sub.land': 'Zirkel des Landes',
    'sub.moon': 'Zirkel des Mondes',
    'hb.druidic': 'Druidisch',
    'hb.druidic.text': 'Du sprichst die geheime Sprache der Druiden und hinterlässt Botschaften, die nur Druiden bemerken',
    'hb.wild-shape': 'Tiergestalt',
    'hb.wild-shape.text': 'Werde zu einem Tier, das du gesehen hast (bis HG {cr}, Schwimmer erst ab Stufe 4, Flieger ab 8): sein Körper und seine TP über deinen, dein Geist; keine Zauber',
    'hb.wild-shape.hint': 'HG {cr} · RK {ac} · {hp} TP · {speed} ft',
    'hb.revert-form': 'Gestalt ablegen',
    'hb.revert-form.text': 'Lege die Tiergestalt ab und kehre in deinen Körper zurück',
    'hb.beast-multiattack': 'Mehrfachangriff (Tier)',
    'hb.beast-multiattack.text': 'In einer Tiergestalt mit Mehrfachangriff: alle ihre Angriffe gegen eine Kreatur',
    'hb.land-cantrip': 'Zusätzlicher Zaubertrick',
    'hb.land-cantrip.text': 'Du lernst einen zusätzlichen Druiden-Zaubertrick',
    'hb.natural-recovery': 'Natürliche Erholung',
    'hb.natural-recovery.text': 'Außerhalb eines Kampfes, meditierend wie in einer kurzen Rast: verbrauchte Zauberplätze bis zu {n} Graden zurückholen (keine ab dem 6. Grad)',
    'hb.circle-spells': 'Zirkelzauber',
    'hb.circle-spells.text': 'Dein Land schenkt dir Zauber, die immer vorbereitet sind und nicht mitzählen',
    'hb.combat-wild-shape': 'Kampf-Tiergestalt',
    'hb.combat-wild-shape.text': 'Tiergestalt als Bonusaktion (verbraucht deine Tiergestalt-Ladungen)',
    'hb.moon-mending': 'Kampf-Tiergestalt: Heilung',
    'hb.moon-mending.text': 'In Tiergestalt: einen Zauberplatz verbrauchen, um 1W8 pro Grad zu heilen',
    'hb.circle-forms': 'Zirkelgestalten',
    'hb.circle-forms.text': 'Deine Tiergestalt kann Tiere bis HG {cr} annehmen',
    'hb.wild-shape-4': 'Verbesserte Tiergestalt',
    'hb.wild-shape-4.text': 'Tiergestalt: Tiere bis HG 1/2 und schwimmende Gestalten',
    'hb.wild-shape-8': 'Verbesserte Tiergestalt',
    'hb.wild-shape-8.text': 'Tiergestalt: Tiere bis HG 1 und fliegende Gestalten',
    'hb.lands-stride-druid': 'Schritt des Landes',
    'hb.lands-stride-druid.text': 'Nichtmagisches schwieriges Gelände und Pflanzen kosten dich keine zusätzliche Bewegung, ihre Dornen verletzen dich nicht (sag es dem SL mit diesem Knopf); Vorteil bei Rettungswürfen gegen magische Pflanzen, die dich festhalten (Verstricken, Greifende Ranke, Dornenwand)',
    'hb.natures-ward': 'Schutz der Natur',
    'hb.natures-ward.text': 'Immun gegen Gift und Krankheit (Giftschaden, vergiftet, krank). Feenwesen und Elementare können dich nicht bezaubern oder verängstigen: dieser Knopf beendet so einen Zauber oder eine Angst (der SL prüft, wer sie verursacht hat)',
    'hb.primal-strike': 'Urtümlicher Schlag',
    'hb.primal-strike.text': 'Deine Angriffe in Tiergestalt gelten als magisch gegen Resistenz gegen nichtmagische Angriffe',
    'hb.elemental-wild-shape': 'Elementare Tiergestalt',
    'hb.elemental-wild-shape.text': 'Verbrauche zwei Tiergestalt-Ladungen auf einmal und werde zu einem Luft-, Erd-, Feuer- oder Wasserelementar (HG 5, mit seinen Resistenzen und Immunitäten). Wirbelwind, Erdgleiten, Feuergestalt und Überfluten entscheidet der SL',
    'hb.timeless-body-druid': 'Zeitloser Körper',
    'hb.timeless-body-druid.text': 'Du alterst nur 1 Jahr für alle 10 Jahre, und Magie kann dich nicht altern lassen',
    'hb.beast-spells': 'Tierzauber',
    'hb.beast-spells.text': 'Du kannst deine Zauber in Tiergestalt wirken, außer solche mit Materialkomponenten',
    'hb.archdruid': 'Erzdruide',
    'hb.archdruid.text': 'Tiergestalt so oft du willst. Deine Zauber brauchen keine verbalen oder Gestenkomponenten und keine Materialkomponenten ohne Kosten (auch in Tiergestalt)',
    'hb.natures-sanctuary': 'Zuflucht der Natur',
    'hb.natures-sanctuary.text': 'Ein Tier oder eine Pflanze, die dich angreift, macht einen WE-Rettungswurf gegen deinen Zauber-SG: misslingt er, verfehlt der Angriff (es kann ein anderes Ziel wählen); gelingt er, ist es 24 Stunden lang immun',
    'hb.thousand-forms': 'Tausend Gestalten',
    'hb.thousand-forms.text': 'Du kannst Selbstveränderung beliebig oft wirken',
    'log.druid.sanctuary': 'Zuflucht der Natur: {target} würfelt WE {sv} gegen SG {dc}, {_res}',
    'err.druid.beastCast': 'In Tiergestalt kannst du keine Zauber wirken',
    'err.druid.beastMaterial': 'In Tiergestalt kannst du keine Materialkomponenten bereitstellen',
    'beast.polar-bear': 'Eisbär',
    'beast.saber-toothed-tiger': 'Säbelzahntiger',
    'beast.rhinoceros': 'Nashorn',
    'beast.giant-scorpion': 'Riesenskorpion',
    'beast.ankylosaurus': 'Ankylosaurus',
    'beast.elephant': 'Elefant',
    'beast.air-elemental': 'Luftelementar',
    'beast.earth-elemental': 'Erdelementar',
    'beast.fire-elemental': 'Feuerelementar',
    'beast.water-elemental': 'Wasserelementar',
    'log.druid.stride': 'bewegt sich ungehindert durch schwieriges Gelände und Pflanzen (Schritt des Landes)',
    'log.druid.ward': 'schüttelt ab: {_conds}; Feenwesen und Elementare können das nicht (Schutz der Natur; SL: Quelle prüfen)',
    'err.druid.notElemental': 'Kein Elementar: {beast}',
    'err.druid.twoUses': 'Elementare Tiergestalt braucht zwei Tiergestalt-Ladungen',
    'err.druid.notCharmed': 'Weder bezaubert noch verängstigt',
    'beast.cat': 'Katze',
    'beast.wolf': 'Wolf',
    'beast.panther': 'Panther',
    'beast.boar': 'Wildschwein',
    'beast.giant-badger': 'Riesendachs',
    'beast.riding-horse': 'Reitpferd',
    'beast.black-bear': 'Schwarzbär',
    'beast.ape': 'Menschenaffe',
    'beast.crocodile': 'Krokodil',
    'beast.brown-bear': 'Braunbär',
    'beast.dire-wolf': 'Schreckenswolf',
    'beast.giant-spider': 'Riesenspinne',
    'beast.giant-eagle': 'Riesenadler',
    'log.druid.shape': 'nimmt eine Tiergestalt an: {_beast}',
    'log.druid.revert': 'kehrt in die eigene Gestalt zurück',
    'log.druid.dropped': 'wird aus der Tiergestalt geworfen ({n} Schaden gehen durch)',
    'log.druid.recovery': 'holt meditierend Zauberplätze zurück (Grade {slots})',
    'err.druid.notBeast': '{name} ist in keiner Tiergestalt',
    'err.druid.already': '{name} ist schon in einer Tiergestalt',
    'err.druid.noBeast': 'Kein solches Tier: {beast}',
    'err.druid.cr': 'Dieses Tier ist noch zu stark für deine Tiergestalt (höchstens HG {cr})',
    'err.druid.swim': 'Schwimmende Gestalten gibt es ab Druidenstufe 4',
    'err.druid.fly': 'Fliegende Gestalten gibt es ab Druidenstufe 8',
    'err.druid.noMulti': 'Diese Gestalt hat keinen Mehrfachangriff',
    'err.druid.noneSpent': 'Keine verbrauchten Zauberplätze zum Zurückholen',
    'err.druid.badSlots': 'Wähle verbrauchte Plätze im Wert von insgesamt bis zu {n} Graden (keine ab dem 6. Grad)',
    'err.druid.inFight': 'Nicht während eines Kampfes',
    'err.druid.noSlot': 'Kein Zauberplatz mehr frei',
    'why.pack tactics': 'Rudeltaktik',
    'why.lands stride': 'Schritt des Landes',
    'extra.poison': 'Gift',
  },
};
