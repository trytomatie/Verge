// Ranger (PHB p. 89). Behaviour: server/rules/classes/ranger.ts. Checklist: docs/classes.md.
import { msg } from '../i18n/msg.ts';
import type { Attack, Character, Sheet } from '../types.ts';
import { TERRAINS, at, feat, fightingStyle, mod, profBonus } from './common.ts';
import type { ClassDef } from './types.ts';

const ENEMIES = ['aberrations', 'beasts', 'celestials', 'constructs', 'dragons', 'elementals', 'fey', 'fiends', 'giants', 'monstrosities', 'oozes', 'plants', 'undead', 'humanoids'];

/** A Ranger's Companion (Beast Master): a beast of CR 1/4 or lower, Medium or smaller (SRD 5.1 stat blocks). */
export interface CompanionBeast {
  id: string; // label key `companion.<id>`
  name: string;
  ac: number;
  hp: number;
  speed: number;
  abilities: Sheet['abilities'];
  skills: Record<string, number>;
  attacks: Attack[];
  features: string[];
}

const ab = (str: number, dex: number, con: number, int: number, wis: number, cha: number) => ({ str, dex, con, int, wis, cha });
export const COMPANIONS: CompanionBeast[] = [
  { id: 'wolf', name: 'Wolf', ac: 13, hp: 11, speed: 40, abilities: ab(12, 15, 12, 3, 12, 6), skills: { perception: 3, stealth: 4 }, attacks: [{ name: 'Bite', bonus: 4, damage: '2d4+2 piercing' }], features: ['Keen Hearing and Smell', 'Pack Tactics', 'Bite: DC 11 STR save or knocked prone'] },
  { id: 'panther', name: 'Panther', ac: 12, hp: 13, speed: 50, abilities: ab(14, 15, 10, 3, 14, 7), skills: { perception: 4, stealth: 6 }, attacks: [{ name: 'Bite', bonus: 4, damage: '1d6+2 piercing' }, { name: 'Claw', bonus: 4, damage: '1d4+2 slashing' }], features: ['Keen Smell', 'Pounce', 'Climb 40 ft'] },
  { id: 'boar', name: 'Boar', ac: 11, hp: 11, speed: 40, abilities: ab(13, 11, 12, 2, 9, 5), skills: {}, attacks: [{ name: 'Tusk', bonus: 3, damage: '1d6+1 slashing' }], features: ['Charge', 'Relentless'] },
  { id: 'giant-badger', name: 'Giant Badger', ac: 10, hp: 13, speed: 30, abilities: ab(13, 10, 15, 2, 12, 5), skills: {}, attacks: [{ name: 'Claws', bonus: 3, damage: '2d4+1 slashing' }, { name: 'Bite', bonus: 3, damage: '1d6+1 piercing' }], features: ['Keen Smell', 'Darkvision 30 ft', 'Burrow 10 ft'] },
  { id: 'hawk', name: 'Hawk', ac: 13, hp: 1, speed: 60, abilities: ab(5, 16, 8, 2, 14, 6), skills: { perception: 4 }, attacks: [{ name: 'Talons', bonus: 5, damage: '1 slashing' }], features: ['Keen Sight', 'Flies (speed 60 ft)'] },
];

/** "2d4+2 piercing" + n -> "2d4+4 piercing"; "1 slashing" + 2 -> "3 slashing". */
const addToDamage = (dmg: string, n: number) => {
  const m = /^(\d*d\d+)?([+-]?\d+)?\s*(.*)$/.exec(dmg.trim())!;
  const dice = m[1] || '', total = Number(m[2] || 0) + n, type = m[3] ? ' ' + m[3] : '';
  return dice ? `${dice}${total ? (total > 0 ? '+' : '') + total : ''}${type}` : `${total}${type}`;
};

/** The companion's sheet for a ranger of `level`: HP = its normal maximum or 4 x level, whichever is higher;
 *  the ranger's proficiency bonus adds to its AC, attack and damage rolls and its proficient skills. */
export function companionSheet(beastId: string, level: number): Sheet {
  const b = COMPANIONS.find(x => x.id === beastId) || COMPANIONS[0];
  const p = profBonus(level), hp = Math.max(b.hp, 4 * level);
  return {
    name: b.name,
    race: 'Beast',
    level: 1,
    abilities: { ...b.abilities },
    ac: b.ac + p,
    speed: b.speed,
    initBonus: mod(b.abilities.dex),
    hp: { cur: hp, max: hp, temp: 0 },
    saves: {},
    saveProf: [],
    skills: Object.fromEntries(Object.entries(b.skills).map(([k, v]) => [k, v + p])),
    attacks: b.attacks.map(a => ({ name: a.name, bonus: a.bonus + p, damage: addToDamage(a.damage, p) })),
    spells: [],
    features: [...b.features],
    inventory: [],
    gold: 0,
    notes: `Ranger's companion (${b.name}).`,
  };
}

