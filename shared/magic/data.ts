// Magic items: every item of the Dungeon Master's Guide (2014) and the common magic items of Xanathar's
// Guide to Everything, as rows. shared/items.ts expands them into ItemDefs (a weapon or armor row copies
// its base item); the rules that read the extra fields are in shared/magic.ts (passive effects, attunement)
// and server/rules/magic.ts (hooks, charges, potions, scrolls). Descriptions: `item.<key>.text` in
// shared/magic/text-*.ts. A row without mechanics fields is description-only: the DM adjudicates it.
//
// Row: key, English name, German name, rarity, type, attunement, options.
// attunement: false, true, or who may attune: 'caster', 'cls:bard,cleric', 'align:good', 'race:dwarf'.
import type { Ability } from '../types.ts';

export type Rarity = 'common' | 'uncommon' | 'rare' | 'very rare' | 'legendary' | 'artifact';
export const RARITIES: Rarity[] = ['common', 'uncommon', 'rare', 'very rare', 'legendary', 'artifact'];
export type MagicType = 'armor' | 'shield' | 'weapon' | 'ammo' | 'potion' | 'scroll' | 'ring' | 'rod' | 'staff' | 'wand' | 'wondrous';
type Slot = 'head' | 'cloak' | 'body' | 'hands' | 'feet' | 'amulet' | 'ring1';

/** Passive effects while the item works (worn or carried, and attuned when it needs it). */
export interface Fx {
  ac?: number; // AC bonus
  acNoArmor?: number; // AC bonus while wearing no armor (Robe of the Archmagi: +5 = 15 + DEX)
  acNoShield?: number; // AC bonus while wearing no armor and no shield (Bracers of Defense)
  acRanged?: number; // AC bonus against ranged attacks (Arrow-Catching Shield)
  save?: number; // bonus to every saving throw
  check?: number; // bonus to every ability check
  setAb?: Partial<Record<Ability, number>>; // the score becomes this unless it is higher (Gauntlets of Ogre Power)
  upAb?: Partial<Record<Ability, number>>; // the score goes up, to 20 at most (Ioun stones)
  resist?: string[]; // damage types at half; 'named' = the type in the item's name ("Ring of resistance (fire)")
  immune?: string[]; // damage types ignored
  condImmune?: string[]; // conditions that don't land
  speedMin?: number; // walking speed at least this (Boots of Striding and Springing)
  darkvision?: number; // ft
  spellDc?: number; // spell save DC bonus
  spellAtk?: number; // spell attack bonus
  adv?: string[]; // advantage on: skill keys ('stealth', 'perception'), 'init', ability keys for saves ('save:con')
  attackedDis?: boolean; // attacks against the wearer have disadvantage (Cloak of Displacement)
  spellAttackedDis?: boolean; // spell attacks against the wearer have disadvantage (Spellguard Shield)
  noCrit?: boolean; // critical hits against the wearer are normal hits (Adamantine Armor)
  hpPerLevel?: number; // maximum HP per level (Berserker Axe)
  bowDmg?: number; // damage with longbows and shortbows (Bracers of Archery)
  dexSaveCharge?: boolean; // a failed DEX save succeeds instead, for a charge (Ring of Evasion)
  spellSaveAdv?: boolean; // advantage on saving throws against spells (Scarab of Protection)
  necroSaveCharge?: boolean; // a failed save against necromancy or an undead succeeds, for a charge (Scarab of Protection)
  prof?: number; // proficiency bonus (Ioun Stone of Mastery)
}

/** A spell the item casts: for `cost` charges (0 = at will), or `per` times a day (back at dawn). */
export interface ItemSpell {
  key: string; // spell key (shared/spells)
  cost?: number; // charges (default 1)
  per?: number; // uses a day instead of charges
  level?: number; // cast at this level (default the spell's)
  maxLevel?: number; // one more charge per level above `level`, up to this (Wand of Fireballs: 3rd + charges)
  dc?: number; // save DC (default: the user's)
  atk?: number; // spell attack bonus (default: the user's)
  noConc?: boolean; // no concentration needed
}

/** A potion's effect when drunk. */
export interface PotionFx {
  heal?: string;
  temp?: number; // temporary HP
  conds?: string[]; // conditions on the drinker while it lasts; 'resist:<type>' (or 'resist:named'), 'setab:str:21'
  rounds?: number; // how long (600 = an hour)
  cures?: string[]; // conditions it ends
  dmg?: string; // damage to the drinker ("3d6 poison")
  save?: { ab: Ability; dc: number; cond: string }; // a failed save brings the condition (for `rounds`)
}

export interface MagicOpts {
  base?: string; // the catalog weapon or armor it is (copies damage, properties, AC)
  plus?: number; // +N to attack and damage rolls (weapons, ammunition) or to AC (armor, shields)
  wear?: Slot; // where it is worn (rings: ring1, either ring slot)
  fx?: Fx;
  rider?: string; // extra damage on every hit: "2d6 fire"
  vs?: { types: string[]; dmg: string; type?: string }; // extra damage against creature types (no type: the weapon's)
  crit?: { dmg?: string; type?: string; temp?: number; behead?: boolean }; // on a natural 20
  // regain at dawn; destroy: a 1 on the d20 after the last charge; gone: the last charge always ends it;
  // into: what it turns into then instead of vanishing (an item key or a plain name)
  charges?: { max: number; regain?: string; destroy?: boolean; gone?: boolean; into?: string };
  spells?: ItemSpell[];
  potion?: PotionFx;
  use?: 'slot' | 'pact-slot' | 'book'; // an action of its own: regain a spell slot (Pearl of Power), read a manual/tome
  book?: { ab: Ability; n: number }; // a manual or tome: the score and its maximum go up by n
  scroll?: number; // a spell scroll of this level (0 = cantrip)
  cost?: number; // gp, instead of the rarity's price
  wt?: number; // lb
  also?: string[]; // more names to find it by (lower case)
}

export type MagicRow = [key: string, name: string, de: string, rarity: Rarity, type: MagicType, attune: boolean | string, opts?: MagicOpts];

const C = 'common', U = 'uncommon', R = 'rare', V = 'very rare', L = 'legendary', A = 'artifact';
const rows: MagicRow[] = [];
const r = (...row: MagicRow) => void rows.push(row);
const caster = 'caster';

/* --------------------------------------------------------------- armor and shields */
r('adamantine-armor', 'Adamantine armor', 'Adamantrüstung', U, 'armor', false, { base: 'chain-mail', fx: { noCrit: true } });
r('armor-of-invulnerability', 'Armor of invulnerability', 'Rüstung der Unverwundbarkeit', L, 'armor', true, { base: 'plate', fx: { resist: ['bludgeoning', 'piercing', 'slashing'] } });
r('armor-of-resistance', 'Armor of resistance', 'Rüstung des Widerstands', R, 'armor', true, { base: 'chain-mail', fx: { resist: ['named'] } });
r('armor-of-vulnerability', 'Armor of vulnerability', 'Rüstung der Verwundbarkeit', R, 'armor', true, { base: 'plate', fx: { resist: ['named'] } });
r('arrow-catching-shield', 'Arrow-catching shield', 'Pfeilfangender Schild', R, 'shield', true, { base: 'shield', fx: { acRanged: 2 } });
r('animated-shield', 'Animated shield', 'Belebter Schild', V, 'shield', true, { base: 'shield' });
r('demon-armor', 'Demon armor', 'Dämonenrüstung', V, 'armor', true, { base: 'plate', plus: 1 });
r('dragon-scale-mail', 'Dragon scale mail', 'Drachenschuppenpanzer', V, 'armor', true, { base: 'scale-mail', plus: 1, fx: { resist: ['named'] } });
r('dwarven-plate', 'Dwarven plate', 'Zwergische Ritterrüstung', V, 'armor', false, { base: 'plate', plus: 2 });
r('elven-chain', 'Elven chain', 'Elfisches Kettenhemd', R, 'armor', false, { base: 'chain-shirt', plus: 1 });
r('glamoured-studded-leather', 'Glamoured studded leather', 'Verzauberte beschlagene Lederrüstung', R, 'armor', false, { base: 'studded-leather', plus: 1 });
r('mariners-armor', "Mariner's armor", 'Seefahrerrüstung', U, 'armor', false, { base: 'breastplate' });
r('mithral-armor', 'Mithral armor', 'Mithralrüstung', U, 'armor', false, { base: 'chain-mail' });
r('plate-armor-of-etherealness', 'Plate armor of etherealness', 'Ritterrüstung der Körperlosigkeit', L, 'armor', true, { base: 'plate' });
r('sentinel-shield', 'Sentinel shield', 'Wächterschild', U, 'shield', false, { base: 'shield', fx: { adv: ['init', 'perception'] } });
r('shield-of-missile-attraction', 'Shield of missile attraction', 'Schild der Geschossanziehung', R, 'shield', true, { base: 'shield', fx: { resist: ['named'] } });
r('spellguard-shield', 'Spellguard shield', 'Zauberwehrschild', V, 'shield', true, { base: 'shield', fx: { spellAttackedDis: true } });
// Xanathar's common armor
r('armor-of-gleaming', 'Armor of gleaming', 'Rüstung des Glanzes', C, 'armor', false, { base: 'chain-mail' });
r('cast-off-armor', 'Cast-off armor', 'Abwerfbare Rüstung', C, 'armor', false, { base: 'chain-shirt' });
r('smoldering-armor', 'Smoldering armor', 'Schwelende Rüstung', C, 'armor', false, { base: 'scale-mail' });
r('shield-of-expression', 'Shield of expression', 'Schild des Ausdrucks', C, 'shield', false, { base: 'shield' });

