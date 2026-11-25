// The artificer's spell list (Tasha's Cauldron of Everything). Kept as its own table instead of a class letter
// in the spell rows: the rows' `classes` are checked against the PHB lists (tests/spell-audit). Every key is in
// the data (the Xanathar's / Tasha's ones in xge-tce.ts); tests/spell-audit/extras.test.ts checks it.
export const ARTIFICER_SPELLS: string[] = [
  // cantrips
  'acid splash', 'booming blade', 'create bonfire', 'dancing lights', 'fire bolt', 'frostbite', 'green-flame blade', 'guidance', 'light', 'lightning lure',
  'mage hand', 'magic stone', 'mending', 'message', 'poison spray', 'prestidigitation', 'ray of frost', 'resistance', 'shocking grasp', 'spare the dying',
  'sword burst', 'thorn whip', 'thunderclap',
  // 1st level
  'absorb elements', 'alarm', 'catapult', 'cure wounds', 'detect magic', 'disguise self', 'expeditious retreat', 'faerie fire', 'false life', 'feather fall',
  'grease', 'identify', 'jump', 'longstrider', 'purify food and drink', 'sanctuary', 'snare', "tasha's caustic brew",
  // 2nd level
  'aid', 'alter self', 'arcane lock', 'blur', 'continual flame', 'darkvision', 'enhance ability', 'enlarge/reduce', 'heat metal', 'invisibility',
  'lesser restoration', 'levitate', 'magic mouth', 'magic weapon', 'protection from poison', 'pyrotechnics', 'rope trick', 'see invisibility', 'skywrite',
  'spider climb', 'web',
  // 3rd level
  'blink', 'catnap', 'create food and water', 'dispel magic', 'elemental weapon', 'flame arrows', 'fly', 'glyph of warding', 'haste', 'intellect fortress',
  'protection from energy', 'revivify', 'tiny servant', 'water breathing', 'water walk',
  // 4th level
  'arcane eye', 'elemental bane', 'fabricate', 'freedom of movement', "leomund's secret chest", "mordenkainen's faithful hound", "mordenkainen's private sanctum",
  "otiluke's resilient sphere", 'stone shape', 'stoneskin', 'summon construct',
  // 5th level
  'animate objects', "bigby's hand", 'creation', 'greater restoration', 'skill empowerment', 'transmute rock', 'wall of stone',
];
