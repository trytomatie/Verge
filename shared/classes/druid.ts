// Druid (PHB p. 64). Behaviour: server/rules/classes/druid.ts. Checklist: docs/classes.md.
import { msg } from '../i18n/msg.ts';
import type { Attack, Character } from '../types.ts';
import { TERRAINS, at, feat, preparedFull } from './common.ts';
import type { ClassDef, PickOption } from './types.ts';

/** Circle of the Land: circle spells by the chosen terrain (Sheet.choices['circle-spells']) and druid level. */
export const CIRCLE_SPELLS: Record<string, Record<number, string[]>> = {
  arctic: { 3: ['hold person', 'spike growth'] },
  coast: { 3: ['mirror image', 'misty step'] },
  desert: { 3: ['blur', 'silence'] },
  forest: { 3: ['barkskin', 'spider climb'] },
  grassland: { 3: ['invisibility', 'pass without trace'] },
  mountain: { 3: ['spider climb', 'spike growth'] },
  swamp: { 3: ['darkness', "melf's acid arrow"] },
  underdark: { 3: ['spider climb', 'web'] },
};

/** The druid cantrips (PHB p. 207), the options of the Circle of the Land's Bonus Cantrip. */
export const DRUID_CANTRIPS = ['druidcraft', 'guidance', 'mending', 'poison spray', 'produce flame', 'resistance', 'shillelagh', 'thorn whip'];

/** A Wild Shape form (stats from the SRD 5.1 stat blocks). */
export interface Beast {
  id: string; // label key `beast.<id>`
  name: string;
  cr: number;
  size: number; // squares (Large = 2)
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
  prone?: number; // a bite hit: STR save of this DC or knocked prone
  poison?: number; // a bite hit: CON save of this DC, 2d8 poison (half on a success)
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
];
export const beastOf = (id: string | undefined) => BEASTS.find(b => b.id === id);

/** Highest beast CR a druid may become (PHB p. 66; Circle Forms p. 69). */
export const wildShapeCr = (level: number, moon: boolean) => (moon ? (level >= 6 ? Math.floor(level / 3) : 1) : level >= 8 ? 1 : level >= 4 ? 0.5 : 0.25);

/** Why a beast isn't allowed at this level ('' = allowed): its CR, a swim speed before 4, a fly speed before 8. */
export const formRefusal = (b: Beast, level: number, moon: boolean) => (b.cr > wildShapeCr(level, moon) ? 'cr' : b.swim && level < 4 ? 'swim' : b.fly && level < 8 ? 'fly' : '');

/** Natural Recovery: slot levels a druid of this level gets back (half the level, rounded up). */
export const naturalRecovery = (level: number) => Math.ceil(level / 2);

/** The bar's form menu: the beasts allowed now (name, CR / AC / HP / speed as the hint). */
export const formPicks = (c: Character): PickOption[] => {
  const level = c.sheet.level || 1, moon = c.sheet.subclass === 'moon';
  return BEASTS.filter(b => !formRefusal(b, level, moon)).map(b => ({ id: b.id, name: b.name, nameMsg: msg(`beast.${b.id}`), hint: msg('hb.wild-shape.hint', { cr: crText(b.cr), ac: b.ac, hp: b.hp, speed: b.speed }) }));
};

export const crText = (cr: number) => (cr === 0.25 ? '1/4' : cr === 0.5 ? '1/2' : String(cr));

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
  ],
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
        feat('natural-recovery', 'Natural Recovery', 2, { cost: 'free', target: 'self', max: () => 1, rest: 'long', text: L => msg('hb.natural-recovery.text', { n: naturalRecovery(L) }) }),
        feat('circle-spells', 'Circle Spells', 3, { text: () => msg('hb.circle-spells.text'), choices: { count: 1, options: TERRAINS, key: 'terrain' } }),
      ],
    },
    {
      id: 'moon', name: 'Circle of the Moon',
      features: [
        // shares the Wild Shape uses (counted under 'wild-shape'), so its own count stays 0
        feat('combat-wild-shape', 'Combat Wild Shape', 2, { cost: 'bonus', target: 'self', when: c => !c.form, picks: formPicks, max: (_L, c) => Math.max(0, 2 - (c.resources?.['wild-shape'] || 0)), text: () => msg('hb.combat-wild-shape.text') }),
        feat('moon-mending', 'Combat Wild Shape: Mending', 2, { cost: 'bonus', target: 'self', when: c => !!c.form, text: () => msg('hb.moon-mending.text') }),
        feat('circle-forms', 'Circle Forms', 2, { text: L => msg('hb.circle-forms.text', { cr: crText(wildShapeCr(L, true)) }) }),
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
    'err.druid.inFight': 'Not during a fight',
    'err.druid.noSlot': 'No spell slot left',
    'why.pack tactics': 'pack tactics',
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
    'err.druid.inFight': 'Nicht während eines Kampfes',
    'err.druid.noSlot': 'Kein Zauberplatz mehr frei',
    'why.pack tactics': 'Rudeltaktik',
    'extra.poison': 'Gift',
  },
};