/* --------------------------------------------------------------- weapons */
r('berserker-axe', 'Berserker axe', 'Berserkeraxt', R, 'weapon', true, { base: 'battleaxe', plus: 1, fx: { hpPerLevel: 1 } });
r('dagger-of-venom', 'Dagger of venom', 'Giftdolch', R, 'weapon', false, { base: 'dagger', plus: 1 });
r('dancing-sword', 'Dancing sword', 'Tanzendes Schwert', V, 'weapon', true, { base: 'longsword' });
r('defender', 'Defender', 'Verteidiger', L, 'weapon', true, { base: 'longsword', plus: 3 });
r('dragon-slayer', 'Dragon slayer', 'Drachentöter', R, 'weapon', false, { base: 'longsword', plus: 1, vs: { types: ['dragon'], dmg: '3d6' } });
r('dwarven-thrower', 'Dwarven thrower', 'Zwergenwerfer', V, 'weapon', 'race:dwarf', { base: 'warhammer', plus: 3 });
r('flame-tongue', 'Flame tongue', 'Flammenzunge', R, 'weapon', true, { base: 'longsword', rider: '2d6 fire' });
r('frost-brand', 'Frost brand', 'Frostbrand', V, 'weapon', true, { base: 'longsword', rider: '1d6 cold', fx: { resist: ['fire'] } });
r('giant-slayer', 'Giant slayer', 'Riesentöter', R, 'weapon', false, { base: 'greataxe', plus: 1, vs: { types: ['giant'], dmg: '2d6' } });
r('hammer-of-thunderbolts', 'Hammer of thunderbolts', 'Hammer der Donnerkeile', L, 'weapon', false, { base: 'maul', plus: 1, vs: { types: ['giant'], dmg: '0' } });
r('holy-avenger', 'Holy avenger', 'Heiliger Rächer', L, 'weapon', 'cls:paladin', { base: 'longsword', plus: 3, vs: { types: ['fiend', 'undead'], dmg: '2d10', type: 'radiant' } });
r('javelin-of-lightning', 'Javelin of lightning', 'Blitzwurfspeer', U, 'weapon', false, { base: 'javelin' });
r('luck-blade', 'Luck blade', 'Glücksklinge', L, 'weapon', true, { base: 'longsword', plus: 1, fx: { save: 1 } });
r('mace-of-disruption', 'Mace of disruption', 'Streitkolben der Zerschmetterung', R, 'weapon', true, { base: 'mace', vs: { types: ['fiend', 'undead'], dmg: '2d6', type: 'radiant' } });
r('mace-of-smiting', 'Mace of smiting', 'Streitkolben der Vergeltung', R, 'weapon', false, { base: 'mace', plus: 1, vs: { types: ['construct'], dmg: '2' } });
r('mace-of-terror', 'Mace of terror', 'Streitkolben des Schreckens', R, 'weapon', true, { base: 'mace' });
r('nine-lives-stealer', 'Nine lives stealer', 'Neunlebenräuber', V, 'weapon', true, { base: 'longsword', plus: 2 });
r('oathbow', 'Oathbow', 'Schwurbogen', V, 'weapon', true, { base: 'longbow' });
r('scimitar-of-speed', 'Scimitar of speed', 'Krummsäbel der Schnelligkeit', V, 'weapon', true, { base: 'scimitar', plus: 2 });
r('sun-blade', 'Sun blade', 'Sonnenklinge', R, 'weapon', true, { base: 'longsword', plus: 2, vs: { types: ['undead'], dmg: '1d8', type: 'radiant' } });
r('sword-of-life-stealing', 'Sword of life stealing', 'Schwert des Lebensraubs', R, 'weapon', true, { base: 'longsword', crit: { dmg: '10', type: 'necrotic', temp: 10 } });
r('sword-of-sharpness', 'Sword of sharpness', 'Schwert der Schärfe', V, 'weapon', true, { base: 'longsword', crit: { dmg: '4d6', type: 'slashing' } });
r('sword-of-wounding', 'Sword of wounding', 'Schwert der Verwundung', R, 'weapon', true, { base: 'longsword' });
r('trident-of-fish-command', 'Trident of fish command', 'Dreizack der Fischbeherrschung', U, 'weapon', true, { base: 'trident', charges: { max: 3, regain: '1d3' }, spells: [{ key: 'dominate beast', dc: 15 }] });
r('vicious-weapon', 'Vicious weapon', 'Bösartige Waffe', R, 'weapon', false, { base: 'longsword', crit: { dmg: '7' } });
r('vorpal-sword', 'Vorpal sword', 'Vorpalschwert', L, 'weapon', true, { base: 'longsword', plus: 3, crit: { dmg: '6d8', type: 'slashing', behead: true } });
r('weapon-of-warning', 'Weapon of warning', 'Waffe der Warnung', U, 'weapon', true, { base: 'longsword', fx: { adv: ['init'] } });
r('ammunition-1', 'Arrow +1', 'Pfeil +1', U, 'ammo', false, { base: 'arrow', plus: 1, cost: 25 });
r('ammunition-2', 'Arrow +2', 'Pfeil +2', R, 'ammo', false, { base: 'arrow', plus: 2, cost: 100 });
r('ammunition-3', 'Arrow +3', 'Pfeil +3', V, 'ammo', false, { base: 'arrow', plus: 3, cost: 400 });
r('arrow-of-slaying', 'Arrow of slaying', 'Pfeil des Tötens', V, 'ammo', false, { base: 'arrow', cost: 3000 });
r('weapon-1', 'Weapon +1', 'Waffe +1', U, 'weapon', false, { base: 'longsword', plus: 1});
r('weapon-2', 'Weapon +2', 'Waffe +2', R, 'weapon', false, { base: 'longsword', plus: 2});
r('weapon-3', 'Weapon +3', 'Waffe +3', V, 'weapon', false, { base: 'longsword', plus: 3});
r('armor-1', 'Armor +1', 'Rüstung +1', R, 'armor', false, { base: 'chain-mail', plus: 1});
r('armor-2', 'Armor +2', 'Rüstung +2', V, 'armor', false, { base: 'chain-mail', plus: 2});
r('armor-3', 'Armor +3', 'Rüstung +3', L, 'armor', false, { base: 'chain-mail', plus: 3});
r('shield-1', 'Shield +1', 'Schild +1', U, 'shield', false, { base: 'shield', plus: 1});
r('shield-2', 'Shield +2', 'Schild +2', R, 'shield', false, { base: 'shield', plus: 2});
r('shield-3', 'Shield +3', 'Schild +3', V, 'shield', false, { base: 'shield', plus: 3});
// Xanathar's common weapons and ammunition
r('moon-touched-sword', 'Moon-touched sword', 'Mondberührtes Schwert', C, 'weapon', false, { base: 'longsword' });
r('unbreakable-arrow', 'Unbreakable arrow', 'Unzerbrechlicher Pfeil', C, 'ammo', false, { base: 'arrow', cost: 50 });
r('walloping-ammunition', 'Walloping ammunition', 'Wuchtmunition', C, 'ammo', false, { base: 'arrow', cost: 50 });
r('veterans-cane', "Veteran's cane", 'Veteranenstock', C, 'wondrous', false, { wt: 4 });

