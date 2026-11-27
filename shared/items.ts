// Item data (PHB weapons, armor, gear, tools, potions, ammo, a few simple magic items) and the helpers that
// read the free-text inventory: a line is "Name", "Name (3)", "3 Name" or "Name x3"; the catalog item is
// found loosely in it ("Rusty longsword" -> longsword, "+1 Shield" -> shield with a +1). Prices are in gp
// (0.1 = 1 sp, 0.01 = 1 cp); Sheet.gold is gp the same way. Names: `item.<key>` in en/de (itemTexts).

import { MAGIC_ROWS, type Fx, type ItemSpell, type MagicOpts, type MagicType, type PotionFx, type Rarity } from './magic/data.ts';

export type { Rarity } from './magic/data.ts';
export type ItemType = 'weapon' | 'armor' | 'shield' | 'gear' | 'tool' | 'potion' | 'scroll' | 'ammo' | 'food' | 'wear' | 'ring' | 'rod' | 'staff' | 'wand' | 'wondrous';
/** Where an item can be worn or held (shared/equip.ts). */
export type Slot = 'head' | 'cloak' | 'body' | 'hands' | 'feet' | 'amulet' | 'ring1' | 'ring2' | 'main' | 'off' | 'ranged';
export const SLOTS: Slot[] = ['head', 'amulet', 'cloak', 'body', 'hands', 'feet', 'ring1', 'ring2', 'main', 'off', 'ranged'];

export interface ItemDef {
  key: string;
  name: string; // English (matching, the AI); people see t(`item.<key>`)
  de: string;
  type: ItemType;
  cost: number; // gp
  wt: number; // lb
  cat?: 'simple' | 'martial'; // weapons
  dmg?: string; // "1d8 slashing"
  props?: string[]; // finesse, light, heavy, two-handed, reach, loading, thrown, ammunition, versatile 1d10, range 80/320
  armor?: 'light' | 'medium' | 'heavy';
  ac?: number; // armor base AC (shield: the bonus)
  dexCap?: number; // medium armor: 2; heavy: 0; light: none
  str?: number; // heavy armor: STR needed, else speed -10
  stealth?: boolean; // disadvantage on Stealth
  wear?: Slot; // wearables: head, cloak, hands, feet, amulet, ring
  acBonus?: number; // ring/cloak of protection
  heal?: string; // potions: hit points regained when drunk
  ico: string; // icon name: client tries icon_item_<ico>, icon_<ico>, then `ico2`, then the borrowed icons
  ico2?: string; // a drawn icon to show until `ico` is drawn (magic items: the base item's or the type's)
  also?: string[]; // more names to find it by (English, lower case)
  // magic items (shared/magic/data.ts; rules in shared/magic.ts and server/rules/magic.ts)
  rarity?: Rarity;
  mtype?: MagicType; // the DMG category (a staff is a 'weapon' to equip, 'staff' to show)
  attune?: boolean | string; // needs attunement; a string limits who: 'caster', 'cls:bard,cleric', 'align:good', 'race:dwarf'
  plus?: number; // +N built in (findItem reports it as `magic`)
  fx?: Fx;
  rider?: string;
  vs?: MagicOpts['vs'];
  crit?: MagicOpts['crit'];
  charges?: MagicOpts['charges'];
  spells?: ItemSpell[];
  potion?: PotionFx;
  use?: MagicOpts['use'];
  book?: MagicOpts['book'];
  scroll?: number;
}

