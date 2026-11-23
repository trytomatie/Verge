// Druid (PHB p. 64). Behaviour: server/rules/classes/druid.ts. Checklist: docs/classes.md.
import { TERRAINS, at, feat, preparedFull } from './common.ts';
import type { ClassDef } from './types.ts';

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
    feat('druidic', 'Druidic', 1),
    feat('wild-shape', 'Wild Shape', 2, { max: () => 2, rest: 'short' }),
  ],
  subclasses: [
    {
      id: 'land', name: 'Circle of the Land',
      features: [feat('land-cantrip', 'Bonus Cantrip', 2), feat('natural-recovery', 'Natural Recovery', 2, { max: () => 1, rest: 'long' }), feat('circle-spells', 'Circle Spells', 3, { choices: { count: 1, options: TERRAINS, key: 'terrain' } })],
    },
    { id: 'moon', name: 'Circle of the Moon', features: [feat('combat-wild-shape', 'Combat Wild Shape', 2), feat('circle-forms', 'Circle Forms', 2)] },
  ],
  en: {
    'cls.druid': 'Druid',
    'sub.land': 'Circle of the Land',
    'sub.moon': 'Circle of the Moon',
    'hb.druidic': 'Druidic',
    'hb.wild-shape': 'Wild Shape',
    'hb.land-cantrip': 'Bonus Cantrip',
    'hb.natural-recovery': 'Natural Recovery',
    'hb.circle-spells': 'Circle Spells',
    'hb.combat-wild-shape': 'Combat Wild Shape',
    'hb.circle-forms': 'Circle Forms',
  },
  de: {
    'cls.druid': 'Druide',
    'sub.land': 'Zirkel des Landes',
    'sub.moon': 'Zirkel des Mondes',
    'hb.druidic': 'Druidisch',
    'hb.wild-shape': 'Tiergestalt',
    'hb.land-cantrip': 'Zusätzlicher Zaubertrick',
    'hb.natural-recovery': 'Natürliche Erholung',
    'hb.circle-spells': 'Zirkelzauber',
    'hb.combat-wild-shape': 'Kampf-Tiergestalt',
    'hb.circle-forms': 'Zirkelgestalten',
  },
};