/* --------------------------------------------------------------- potions and oils */
r('potion-supreme-healing', 'Potion of supreme healing', 'Höchster Heiltrank', V, 'potion', false, { potion: { heal: '10d4+20' }, cost: 1350, also: ['supreme healing'] });
r('potion-animal-friendship', 'Potion of animal friendship', 'Trank der Tierfreundschaft', U, 'potion', false, { spells: [{ key: 'animal friendship', dc: 13, cost: 0 }] });
r('potion-clairvoyance', 'Potion of clairvoyance', 'Trank des Hellsehens', R, 'potion', false, { spells: [{ key: 'clairvoyance', cost: 0, noConc: true }] });
r('potion-climbing', 'Potion of climbing', 'Trank des Kletterns', C, 'potion', false, { potion: { conds: ['climbing'], rounds: 600 } });
r('potion-diminution', 'Potion of diminution', 'Trank der Verkleinerung', R, 'potion', false, { potion: { conds: ['reduced'], rounds: 600 } });
r('potion-fire-breath', 'Potion of fire breath', 'Trank des Feueratems', U, 'potion', false, { potion: { conds: ['fire breath'], rounds: 600 } });
r('potion-flying', 'Potion of flying', 'Trank des Fliegens', V, 'potion', false, { potion: { conds: ['flying'], rounds: 600 } });
r('potion-gaseous-form', 'Potion of gaseous form', 'Trank der gasförmigen Gestalt', R, 'potion', false, { potion: { conds: ['gaseous'], rounds: 600 } });
r('potion-hill-giant-strength', 'Potion of hill giant strength', 'Trank der Hügelriesenstärke', U, 'potion', false, { potion: { conds: ['setab:str:21'], rounds: 600 } });
r('potion-frost-giant-strength', 'Potion of frost giant strength', 'Trank der Frostriesenstärke', R, 'potion', false, { potion: { conds: ['setab:str:23'], rounds: 600 } });
r('potion-stone-giant-strength', 'Potion of stone giant strength', 'Trank der Steinriesenstärke', R, 'potion', false, { potion: { conds: ['setab:str:23'], rounds: 600 } });
r('potion-fire-giant-strength', 'Potion of fire giant strength', 'Trank der Feuerriesenstärke', R, 'potion', false, { potion: { conds: ['setab:str:25'], rounds: 600 } });
r('potion-cloud-giant-strength', 'Potion of cloud giant strength', 'Trank der Wolkenriesenstärke', V, 'potion', false, { potion: { conds: ['setab:str:27'], rounds: 600 } });
r('potion-storm-giant-strength', 'Potion of storm giant strength', 'Trank der Sturmriesenstärke', L, 'potion', false, { potion: { conds: ['setab:str:29'], rounds: 600 } });
r('potion-growth', 'Potion of growth', 'Trank des Wachstums', U, 'potion', false, { potion: { conds: ['enlarged'], rounds: 600 } });
r('potion-heroism', 'Potion of heroism', 'Trank des Heldenmuts', R, 'potion', false, { potion: { temp: 10, conds: ['blessed'], rounds: 600 } });
r('potion-invisibility', 'Potion of invisibility', 'Trank der Unsichtbarkeit', V, 'potion', false, { potion: { conds: ['invisible'], rounds: 600 } });
r('potion-invulnerability', 'Potion of invulnerability', 'Trank der Unverwundbarkeit', R, 'potion', false, { potion: { conds: ['resist:all'], rounds: 10 } });
r('potion-longevity', 'Potion of longevity', 'Trank der Langlebigkeit', V, 'potion', false, { potion: {} });
r('potion-mind-reading', 'Potion of mind reading', 'Trank des Gedankenlesens', R, 'potion', false, { spells: [{ key: 'detect thoughts', dc: 13, cost: 0, noConc: true }] });
r('potion-poison', 'Potion of poison', 'Gifttrank', U, 'potion', false, { potion: { dmg: '3d6 poison', save: { ab: 'con', dc: 13, cond: 'poisoned' }, rounds: 600 } });
r('potion-resistance', 'Potion of resistance', 'Trank des Widerstands', U, 'potion', false, { potion: { conds: ['resist:named'], rounds: 600 } });
r('potion-speed', 'Potion of speed', 'Trank der Geschwindigkeit', V, 'potion', false, { potion: { conds: ['hasted'], rounds: 10 } });
r('potion-vitality', 'Potion of vitality', 'Trank der Lebenskraft', V, 'potion', false, { potion: { cures: ['poisoned', 'diseased', 'exhausted'] } });
r('potion-water-breathing', 'Potion of water breathing', 'Trank der Wasseratmung', U, 'potion', false, { potion: { conds: ['water breathing'], rounds: 600 } });
r('elixir-of-health', 'Elixir of health', 'Elixier der Gesundheit', R, 'potion', false, { potion: { cures: ['blinded', 'deafened', 'paralyzed', 'poisoned', 'diseased'] } });
r('philter-of-love', 'Philter of love', 'Liebestrank', U, 'potion', false, { potion: { conds: ['charmed'], rounds: 600 } });
r('oil-of-etherealness', 'Oil of etherealness', 'Öl der Körperlosigkeit', R, 'potion', false, { potion: { conds: ['ethereal'], rounds: 600 } });
r('oil-of-sharpness', 'Oil of sharpness', 'Öl der Schärfe', V, 'potion', false);
r('oil-of-slipperiness', 'Oil of slipperiness', 'Öl der Schlüpfrigkeit', U, 'potion', false, { potion: { conds: ['free moving'], rounds: 4800 } });
r('restorative-ointment', 'Restorative ointment', 'Heilsalbe', U, 'potion', false, { potion: { heal: '2d8+2', cures: ['poisoned', 'diseased'] }, also: ["keoghtom's ointment"] });
// the Alchemist artificer's Experimental Elixirs (Tasha's; server/rules/classes/artificer.ts makes them; not sold in shops:
// server/shop.ts). The conditions: blessed (Boldness: +1d4 to attacks and saves), longstrider (+10 ft), the rest are the
// artificer's own (resilience: +1 AC in its `rolled` hook; flight / transformation: for the DM). shortcut: healing counts
// the maker's INT as +3
const elixir = (id: string, en: string, de: string, potion: PotionFx) => r(`experimental-elixir-${id}`, `Experimental elixir (${en})`, `Experimentelles Elixier (${de})`, C, 'potion', false, { potion, cost: 1 }); // 1 gp: free every day, so no money in them
elixir('healing', 'healing', 'Heilung', { heal: '2d4+3' });
elixir('swiftness', 'swiftness', 'Schnelligkeit', { conds: ['longstrider'], rounds: 600 });
elixir('resilience', 'resilience', 'Widerstandskraft', { conds: ['elixir-resilience'], rounds: 100 });
elixir('boldness', 'boldness', 'Kühnheit', { conds: ['blessed'], rounds: 10 });
elixir('flight', 'flight', 'Flug', { conds: ['elixir-flight'], rounds: 100 });
elixir('transformation', 'transformation', 'Verwandlung', { conds: ['elixir-transformation'], rounds: 100 });

/* --------------------------------------------------------------- spell scrolls */
const LV = ['cantrip', '1st level', '2nd level', '3rd level', '4th level', '5th level', '6th level', '7th level', '8th level', '9th level'];
const LV_DE = ['Zaubertrick', '1. Grad', '2. Grad', '3. Grad', '4. Grad', '5. Grad', '6. Grad', '7. Grad', '8. Grad', '9. Grad'];
const SCROLL_RARITY: Rarity[] = [C, C, U, U, R, R, V, V, V, L];
const SCROLL_COST = [25, 75, 150, 300, 500, 1000, 1500, 2500, 5000, 25000];
LV.forEach((lv, i) => r(`spell-scroll-${i}`, `Spell scroll (${lv})`, `Zauberschriftrolle (${LV_DE[i]})`, SCROLL_RARITY[i], 'scroll', false, { scroll: i, cost: SCROLL_COST[i] }));

/* --------------------------------------------------------------- rings */
const ring = (key: string, name: string, de: string, rar: Rarity, att: boolean | string, o: MagicOpts = {}) => r(key, name, de, rar, 'ring', att, { wear: 'ring1', ...o });
ring('ring-of-animal-influence', 'Ring of animal influence', 'Ring der Tierbeeinflussung', R, false, { charges: { max: 3, regain: '1d3' }, spells: [{ key: 'animal friendship', dc: 13 }, { key: 'fear', dc: 13 }, { key: 'speak with animals' }] });
ring('ring-of-djinni-summoning', 'Ring of djinni summoning', 'Ring der Dschinnbeschwörung', L, true);
ring('ring-of-air-elemental-command', 'Ring of air elemental command', 'Ring der Luftelementarbeherrschung', L, true, { spells: [{ key: 'feather fall', cost: 0 }, { key: 'gust of wind', cost: 2, dc: 17 }, { key: 'chain lightning', cost: 3, dc: 17 }], charges: { max: 5, regain: '1d4+1' }, fx: { resist: ['lightning'] } });
ring('ring-of-earth-elemental-command', 'Ring of earth elemental command', 'Ring der Erdelementarbeherrschung', L, true, { spells: [{ key: 'stone shape', cost: 2 }, { key: 'stoneskin', cost: 3 }, { key: 'wall of stone', cost: 3, dc: 17 }], charges: { max: 5, regain: '1d4+1' }, fx: { resist: ['acid'] } });
ring('ring-of-fire-elemental-command', 'Ring of fire elemental command', 'Ring der Feuerelementarbeherrschung', L, true, { spells: [{ key: 'burning hands', cost: 1, dc: 17 }, { key: 'fireball', cost: 2, dc: 17 }, { key: 'fire shield', cost: 2 }, { key: 'wall of fire', cost: 3, dc: 17 }], charges: { max: 5, regain: '1d4+1' }, fx: { immune: ['fire'] } });
ring('ring-of-water-elemental-command', 'Ring of water elemental command', 'Ring der Wasserelementarbeherrschung', L, true, { spells: [{ key: 'create or destroy water', cost: 1 }, { key: 'water walk', cost: 2 }, { key: 'control water', cost: 3 }, { key: 'ice storm', cost: 2, dc: 17 }, { key: 'wall of ice', cost: 3, dc: 17 }], charges: { max: 5, regain: '1d4+1' } });
ring('ring-of-evasion', 'Ring of evasion', 'Ring des Ausweichens', R, true, { charges: { max: 3, regain: '1d3' }, fx: { dexSaveCharge: true } });
ring('ring-of-feather-falling', 'Ring of feather falling', 'Ring des Federfalls', R, true);
ring('ring-of-free-action', 'Ring of free action', 'Ring der freien Bewegung', R, true, { fx: { condImmune: ['paralyzed', 'restrained'] } });
ring('ring-of-invisibility', 'Ring of invisibility', 'Ring der Unsichtbarkeit', L, true, { spells: [{ key: 'invisibility', cost: 0, noConc: true }] });
ring('ring-of-jumping', 'Ring of jumping', 'Ring des Springens', U, true, { spells: [{ key: 'jump', cost: 0 }] });
ring('ring-of-mind-shielding', 'Ring of mind shielding', 'Ring des Gedankenschilds', U, true);
ring('ring-protection', 'Ring of protection', 'Ring des Schutzes', R, true, { fx: { ac: 1, save: 1 } });
ring('ring-of-regeneration', 'Ring of regeneration', 'Ring der Regeneration', V, true);
ring('ring-of-resistance', 'Ring of resistance', 'Ring des Widerstands', R, true, { fx: { resist: ['named'] } });
ring('ring-of-shooting-stars', 'Ring of shooting stars', 'Ring der Sternschnuppen', V, true, { charges: { max: 6, regain: '1d6' }, spells: [{ key: 'dancing lights', cost: 0 }, { key: 'light', cost: 0 }, { key: 'faerie fire', per: 1, dc: 15 }] });
ring('ring-of-spell-storing', 'Ring of spell storing', 'Ring der Zauberspeicherung', R, true);
ring('ring-of-spell-turning', 'Ring of spell turning', 'Ring der Zauberumkehr', L, true);
ring('ring-of-swimming', 'Ring of swimming', 'Ring des Schwimmens', U, false);
ring('ring-of-telekinesis', 'Ring of telekinesis', 'Ring der Telekinese', V, true, { spells: [{ key: 'telekinesis', cost: 0 }] });
ring('ring-of-the-ram', 'Ring of the ram', 'Ring des Widders', R, true, { charges: { max: 3, regain: '1d3' } });
ring('ring-of-three-wishes', 'Ring of three wishes', 'Ring der drei Wünsche', L, false, { charges: { max: 3, gone: true, into: 'Plain ring' } });
ring('ring-of-warmth', 'Ring of warmth', 'Ring der Wärme', U, true, { fx: { resist: ['cold'] } });
ring('ring-of-water-walking', 'Ring of water walking', 'Ring des Wasserwandelns', U, false, { spells: [{ key: 'water walk', cost: 0 }] });
ring('ring-of-x-ray-vision', 'Ring of X-ray vision', 'Ring des Röntgenblicks', R, true);

