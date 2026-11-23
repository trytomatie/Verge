// Fighter (PHB p. 70). Behaviour: server/rules/classes/fighter.ts. Checklist: docs/classes.md.
import { msg } from '../i18n/msg.ts';
import { at, feat, fightingStyle, thirdKnown } from './common.ts';
import type { ClassDef } from './types.ts';

export const fighter: ClassDef = {
  id: 'fighter',
  name: 'Fighter',
  hitDie: 10,
  primary: ['str', 'dex'],
  saves: ['str', 'con'],
  armor: ['light', 'medium', 'heavy', 'shields'],
  weapons: ['simple', 'martial'],
  tools: [],
  skills: { count: 2, from: ['acrobatics', 'animal_handling', 'athletics', 'history', 'insight', 'intimidation', 'perception', 'survival'] },
  equipment: [['Chain mail', 'Leather armor, longbow, 20 arrows'], ['A martial weapon and a shield', 'Two martial weapons'], ['Light crossbow, 20 bolts', 'Two handaxes'], ["Dungeoneer's pack", "Explorer's pack"]],
  subclassLevel: 3,
  features: [
    feat('fighting-style', 'Fighting Style', 1, { choices: fightingStyle() }),
    feat('second-wind', 'Second Wind', 1, { cost: 'bonus', target: 'self', max: () => 1, rest: 'short', text: L => msg('hb.second-wind.text', { lvl: L }) }),
    feat('action-surge', 'Action Surge', 2, { cost: 'free', target: 'self', max: L => (L < 17 ? 1 : 2), rest: 'short', text: () => msg('hb.action-surge.text') }),
  ],
  subclasses: [
    { id: 'champion', name: 'Champion', features: [feat('improved-critical', 'Improved Critical', 3)] },
    { id: 'battle-master', name: 'Battle Master', features: [feat('combat-superiority', 'Combat Superiority', 3, { max: L => (L < 7 ? 4 : L < 15 ? 5 : 6), rest: 'short' }), feat('student-of-war', 'Student of War', 3)] },
    {
      id: 'eldritch-knight', name: 'Eldritch Knight', features: [feat('weapon-bond', 'Weapon Bond', 3)],
      spellcasting: { ability: 'int', kind: 'third', list: 'wizard', cantrips: at({ 3: 2, 10: 3 }), known: thirdKnown },
    },
  ],
  en: {
    'cls.fighter': 'Fighter',
    'sub.champion': 'Champion',
    'sub.battle-master': 'Battle Master',
    'sub.eldritch-knight': 'Eldritch Knight',
    'hb.fighting-style': 'Fighting Style',
    'hb.second-wind': 'Second Wind',
    'hb.second-wind.text': 'Heal 1d10+{lvl}',
    'hb.action-surge': 'Action Surge',
    'hb.action-surge.text': 'One more action this turn',
    'hb.improved-critical': 'Improved Critical',
    'hb.combat-superiority': 'Combat Superiority',
    'hb.student-of-war': 'Student of War',
    'hb.weapon-bond': 'Weapon Bond',
    'log.surges': 'surges: one more action this turn',
  },
  de: {
    'cls.fighter': 'Kämpfer',
    'sub.champion': 'Champion',
    'sub.battle-master': 'Kampfmeister',
    'sub.eldritch-knight': 'Mystischer Ritter',
    'hb.fighting-style': 'Kampfstil',
    'hb.second-wind': 'Durchatmen',
    'hb.second-wind.text': 'Heilt 1d10+{lvl}',
    'hb.action-surge': 'Tatendrang',
    'hb.action-surge.text': 'Eine weitere Aktion in diesem Zug',
    'hb.improved-critical': 'Verbesserter kritischer Treffer',
    'hb.combat-superiority': 'Kampfüberlegenheit',
    'hb.student-of-war': 'Schüler des Krieges',
    'hb.weapon-bond': 'Waffenbindung',
    'log.surges': 'nutzt Tatendrang: eine weitere Aktion in diesem Zug',
  },
};
