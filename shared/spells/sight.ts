// Spells whose targets are "a creature you can see" (PHB / XGE / TCE wording): the caster must see each target
// (shared/vision.ts seesCreature: walls, darkness and magical darkness or fog it can't see through, invisible
// targets unless it sees the invisible). index.ts sets SpellDef.sight on these; the engine checks it when a
// player or the AI DM casts (server/rules/combat.ts use) and when a monster picks a spell (monster-spells.ts).
// Self-only, touch, area and point spells are not here: they don't name a creature you see. Add a spell here
// when its data file gets it (tests/bdecide.test.ts checks every key exists).
export const SIGHT_SPELLS = [
  // cantrips
  'vicious mockery', 'sacred flame', 'toll the dead', 'frostbite', 'poison spray', 'lightning lure',
  // 1st
  'magic missile', 'healing word', 'charm person', 'command', 'bane', 'dissonant whispers', 'hex', "hunter's mark", "tasha's hideous laughter",
  'compelled duel', 'animal friendship', 'hellish rebuke',
  // 2nd
  'hold person', 'blindness/deafness', 'crown of madness', 'enlarge/reduce', 'heat metal', 'phantasmal force', 'suggestion', 'prayer of healing', 'levitate',
  // 3rd
  'counterspell', 'haste', 'mass healing word', 'catnap', 'intellect fortress',
  // 4th
  'banishment', 'blight', 'compulsion', 'dominate beast', 'phantasmal killer', 'polymorph', 'elemental bane',
  // 5th
  'hold monster', 'dominate person', 'geas', 'modify memory', 'telekinesis',
  // 6th
  'disintegrate', 'harm', 'heal', 'eyebite', 'flesh to stone', 'mass suggestion', "otto's irresistible dance", 'chain lightning',
  // 7th-9th
  'finger of death', 'dominate monster', 'feeblemind', 'power word stun', 'power word kill', 'true polymorph',
];
