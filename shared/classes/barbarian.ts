// Barbarian (PHB p. 46). Behaviour: server/rules/classes/barbarian.ts. Checklist: docs/classes.md.
import { msg } from '../i18n/msg.ts';
import { at, feat } from './common.ts';
import type { ClassDef } from './types.ts';

/** Rage damage bonus by barbarian level. */
export const rageBonus = at({ 1: 2, 9: 3, 16: 4 });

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
  subclassLevel: 3,
  features: [
    feat('rage', 'Rage', 1, { cost: 'bonus', target: 'self', max: L => (L < 3 ? 2 : L < 6 ? 3 : L < 12 ? 4 : 5), rest: 'long', text: L => msg('hb.rage.text', { bonus: rageBonus(L) }) }),
    feat('unarmored-defense', 'Unarmored Defense', 1),
    feat('reckless-attack', 'Reckless Attack', 2, { cost: 'free', target: 'self', text: () => msg('hb.reckless-attack.text') }),
    feat('danger-sense', 'Danger Sense', 2),
  ],
  subclasses: [
    { id: 'berserker', name: 'Path of the Berserker', features: [feat('frenzy', 'Frenzy', 3)] },
    {
      id: 'totem-warrior',
      name: 'Path of the Totem Warrior',
      features: [feat('spirit-seeker', 'Spirit Seeker', 3), feat('totem-spirit', 'Totem Spirit', 3, { choices: { count: 1, options: ['bear', 'eagle', 'wolf'], key: 'totem' } })],
    },
  ],
  en: {
    'cls.barbarian': 'Barbarian',
    'sub.berserker': 'Path of the Berserker',
    'sub.totem-warrior': 'Path of the Totem Warrior',
    'hb.rage': 'Rage',
    'hb.rage.text': '+{bonus} melee damage, half damage from weapons',
    'hb.unarmored-defense': 'Unarmored Defense',
    'hb.reckless-attack': 'Reckless Attack',
    'hb.reckless-attack.text': 'Advantage on melee attacks until your next turn; attacks against you too',
    'hb.danger-sense': 'Danger Sense',
    'hb.frenzy': 'Frenzy',
    'hb.spirit-seeker': 'Spirit Seeker',
    'hb.totem-spirit': 'Totem Spirit',
    'totem.bear': 'Bear',
    'totem.eagle': 'Eagle',
    'totem.wolf': 'Wolf',
    'log.rages': 'RAGES! ({_text})',
    'log.reckless': 'attacks recklessly',
    'why.reckless target': 'reckless target',
    'why.reckless': 'reckless',
    'extra.rage': 'rage',
  },
  de: {
    'cls.barbarian': 'Barbar',
    'sub.berserker': 'Pfad des Berserkers',
    'sub.totem-warrior': 'Pfad des Totemkriegers',
    'hb.rage': 'Kampfrausch',
    'hb.rage.text': '+{bonus} Nahkampfschaden, halber Schaden durch Waffen',
    'hb.unarmored-defense': 'Ungerüstete Verteidigung',
    'hb.reckless-attack': 'Tollkühner Angriff',
    'hb.reckless-attack.text': 'Vorteil auf Nahkampfangriffe bis zu deinem nächsten Zug; Angriffe gegen dich aber auch',
    'hb.danger-sense': 'Gefahrengespür',
    'hb.frenzy': 'Raserei',
    'hb.spirit-seeker': 'Geistsucher',
    'hb.totem-spirit': 'Totemgeist',
    'totem.bear': 'Bär',
    'totem.eagle': 'Adler',
    'totem.wolf': 'Wolf',
    'log.rages': 'GERÄT IN KAMPFRAUSCH! ({_text})',
    'log.reckless': 'greift tollkühn an',
    'why.reckless target': 'tollkühnes Ziel',
    'why.reckless': 'tollkühn',
    'extra.rage': 'Kampfrausch',
  },
};