const D: ItemDef[] = [];
const add = (d: ItemDef) => D.push(d);
// a weapon: key, en, de, cat, gp, lb, damage, props ('finesse light thrown range 20/60'), icon
function w(key: string, name: string, de: string, cat: 'simple' | 'martial', cost: number, wt: number, dmg: string, props: string, ico: string, also?: string[]) {
  const p = props.split(',').map(s => s.trim()).filter(Boolean);
  add({ key, name, de, type: 'weapon', cat, cost, wt, dmg, props: p, ico, also });
}
// simple melee
w('club', 'Club', 'Knüppel', 'simple', 0.1, 2, '1d4 bludgeoning', 'light', 'mace');
w('dagger', 'Dagger', 'Dolch', 'simple', 2, 1, '1d4 piercing', 'finesse, light, thrown, range 20/60', 'dagger', ['knife']);
w('greatclub', 'Greatclub', 'Zweihandknüppel', 'simple', 0.2, 10, '1d8 bludgeoning', 'two-handed', 'mace');
w('handaxe', 'Handaxe', 'Handaxt', 'simple', 5, 2, '1d6 slashing', 'light, thrown, range 20/60', 'handaxe');
w('javelin', 'Javelin', 'Wurfspeer', 'simple', 0.5, 2, '1d6 piercing', 'thrown, range 30/120', 'spear');
w('light-hammer', 'Light hammer', 'Leichter Hammer', 'simple', 2, 2, '1d4 bludgeoning', 'light, thrown, range 20/60', 'warhammer');
w('mace', 'Mace', 'Streitkolben', 'simple', 5, 4, '1d6 bludgeoning', '', 'mace');
w('quarterstaff', 'Quarterstaff', 'Kampfstab', 'simple', 0.2, 4, '1d6 bludgeoning', 'versatile 1d8', 'quarterstaff', ['staff']);
w('sickle', 'Sickle', 'Sichel', 'simple', 1, 2, '1d4 slashing', 'light', 'shortsword');
w('spear', 'Spear', 'Speer', 'simple', 1, 3, '1d6 piercing', 'thrown, range 20/60, versatile 1d8', 'spear');
// simple ranged
w('light-crossbow', 'Light crossbow', 'Leichte Armbrust', 'simple', 25, 5, '1d8 piercing', 'ammunition, range 80/320, loading, two-handed', 'crossbow', ['crossbow']);
w('dart', 'Dart', 'Wurfpfeil', 'simple', 0.05, 0.25, '1d4 piercing', 'finesse, thrown, range 20/60', 'dagger');
w('shortbow', 'Shortbow', 'Kurzbogen', 'simple', 25, 2, '1d6 piercing', 'ammunition, range 80/320, two-handed', 'shortbow', ['short bow']);
w('sling', 'Sling', 'Schleuder', 'simple', 0.1, 0, '1d4 bludgeoning', 'ammunition, range 30/120', 'sling');
// martial melee
w('battleaxe', 'Battleaxe', 'Streitaxt', 'martial', 10, 4, '1d8 slashing', 'versatile 1d10', 'greataxe', ['battle axe']);
w('flail', 'Flail', 'Flegel', 'martial', 10, 2, '1d8 bludgeoning', '', 'mace');
w('glaive', 'Glaive', 'Glefe', 'martial', 20, 6, '1d10 slashing', 'heavy, reach, two-handed', 'spear');
w('greataxe', 'Greataxe', 'Zweihandaxt', 'martial', 30, 7, '1d12 slashing', 'heavy, two-handed', 'greataxe', ['great axe']);
w('greatsword', 'Greatsword', 'Zweihandschwert', 'martial', 50, 6, '2d6 slashing', 'heavy, two-handed', 'longsword', ['great sword']);
w('halberd', 'Halberd', 'Hellebarde', 'martial', 20, 6, '1d10 slashing', 'heavy, reach, two-handed', 'spear');
w('lance', 'Lance', 'Lanze', 'martial', 10, 6, '1d12 piercing', 'reach', 'spear');
w('longsword', 'Longsword', 'Langschwert', 'martial', 15, 3, '1d8 slashing', 'versatile 1d10', 'longsword', ['long sword', 'sword']);
w('maul', 'Maul', 'Zweihandhammer', 'martial', 10, 10, '2d6 bludgeoning', 'heavy, two-handed', 'warhammer');
w('morningstar', 'Morningstar', 'Morgenstern', 'martial', 15, 4, '1d8 piercing', '', 'mace', ['morning star']);
w('pike', 'Pike', 'Pike', 'martial', 5, 18, '1d10 piercing', 'heavy, reach, two-handed', 'spear');
w('rapier', 'Rapier', 'Rapier', 'martial', 25, 2, '1d8 piercing', 'finesse', 'shortsword');
w('scimitar', 'Scimitar', 'Krummsäbel', 'martial', 25, 3, '1d6 slashing', 'finesse, light', 'shortsword');
w('shortsword', 'Shortsword', 'Kurzschwert', 'martial', 10, 2, '1d6 piercing', 'finesse, light', 'shortsword', ['short sword']);
w('trident', 'Trident', 'Dreizack', 'martial', 5, 4, '1d6 piercing', 'thrown, range 20/60, versatile 1d8', 'spear');
w('war-pick', 'War pick', 'Kriegspicke', 'martial', 5, 2, '1d8 piercing', '', 'warhammer');
w('warhammer', 'Warhammer', 'Kriegshammer', 'martial', 15, 2, '1d8 bludgeoning', 'versatile 1d10', 'warhammer', ['war hammer']);
w('whip', 'Whip', 'Peitsche', 'martial', 2, 3, '1d4 slashing', 'finesse, reach', 'generic_item');
// martial ranged
w('blowgun', 'Blowgun', 'Blasrohr', 'martial', 10, 1, '1 piercing', 'ammunition, range 25/100, loading', 'generic_item');
w('hand-crossbow', 'Hand crossbow', 'Handarmbrust', 'martial', 75, 3, '1d6 piercing', 'ammunition, range 30/120, light, loading', 'crossbow');
w('heavy-crossbow', 'Heavy crossbow', 'Schwere Armbrust', 'martial', 50, 18, '1d10 piercing', 'ammunition, range 100/400, heavy, loading, two-handed', 'crossbow');
w('longbow', 'Longbow', 'Langbogen', 'martial', 50, 2, '1d8 piercing', 'ammunition, range 150/600, heavy, two-handed', 'shortbow', ['long bow']);
w('net', 'Net', 'Netz', 'martial', 1, 3, '0 bludgeoning', 'thrown, range 5/15', 'rope');

