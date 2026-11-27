// Map markers: the flat pictures in the object catalog's marker-* sets (assets/objects/<id>.png, 64 px per square,
// made with tools/pixellab/markers.mjs) that loot piles show on the map (Token.pic). A pile keeps only the picture's
// path, so the state stays small; the DM places any marker from the Objects tab like other catalog objects.
import { OBJECT_URL } from './objects.ts';

export const markerUrl = (id: string) => `${OBJECT_URL}${id}.png`;

// a word in a weapon's name -> its marker (longest words first, so "light hammer" beats "hammer")
const WEAPONS: [string, string][] = Object.entries({
  'light hammer': 'light-hammer', warhammer: 'light-hammer', maul: 'light-hammer', hammer: 'light-hammer',
  'hand crossbow': 'crossbow', 'light crossbow': 'crossbow', 'heavy crossbow': 'crossbow', crossbow: 'crossbow',
  javelin: 'javelin', spear: 'spear', pike: 'spear', lance: 'spear', halberd: 'spear', glaive: 'spear',
  trident: 'trident', dagger: 'dagger', knife: 'dagger', sickle: 'dagger', dart: 'darts', net: 'net',
  handaxe: 'handaxe', 'hand axe': 'handaxe', battleaxe: 'battleaxe', greataxe: 'battleaxe', axe: 'handaxe',
  longsword: 'sword', shortsword: 'sword', greatsword: 'sword', scimitar: 'sword', rapier: 'sword', sword: 'sword', blade: 'sword',
  mace: 'mace', morningstar: 'mace', flail: 'mace', club: 'mace', greatclub: 'mace',
  longbow: 'bow', shortbow: 'bow', bow: 'bow', shield: 'shield', arrow: 'arrows', bolt: 'arrows',
}).sort((a, b) => b[0].length - a[0].length);

/** The marker of a weapon lying on the map (a thrown spear, a dropped sword) by its item name; a generic weapon
 *  pile for one without its own picture. */
export function weaponMarker(item: string): string {
  const n = ` ${item.toLowerCase().replace(/[^a-z]+/g, ' ')} `;
  const hit = WEAPONS.find(([w]) => n.includes(` ${w} `) || n.includes(` ${w}s `));
  return markerUrl(hit ? hit[1] : 'weapon-pile');
}

/** The marker of a loot pile by its name: a chest for a chest, a bag for a bag, coins for coins, else a loot sack. */
export function pileMarker(name: string): string {
  const n = name.toLowerCase();
  if (/chest|truhe|kiste/.test(n)) return markerUrl('chest-closed');
  if (/coin|gold|silver|m(ü|ue)nze/.test(n)) return markerUrl('coins-small');
  if (/backpack|rucksack/.test(n)) return markerUrl('backpack');
  return markerUrl('loot-sack');
}

/** What a slain creature leaves where its loot lies: bones and gear for people, a beast's remains otherwise. */
export function remainsMarker(creatureType?: string): string {
  return markerUrl(/humanoid/i.test(creatureType || '') ? 'bones-gear' : 'remains');
}

/** Every marker the engine uses on its own (tests check each one has its picture). */
export const ENGINE_MARKERS = [...new Set([...WEAPONS.map(w => w[1]), 'weapon-pile', 'chest-closed', 'coins-small', 'backpack', 'loot-sack', 'bones-gear', 'remains'])];