/* --------------------------------------------------------------- rods */
r('immovable-rod', 'Immovable rod', 'Unbewegliche Stange', U, 'rod', false, { wt: 2 });
r('rod-of-absorption', 'Rod of absorption', 'Zepter der Absorption', V, 'rod', true, { wt: 2 });
r('rod-of-alertness', 'Rod of alertness', 'Zepter der Wachsamkeit', V, 'rod', true, { wt: 2, fx: { adv: ['init', 'perception'] }, spells: [{ key: 'detect evil and good', cost: 0 }, { key: 'detect magic', cost: 0 }, { key: 'detect poison and disease', cost: 0 }, { key: 'see invisibility', cost: 0 }] });
r('rod-of-lordly-might', 'Rod of lordly might', 'Zepter der fürstlichen Macht', L, 'rod', true, { base: 'mace', plus: 3 });
r('rod-of-rulership', 'Rod of rulership', 'Zepter der Herrschaft', R, 'rod', true, { wt: 2 });
r('rod-of-resurrection', 'Rod of resurrection', 'Zepter der Wiederbelebung', L, 'rod', 'cls:cleric,druid,paladin', { wt: 2, charges: { max: 5, regain: '1' }, spells: [{ key: 'heal', cost: 1 }] });
r('rod-of-security', 'Rod of security', 'Zepter der Sicherheit', V, 'rod', false, { wt: 2 });
r('rod-of-the-pact-keeper-1', 'Rod of the pact keeper +1', 'Zepter des Paktwahrers +1', U, 'rod', 'cls:warlock', { wt: 2, fx: { spellDc: 1, spellAtk: 1 }, use: 'pact-slot' });
r('rod-of-the-pact-keeper-2', 'Rod of the pact keeper +2', 'Zepter des Paktwahrers +2', R, 'rod', 'cls:warlock', { wt: 2, fx: { spellDc: 2, spellAtk: 2 }, use: 'pact-slot' });
r('rod-of-the-pact-keeper-3', 'Rod of the pact keeper +3', 'Zepter des Paktwahrers +3', V, 'rod', 'cls:warlock', { wt: 2, fx: { spellDc: 3, spellAtk: 3 }, use: 'pact-slot' });
r('tentacle-rod', 'Tentacle rod', 'Tentakelzepter', R, 'rod', true, { wt: 2 });

/* --------------------------------------------------------------- staffs (quarterstaffs) */
const staff = (key: string, name: string, de: string, rar: Rarity, att: boolean | string, o: MagicOpts = {}) => r(key, name, de, rar, 'staff', att, { base: 'quarterstaff', ...o });
staff('staff-of-charming', 'Staff of charming', 'Stab der Bezauberung', R, 'cls:bard,cleric,druid,sorcerer,warlock,wizard', { charges: { max: 10, regain: '1d8+2', destroy: true }, spells: [{ key: 'charm person' }, { key: 'command' }, { key: 'comprehend languages' }] });
staff('staff-of-fire', 'Staff of fire', 'Stab des Feuers', V, 'cls:druid,sorcerer,warlock,wizard', { charges: { max: 10, regain: '1d6+4', destroy: true }, fx: { resist: ['fire'] }, spells: [{ key: 'burning hands', cost: 1 }, { key: 'fireball', cost: 3 }, { key: 'wall of fire', cost: 4 }] });
staff('staff-of-frost', 'Staff of frost', 'Stab des Frosts', V, 'cls:druid,sorcerer,warlock,wizard', { charges: { max: 10, regain: '1d6+4', destroy: true }, fx: { resist: ['cold'] }, spells: [{ key: 'cone of cold', cost: 5 }, { key: 'fog cloud', cost: 1 }, { key: 'ice storm', cost: 4 }, { key: 'wall of ice', cost: 4 }] });
staff('staff-of-healing', 'Staff of healing', 'Stab der Heilung', R, 'cls:bard,cleric,druid', { charges: { max: 10, regain: '1d6+4', destroy: true }, spells: [{ key: 'cure wounds', cost: 1, maxLevel: 4 }, { key: 'lesser restoration', cost: 2 }, { key: 'mass cure wounds', cost: 5 }] });
staff('staff-of-power', 'Staff of power', 'Stab der Macht', V, 'cls:sorcerer,warlock,wizard', { plus: 2, fx: { ac: 2, save: 2, spellAtk: 2 }, charges: { max: 20, regain: '2d8+4', destroy: true }, spells: [{ key: 'cone of cold', cost: 5 }, { key: 'fireball', cost: 5, level: 5 }, { key: 'globe of invulnerability', cost: 6 }, { key: 'hold monster', cost: 5 }, { key: 'levitate', cost: 2 }, { key: 'lightning bolt', cost: 5, level: 5 }, { key: 'magic missile', cost: 1 }, { key: 'ray of enfeeblement', cost: 1 }, { key: 'wall of force', cost: 5 }] });
staff('staff-of-striking', 'Staff of striking', 'Stab des Schlagens', V, true, { plus: 3, charges: { max: 10, regain: '1d6+4', destroy: true, into: 'quarterstaff' } });
staff('staff-of-swarming-insects', 'Staff of swarming insects', 'Stab der Insektenschwärme', R, 'cls:bard,cleric,druid,sorcerer,warlock,wizard', { charges: { max: 10, regain: '1d6+4', destroy: true }, spells: [{ key: 'giant insect', cost: 4 }, { key: 'insect plague', cost: 5 }] });
staff('staff-of-the-magi', 'Staff of the magi', 'Stab des Magus', L, 'cls:sorcerer,warlock,wizard', { plus: 2, fx: { spellAtk: 2 }, charges: { max: 50, regain: '4d6+2' }, spells: [{ key: 'conjure elemental', cost: 7 }, { key: 'dispel magic', cost: 3 }, { key: 'fireball', cost: 7, level: 7 }, { key: 'flaming sphere', cost: 2 }, { key: 'ice storm', cost: 4 }, { key: 'invisibility', cost: 2 }, { key: 'knock', cost: 2 }, { key: 'lightning bolt', cost: 7, level: 7 }, { key: 'passwall', cost: 5 }, { key: 'telekinesis', cost: 5 }, { key: 'wall of fire', cost: 4 }, { key: 'web', cost: 2 }, { key: 'arcane lock', cost: 0 }, { key: 'detect magic', cost: 0 }, { key: 'enlarge/reduce', cost: 0 }, { key: 'light', cost: 0 }, { key: 'mage hand', cost: 0 }, { key: 'protection from evil and good', cost: 0 }] });
staff('staff-of-the-python', 'Staff of the python', 'Stab der Python', U, 'cls:cleric,druid,warlock');
staff('staff-of-the-woodlands', 'Staff of the woodlands', 'Stab der Wälder', R, 'cls:druid', { plus: 2, fx: { spellAtk: 2 }, charges: { max: 10, regain: '1d6+4', destroy: true }, spells: [{ key: 'animal friendship', cost: 1 }, { key: 'awaken', cost: 5 }, { key: 'barkskin', cost: 2 }, { key: 'locate animals or plants', cost: 2 }, { key: 'speak with animals', cost: 1 }, { key: 'speak with plants', cost: 3 }, { key: 'wall of thorns', cost: 6 }, { key: 'pass without trace', cost: 0 }] });
staff('staff-of-thunder-and-lightning', 'Staff of thunder and lightning', 'Stab von Donner und Blitz', V, true, { plus: 2 });
staff('staff-of-withering', 'Staff of withering', 'Stab des Verdorrens', R, 'cls:cleric,druid,warlock', { charges: { max: 3, regain: '1d3' } });
// Xanathar's common staffs
staff('staff-of-adornment', 'Staff of adornment', 'Stab des Schmucks', C, false);
staff('staff-of-birdcalls', 'Staff of birdcalls', 'Stab der Vogelrufe', C, false, { charges: { max: 10, regain: '1d6+4', destroy: true } });
staff('staff-of-flowers', 'Staff of flowers', 'Stab der Blumen', C, false, { charges: { max: 10, regain: '1d6+4', destroy: true } });