// armor: key, en, de, kind, gp, lb, AC, dex cap, str, stealth, icon
function a(key: string, name: string, de: string, armor: 'light' | 'medium' | 'heavy', cost: number, wt: number, ac: number, ico: string, o: { str?: number; stealth?: boolean } = {}) {
  add({ key, name, de, type: 'armor', armor, cost, wt, ac, ...(armor === 'medium' ? { dexCap: 2 } : armor === 'heavy' ? { dexCap: 0 } : {}), ...o, ico });
}
a('padded', 'Padded armor', 'Gepolsterte Rüstung', 'light', 5, 8, 11, 'leather_armor', { stealth: true });
a('leather', 'Leather armor', 'Lederrüstung', 'light', 10, 10, 11, 'leather_armor');
a('studded-leather', 'Studded leather', 'Beschlagenes Leder', 'light', 45, 13, 12, 'leather_armor');
a('hide', 'Hide armor', 'Fellrüstung', 'medium', 10, 12, 12, 'leather_armor');
a('chain-shirt', 'Chain shirt', 'Kettenhemd', 'medium', 50, 20, 13, 'chain_mail');
a('scale-mail', 'Scale mail', 'Schuppenpanzer', 'medium', 50, 45, 14, 'chain_mail', { stealth: true });
a('breastplate', 'Breastplate', 'Brustplatte', 'medium', 400, 20, 14, 'plate_armor');
a('half-plate', 'Half plate', 'Halbplatte', 'medium', 750, 40, 15, 'plate_armor', { stealth: true });
a('ring-mail', 'Ring mail', 'Ringpanzer', 'heavy', 30, 40, 14, 'chain_mail', { stealth: true });
a('chain-mail', 'Chain mail', 'Kettenpanzer', 'heavy', 75, 55, 16, 'chain_mail', { str: 13, stealth: true });
a('splint', 'Splint armor', 'Schienenpanzer', 'heavy', 200, 60, 17, 'plate_armor', { str: 15, stealth: true });
a('plate', 'Plate armor', 'Ritterrüstung', 'heavy', 1500, 65, 18, 'plate_armor', { str: 15, stealth: true });
add({ key: 'shield', name: 'Shield', de: 'Schild', type: 'shield', cost: 10, wt: 6, ac: 2, ico: 'shield' });

