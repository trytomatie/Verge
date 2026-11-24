// Icon picker search: a typed word matches an icon when it is in the icon's words ("icon_lib_food_meat_leg" ->
// "lib food meat leg") or when it names a category below that lists one of those words.

/** Category word -> words that appear in matching icon ids. */
export const ICON_KEYWORDS: Record<string, string[]> = {
  sword: ['sword', 'blade', 'katana', 'scimitar', 'rapier', 'falchion', 'claymore', 'cutlass', 'flame tongue', 'frost brand', 'avenger', 'defender', 'stealer', 'dragon slayer', 'giant slayer'],
  blade: ['sword', 'blade', 'dagger', 'knife', 'knives', 'katana', 'scimitar', 'rapier', 'falchion', 'claymore', 'cutlass', 'sickle'],
  dagger: ['dagger', 'knife', 'knives'],
  axe: ['axe'],
  hammer: ['hammer', 'mace', 'club', 'morningstar', 'flail', 'maul'],
  spear: ['spear', 'halberd', 'glaive', 'javelin', 'trident', 'pike', 'polearm'],
  bow: ['bow', 'arrow', 'quiver', 'volley'],
  weapon: ['weapon', 'sword', 'blade', 'dagger', 'axe', 'mace', 'hammer', 'spear', 'bow', 'sling', 'whip', 'flail', 'halberd', 'glaive', 'pick', 'staff', 'club', 'javelin', 'trident', 'shuriken', 'blowgun'],
  ammo: ['arrow', 'bolt', 'ammunition', 'quiver', 'shuriken'],
  armor: ['armor', 'mail', 'plate', 'breastplate', 'chain', 'shield', 'helm', 'buckler'],
  helmet: ['helm', 'hat', 'cap', 'hood', 'crown', 'circlet', 'headband'],
  potion: ['potion', 'flask', 'vial', 'elixir', 'philter', 'oil', 'bottle', 'decanter'],
  drink: ['drink', 'ale', 'wine', 'milk', 'tea', 'waterskin', 'tankard', 'goblet'],
  food: ['food', 'bread', 'cheese', 'apple', 'meat', 'fish', 'egg', 'cake', 'pie', 'carrot', 'grapes', 'honey', 'rations', 'stew', 'cookie', 'sausage', 'berry', 'feast'],
  fire: ['fire', 'flame', 'burning', 'scorching', 'heat', 'phoenix', 'cinder', 'smoldering', 'pyrotechnics', 'phlegethos', 'torch', 'brazier'],
  cold: ['cold', 'frost', 'ice', 'sleet', 'freezing', 'winter', 'chill'],
  ice: ['ice', 'frost', 'cold', 'freezing', 'sleet'],
  lightning: ['lightning', 'thunder', 'shock', 'storm', 'call lightning'],
  water: ['water', 'river', 'rain', 'tides', 'swimming', 'manta', 'fish', 'decanter'],
  wind: ['wind', 'gust', 'gale', 'air', 'zephyr', 'feather'],
  earth: ['earth', 'stone', 'rock', 'mountain'],
  poison: ['poison', 'venom', 'acid', 'stinking', 'cloudkill', 'nightshade'],
  heal: ['heal', 'cure', 'restoration', 'revivify', 'regeneration', 'life', 'health', 'lay on hands', 'spare the dying'],
  death: ['death', 'dead', 'undead', 'necrotic', 'skull', 'withering', 'blight', 'harm'],
  light: ['light', 'radiant', 'radiance', 'sun', 'daylight', 'dawn', 'flame', 'candle', 'lantern', 'torch', 'driftglobe'],
  dark: ['dark', 'shadow', 'night', 'darkness', 'vile'],
  ring: ['ring'],
  necklace: ['necklace', 'amulet', 'pendant', 'locket', 'medallion', 'periapt', 'talisman'],
  jewelry: ['ring', 'amulet', 'necklace', 'pendant', 'earring', 'brooch', 'bracelet', 'circlet', 'locket', 'talisman', 'periapt', 'medallion', 'crown'],
  gem: ['gem', 'ruby', 'sapphire', 'emerald', 'diamond', 'topaz', 'crystal', 'pearl', 'jewel', 'ioun stone'],
  money: ['coin', 'gold', 'treasure', 'pouch'],
  book: ['book', 'tome', 'manual', 'spellbook', 'scroll', 'map'],
  scroll: ['scroll', 'parchment', 'map'],
  wand: ['wand', 'rod', 'staff'],
  container: ['chest', 'barrel', 'crate', 'sack', 'bag', 'backpack', 'satchel', 'basket', 'urn', 'jar', 'coffer', 'box', 'haversack', 'pouch', 'quiver'],
  clothes: ['clothes', 'clothing', 'robe', 'cloak', 'cape', 'tunic', 'hood', 'hat', 'boots', 'gloves', 'gauntlets', 'belt', 'bracers', 'sandals', 'slippers'],
  music: ['music', 'lute', 'harp', 'lyre', 'horn', 'pipes', 'instrument', 'bandore', 'cittern', 'mandolin', 'chime', 'bell', 'gong'],
  plant: ['herb', 'plant', 'flower', 'thorn', 'vine', 'moss', 'mushroom', 'lotus', 'clover', 'seeds', 'tree', 'woodland', 'barkskin', 'entangle', 'mandrake'],
  animal: ['animal', 'beast', 'wolf', 'owl', 'raven', 'bat', 'dog', 'goat', 'lion', 'elephant', 'griffon', 'steed', 'horse', 'spider', 'insect', 'fly', 'snake', 'python', 'familiar'],
  magic: ['magic', 'arcane', 'spell', 'mystic', 'eldritch', 'wand', 'staff', 'rod', 'orb'],
  shield: ['shield', 'buckler', 'ward', 'protection', 'aegis'],
  tool: ['tool', 'crowbar', 'shovel', 'rope', 'tinderbox', 'kit', 'quill', 'pick', 'hammer'],
};

/** The words an icon id is searched by. */
export const iconWords = (id: string) => id.replace(/^icon_/, '').replace(/_/g, ' ');

/** Does this typed term match the icon's words? Terms of 3+ letters also match the categories they begin
 *  (a category's words must start a word of the id: "ring" finds rings, not "warding"). */
export function termMatches(term: string, words: string): boolean {
  if (words.includes(term)) return true;
  if (term.length < 3) return false;
  const spaced = ' ' + words;
  for (const [cat, list] of Object.entries(ICON_KEYWORDS)) {
    if (cat.startsWith(term) && list.some(w => spaced.includes(' ' + w))) return true;
  }
  return false;
}

/** Icon ids matching every word of the query (empty query = all). */
export function searchIcons(ids: readonly string[], query: string): string[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  return ids.filter(id => { const w = iconWords(id); return terms.every(t => termMatches(t, w)); });
}