/* --------------------------------------------------------------- wands */
const wand = (key: string, name: string, de: string, rar: Rarity, att: boolean | string, o: MagicOpts = {}) => r(key, name, de, rar, 'wand', att, { wt: 1, ...o });
wand('wand-of-binding', 'Wand of binding', 'Zauberstab der Bindung', R, caster, { charges: { max: 7, regain: '1d6+1', destroy: true }, spells: [{ key: 'hold monster', cost: 5, dc: 17 }, { key: 'hold person', cost: 2, dc: 17 }] });
wand('wand-of-enemy-detection', 'Wand of enemy detection', 'Zauberstab der Feinderkennung', R, true, { charges: { max: 7, regain: '1d6+1', destroy: true } });
wand('wand-of-fear', 'Wand of fear', 'Zauberstab der Furcht', R, true, { charges: { max: 7, regain: '1d6+1', destroy: true }, spells: [{ key: 'command', cost: 1, dc: 15 }, { key: 'fear', cost: 2, dc: 15 }] });
wand('wand-of-fireballs', 'Wand of fireballs', 'Zauberstab der Feuerbälle', R, caster, { charges: { max: 7, regain: '1d6+1', destroy: true }, spells: [{ key: 'fireball', cost: 1, maxLevel: 9, dc: 15 }] });
wand('wand-of-lightning-bolts', 'Wand of lightning bolts', 'Zauberstab der Blitze', R, caster, { charges: { max: 7, regain: '1d6+1', destroy: true }, spells: [{ key: 'lightning bolt', cost: 1, maxLevel: 9, dc: 15 }] });
wand('wand-of-magic-detection', 'Wand of magic detection', 'Zauberstab des Magieentdeckens', U, false, { charges: { max: 3, regain: '1d3' }, spells: [{ key: 'detect magic', cost: 1 }] });
wand('wand-of-magic-missiles', 'Wand of magic missiles', 'Zauberstab der magischen Geschosse', U, false, { charges: { max: 7, regain: '1d6+1', destroy: true }, spells: [{ key: 'magic missile', cost: 1, maxLevel: 7 }] });
wand('wand-of-paralysis', 'Wand of paralysis', 'Zauberstab der Lähmung', R, caster, { charges: { max: 7, regain: '1d6+1', destroy: true } });
wand('wand-of-polymorph', 'Wand of polymorph', 'Zauberstab der Verwandlung', V, caster, { charges: { max: 7, regain: '1d6+1', destroy: true }, spells: [{ key: 'polymorph', cost: 1 }] });
wand('wand-of-secrets', 'Wand of secrets', 'Zauberstab der Geheimnisse', U, false, { charges: { max: 3, regain: '1d3' } });
wand('wand-of-the-war-mage-1', 'Wand of the war mage +1', 'Zauberstab des Kriegsmagiers +1', U, caster, { fx: { spellAtk: 1 } });
wand('wand-of-the-war-mage-2', 'Wand of the war mage +2', 'Zauberstab des Kriegsmagiers +2', R, caster, { fx: { spellAtk: 2 } });
wand('wand-of-the-war-mage-3', 'Wand of the war mage +3', 'Zauberstab des Kriegsmagiers +3', V, caster, { fx: { spellAtk: 3 } });
wand('wand-of-web', 'Wand of web', 'Zauberstab der Netze', U, caster, { charges: { max: 7, regain: '1d6+1', destroy: true }, spells: [{ key: 'web', cost: 1, dc: 15 }] });
wand('wand-of-wonder', 'Wand of wonder', 'Zauberstab der Wunder', R, caster, { charges: { max: 7, regain: '1d6+1', destroy: true } });
// Xanathar's common wands
wand('wand-of-conducting', 'Wand of conducting', 'Zauberstab des Dirigierens', C, false, { charges: { max: 3, destroy: true } });
wand('wand-of-pyrotechnics', 'Wand of pyrotechnics', 'Zauberstab der Pyrotechnik', C, false, { charges: { max: 7, regain: '1d6+1', destroy: true } });
wand('wand-of-scowls', 'Wand of scowls', 'Zauberstab des Stirnrunzelns', C, false, { charges: { max: 3, regain: '1d3', destroy: true, into: 'wand-of-smiles' } });
wand('wand-of-smiles', 'Wand of smiles', 'Zauberstab des Lächelns', C, false, { charges: { max: 3, regain: '1d3', destroy: true, into: 'wand-of-scowls' } });