// gear, tools, food, wearables: key, en, de, type, gp, lb, icon
const g = (key: string, name: string, de: string, type: ItemType, cost: number, wt: number, ico: string, more: Partial<ItemDef> = {}) => add({ key, name, de, type, cost, wt, ico, ...more });
g('backpack', 'Backpack', 'Rucksack', 'gear', 2, 5, 'backpack');
g('bedroll', 'Bedroll', 'Schlafsack', 'gear', 1, 7, 'bedroll');
g('blanket', 'Blanket', 'Decke', 'gear', 0.5, 3, 'bedroll');
g('book', 'Book', 'Buch', 'gear', 25, 5, 'book', { also: ['prayer book'] });
g('caltrops', 'Caltrops (bag of 20)', 'Krähenfüße (20)', 'gear', 1, 2, 'generic_item', { also: ['caltrops'] });
g('candle', 'Candle', 'Kerze', 'gear', 0.01, 0, 'candle');
g('goodberry', 'Goodberry', 'Gutbeere', 'gear', 0, 0, 'generic_item', { heal: '1', also: ['goodberries'] }); // Goodberry: eating one (an action) heals 1
g('chain', 'Chain (10 feet)', 'Kette (3 m)', 'gear', 5, 10, 'rope', { also: ['chain'] });
g('chalk', 'Chalk', 'Kreide', 'gear', 0.01, 0, 'generic_item');
g('component-pouch', 'Component pouch', 'Materialkomponentenbeutel', 'gear', 25, 2, 'component_pouch');
g('crowbar', 'Crowbar', 'Brecheisen', 'gear', 2, 5, 'crowbar');
g('arcane-focus', 'Arcane focus', 'Arkaner Fokus', 'gear', 10, 1, 'crystal_ball', { also: ['crystal', 'orb', 'wand'] });
g('druidic-focus', 'Druidic focus', 'Druidenfokus', 'gear', 1, 0, 'magic_staff', { also: ['sprig of mistletoe', 'totem'] });
g('fishing-tackle', 'Fishing tackle', 'Angelzeug', 'gear', 1, 4, 'rope');
g('flask', 'Flask', 'Flasche', 'gear', 0.02, 1, 'oil_flask', { also: ['bottle'] });
g('grappling-hook', 'Grappling hook', 'Enterhaken', 'gear', 2, 4, 'rope');
g('hammer', 'Hammer', 'Hammer', 'gear', 1, 3, 'warhammer');
g('holy-symbol', 'Holy symbol', 'Heiliges Symbol', 'gear', 5, 1, 'holy_symbol', { also: ['amulet of', 'emblem', 'reliquary'] });
g('hourglass', 'Hourglass', 'Sanduhr', 'gear', 25, 1, 'generic_item');
g('ink', 'Ink and pen', 'Tinte und Feder', 'gear', 10.02, 0, 'ink_quill', { also: ['ink', 'quill'] });
g('lamp', 'Lamp', 'Lampe', 'gear', 0.5, 1, 'lantern');
g('lantern', 'Hooded lantern', 'Blendlaterne', 'gear', 5, 2, 'lantern', { also: ['lantern'] });
g('lock', 'Lock', 'Schloss', 'gear', 10, 1, 'key');
g('magnifying-glass', 'Magnifying glass', 'Vergrößerungsglas', 'gear', 100, 0, 'crystal_ball');
g('manacles', 'Manacles', 'Handschellen', 'gear', 2, 6, 'rope');
g('mess-kit', 'Mess kit', 'Essgeschirr', 'gear', 0.2, 1, 'generic_item');
g('mirror', 'Steel mirror', 'Stahlspiegel', 'gear', 5, 0.5, 'generic_item', { also: ['mirror'] });
g('oil', 'Flask of oil', 'Ölflasche', 'gear', 0.1, 1, 'oil', { also: ['oil'] });
g('paper', 'Paper (one sheet)', 'Papier (ein Blatt)', 'gear', 0.2, 0, 'scroll', { also: ['paper', 'parchment'] });
g('pick', "Miner's pick", 'Spitzhacke', 'gear', 2, 10, 'shovel', { also: ['pickaxe'] });
g('piton', 'Piton', 'Kletterhaken', 'gear', 0.05, 0.25, 'generic_item');
g('pole', 'Pole (10 feet)', 'Stange (3 m)', 'gear', 0.05, 7, 'quarterstaff', { also: ['10-foot pole', 'pole'] });
g('pot', 'Iron pot', 'Eisentopf', 'gear', 2, 10, 'generic_item');
g('pouch', 'Pouch', 'Beutel', 'gear', 0.5, 1, 'coin_pouch', { also: ['purse'] });
g('ram', 'Portable ram', 'Tragbarer Rammbock', 'gear', 4, 35, 'warhammer');
g('rope', 'Hempen rope (50 feet)', 'Hanfseil (15 m)', 'gear', 1, 10, 'rope', { also: ['rope'] });
g('sack', 'Sack', 'Sack', 'gear', 0.01, 0.5, 'backpack');
g('shovel', 'Shovel', 'Schaufel', 'gear', 2, 5, 'shovel');
g('signal-whistle', 'Signal whistle', 'Signalpfeife', 'gear', 0.05, 0, 'generic_item', { also: ['whistle'] });
g('spellbook', 'Spellbook', 'Zauberbuch', 'gear', 50, 3, 'spellbook');
g('tent', 'Tent (two-person)', 'Zelt (2 Personen)', 'gear', 2, 20, 'bedroll', { also: ['tent'] });
g('tinderbox', 'Tinderbox', 'Zunderkästchen', 'gear', 0.5, 1, 'tinderbox');
g('torch', 'Torch', 'Fackel', 'gear', 0.01, 1, 'torch');
g('vial', 'Vial', 'Phiole', 'gear', 1, 0, 'mana_potion');
g('waterskin', 'Waterskin', 'Wasserschlauch', 'gear', 0.2, 5, 'waterskin');
g('whetstone', 'Whetstone', 'Wetzstein', 'gear', 0.01, 1, 'generic_item');
g('rations', 'Rations (1 day)', 'Tagesration', 'food', 0.5, 2, 'rations', { also: ['rations', 'ration', 'bread', 'loaf'] });
g('ale', 'Ale (mug)', 'Bier (Krug)', 'food', 0.04, 1, 'generic_item', { also: ['ale', 'beer'] });
g('wine', 'Wine (bottle)', 'Wein (Flasche)', 'food', 0.2, 1.5, 'oil_flask', { also: ['wine'] });
g('clothes', "Traveler's clothes", 'Reisekleidung', 'gear', 2, 4, 'clothes', { also: ['clothes', 'robe', 'apron'] });
// tools
g('thieves-tools', "Thieves' tools", 'Diebeswerkzeug', 'tool', 25, 1, 'thieves_tools', { also: ['lockpicks', 'picks'] });
g('healers-kit', "Healer's kit", 'Heilerausrüstung', 'tool', 5, 3, 'healers_kit');
g('herbalism-kit', 'Herbalism kit', 'Kräuterkundeausrüstung', 'tool', 5, 3, 'healers_kit');
g('disguise-kit', 'Disguise kit', 'Verkleidungsausrüstung', 'tool', 25, 3, 'generic_item');
g('forgery-kit', 'Forgery kit', 'Fälscherausrüstung', 'tool', 15, 5, 'ink_quill');
g('poisoners-kit', "Poisoner's kit", 'Giftmischerausrüstung', 'tool', 50, 2, 'poison_vial');
g('smiths-tools', "Smith's tools", 'Schmiedewerkzeug', 'tool', 20, 8, 'warhammer');
g('tinkers-tools', "Tinker's tools", 'Bastlerwerkzeug', 'tool', 50, 10, 'generic_item');
g('cooks-utensils', "Cook's utensils", 'Kochutensilien', 'tool', 1, 8, 'generic_item', { also: ['rolling pin', 'cooking'] });
g('navigators-tools', "Navigator's tools", 'Navigationswerkzeug', 'tool', 25, 2, 'map');
g('dice-set', 'Dice set', 'Würfelspiel', 'tool', 0.1, 0, 'generic_item', { also: ['dice'] });
g('playing-cards', 'Playing card set', 'Kartenspiel', 'tool', 0.5, 0, 'scroll', { also: ['cards'] });
g('lute', 'Lute', 'Laute', 'tool', 35, 2, 'lute');
g('flute', 'Flute', 'Flöte', 'tool', 2, 1, 'generic_item');
g('drum', 'Drum', 'Trommel', 'tool', 6, 3, 'generic_item');
// potions, scrolls, alchemy (thrown flasks are handled by shared/hotbar.ts throwablesOf)
g('potion-healing', 'Potion of healing', 'Heiltrank', 'potion', 50, 0.5, 'potion_healing', { heal: '2d4+2', also: ['healing potion'], rarity: 'common', mtype: 'potion' });
g('potion-greater-healing', 'Potion of greater healing', 'Großer Heiltrank', 'potion', 150, 0.5, 'potion_healing', { heal: '4d4+4', also: ['greater healing'], rarity: 'uncommon', mtype: 'potion' });
g('potion-superior-healing', 'Potion of superior healing', 'Überlegener Heiltrank', 'potion', 450, 0.5, 'potion_healing', { heal: '8d4+8', also: ['superior healing'], rarity: 'rare', mtype: 'potion' });
g('antitoxin', 'Antitoxin', 'Gegengift', 'potion', 50, 0, 'poison_vial');
g('acid', 'Acid (vial)', 'Säure (Phiole)', 'potion', 25, 1, 'poison_vial', { also: ['acid'] });
g('alchemists-fire', "Alchemist's fire", 'Alchemistenfeuer', 'potion', 50, 1, 'poison_vial', { also: ['alchemist fire'] });
g('holy-water', 'Holy water (flask)', 'Weihwasser (Flasche)', 'potion', 25, 1, 'mana_potion', { also: ['holy water'] });
g('poison', 'Basic poison (vial)', 'Einfaches Gift (Phiole)', 'potion', 100, 0, 'poison_vial', { also: ['poison'] });
g('scroll', 'Spell scroll', 'Zauberschriftrolle', 'scroll', 50, 0, 'scroll', { also: ['scroll'] });
// ammunition (one piece; shops sell them in stacks)
g('arrow', 'Arrow', 'Pfeil', 'ammo', 0.05, 0.05, 'arrows', { also: ['arrows'] });
g('bolt', 'Crossbow bolt', 'Armbrustbolzen', 'ammo', 0.05, 0.075, 'bolts', { also: ['bolts', 'bolt'] });
g('bullet', 'Sling bullet', 'Schleuderkugel', 'ammo', 0.002, 0.075, 'gem', { also: ['sling bullets', 'bullet'] });
g('needle', 'Blowgun needle', 'Blasrohrnadel', 'ammo', 0.02, 0.02, 'dagger', { also: ['needles'] });
// wearables (no rules of their own) and simple magic items
g('hat', 'Hat', 'Hut', 'wear', 0.5, 0.5, 'helmet', { wear: 'head', also: ['hood', 'cap'] });
g('helmet', 'Helmet', 'Helm', 'wear', 10, 3, 'helmet', { wear: 'head' });
g('cloak', 'Cloak', 'Umhang', 'wear', 1, 3, 'cloak', { wear: 'cloak', also: ['cape'] });
g('gloves', 'Gloves', 'Handschuhe', 'wear', 0.5, 0.5, 'gloves', { wear: 'hands', also: ['gauntlets'] });
g('boots', 'Boots', 'Stiefel', 'wear', 1, 2, 'boots', { wear: 'feet' });
g('amulet', 'Amulet', 'Amulett', 'wear', 5, 0, 'amulet', { wear: 'amulet', also: ['necklace', 'pendant'] });
g('ring', 'Ring', 'Ring', 'wear', 5, 0, 'ring', { wear: 'ring1' });
g('gem', 'Gemstone', 'Edelstein', 'gear', 50, 0, 'gem', { also: ['gem', 'ruby', 'emerald', 'sapphire', 'diamond'] });
g('key', 'Key', 'Schlüssel', 'gear', 0, 0, 'key');
// costly material components (shared/gear.ts COMPONENTS: which spell needs which, and which are used up)
const mc = (key: string, name: string, de: string, cost: number, ico = 'gem') => g(key, name, de, 'gear', cost, 0, ico);
mc('diamond-50', 'Diamond (50 gp)', 'Diamant (50 GM)', 50);
mc('diamond-300', 'Diamond (300 gp)', 'Diamant (300 GM)', 300);
mc('diamond-500', 'Diamond (500 gp)', 'Diamant (500 GM)', 500);
mc('diamond-dust-25', 'Diamond dust (25 gp)', 'Diamantstaub (25 GM)', 25);
mc('diamond-dust-100', 'Diamond dust (100 gp)', 'Diamantstaub (100 GM)', 100);
mc('diamond-dust-200', 'Diamond dust and incense (200 gp)', 'Diamantstaub und Weihrauch (200 GM)', 200);
mc('pearl-100', 'Pearl (100 gp)', 'Perle (100 GM)', 100);
mc('black-pearl-500', 'Black pearl (500 gp)', 'Schwarze Perle (500 GM)', 500);
mc('ruby-dust-50', 'Ruby dust (50 gp)', 'Rubinstaub (50 GM)', 50);
mc('ruby-dust-1000', 'Ruby dust (1,000 gp)', 'Rubinstaub (1.000 GM)', 1000);
mc('gold-dust-25', 'Gold dust (25 gp)', 'Goldstaub (25 GM)', 25);
mc('jade-dust-10', 'Jade dust (10 gp)', 'Jadestaub (10 GM)', 10);
mc('jade-dust-25', 'Jade dust (25 gp)', 'Jadestaub (25 GM)', 25);
mc('agate-1000', 'Agate (1,000 gp)', 'Achat (1.000 GM)', 1000);
mc('jewel-1000', 'Jewel (1,000 gp)', 'Juwel (1.000 GM)', 1000);
mc('sapphire-1000', 'Sapphire (1,000 gp)', 'Saphir (1.000 GM)', 1000);
mc('familiar-herbs', 'Charcoal, incense and herbs (10 gp)', 'Holzkohle, Weihrauch und Kräuter (10 GM)', 10, 'generic_item');
mc('incense-25', 'Incense and offering (25 gp)', 'Weihrauch und Opfergabe (25 GM)', 25, 'generic_item');
mc('incense-250', 'Incense (250 gp)', 'Weihrauch (250 GM)', 250, 'generic_item');
mc('hallow-oils', 'Herbs, oils and incense (1,000 gp)', 'Kräuter, Öle und Weihrauch (1.000 GM)', 1000, 'oil_flask');
mc('rare-unguents', 'Rare oils and unguents (1,000 gp)', 'Seltene Öle und Salben (1.000 GM)', 1000, 'oil_flask');
mc('silver-iron-100', 'Powdered silver and iron (100 gp)', 'Silber- und Eisenpulver (100 GM)', 100, 'generic_item');
mc('lead-ink', 'Lead-based ink (10 gp)', 'Bleitinte (10 GM)', 10, 'ink_quill');
mc('rare-chalks', 'Rare chalks and inks (50 gp)', 'Seltene Kreiden und Tinten (50 GM)', 50, 'ink_quill');
mc('augury-tokens', 'Marked sticks and bones (25 gp)', 'Markierte Stäbchen und Knochen (25 GM)', 25, 'generic_item');
mc('platinum-rings', 'Platinum rings (pair, 100 gp)', 'Platinringe (Paar, 100 GM)', 100, 'ring');
mc('scrying-focus', 'Scrying focus (1,000 gp)', 'Ausspähfokus (1.000 GM)', 1000, 'crystal_ball');
mc('divining-tools', 'Divining tools (100 gp)', 'Wahrsagewerkzeug (100 GM)', 100, 'generic_item');
mc('ivory-statuette', 'Ivory statuette (1,500 gp)', 'Elfenbeinstatuette (1.500 GM)', 1500, 'generic_item');
mc('feast-bowl', 'Gem-encrusted bowl (1,000 gp)', 'Edelsteinbesetzte Schale (1.000 GM)', 1000, 'generic_item');
mc('gem-vessel', 'Gem vessel (500 gp)', 'Edelsteingefäß (500 GM)', 500);
mc('secret-chest', 'Exquisite chest and replica (5,050 gp)', 'Kostbare Truhe mit Nachbildung (5.050 GM)', 5050, 'backpack');
// 7th-9th level spells
mc('diamond-1000', 'Diamond (1,000 gp)', 'Diamant (1.000 GM)', 1000);
mc('diamond-5000', 'Diamond (5,000 gp)', 'Diamant (5.000 GM)', 5000);
mc('diamonds-25000', 'Diamonds (25,000 gp)', 'Diamanten (25.000 GM)', 25000);
mc('ruby-dust-1500', 'Ruby dust (1,500 gp)', 'Rubinstaub (1.500 GM)', 1500);
mc('gem-dust-5000', 'Gem dust (5,000 gp)', 'Edelsteinstaub (5.000 GM)', 5000);
mc('opal-dust-1000', 'Diamond and opal dust (1,000 gp)', 'Diamant- und Opalstaub (1.000 GM)', 1000);
mc('jacinth-1000', 'Jacinth (1,000 gp)', 'Hyazinth (1.000 GM)', 1000);
mc('forked-rod', 'Forked metal rod (250 gp)', 'Gegabelter Metallstab (250 GM)', 250, 'generic_item');
mc('reliquary-1000', 'Tiny reliquary (1,000 gp)', 'Winziges Reliquiar (1.000 GM)', 1000, 'amulet');
mc('jade-circlet', 'Jade circlet (1,500 gp)', 'Jadereif (1.500 GM)', 1500, 'ring');

