// Warlock (PHB p. 105). Behaviour: server/rules/classes/warlock.ts. Checklist: docs/classes.md.
import { at, feat } from './common.ts';
import type { ClassDef } from './types.ts';

export const warlock: ClassDef = {
  id: 'warlock',
  name: 'Warlock',
  hitDie: 8,
  primary: ['cha'],
  saves: ['wis', 'cha'],
  armor: ['light'],
  weapons: ['simple'],
  tools: [],
  skills: { count: 2, from: ['arcana', 'deception', 'history', 'intimidation', 'investigation', 'nature', 'religion'] },
  equipment: [['Light crossbow, 20 bolts', 'A simple weapon'], ['Component pouch', 'Arcane focus'], ["Scholar's pack", "Dungeoneer's pack"], ['Leather armor, a simple weapon, two daggers']],
  spellcasting: {
    ability: 'cha',
    kind: 'pact',
    list: 'warlock',
    cantrips: at({ 1: 2, 4: 3, 10: 4 }),
    known: at({ 1: 2, 2: 3, 3: 4, 4: 5, 5: 6, 6: 7, 7: 8, 8: 9, 9: 10, 11: 11, 13: 12, 15: 13, 17: 14, 19: 15 }),
  },
  subclassLevel: 1,
  features: [
    feat('eldritch-invocations', 'Eldritch Invocations', 2), // shortcut: no invocation list to choose from yet (2 known at level 2)
    feat('pact-boon', 'Pact Boon', 3, { choices: { count: 1, options: ['chain', 'blade', 'tome'], key: 'pact' } }),
  ],
  subclasses: [
    { id: 'archfey', name: 'The Archfey', expanded: ['faerie fire', 'sleep', 'calm emotions', 'phantasmal force'], features: [feat('fey-presence', 'Fey Presence', 1, { max: () => 1, rest: 'short' })] },
    { id: 'fiend', name: 'The Fiend', expanded: ['burning hands', 'command', 'blindness/deafness', 'scorching ray'], features: [feat('dark-ones-blessing', "Dark One's Blessing", 1)] },
    { id: 'great-old-one', name: 'The Great Old One', expanded: ['dissonant whispers', "tasha's hideous laughter", 'detect thoughts', 'phantasmal force'], features: [feat('awakened-mind', 'Awakened Mind', 1)] },
  ],
  en: {
    'cls.warlock': 'Warlock',
    'sub.archfey': 'The Archfey',
    'sub.fiend': 'The Fiend',
    'sub.great-old-one': 'The Great Old One',
    'hb.eldritch-invocations': 'Eldritch Invocations',
    'hb.pact-boon': 'Pact Boon',
    'hb.fey-presence': 'Fey Presence',
    'hb.dark-ones-blessing': "Dark One's Blessing",
    'hb.awakened-mind': 'Awakened Mind',
    'pact.chain': 'Pact of the Chain',
    'pact.blade': 'Pact of the Blade',
    'pact.tome': 'Pact of the Tome',
  },
  de: {
    'cls.warlock': 'Hexenmeister',
    'sub.archfey': 'Die Erzfee',
    'sub.fiend': 'Der Unhold',
    'sub.great-old-one': 'Der Große Alte',
    'hb.eldritch-invocations': 'Schauerliche Anrufungen',
    'hb.pact-boon': 'Paktgabe',
    'hb.fey-presence': 'Feenhafte Präsenz',
    'hb.dark-ones-blessing': 'Segen des Finsteren',
    'hb.awakened-mind': 'Erwachter Geist',
    'pact.chain': 'Pakt der Kette',
    'pact.blade': 'Pakt der Klinge',
    'pact.tome': 'Pakt des Folianten',
  },
};