/* --------------------------------------------------------------- wondrous items */
const wo = (key: string, name: string, de: string, rar: Rarity, att: boolean | string, o: MagicOpts = {}) => r(key, name, de, rar, 'wondrous', att, o);
// worn
wo('amulet-of-health', 'Amulet of health', 'Amulett der Gesundheit', R, true, { wear: 'amulet', fx: { setAb: { con: 19 } } });
wo('amulet-of-proof-against-detection', 'Amulet of proof against detection and location', 'Amulett gegen Erkennung und Ortung', U, true, { wear: 'amulet', also: ['amulet of proof against detection'] });
wo('amulet-of-the-planes', 'Amulet of the planes', 'Amulett der Ebenen', V, true, { wear: 'amulet' });
wo('belt-of-dwarvenkind', 'Belt of dwarvenkind', 'Gürtel der Zwergenart', R, true, { fx: { upAb: { con: 2 }, darkvision: 60, resist: ['poison'] } });
wo('belt-of-hill-giant-strength', 'Belt of hill giant strength', 'Gürtel der Hügelriesenstärke', R, true, { fx: { setAb: { str: 21 } } });
wo('belt-of-stone-giant-strength', 'Belt of stone giant strength', 'Gürtel der Steinriesenstärke', V, true, { fx: { setAb: { str: 23 } } });
wo('belt-of-frost-giant-strength', 'Belt of frost giant strength', 'Gürtel der Frostriesenstärke', V, true, { fx: { setAb: { str: 23 } } });
wo('belt-of-fire-giant-strength', 'Belt of fire giant strength', 'Gürtel der Feuerriesenstärke', V, true, { fx: { setAb: { str: 25 } } });
wo('belt-of-cloud-giant-strength', 'Belt of cloud giant strength', 'Gürtel der Wolkenriesenstärke', L, true, { fx: { setAb: { str: 27 } } });
wo('belt-of-storm-giant-strength', 'Belt of storm giant strength', 'Gürtel der Sturmriesenstärke', L, true, { fx: { setAb: { str: 29 } } });
wo('boots-of-elvenkind', 'Boots of elvenkind', 'Elfenstiefel', U, false, { wear: 'feet', fx: { adv: ['stealth'] } });
wo('boots-of-levitation', 'Boots of levitation', 'Stiefel des Schwebens', R, true, { wear: 'feet', spells: [{ key: 'levitate', cost: 0 }] });
wo('boots-of-speed', 'Boots of speed', 'Stiefel der Schnelligkeit', R, true, { wear: 'feet' });
wo('boots-of-striding-and-springing', 'Boots of striding and springing', 'Stiefel des Schreitens und Springens', U, true, { wear: 'feet', fx: { speedMin: 30 } });
wo('boots-of-the-winterlands', 'Boots of the winterlands', 'Stiefel der Winterlande', U, true, { wear: 'feet', fx: { resist: ['cold'] } });
wo('bracers-of-archery', 'Bracers of archery', 'Armschienen des Bogenschießens', U, true, { wear: 'hands', fx: { bowDmg: 2 } });
wo('bracers-of-defense', 'Bracers of defense', 'Armschienen der Verteidigung', R, true, { wear: 'hands', fx: { acNoShield: 2 } });
wo('brooch-of-shielding', 'Brooch of shielding', 'Brosche des Schutzschilds', U, true, { wear: 'amulet', fx: { resist: ['force'] } });
wo('cap-of-water-breathing', 'Cap of water breathing', 'Kappe der Wasseratmung', U, false, { wear: 'head' });
wo('cape-of-the-mountebank', 'Cape of the mountebank', 'Umhang des Gauklers', R, false, { wear: 'cloak', spells: [{ key: 'dimension door', per: 1 }] });
wo('circlet-of-blasting', 'Circlet of blasting', 'Stirnreif der Explosion', U, false, { wear: 'head', spells: [{ key: 'scorching ray', per: 1, atk: 5 }] });
wo('cloak-of-arachnida', 'Cloak of arachnida', 'Umhang der Spinne', V, true, { wear: 'cloak', fx: { resist: ['poison'] }, spells: [{ key: 'spider climb', cost: 0, noConc: true }, { key: 'web', per: 1, dc: 13 }] });
wo('cloak-of-displacement', 'Cloak of displacement', 'Umhang der Verschiebung', R, true, { wear: 'cloak', fx: { attackedDis: true } });
wo('cloak-of-elvenkind', 'Cloak of elvenkind', 'Elfenumhang', U, true, { wear: 'cloak', fx: { adv: ['stealth'] } });
wo('cloak-protection', 'Cloak of protection', 'Umhang des Schutzes', U, true, { wear: 'cloak', fx: { ac: 1, save: 1 } });
wo('cloak-of-the-bat', 'Cloak of the bat', 'Umhang der Fledermaus', R, true, { wear: 'cloak', fx: { adv: ['stealth'] } });
wo('cloak-of-the-manta-ray', 'Cloak of the manta ray', 'Umhang des Mantarochens', U, false, { wear: 'cloak' });
wo('dimensional-shackles', 'Dimensional shackles', 'Dimensionsfesseln', R, false, { wt: 6 });
wo('eyes-of-charming', 'Eyes of charming', 'Augen der Bezauberung', U, true, { wear: 'head', charges: { max: 3, regain: '3' }, spells: [{ key: 'charm person', dc: 13 }] });
wo('eyes-of-minute-seeing', 'Eyes of minute seeing', 'Augen des genauen Sehens', U, false, { wear: 'head', fx: { adv: ['investigation'] } });
wo('eyes-of-the-eagle', 'Eyes of the eagle', 'Adleraugen', U, true, { wear: 'head', fx: { adv: ['perception'] } });
wo('gauntlets-of-ogre-power', 'Gauntlets of ogre power', 'Panzerhandschuhe der Ogerkraft', U, true, { wear: 'hands', fx: { setAb: { str: 19 } } });
wo('gloves-of-missile-snaring', 'Gloves of missile snaring', 'Handschuhe des Geschossfangens', U, true, { wear: 'hands' });
wo('gloves-of-swimming-and-climbing', 'Gloves of swimming and climbing', 'Handschuhe des Schwimmens und Kletterns', U, true, { wear: 'hands' });
wo('gloves-of-thievery', 'Gloves of thievery', 'Handschuhe der Dieberei', U, false, { wear: 'hands' });
wo('goggles-of-night', 'Goggles of night', 'Nachtsichtbrille', U, false, { wear: 'head', fx: { darkvision: 60 } });
wo('hat-of-disguise', 'Hat of disguise', 'Hut der Verkleidung', U, true, { wear: 'head', spells: [{ key: 'disguise self', cost: 0 }] });
wo('headband-of-intellect', 'Headband of intellect', 'Stirnband des Intellekts', U, true, { wear: 'head', fx: { setAb: { int: 19 } } });
wo('helm-of-brilliance', 'Helm of brilliance', 'Helm der Brillanz', V, true, { wear: 'head', fx: { resist: ['fire'] }, charges: { max: 10 }, spells: [{ key: 'daylight', cost: 1 }, { key: 'fireball', cost: 1, dc: 18 }, { key: 'wall of fire', cost: 1, dc: 18 }] });
wo('helm-of-comprehending-languages', 'Helm of comprehending languages', 'Helm des Sprachverstehens', U, false, { wear: 'head', spells: [{ key: 'comprehend languages', cost: 0 }] });
wo('helm-of-telepathy', 'Helm of telepathy', 'Helm der Telepathie', U, true, { wear: 'head', spells: [{ key: 'detect thoughts', cost: 0, dc: 13 }, { key: 'suggestion', per: 1, dc: 13 }] });
wo('helm-of-teleportation', 'Helm of teleportation', 'Helm der Teleportation', R, true, { wear: 'head', charges: { max: 3, regain: '1d3' } });
wo('medallion-of-thoughts', 'Medallion of thoughts', 'Medaillon der Gedanken', U, true, { wear: 'amulet', charges: { max: 3, regain: '1d3' }, spells: [{ key: 'detect thoughts', cost: 1, dc: 13 }] });
wo('necklace-of-adaptation', 'Necklace of adaptation', 'Halskette der Anpassung', U, true, { wear: 'amulet' });
wo('necklace-of-fireballs', 'Necklace of fireballs', 'Halskette der Feuerbälle', R, false, { wear: 'amulet', charges: { max: 6 }, spells: [{ key: 'fireball', cost: 1, dc: 15 }] });
wo('necklace-of-prayer-beads', 'Necklace of prayer beads', 'Gebetskette', R, 'cls:cleric,druid,paladin', { wear: 'amulet', spells: [{ key: 'bless', per: 1 }, { key: 'cure wounds', per: 1, level: 2 }, { key: 'lesser restoration', per: 1 }, { key: 'greater restoration', per: 1 }, { key: 'branding smite', per: 1 }, { key: 'planar ally', per: 1 }, { key: 'wind walk', per: 1 }] });
wo('periapt-of-health', 'Periapt of health', 'Amulett der Gesundheit (Periapt)', U, false, { wear: 'amulet', fx: { condImmune: ['diseased'] } });
wo('periapt-of-proof-against-poison', 'Periapt of proof against poison', 'Amulett gegen Gift', R, false, { wear: 'amulet', fx: { immune: ['poison'], condImmune: ['poisoned'] } });
wo('periapt-of-wound-closure', 'Periapt of wound closure', 'Amulett des Wundverschlusses', U, true, { wear: 'amulet' });
wo('robe-of-eyes', 'Robe of eyes', 'Robe der Augen', R, true, { wear: 'cloak', fx: { darkvision: 120, adv: ['perception'] } });
wo('robe-of-scintillating-colors', 'Robe of scintillating colors', 'Robe der schillernden Farben', V, true, { wear: 'cloak', charges: { max: 3, regain: '1d3' } });
wo('robe-of-stars', 'Robe of stars', 'Sternenrobe', V, true, { wear: 'cloak', fx: { save: 1 }, charges: { max: 6, regain: '1d6' }, spells: [{ key: 'magic missile', cost: 1, level: 5 }] });
wo('robe-of-the-archmagi', 'Robe of the archmagi', 'Robe des Erzmagiers', L, 'cls:sorcerer,warlock,wizard', { wear: 'cloak', fx: { acNoArmor: 5, spellDc: 2, spellAtk: 2 } });
wo('robe-of-useful-items', 'Robe of useful items', 'Robe der nützlichen Dinge', U, false, { wear: 'cloak' });
wo('scarab-of-protection', 'Scarab of protection', 'Skarabäus des Schutzes', L, true, { wear: 'amulet', charges: { max: 12, gone: true }, fx: { spellSaveAdv: true, necroSaveCharge: true } });
wo('slippers-of-spider-climbing', 'Slippers of spider climbing', 'Pantoffeln des Spinnenkletterns', U, true, { wear: 'feet' });
wo('winged-boots', 'Winged boots', 'Geflügelte Stiefel', U, true, { wear: 'feet' });
wo('wings-of-flying', 'Wings of flying', 'Flügel des Fliegens', R, true, { wear: 'cloak' });
wo('talisman-of-pure-good', 'Talisman of pure good', 'Talisman des reinen Guten', L, 'align:good', { wear: 'amulet', charges: { max: 7, gone: true }, fx: { spellAtk: 2 } });
wo('talisman-of-the-sphere', 'Talisman of the sphere', 'Talisman der Sphäre', L, true, { wear: 'amulet' });
wo('talisman-of-ultimate-evil', 'Talisman of ultimate evil', 'Talisman des ultimativen Bösen', L, 'align:evil', { wear: 'amulet', charges: { max: 6, gone: true }, fx: { spellAtk: 2 } });
// Ioun stones (orbit the head: carried, no slot)
const ioun = (key: string, name: string, de: string, rar: Rarity, o: MagicOpts = {}) => wo(`ioun-stone-${key}`, `Ioun stone of ${name}`, `Ioun-Stein (${de})`, rar, true, o);
ioun('absorption', 'absorption', 'Absorption', V);
ioun('agility', 'agility', 'Gewandtheit', V, { fx: { upAb: { dex: 2 } } });
ioun('awareness', 'awareness', 'Wachsamkeit', R, { fx: { adv: ['init'] } });
ioun('fortitude', 'fortitude', 'Zähigkeit', V, { fx: { upAb: { con: 2 } } });
ioun('greater-absorption', 'greater absorption', 'Größere Absorption', L);
ioun('insight', 'insight', 'Einsicht', V, { fx: { upAb: { wis: 2 } } });
ioun('intellect', 'intellect', 'Intellekt', V, { fx: { upAb: { int: 2 } } });
ioun('leadership', 'leadership', 'Führung', V, { fx: { upAb: { cha: 2 } } });
ioun('mastery', 'mastery', 'Meisterschaft', L, { fx: { prof: 1 } });
ioun('protection', 'protection', 'Schutz', R, { fx: { ac: 1 } });
ioun('regeneration', 'regeneration', 'Regeneration', L);
ioun('reserve', 'reserve', 'Reserve', R);
ioun('strength', 'strength', 'Stärke', V, { fx: { upAb: { str: 2 } } });
ioun('sustenance', 'sustenance', 'Nahrung', R);
// carried
wo('alchemy-jug', 'Alchemy jug', 'Alchemiekrug', U, false, { wt: 12 });
wo('apparatus-of-kwalish', 'Apparatus of Kwalish', 'Apparat von Kwalish', L, false, { wt: 500 });
wo('bag-of-beans', 'Bag of beans', 'Bohnenbeutel', R, false, { wt: 0.5 });
wo('bag-of-devouring', 'Bag of devouring', 'Verschlingender Beutel', V, false, { wt: 0.5 });
wo('bag-of-holding', 'Bag of holding', 'Nimmervoller Beutel', U, false, { wt: 15 });
wo('bag-of-tricks', 'Bag of tricks', 'Trickbeutel', U, false, { wt: 0.5, charges: { max: 3, regain: '3' } });
wo('bead-of-force', 'Bead of force', 'Kraftperle', R, false, { cost: 2000 });
wo('bowl-of-commanding-water-elementals', 'Bowl of commanding water elementals', 'Schale der Wasserelementarbeherrschung', R, false, { wt: 3 });
wo('brazier-of-commanding-fire-elementals', 'Brazier of commanding fire elementals', 'Kohlenbecken der Feuerelementarbeherrschung', R, false, { wt: 5 });
wo('broom-of-flying', 'Broom of flying', 'Fliegender Besen', U, false, { wt: 3 });
wo('candle-of-invocation', 'Candle of invocation', 'Kerze der Anrufung', V, true);
wo('carpet-of-flying', 'Carpet of flying', 'Fliegender Teppich', V, false);
wo('censer-of-controlling-air-elementals', 'Censer of controlling air elementals', 'Räuchergefäß der Luftelementarbeherrschung', R, false, { wt: 1 });
wo('chime-of-opening', 'Chime of opening', 'Glockenspiel des Öffnens', R, false, { charges: { max: 10, gone: true } });
wo('crystal-ball', 'Crystal ball', 'Kristallkugel', V, true, { wt: 3, spells: [{ key: 'scrying', cost: 0, dc: 17 }] });
wo('crystal-ball-of-mind-reading', 'Crystal ball of mind reading', 'Kristallkugel des Gedankenlesens', L, true, { wt: 3, spells: [{ key: 'scrying', cost: 0, dc: 17 }, { key: 'detect thoughts', cost: 0, dc: 17 }] });
wo('crystal-ball-of-telepathy', 'Crystal ball of telepathy', 'Kristallkugel der Telepathie', L, true, { wt: 3, spells: [{ key: 'scrying', cost: 0, dc: 17 }, { key: 'suggestion', per: 1, dc: 17 }] });
wo('crystal-ball-of-true-seeing', 'Crystal ball of true seeing', 'Kristallkugel des wahren Blicks', L, true, { wt: 3, spells: [{ key: 'scrying', cost: 0, dc: 17 }] });
wo('cube-of-force', 'Cube of force', 'Kraftwürfel', R, true, { charges: { max: 36, regain: '1d20' } });
wo('cubic-gate', 'Cubic gate', 'Würfeltor', L, false, { charges: { max: 3, regain: '1d3' } });
wo('daerns-instant-fortress', "Daern's instant fortress", 'Daerns Sofortfestung', R, false, { also: ['instant fortress'] });
wo('decanter-of-endless-water', 'Decanter of endless water', 'Karaffe des endlosen Wassers', U, false, { wt: 2 });
wo('deck-of-illusions', 'Deck of illusions', 'Kartendeck der Illusionen', U, false);
wo('deck-of-many-things', 'Deck of many things', 'Kartendeck der vielen Dinge', L, false);
wo('dust-of-disappearance', 'Dust of disappearance', 'Staub des Verschwindens', U, false, { potion: { conds: ['invisible'], rounds: 30 }, cost: 300 });
wo('dust-of-dryness', 'Dust of dryness', 'Staub der Trockenheit', U, false, { cost: 120 });
wo('dust-of-sneezing-and-choking', 'Dust of sneezing and choking', 'Staub des Niesens und Würgens', U, false, { cost: 480 });
wo('efficient-quiver', 'Efficient quiver', 'Effizienter Köcher', U, false, { wt: 2 });
wo('efreeti-bottle', 'Efreeti bottle', 'Ifritflasche', V, false, { wt: 1 });
wo('elemental-gem', 'Elemental gem', 'Elementarjuwel', U, false, { cost: 960 });
wo('eversmoking-bottle', 'Eversmoking bottle', 'Immerrauchende Flasche', U, false, { wt: 1 });
wo('feather-token', 'Feather token', 'Federzeichen', R, false, { also: ["quaal's feather token"] });
wo('figurine-bronze-griffon', 'Figurine of wondrous power (bronze griffon)', 'Statuette wundersamer Kraft (Bronzegreif)', R, false, { also: ['bronze griffon'] });
wo('figurine-ebony-fly', 'Figurine of wondrous power (ebony fly)', 'Statuette wundersamer Kraft (Ebenholzfliege)', R, false, { also: ['ebony fly'] });
wo('figurine-golden-lions', 'Figurine of wondrous power (golden lions)', 'Statuette wundersamer Kraft (Goldene Löwen)', R, false, { also: ['golden lions'] });
wo('figurine-ivory-goats', 'Figurine of wondrous power (ivory goats)', 'Statuette wundersamer Kraft (Elfenbeinziegen)', R, false, { also: ['ivory goats'] });
wo('figurine-marble-elephant', 'Figurine of wondrous power (marble elephant)', 'Statuette wundersamer Kraft (Marmorelefant)', R, false, { also: ['marble elephant'] });
wo('figurine-obsidian-steed', 'Figurine of wondrous power (obsidian steed)', 'Statuette wundersamer Kraft (Obsidianross)', V, false, { also: ['obsidian steed'] });
wo('figurine-onyx-dog', 'Figurine of wondrous power (onyx dog)', 'Statuette wundersamer Kraft (Onyxhund)', R, false, { also: ['onyx dog'] });
wo('figurine-serpentine-owl', 'Figurine of wondrous power (serpentine owl)', 'Statuette wundersamer Kraft (Serpentineule)', R, false, { also: ['serpentine owl'] });
wo('figurine-silver-raven', 'Figurine of wondrous power (silver raven)', 'Statuette wundersamer Kraft (Silberrabe)', U, false, { also: ['silver raven'] });
wo('folding-boat', 'Folding boat', 'Faltboot', R, false, { wt: 4 });
wo('gem-of-brightness', 'Gem of brightness', 'Juwel der Helligkeit', U, false, { charges: { max: 50, gone: true, into: 'Plain jewel' } });
wo('gem-of-seeing', 'Gem of seeing', 'Juwel des Sehens', R, true, { charges: { max: 3, regain: '1d3' } });
wo('handy-haversack', 'Handy haversack', 'Praktischer Tornister', R, false, { wt: 5, also: ["heward's handy haversack"] });
wo('horn-of-blasting', 'Horn of blasting', 'Horn der Zerstörung', R, false, { wt: 2 });
wo('horn-of-valhalla-silver', 'Horn of Valhalla (silver)', 'Horn von Walhalla (Silber)', R, false, { wt: 2 });
wo('horn-of-valhalla-brass', 'Horn of Valhalla (brass)', 'Horn von Walhalla (Messing)', R, false, { wt: 2 });
wo('horn-of-valhalla-bronze', 'Horn of Valhalla (bronze)', 'Horn von Walhalla (Bronze)', V, false, { wt: 2 });
wo('horn-of-valhalla-iron', 'Horn of Valhalla (iron)', 'Horn von Walhalla (Eisen)', L, false, { wt: 2 });
wo('horseshoes-of-a-zephyr', 'Horseshoes of a zephyr', 'Hufeisen des Zephirs', V, false, { wt: 4 });
wo('horseshoes-of-speed', 'Horseshoes of speed', 'Hufeisen der Schnelligkeit', R, false, { wt: 4 });
wo('instrument-fochlucan-bandore', 'Fochlucan bandore', 'Fochlucan-Bandora', U, 'cls:bard', { wt: 3, spells: [{ key: 'fly', per: 1 }, { key: 'invisibility', per: 1 }, { key: 'levitate', per: 1 }, { key: 'protection from evil and good', per: 1 }, { key: 'entangle', per: 1 }, { key: 'faerie fire', per: 1 }, { key: 'shillelagh', per: 1 }, { key: 'speak with animals', per: 1 }] });
wo('instrument-mac-fuirmidh-cittern', 'Mac-Fuirmidh cittern', 'Mac-Fuirmidh-Cister', U, 'cls:bard', { wt: 3, spells: [{ key: 'fly', per: 1 }, { key: 'invisibility', per: 1 }, { key: 'levitate', per: 1 }, { key: 'protection from evil and good', per: 1 }, { key: 'barkskin', per: 1 }, { key: 'cure wounds', per: 1 }, { key: 'fog cloud', per: 1 }] });
wo('instrument-doss-lute', 'Doss lute', 'Doss-Laute', R, 'cls:bard', { wt: 2, spells: [{ key: 'fly', per: 1 }, { key: 'invisibility', per: 1 }, { key: 'levitate', per: 1 }, { key: 'protection from evil and good', per: 1 }, { key: 'animal friendship', per: 1 }, { key: 'protection from energy', per: 1 }, { key: 'protection from poison', per: 1 }] });
wo('instrument-canaith-mandolin', 'Canaith mandolin', 'Canaith-Mandoline', R, 'cls:bard', { wt: 2, spells: [{ key: 'fly', per: 1 }, { key: 'invisibility', per: 1 }, { key: 'levitate', per: 1 }, { key: 'protection from evil and good', per: 1 }, { key: 'cure wounds', per: 1, level: 3 }, { key: 'dispel magic', per: 1 }, { key: 'protection from energy', per: 1 }] });
wo('instrument-cli-lyre', 'Cli lyre', 'Cli-Leier', R, 'cls:bard', { wt: 2, spells: [{ key: 'fly', per: 1 }, { key: 'invisibility', per: 1 }, { key: 'levitate', per: 1 }, { key: 'protection from evil and good', per: 1 }, { key: 'stone shape', per: 1 }, { key: 'wall of fire', per: 1 }, { key: 'wind wall', per: 1 }] });
wo('instrument-anstruth-harp', 'Anstruth harp', 'Anstruth-Harfe', V, 'cls:bard', { wt: 2, spells: [{ key: 'fly', per: 1 }, { key: 'invisibility', per: 1 }, { key: 'levitate', per: 1 }, { key: 'protection from evil and good', per: 1 }, { key: 'cure wounds', per: 1, level: 5 }, { key: 'wall of thorns', per: 1 }] });
wo('instrument-ollamh-harp', 'Ollamh harp', 'Ollamh-Harfe', L, 'cls:bard', { wt: 2, spells: [{ key: 'fly', per: 1 }, { key: 'invisibility', per: 1 }, { key: 'levitate', per: 1 }, { key: 'protection from evil and good', per: 1 }, { key: 'confusion', per: 1 }] });
wo('iron-bands-of-bilarro', 'Iron bands of Bilarro', 'Eiserne Bänder von Bilarro', R, false, { wt: 1 });
wo('iron-flask', 'Iron flask', 'Eiserne Flasche', L, false, { wt: 1 });
wo('lantern-of-revealing', 'Lantern of revealing', 'Laterne der Enthüllung', U, false, { wt: 2 });
wo('manual-of-bodily-health', 'Manual of bodily health', 'Handbuch der körperlichen Gesundheit', V, false, { wt: 5, use: 'book', book: { ab: 'con', n: 2 } });
wo('manual-of-gainful-exercise', 'Manual of gainful exercise', 'Handbuch der nützlichen Übungen', V, false, { wt: 5, use: 'book', book: { ab: 'str', n: 2 } });
wo('manual-of-golems', 'Manual of golems', 'Handbuch der Golems', V, false, { wt: 5 });
wo('manual-of-quickness-of-action', 'Manual of quickness of action', 'Handbuch der Schnelligkeit', V, false, { wt: 5, use: 'book', book: { ab: 'dex', n: 2 } });
wo('marvelous-pigments', 'Marvelous pigments', 'Wundersame Pigmente', V, false, { wt: 1, also: ["nolzur's marvelous pigments"] });
wo('mirror-of-life-trapping', 'Mirror of life trapping', 'Spiegel des Lebensfangs', V, false, { wt: 50 });
wo('pearl-of-power', 'Pearl of power', 'Perle der Macht', U, caster, { use: 'slot' });
wo('pipes-of-haunting', 'Pipes of haunting', 'Spukflöte', U, false, { wt: 2, charges: { max: 3, regain: '1d3' } });
wo('pipes-of-the-sewers', 'Pipes of the sewers', 'Rattenflöte', U, true, { wt: 2, charges: { max: 3, regain: '1d3' } });
wo('portable-hole', 'Portable hole', 'Tragbares Loch', R, false);
wo('rope-of-climbing', 'Rope of climbing', 'Kletterseil', U, false, { wt: 3 });
wo('rope-of-entanglement', 'Rope of entanglement', 'Seil der Verstrickung', R, false, { wt: 3 });
wo('saddle-of-the-cavalier', 'Saddle of the cavalier', 'Sattel des Kavaliers', U, false, { wt: 25 });
wo('sending-stones', 'Sending stones', 'Sendesteine', U, false, { spells: [{ key: 'sending', per: 1 }] });
wo('sovereign-glue', 'Sovereign glue', 'Allmächtiger Klebstoff', L, false);
wo('sphere-of-annihilation', 'Sphere of annihilation', 'Kugel der Vernichtung', L, false);
wo('stone-of-controlling-earth-elementals', 'Stone of controlling earth elementals', 'Stein der Erdelementarbeherrschung', R, false, { wt: 5 });
wo('stone-of-good-luck', 'Stone of good luck', 'Glücksstein', U, true, { fx: { save: 1, check: 1 }, also: ['luckstone'] });
wo('tome-of-clear-thought', 'Tome of clear thought', 'Foliant des klaren Denkens', V, false, { wt: 5, use: 'book', book: { ab: 'int', n: 2 } });
wo('tome-of-leadership-and-influence', 'Tome of leadership and influence', 'Foliant der Führung und des Einflusses', V, false, { wt: 5, use: 'book', book: { ab: 'cha', n: 2 } });
wo('tome-of-understanding', 'Tome of understanding', 'Foliant des Verständnisses', V, false, { wt: 5, use: 'book', book: { ab: 'wis', n: 2 } });
wo('universal-solvent', 'Universal solvent', 'Universelles Lösungsmittel', L, false);
wo('well-of-many-worlds', 'Well of many worlds', 'Brunnen der vielen Welten', L, false);
wo('wind-fan', 'Wind fan', 'Windfächer', U, false, { spells: [{ key: 'gust of wind', per: 1, dc: 13 }] });
wo('driftglobe', 'Driftglobe', 'Treibkugel', U, false, { wt: 1, spells: [{ key: 'light', cost: 0 }, { key: 'daylight', per: 1 }] });
// artifacts
wo('axe-of-the-dwarvish-lords', 'Axe of the dwarvish lords', 'Axt der Zwergenfürsten', A, true, {});
wo('book-of-exalted-deeds', 'Book of exalted deeds', 'Buch der erhabenen Taten', A, 'align:good', { wt: 5 });
wo('book-of-vile-darkness', 'Book of vile darkness', 'Buch der finsteren Dunkelheit', A, true, { wt: 5 });
wo('eye-of-vecna', 'Eye of Vecna', 'Auge des Vecna', A, true, { fx: { darkvision: 120 } });
wo('hand-of-vecna', 'Hand of Vecna', 'Hand des Vecna', A, true, { fx: { setAb: { str: 20 } } });
wo('orb-of-dragonkind', 'Orb of dragonkind', 'Drachenkugel', A, true, { wt: 3 });
wo('sword-of-kas', 'Sword of Kas', 'Schwert des Kas', A, true, {});
wo('wand-of-orcus', 'Wand of Orcus', 'Zauberstab des Orcus', A, true, { wt: 7 });