/* -------------------------------------------------------------------- magic items */

/** Prices by rarity (DMG ranges, a round middle); consumables (potions, scrolls, ammunition) cost half. */
export const RARITY_COST: Record<Rarity, number> = { common: 100, uncommon: 400, rare: 4000, 'very rare': 40000, legendary: 200000, artifact: 0 };
// the icon to show until an item's own one is drawn, by type
const TYPE_ICO: Record<string, string> = { ring: 'ring', rod: 'magic_staff', staff: 'quarterstaff', wand: 'magic_staff', potion: 'potion_healing', scroll: 'scroll', ammo: 'arrows' };
const WEAR_ICO: Record<string, string> = { head: 'helmet', cloak: 'cloak', hands: 'gloves', feet: 'boots', amulet: 'amulet', ring1: 'ring' };
const BASES = Object.fromEntries(D.map(d => [d.key, d]));
for (const [key, name, de, rarity, mtype, attune, o = {}] of MAGIC_ROWS) {
  const base = o.base ? BASES[o.base] : undefined;
  const consumable = mtype === 'potion' || mtype === 'scroll' || mtype === 'ammo';
  const type: ItemType = base ? base.type : mtype === 'wondrous' ? (o.wear ? 'wear' : 'gear') : mtype === 'ring' ? 'ring' : mtype;
  const { base: _b, cost, wt, also, ...rest } = o;
  const old = D.findIndex(d => d.key === key); // a PHB-era entry with the same key is replaced
  if (old >= 0) D.splice(old, 1);
  add({
    ...(base ? { cat: base.cat, dmg: base.dmg, props: base.props, armor: base.armor, ac: base.ac, dexCap: base.dexCap, str: base.str, stealth: base.stealth } : {}),
    ...rest, key, name, de, type, rarity, mtype, ...(attune ? { attune } : {}),
    cost: cost ?? (consumable ? RARITY_COST[rarity] / 2 : RARITY_COST[rarity]),
    wt: wt ?? base?.wt ?? (mtype === 'potion' ? 0.5 : mtype === 'staff' ? 4 : mtype === 'wondrous' ? 1 : 0),
    ico: key.replace(/-/g, '_'), ico2: base?.ico || TYPE_ICO[mtype] || (o.wear && WEAR_ICO[o.wear]) || 'gem',
    ...(also ? { also } : {}),
  });
}
// Mithral: no STR need, no Stealth disadvantage; Elven chain: no Stealth disadvantage either
for (const k of ['mithral-armor', 'elven-chain']) {
  const d = D.find(x => x.key === k)!;
  delete d.str;
  delete d.stealth;
}

