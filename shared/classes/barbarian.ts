// Barbarian (PHB p. 46). Behaviour: server/rules/classes/barbarian.ts. Checklist: docs/classes.md.
import { msg } from '../i18n/msg.ts';
import { at, feat, mod } from './common.ts';
import type { ClassDef } from './types.ts';
import type { Character } from '../types.ts';

/** Rage damage bonus by barbarian level. */
export const rageBonus = at({ 1: 2, 9: 3, 16: 4 });
/** Rages per long rest (20th level: unlimited, shown as 99). */
export const rageUses = (L: number) => (L < 3 ? 2 : L < 6 ? 3 : L < 12 ? 4 : L < 17 ? 5 : L < 20 ? 6 : 99);

// shortcut: no equipped-armor tracking yet, so armor is guessed from the inventory text; read the
// equipped slot once inventory knows what is worn.
const ANY_ARMOR = /armou?r\b|chain shirt|scale mail|breastplate|half plate|ring mail|chain mail|\bsplint\b|\bplate\b/i;
const HEAVY_ARMOR = /ring mail|chain mail|\bsplint\b|(?<!half )\bplate\b/i;
export const wearsArmor = (c: Character) => c.sheet.inventory.some(i => ANY_ARMOR.test(i));
export const wearsHeavy = (c: Character) => c.sheet.inventory.some(i => HEAVY_ARMOR.test(i));

/** Exhaustion level from the condition "exhaustion:N" (Frenzy leaves it). */
export const exhaustionOf = (c: Character) => {
  const x = c.conditions.find(k => k.startsWith('exhaustion:'));
  return x ? Number(x.slice(11)) || 0 : 0;
};

/** The totem picked for Totem Spirit ('bear' | 'eagle' | 'wolf'), if any. */
export const totemOf = (c: Character) => c.sheet.choices?.['totem-spirit'] as string | undefined;

const d = (id: string) => () => msg(`hb.${id}.text`);