const ARMOR = /armou?r|\bmail\b|breastplate|\bplate\b|\bhide\b|\bpadded\b/i;
/** Wearing armor? There is no equipped-armor tracking: armor in the inventory, or an AC above 10 + DEX. */
const armored = (c: Character) => c.sheet.inventory.some(i => ARMOR.test(i)) || c.sheet.ac > 10 + mod(c.sheet.abilities.dex);
const pick = (c: Character, id: string) => {
  const v = c.sheet.choices?.[id];
  return Array.isArray(v) ? v[0] : v;
};

const d = (id: string) => () => msg(`hb.${id}.text`);

export const ranger: ClassDef = {
  id: 'ranger',
  name: 'Ranger',
  hitDie: 10,
  primary: ['dex', 'wis'],
  saves: ['str', 'dex'],
  armor: ['light', 'medium', 'shields'],
  weapons: ['simple', 'martial'],
  tools: [],
  skills: { count: 3, from: ['animal_handling', 'athletics', 'insight', 'investigation', 'nature', 'perception', 'stealth', 'survival'] },
  equipment: [['Scale mail', 'Leather armor'], ['Two shortswords', 'Two simple melee weapons'], ["Dungeoneer's pack", "Explorer's pack"], ['Longbow, quiver of 20 arrows']],
  spellcasting: { ability: 'wis', kind: 'half', list: 'ranger', cantrips: () => 0, known: at({ 2: 2, 3: 3, 5: 4, 7: 5, 9: 6, 11: 7, 13: 8, 15: 9, 17: 10, 19: 11 }) },
  // Fighting Style: Defense, +1 AC while wearing armor
  ac: (c, ac) => (c.sheet.classId === 'ranger' && (c.sheet.level || 1) >= 2 && pick(c, 'fighting-style-ranger') === 'defense' && armored(c) ? ac + 1 : ac),
  subclassLevel: 3,
  features: [
    feat('favored-enemy', 'Favored Enemy', 1, { text: d('favored-enemy'), choices: { count: 1, options: ENEMIES, key: 'enemy' } }),
    feat('natural-explorer', 'Natural Explorer', 1, { text: d('natural-explorer'), choices: { count: 1, options: TERRAINS, key: 'terrain' } }),
    feat('fighting-style-ranger', 'Fighting Style', 2, { text: d('fighting-style-ranger'), choices: fightingStyle(['archery', 'defense', 'dueling', 'two-weapon']) }),
    feat('primeval-awareness', 'Primeval Awareness', 3, { cost: 'action', target: 'self', text: d('primeval-awareness') }),
  ],
  subclasses: [
    {
      id: 'hunter',
      name: 'Hunter',
      features: [
        feat('hunters-prey', "Hunter's Prey", 3, { text: d('hunters-prey'), choices: { count: 1, options: ['colossus-slayer', 'giant-killer', 'horde-breaker'], key: 'prey' } }),
        feat('horde-breaker', 'Horde Breaker', 3, { cost: 'free', target: 'area', text: d('horde-breaker') }),
      ],
    },
    {
      id: 'beast-master',
      name: 'Beast Master',
      features: [
        feat('rangers-companion', "Ranger's Companion", 3, { cost: 'action', target: 'self', text: d('rangers-companion'), choices: { count: 1, options: COMPANIONS.map(b => b.id), key: 'companion' } }),
        feat('command-attack', 'Command: Attack', 3, { cost: 'action', target: 'area', text: d('command-attack') }),
        feat('command-dash', 'Command: Dash', 3, { cost: 'action', target: 'area', text: d('command-dash') }),
        feat('command-disengage', 'Command: Disengage', 3, { cost: 'action', target: 'area', text: d('command-disengage') }),
        feat('command-dodge', 'Command: Dodge', 3, { cost: 'action', target: 'self', text: d('command-dodge') }),
        feat('command-help', 'Command: Help', 3, { cost: 'action', target: 'area', ally: true, text: d('command-help') }),
        feat('companion-move', 'Companion: Move', 3, { cost: 'free', target: 'area', text: d('companion-move') }),
      ],
    },
  ],
  en: {
    'cls.ranger': 'Ranger',
    'sub.hunter': 'Hunter',
    'sub.beast-master': 'Beast Master',
    'hb.favored-enemy': 'Favored Enemy',
    'hb.favored-enemy.text': 'Your sworn foes: advantage on Survival checks to track them and on Intelligence checks to recall what you know about them (while one is on the scene). You also speak one of their languages.',
    'hb.natural-explorer': 'Natural Explorer',
    'hb.natural-explorer.text': 'At home in your terrain: double proficiency on Intelligence and Wisdom checks about it; while travelling there your group ignores difficult terrain and never gets lost by mundane means, and you stay alert, sneak at a normal pace, find twice the food and read tracks in detail. The DM narrates it.',
    'hb.fighting-style-ranger': 'Fighting Style',
    'hb.fighting-style-ranger.text': 'Archery: +2 to hit with ranged weapons. Defense: +1 AC while in armor. Dueling: +2 damage with a melee weapon in one hand and no other weapon. Two-Weapon Fighting: your ability modifier counts for off-hand damage.',
    'hb.primeval-awareness': 'Primeval Awareness',
    'hb.primeval-awareness.text': 'Spend a spell slot to listen to the wild: for 1 minute per slot level you feel whether aberrations, celestials, dragons, elementals, fey, fiends or undead are within a mile (6 in your favored terrain), but not where or how many. The DM tells you.',
    'hb.hunters-prey': "Hunter's Prey",
    'hb.hunters-prey.text': 'Colossus Slayer: +1d8 damage once a turn against a creature that is already hurt. Giant Killer: when a Large or bigger creature next to you attacks you, strike back with your reaction. Horde Breaker: once a turn, a second attack with the same weapon at another creature next to your target.',
    'hb.horde-breaker': 'Horde Breaker',
    'hb.horde-breaker.text': 'Once on your turn, after a weapon attack: attack a different creature within 5 ft of that target with the same weapon (pick it).',
    'hb.rangers-companion': "Ranger's Companion",
    'hb.rangers-companion.text': 'Call your beast to your side (outside a fight; a new one after 8 hours of bonding if it died). Its HP are its normal maximum or 4 x your level, and your proficiency bonus adds to its AC, attacks and damage. It acts on your turn: it moves when you tell it, and acts only when you spend your action on a command.',
    'hb.command-attack': 'Command: Attack',
    'hb.command-attack.text': 'Your action: your companion runs at the creature you pick and attacks it.',
    'hb.command-dash': 'Command: Dash',
    'hb.command-dash.text': 'Your action: your companion dashes, double movement this turn (pick where it runs).',
    'hb.command-disengage': 'Command: Disengage',
    'hb.command-disengage.text': 'Your action: your companion slips away without provoking attacks (pick where it goes).',
    'hb.command-dodge': 'Command: Dodge',
    'hb.command-dodge.text': 'Your action: your companion dodges; attacks against it have disadvantage until your next turn.',
    'hb.command-help': 'Command: Help',
    'hb.command-help.text': 'Your action: your companion distracts a foe next to it, so the ally you pick has advantage on their next attack.',
    'hb.companion-move': 'Companion: Move',
    'hb.companion-move.text': 'Move your companion up to its speed this turn (pick the square). Moving needs no command.',
    'enemy.aberrations': 'Aberrations',
    'enemy.beasts': 'Beasts',
    'enemy.celestials': 'Celestials',
    'enemy.constructs': 'Constructs',
    'enemy.dragons': 'Dragons',
    'enemy.elementals': 'Elementals',
    'enemy.fey': 'Fey',
    'enemy.fiends': 'Fiends',
    'enemy.giants': 'Giants',
    'enemy.monstrosities': 'Monstrosities',
    'enemy.oozes': 'Oozes',
    'enemy.plants': 'Plants',
    'enemy.undead': 'Undead',
    'enemy.humanoids': 'Two humanoid races',
    'prey.colossus-slayer': 'Colossus Slayer',
    'prey.giant-killer': 'Giant Killer',
    'prey.horde-breaker': 'Horde Breaker',
    'prey.colossus-slayer.text': 'Once per turn, +1d8 weapon damage against a creature that is below its hit point maximum.',
    'prey.giant-killer.text': 'When a Large or bigger creature next to you attacks you, you can attack it back with your reaction.',
    'companion.wolf': 'Wolf',
    'companion.panther': 'Panther',
    'companion.boar': 'Boar',
    'companion.giant-badger': 'Giant Badger',
    'companion.hawk': 'Hawk',
    'why.ranger favored enemy': 'favored enemy',
    'extra.ranger colossus slayer': 'Colossus Slayer',
    'extra.ranger dueling': 'Dueling',
    'extra.ranger two-weapon': 'Two-Weapon Fighting',
    'log.ranger.primeval': 'listens to the wild (Primeval Awareness, {min} min)',
    'log.ranger.primevalDm': 'Primeval Awareness ({name}): senses {_types} within a mile. Narrate it.',
    'log.ranger.primevalNone': 'Primeval Awareness ({name}): none of those creatures within a mile.',
    'log.ranger.giantKillerWait': '{name} may strike back (Giant Killer)',
    'log.ranger.companionNew': 'bonds with a new companion: {name}',
    'log.ranger.companionCalled': 'calls {name} to their side',
    'err.ranger.preyNotPicked': "{name} isn't your Hunter's Prey",
    'err.ranger.hordeFirst': 'Make a weapon attack first this turn',
    'err.ranger.hordeUsed': 'Horde Breaker was already used this turn',
    'err.ranger.hordeOther': 'Pick a different creature',
    'err.ranger.hordeNear': 'It must be within 5 ft of your first target',
    'err.ranger.companionFight': 'Not during a fight',
    'err.ranger.noCompanion': 'Your companion is not here: call it first',
    'err.ranger.companionOut': "{name} can't act",
    'err.ranger.companionNoRoom': 'No free square next to you',
    'err.ranger.companionTooFar': '{name} can move only {ft} ft more',
    'err.ranger.companionWhere': 'Pick a square or a creature',
  },
  de: {
    'cls.ranger': 'Waldläufer',
    'sub.hunter': 'Jäger',
    'sub.beast-master': 'Tiermeister',
    'hb.favored-enemy': 'Erzfeind',
    'hb.favored-enemy.text': 'Deine geschworenen Feinde: Vorteil auf Überlebenskunst-Würfe, um sie zu verfolgen, und auf Intelligenzwürfe, um dich an Wissen über sie zu erinnern (solange einer in der Szene ist). Du sprichst außerdem eine ihrer Sprachen.',
    'hb.natural-explorer': 'Natürlicher Entdecker',
    'hb.natural-explorer.text': 'In deinem Gelände zu Hause: doppelter Übungsbonus auf Intelligenz- und Weisheitswürfe dazu; auf Reisen dort ignoriert deine Gruppe schwieriges Gelände und verirrt sich nicht auf natürliche Weise, und du bleibst wachsam, schleichst in normalem Tempo, findest doppelt so viel Nahrung und liest Spuren genau. Der SL erzählt es.',
    'hb.fighting-style-ranger': 'Kampfstil',
    'hb.fighting-style-ranger.text': 'Bogenschießen: +2 auf Treffer mit Fernkampfwaffen. Verteidigung: +1 RK in Rüstung. Duellieren: +2 Schaden mit einer Nahkampfwaffe in einer Hand und keiner anderen Waffe. Kampf mit zwei Waffen: dein Attributsmodifikator zählt beim Schaden der Zweithand.',
    'hb.primeval-awareness': 'Urtümliches Gespür',
    'hb.primeval-awareness.text': 'Gib einen Zauberplatz aus und lausche der Wildnis: 1 Minute pro Grad spürst du, ob Aberrationen, Himmlische, Drachen, Elementare, Feenwesen, Unholde oder Untote im Umkreis einer Meile sind (6 in deinem bevorzugten Gelände), aber nicht wo oder wie viele. Der SL sagt es dir.',
    'hb.hunters-prey': 'Beute des Jägers',
    'hb.hunters-prey.text': 'Kolosstöter: einmal pro Zug +1W8 Schaden gegen eine bereits verletzte Kreatur. Riesentöter: greift dich eine große oder größere Kreatur neben dir an, schlägst du mit deiner Reaktion zurück. Hordenbrecher: einmal pro Zug ein zweiter Angriff mit derselben Waffe auf eine andere Kreatur neben deinem Ziel.',
    'hb.horde-breaker': 'Hordenbrecher',
    'hb.horde-breaker.text': 'Einmal in deinem Zug nach einem Waffenangriff: Greife mit derselben Waffe eine andere Kreatur innerhalb von 1,5 m um dieses Ziel an (wähle sie).',
    'hb.rangers-companion': 'Tiergefährte',
    'hb.rangers-companion.text': 'Ruf dein Tier an deine Seite (außerhalb eines Kampfes; ein neues nach 8 Stunden Bindung, falls es starb). Seine TP sind sein normales Maximum oder 4 x deine Stufe, und dein Übungsbonus kommt auf seine RK, Angriffe und Schaden. Es handelt in deinem Zug: Es bewegt sich, wenn du es sagst, und handelt nur, wenn du deine Aktion für einen Befehl ausgibst.',
    'hb.command-attack': 'Befehl: Angriff',
    'hb.command-attack.text': 'Deine Aktion: Dein Gefährte rennt zur gewählten Kreatur und greift sie an.',
    'hb.command-dash': 'Befehl: Spurt',
    'hb.command-dash.text': 'Deine Aktion: Dein Gefährte spurtet, doppelte Bewegung in diesem Zug (wähle, wohin er rennt).',
    'hb.command-disengage': 'Befehl: Rückzug',
    'hb.command-disengage.text': 'Deine Aktion: Dein Gefährte zieht sich zurück, ohne Angriffe zu provozieren (wähle, wohin).',
    'hb.command-dodge': 'Befehl: Ausweichen',
    'hb.command-dodge.text': 'Deine Aktion: Dein Gefährte weicht aus; Angriffe gegen ihn haben bis zu deinem nächsten Zug Nachteil.',
    'hb.command-help': 'Befehl: Helfen',
    'hb.command-help.text': 'Deine Aktion: Dein Gefährte lenkt einen Feind neben sich ab, so hat der gewählte Verbündete Vorteil auf seinen nächsten Angriff.',
    'hb.companion-move': 'Gefährte: Bewegen',
    'hb.companion-move.text': 'Bewege deinen Gefährten in diesem Zug bis zu seiner Bewegungsrate (wähle das Feld). Bewegen braucht keinen Befehl.',
    'enemy.aberrations': 'Aberrationen',
    'enemy.beasts': 'Tiere',
    'enemy.celestials': 'Himmlische',
    'enemy.constructs': 'Konstrukte',
    'enemy.dragons': 'Drachen',
    'enemy.elementals': 'Elementare',
    'enemy.fey': 'Feenwesen',
    'enemy.fiends': 'Unholde',
    'enemy.giants': 'Riesen',
    'enemy.monstrosities': 'Monstrositäten',
    'enemy.oozes': 'Schlicke',
    'enemy.plants': 'Pflanzen',
    'enemy.undead': 'Untote',
    'enemy.humanoids': 'Zwei humanoide Völker',
    'prey.colossus-slayer': 'Kolosstöter',
    'prey.giant-killer': 'Riesentöter',
    'prey.horde-breaker': 'Hordenbrecher',
    'prey.colossus-slayer.text': 'Einmal pro Zug +1W8 Waffenschaden gegen eine Kreatur, die nicht mehr alle Trefferpunkte hat.',
    'prey.giant-killer.text': 'Greift dich eine große oder größere Kreatur neben dir an, kannst du sie mit deiner Reaktion zurück angreifen.',
    'companion.wolf': 'Wolf',
    'companion.panther': 'Panther',
    'companion.boar': 'Wildschwein',
    'companion.giant-badger': 'Riesendachs',
    'companion.hawk': 'Falke',
    'why.ranger favored enemy': 'Erzfeind',
    'extra.ranger colossus slayer': 'Kolosstöter',
    'extra.ranger dueling': 'Duellieren',
    'extra.ranger two-weapon': 'Kampf mit zwei Waffen',
    'log.ranger.primeval': 'lauscht der Wildnis (Urtümliches Gespür, {min} Min.)',
    'log.ranger.primevalDm': 'Urtümliches Gespür ({name}): spürt {_types} im Umkreis einer Meile. Erzähle es.',
    'log.ranger.primevalNone': 'Urtümliches Gespür ({name}): keine solchen Kreaturen im Umkreis einer Meile.',
    'log.ranger.giantKillerWait': '{name} darf zurückschlagen (Riesentöter)',
    'log.ranger.companionNew': 'bindet sich an einen neuen Gefährten: {name}',
    'log.ranger.companionCalled': 'ruft {name} an seine Seite',
    'err.ranger.preyNotPicked': '{name} ist nicht deine Beute des Jägers',
    'err.ranger.hordeFirst': 'Greife in diesem Zug zuerst mit einer Waffe an',
    'err.ranger.hordeUsed': 'Hordenbrecher wurde in diesem Zug schon genutzt',
    'err.ranger.hordeOther': 'Wähle eine andere Kreatur',
    'err.ranger.hordeNear': 'Sie muss innerhalb von 1,5 m um dein erstes Ziel stehen',
    'err.ranger.companionFight': 'Nicht während eines Kampfes',
    'err.ranger.noCompanion': 'Dein Gefährte ist nicht hier: Ruf ihn zuerst',
    'err.ranger.companionOut': '{name} kann nicht handeln',
    'err.ranger.companionNoRoom': 'Kein freies Feld neben dir',
    'err.ranger.companionTooFar': '{name} kann sich nur noch {ft} ft bewegen',
    'err.ranger.companionWhere': 'Wähle ein Feld oder eine Kreatur',
  },
};