export const ITEMS: Record<string, ItemDef> = Object.fromEntries(D.map(d => [d.key, d]));
export const ITEM_LIST: readonly ItemDef[] = D;

/** Item names for the dictionaries (spread into shared/i18n/en.ts and de.ts). */
export const itemTexts = {
  en: Object.fromEntries(D.map(d => [`item.${d.key}`, d.name])) as Record<string, string>,
  de: Object.fromEntries(D.map(d => [`item.${d.key}`, d.de])) as Record<string, string>,
};

/* ------------------------------------------------------------- reading inventory lines */

/** "Potion of healing (3)" -> { name: "Potion of healing", n: 3 }; "3 vials of acid" -> n 3; "Rope" -> n 1. */
export function parseLine(line: string): { name: string; n: number } {
  const s = String(line).trim();
  let m = /^(.*?)\s*\((\d+)\)$/.exec(s);
  if (m) return { name: m[1], n: +m[2] };
  m = /^(.*?)\s+[x×](\d+)$/i.exec(s);
  if (m) return { name: m[1], n: +m[2] };
  m = /^(\d+)\s*[x×]?\s+(.+)$/i.exec(s);
  if (m && +m[1] > 0) return { name: m[2], n: +m[1] };
  return { name: s, n: 1 };
}
export const lineOf = (name: string, n: number) => (n > 1 ? `${name} (${n})` : name);

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const KEYS = D.flatMap(d => [d.name, d.de, ...(d.also || [])].map(k => ({ d, k: k.toLowerCase(), re: new RegExp(`(^|[^a-zäöüß])${esc(k.toLowerCase())}(e?s)?(?![a-zäöüß])`) })));