export const barbarian: ClassDef = {
  id: 'barbarian',
  name: 'Barbarian',
  hitDie: 12,
  primary: ['str'],
  saves: ['str', 'con'],
  armor: ['light', 'medium', 'shields'],
  weapons: ['simple', 'martial'],
  tools: [],
  skills: { count: 2, from: ['animal_handling', 'athletics', 'intimidation', 'nature', 'perception', 'survival'] },
  equipment: [['Greataxe', 'A martial melee weapon'], ['Two handaxes', 'A simple weapon'], ["Explorer's pack, 4 javelins"]],
  // Unarmored Defense: 10 + DEX + CON (+ a shield) without armor, if that beats the sheet's AC
  ac: (c, ac) => {
    if (c.sheet.classId !== 'barbarian' || wearsArmor(c)) return ac;
    const a = c.sheet.abilities, shield = c.sheet.inventory.some(i => /\bshield\b/i.test(i)) ? 2 : 0;
    return Math.max(ac, 10 + mod(a.dex) + mod(a.con) + shield);
  },
  // exhaustion (from Frenzy): level 2 halves speed, level 5 makes it 0
  speed: (c, ft) => {
    const e = exhaustionOf(c);
    return e >= 5 ? 0 : e >= 2 ? Math.floor(ft / 2) : ft;
  },
  subclassLevel: 3,
  features: [
    feat('rage', 'Rage', 1, { cost: 'bonus', target: 'self', max: rageUses, rest: 'long', text: L => msg('hb.rage.text', { bonus: rageBonus(L) }) }),
    feat('unarmored-defense', 'Unarmored Defense', 1, { text: d('unarmored-defense') }),
    feat('reckless-attack', 'Reckless Attack', 2, { cost: 'free', target: 'self', text: d('reckless-attack') }),
    feat('danger-sense', 'Danger Sense', 2, { text: d('danger-sense') }),
  ],
  subclasses: [
    {
      id: 'berserker',
      name: 'Path of the Berserker',
      features: [
        feat('frenzy', 'Frenzy', 3, { cost: 'free', target: 'self', text: d('frenzy') }),
        feat('frenzy-attack', 'Frenzied Strike', 3, { cost: 'bonus', target: 'token', text: d('frenzy-attack') }),
      ],
    },
    {
      id: 'totem-warrior',
      name: 'Path of the Totem Warrior',
      features: [
        feat('spirit-seeker', 'Spirit Seeker', 3, { text: d('spirit-seeker') }),
        feat('ritual-beast-sense', 'Beast Sense (ritual)', 3, { cost: 'action', target: 'self', text: d('ritual-beast-sense') }),
        feat('ritual-speak-animals', 'Speak with Animals (ritual)', 3, { cost: 'action', target: 'self', text: d('ritual-speak-animals') }),
        feat('totem-spirit', 'Totem Spirit', 3, { text: d('totem-spirit'), choices: { count: 1, options: ['bear', 'eagle', 'wolf'], key: 'totem' } }),
        feat('eagle-dash', 'Eagle Dash', 3, { cost: 'bonus', target: 'self', text: d('eagle-dash') }),
      ],
    },
  ],
  en: {
    'cls.barbarian': 'Barbarian',
    'sub.berserker': 'Path of the Berserker',
    'sub.totem-warrior': 'Path of the Totem Warrior',
    'hb.rage': 'Rage',
    'hb.rage.text': 'For 1 minute: +{bonus} damage on STR melee weapon hits, half damage from bludgeoning, piercing and slashing, advantage on STR checks and saves. No spells or concentration, not in heavy armor. Ends early if a turn passes without attacking a foe or taking damage. Use again to end it.',
    'hb.unarmored-defense': 'Unarmored Defense',
    'hb.unarmored-defense.text': 'Without armor your AC is 10 + DEX + CON; a shield still adds to it.',
    'hb.reckless-attack': 'Reckless Attack',
    'hb.reckless-attack.text': 'Before your first attack this turn: advantage on STR melee weapon attacks this turn, but attacks against you have advantage until your next turn.',
    'hb.danger-sense': 'Danger Sense',
    'hb.danger-sense.text': 'Advantage on DEX saves against things you can see coming (traps, spells), unless you are blinded, deafened or incapacitated.',
    'hb.frenzy': 'Frenzy',
    'hb.frenzy.text': 'Right after you start a rage: go berserk. On each later turn of this rage you may make one melee weapon attack as a bonus action. When the rage ends you gain a level of exhaustion.',
    'hb.frenzy-attack': 'Frenzied Strike',
    'hb.frenzy-attack.text': 'While in a frenzy: one melee weapon attack as a bonus action (not on the turn the frenzy began).',
    'hb.spirit-seeker': 'Spirit Seeker',
    'hb.spirit-seeker.text': 'You can cast Beast Sense and Speak with Animals, but only as rituals (10 extra minutes, no slot).',
    'hb.ritual-beast-sense': 'Beast Sense (ritual)',
    'hb.ritual-beast-sense.text': 'Ritual, out of combat: touch a willing beast and share its senses for up to an hour (concentration).',
    'hb.ritual-speak-animals': 'Speak with Animals (ritual)',
    'hb.ritual-speak-animals.text': 'Ritual, out of combat: for 10 minutes you can understand beasts and talk with them.',
    'hb.totem-spirit': 'Totem Spirit',
    'hb.totem-spirit.text': 'A totem animal guides your rage. Bear: resist all damage but psychic while raging. Eagle: while raging (no heavy armor) Dash as a bonus action, opportunity attacks against you have disadvantage. Wolf: while raging, allies have advantage on melee attacks against foes next to you.',
    'hb.eagle-dash': 'Eagle Dash',
    'hb.eagle-dash.text': 'Eagle totem, while raging and not in heavy armor: Dash as a bonus action.',
    'totem.bear': 'Bear',
    'totem.eagle': 'Eagle',
    'totem.bear.text': 'Bear: while raging, resistance to every damage type except psychic.',
    'totem.eagle.text': 'Eagle: while raging without heavy armor, Dash as a bonus action; opportunity attacks against you have disadvantage.',
    'totem.wolf.text': 'Wolf: while raging, your allies have advantage on melee attacks against foes next to you.',
    'totem.wolf': 'Wolf',
    'cond.frenzied': 'frenzied',
    'sh.cond.frenzied': 'Frenzy: one melee weapon attack as a bonus action each turn; a level of exhaustion when the rage ends.',
    'cond.exhaustion': 'exhaustion',
    'sh.cond.exhaustion': 'Exhaustion (the level after the colon): 1 disadvantage on checks, 2 half speed, 3 disadvantage on attacks and saves, 5 speed 0, 6 death. A long rest removes one level.',
    'log.rages': 'RAGES! ({_text})',
    'log.rageEnds': "{name}'s rage ends",
    'log.rageFizzles': "{name}'s rage fades: no attack and no damage since the last turn",
    'log.frenzy': 'goes into a FRENZY!',
    'log.exhaustion': '{name} is exhausted (level {n})',
    'log.reckless': 'attacks recklessly',
    'log.eagleDash': 'dashes like an eagle',
    'log.ritual': 'performs a ritual: {_sp} (the DM narrates the result)',
    'err.rageHeavy': 'You cannot rage in heavy armor',
    'err.notRaging': 'Only while raging',
    'err.frenzyNow': 'Frenzy only right after starting a rage',
    'err.notFrenzied': 'Only while in a frenzy',
    'err.frenzyFirstTurn': 'Not on the turn the frenzy began',
    'err.noMeleeWeapon': 'No melee weapon',
    'err.recklessLate': 'Reckless Attack must be decided before your first attack of the turn',
    'err.ritualFight': 'A ritual takes 10 minutes: not in a fight',
    'err.needsEagle': 'Needs the Eagle totem',
    'why.reckless target': 'reckless target',
    'why.reckless': 'reckless',
    'why.wolf totem': 'wolf totem',
    'why.exhausted': 'exhausted',
    'extra.rage': 'rage',
  },
  de: {
    'cls.barbarian': 'Barbar',
    'sub.berserker': 'Pfad des Berserkers',
    'sub.totem-warrior': 'Pfad des Totemkriegers',
    'hb.rage': 'Kampfrausch',
    'hb.rage.text': 'Für 1 Minute: +{bonus} Schaden bei ST-Nahkampfwaffentreffern, halber Wucht-, Stich- und Hiebschaden, Vorteil auf ST-Proben und -Rettungswürfe. Keine Zauber und keine Konzentration, nicht in schwerer Rüstung. Endet vorzeitig, wenn ein Zug ohne Angriff auf einen Feind und ohne erlittenen Schaden vergeht. Erneut benutzen, um ihn zu beenden.',
    'hb.unarmored-defense': 'Ungerüstete Verteidigung',
    'hb.unarmored-defense.text': 'Ohne Rüstung ist deine RK 10 + GE + KO; ein Schild zählt weiterhin dazu.',
    'hb.reckless-attack': 'Tollkühner Angriff',
    'hb.reckless-attack.text': 'Vor deinem ersten Angriff in diesem Zug: Vorteil auf ST-Nahkampfwaffenangriffe in diesem Zug, aber Angriffe gegen dich haben Vorteil bis zu deinem nächsten Zug.',
    'hb.danger-sense': 'Gefahrengespür',
    'hb.danger-sense.text': 'Vorteil auf GE-Rettungswürfe gegen Gefahren, die du kommen siehst (Fallen, Zauber), außer du bist blind, taub oder kampfunfähig.',
    'hb.frenzy': 'Raserei',
    'hb.frenzy.text': 'Direkt nach Beginn eines Kampfrauschs: in Raserei verfallen. In jedem späteren Zug dieses Kampfrauschs darfst du als Bonusaktion einen Nahkampfwaffenangriff ausführen. Endet der Kampfrausch, erhältst du eine Stufe Erschöpfung.',
    'hb.frenzy-attack': 'Rasender Hieb',
    'hb.frenzy-attack.text': 'In Raserei: ein Nahkampfwaffenangriff als Bonusaktion (nicht im Zug, in dem die Raserei begann).',
    'hb.spirit-seeker': 'Geistsucher',
    'hb.spirit-seeker.text': 'Du kannst Tiersinne und Mit Tieren sprechen wirken, aber nur als Ritual (10 Minuten länger, kein Zauberplatz).',
    'hb.ritual-beast-sense': 'Tiersinne (Ritual)',
    'hb.ritual-beast-sense.text': 'Ritual, außerhalb des Kampfs: berühre ein williges Tier und teile bis zu eine Stunde seine Sinne (Konzentration).',
    'hb.ritual-speak-animals': 'Mit Tieren sprechen (Ritual)',
    'hb.ritual-speak-animals.text': 'Ritual, außerhalb des Kampfs: 10 Minuten lang verstehst du Tiere und kannst mit ihnen reden.',
    'hb.totem-spirit': 'Totemgeist',
    'hb.totem-spirit.text': 'Ein Totemtier lenkt deinen Kampfrausch. Bär: im Kampfrausch Resistenz gegen jeden Schaden außer psychischem. Adler: im Kampfrausch (ohne schwere Rüstung) Spurt als Bonusaktion, Gelegenheitsangriffe gegen dich haben Nachteil. Wolf: im Kampfrausch haben Verbündete Vorteil auf Nahkampfangriffe gegen Feinde neben dir.',
    'hb.eagle-dash': 'Adlerspurt',
    'hb.eagle-dash.text': 'Adlertotem, im Kampfrausch und ohne schwere Rüstung: Spurt als Bonusaktion.',
    'totem.bear': 'Bär',
    'totem.eagle': 'Adler',
    'totem.bear.text': 'Bär: im Kampfrausch Resistenz gegen jede Schadensart außer psychischem Schaden.',
    'totem.eagle.text': 'Adler: im Kampfrausch ohne schwere Rüstung Spurt als Bonusaktion; Gelegenheitsangriffe gegen dich haben Nachteil.',
    'totem.wolf.text': 'Wolf: im Kampfrausch haben deine Verbündeten Vorteil auf Nahkampfangriffe gegen Feinde neben dir.',
    'totem.wolf': 'Wolf',
    'cond.frenzied': 'in Raserei',
    'sh.cond.frenzied': 'Raserei: jeden Zug ein Nahkampfwaffenangriff als Bonusaktion; eine Stufe Erschöpfung, wenn der Kampfrausch endet.',
    'cond.exhaustion': 'Erschöpfung',
    'sh.cond.exhaustion': 'Erschöpfung (Stufe nach dem Doppelpunkt): 1 Nachteil auf Proben, 2 halbe Bewegung, 3 Nachteil auf Angriffe und Rettungswürfe, 5 Bewegung 0, 6 Tod. Eine lange Rast entfernt eine Stufe.',
    'log.rages': 'GERÄT IN KAMPFRAUSCH! ({_text})',
    'log.rageEnds': 'Der Kampfrausch von {name} endet',
    'log.rageFizzles': 'Der Kampfrausch von {name} verfliegt: kein Angriff und kein Schaden seit dem letzten Zug',
    'log.frenzy': 'verfällt in RASEREI!',
    'log.exhaustion': '{name} ist erschöpft (Stufe {n})',
    'log.reckless': 'greift tollkühn an',
    'log.eagleDash': 'spurtet wie ein Adler',
    'log.ritual': 'vollzieht ein Ritual: {_sp} (die SL erzählt das Ergebnis)',
    'err.rageHeavy': 'In schwerer Rüstung kannst du nicht in Kampfrausch geraten',
    'err.notRaging': 'Nur im Kampfrausch',
    'err.frenzyNow': 'Raserei nur direkt nach Beginn eines Kampfrauschs',
    'err.notFrenzied': 'Nur in Raserei',
    'err.frenzyFirstTurn': 'Nicht im Zug, in dem die Raserei begann',
    'err.noMeleeWeapon': 'Keine Nahkampfwaffe',
    'err.recklessLate': 'Tollkühner Angriff muss vor deinem ersten Angriff im Zug gewählt werden',
    'err.ritualFight': 'Ein Ritual dauert 10 Minuten: nicht im Kampf',
    'err.needsEagle': 'Braucht das Adlertotem',
    'why.reckless target': 'tollkühnes Ziel',
    'why.reckless': 'tollkühn',
    'why.wolf totem': 'Wolfstotem',
    'why.exhausted': 'erschöpft',
    'extra.rage': 'Kampfrausch',
  },
};