/* --------------------------------------------------------------- Xanathar's common items */
wo('bead-of-nourishment', 'Bead of nourishment', 'Perle der Nahrung', C, false, { cost: 50 });
wo('bead-of-refreshment', 'Bead of refreshment', 'Perle der Erfrischung', C, false, { cost: 50 });
wo('boots-of-false-tracks', 'Boots of false tracks', 'Stiefel der falschen Spuren', C, false, { wear: 'feet' });
wo('candle-of-the-deep', 'Candle of the deep', 'Kerze der Tiefe', C, false, { cost: 50 });
wo('charlatans-die', "Charlatan's die", 'Würfel des Scharlatans', C, true);
wo('cloak-of-billowing', 'Cloak of billowing', 'Wallender Umhang', C, false, { wear: 'cloak' });
wo('cloak-of-many-fashions', 'Cloak of many fashions', 'Umhang der vielen Moden', C, false, { wear: 'cloak' });
wo('clockwork-amulet', 'Clockwork amulet', 'Uhrwerkamulett', C, false, { wear: 'amulet' });
wo('clothes-of-mending', 'Clothes of mending', 'Selbstflickende Kleidung', C, false, { wt: 4 });
wo('dark-shard-amulet', 'Dark shard amulet', 'Dunkelsplitter-Amulett', C, 'cls:warlock', { wear: 'amulet' });
wo('dread-helm', 'Dread helm', 'Schreckenshelm', C, false, { wear: 'head' });
wo('ear-horn-of-hearing', 'Ear horn of hearing', 'Hörrohr', C, false);
wo('enduring-spellbook', 'Enduring spellbook', 'Beständiges Zauberbuch', C, false, { wt: 3 });
wo('ersatz-eye', 'Ersatz eye', 'Ersatzauge', C, true);
wo('hat-of-vermin', 'Hat of vermin', 'Hut des Ungeziefers', C, false, { wear: 'head', charges: { max: 3, regain: '3' } });
wo('hat-of-wizardry', 'Hat of wizardry', 'Zaubererhut', C, 'cls:wizard', { wear: 'head' });
wo('hewards-handy-spice-pouch', "Heward's handy spice pouch", 'Hewards praktischer Gewürzbeutel', C, false, { charges: { max: 10, regain: '1d6+4' } });
wo('horn-of-silent-alarm', 'Horn of silent alarm', 'Horn des stillen Alarms', C, false, { charges: { max: 4, regain: '1d4' } });
wo('instrument-of-illusions', 'Instrument of illusions', 'Instrument der Illusionen', C, true);
wo('instrument-of-scribing', 'Instrument of scribing', 'Instrument des Schreibens', C, true);
wo('lock-of-trickery', 'Lock of trickery', 'Schloss der Täuschung', C, false);
wo('mystery-key', 'Mystery key', 'Geheimnisvoller Schlüssel', C, false);
wo('orb-of-direction', 'Orb of direction', 'Kugel der Richtung', C, false);
wo('orb-of-time', 'Orb of time', 'Kugel der Zeit', C, false);
wo('perfume-of-bewitching', 'Perfume of bewitching', 'Betörendes Parfüm', C, false, { potion: { conds: ['bewitching'], rounds: 600 }, cost: 50 });
wo('pipe-of-smoke-monsters', 'Pipe of smoke monsters', 'Pfeife der Rauchmonster', C, false);
wo('pole-of-angling', 'Pole of angling', 'Angelstab', C, false);
wo('pole-of-collapsing', 'Pole of collapsing', 'Zusammenschiebbare Stange', C, false);
wo('pot-of-awakening', 'Pot of awakening', 'Topf des Erwachens', C, false);
wo('rope-of-mending', 'Rope of mending', 'Selbstflickendes Seil', C, false, { wt: 3 });
wo('ruby-of-the-war-mage', 'Ruby of the war mage', 'Rubin des Kriegsmagiers', C, caster);
wo('talking-doll', 'Talking doll', 'Sprechende Puppe', C, true);
wo('tankard-of-sobriety', 'Tankard of sobriety', 'Krug der Nüchternheit', C, false);

/** Every magic item row (names are unique). */
export const MAGIC_ROWS: readonly MagicRow[] = rows;