/** The catalog item in a name ("Rusty longsword" -> longsword), and its magic bonus ("+1 Shield" -> 1).
 *  The match that starts first wins, then the longer one. */
export function findItem(text: string): { def: ItemDef; magic: number } | undefined {
  let s = parseLine(text).name.toLowerCase().replace(/"/g, '').trim();
  const whole = ITEMS[s] || KEYS.find(x => x.k === s)?.d; // "Arrow +1", "Rod of the pact keeper +2": a catalog name
  if (whole) return { def: whole, magic: whole.plus || 0 };
  const mm = /(^|\s)\+(\d)\b/.exec(s);
  let magic = mm ? +mm[2] : 0;
  if (mm) s = s.replace(mm[0], ' ').trim();
  const f = findLoose(s);
  if (f && !mm) magic = f.plus || 0;
  return f && { def: f, magic };
}

function findLoose(s: string): ItemDef | undefined {
  if (ITEMS[s]) return ITEMS[s];
  const exact = KEYS.find(x => x.k === s);
  if (exact) return exact.d;
  let best: { d: ItemDef; at: number; len: number } | undefined;
  for (const x of KEYS) {
    const m = x.re.exec(s);
    if (!m) continue;
    const at = m.index + m[1].length;
    if (!best || at < best.at || (at === best.at && x.k.length > best.len)) best = { d: x.d, at, len: x.k.length };
  }
  return best?.d;
}
export const defOf = (text: string) => findItem(text)?.def;

/** A catalog item for a name typed by the DM or the AI: key, exact name (English, German or alias), then the
 *  item whose name contains it (a prefix first, then the shortest), then one containing all its words.
 *  Unlike findItem it never reads "Wand of fireball" as an arcane focus "wand". */
export function matchItem(q: string): ItemDef | undefined {
  const s = parseLine(q).name.trim().toLowerCase();
  if (!s) return;
  const exact = ITEMS[s] || ITEMS[s.replace(/\s+/g, '-')] || KEYS.find(x => x.k === s)?.d;
  if (exact) return exact;
  const names = (d: ItemDef) => [d.name, d.de, ...(d.also || [])].map(x => x.toLowerCase());
  const has = D.filter(d => names(d).some(n => n.includes(s)));
  if (has.length) return has.sort((a, b) => Number(!names(b).some(n => n.startsWith(s))) - Number(!names(a).some(n => n.startsWith(s))) || a.name.length - b.name.length)[0];
  const words = s.split(/\W+/).filter(w => w.length > 2);
  return words.length ? D.filter(d => words.every(w => names(d).some(n => n.includes(w)))).sort((a, b) => a.name.length - b.name.length)[0] : undefined;
}

/** The inventory index of an item given as an index, an exact line, its name, or loosely; -1 if none. */
export function findLine(inv: string[], item: unknown): number {
  if (typeof item === 'number' || (typeof item === 'string' && /^\d+$/.test(item))) return +item < inv.length ? +item : -1;
  const q = String(item ?? '').trim().toLowerCase();
  if (!q) return -1;
  const base = (l: string) => parseLine(l).name.toLowerCase();
  let i = inv.findIndex(l => l.toLowerCase() === q || base(l) === parseLine(q).name);
  if (i < 0) {
    const k = defOf(q)?.key;
    if (k) i = inv.findIndex(l => defOf(l)?.key === k);
  }
  if (i < 0) i = inv.findIndex(l => base(l).includes(parseLine(q).name));
  return i;
}

/** Adds n of an item, stacking onto a line with the same name. */
export function addItem(inv: string[], name: string, n = 1) {
  const nm = parseLine(name).name;
  const i = inv.findIndex(l => parseLine(l).name.toLowerCase() === nm.toLowerCase());
  if (i >= 0) inv[i] = lineOf(nm, parseLine(inv[i]).n + n);
  else inv.push(lineOf(nm, n));
}

/** Takes n from line i; false (and no change) when there aren't that many. */
export function takeItem(inv: string[], i: number, n = 1): boolean {
  if (i < 0 || i >= inv.length || n < 1) return false;
  const { name, n: have } = parseLine(inv[i]);
  if (have < n) return false;
  if (have === n) inv.splice(i, 1);
  else inv[i] = lineOf(name, have - n);
  return true;
}


/** Total weight in lb (unknown items weigh nothing). */
export const weightOf = (inv: string[]) => Math.round(inv.reduce((sum, l) => sum + (defOf(l)?.wt || 0) * parseLine(l).n, 0) * 100) / 100;

/* -------------------------------------------------------------------------- money */

/** gp (decimal) -> whole coins: 12.37 -> { gp: 12, sp: 3, cp: 7 }. */
export function coins(gp: number) {
  const cp = Math.max(0, Math.round((gp || 0) * 100));
  return { gp: Math.floor(cp / 100), sp: Math.floor((cp % 100) / 10), cp: cp % 10 };
}
/** Rounds to whole copper. */
export const cp = (gp: number) => Math.round(gp * 100) / 100;
/** "12 gp 3 sp 7 cp" (English, for logs and the AI); 0 -> "0 gp". */
export function coinText(gp: number) {
  const c = coins(gp);
  const parts = [c.gp && `${c.gp} gp`, c.sp && `${c.sp} sp`, c.cp && `${c.cp} cp`].filter(Boolean);
  return parts.length ? parts.join(' ') : '0 gp';
}
/** Value of an item line's single piece, gp (a mundane item's +1 adds 500 gp per plus as a rough guide;
 *  magic items cost what their rarity says). */
export const valueOf = (text: string) => {
  const f = findItem(text);
  return f ? cp(f.def.cost + (f.def.rarity ? 0 : f.magic * 500)) : 0;
};
