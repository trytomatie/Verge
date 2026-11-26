// The object catalog (assets/objects/catalog.json, served at /assets/objects/catalog.json): map objects shared by
// every campaign (beds, crates, doors, stalls, wells...). A placed object is a marker token whose prop comes from
// objectProp. Made with tools/sprite-sheet.mjs and tools/object-catalog.mjs (docs/map-workflow.md).
import type { Token } from './types.ts';

export interface CatalogObject {
  id: string;
  name: string;
  kind: string; // what a blockout layout calls it (crate, door-ew...)
  set?: string; // a look: keep, town...
  file: string; // picture in assets/objects/
  px: number; // picture pixels per 5 ft square
  block?: 'full' | 'low'; // full: blocks movement and sight; low: blocks movement, half cover
  movable?: boolean; // players can push or pull it
  hp?: number; // it can be broken: weapon attacks always hit, the damage comes off
  door?: boolean; // shown only while the door on its square is closed
  side?: string; // picture of it turned 90 degrees (assets/objects/), shown while the token faces left or right
  container?: boolean; // holds loot: players next to it open it (crates, barrels, chests)
  use?: string; // an event marker: what using it does ("climb up to the roof"); the DM rules on it
  seat?: boolean; // creatures can sit on it (a bench)
}

export const OBJECT_URL = '/assets/objects/';

/** The prop of a placed catalog object (full HP). */
export function objectProp(o: CatalogObject): NonNullable<Token['prop']> {
  return {
    url: OBJECT_URL + o.file,
    px: o.px,
    obj: o.id,
    ...(o.block ? { block: o.block } : {}),
    ...(o.movable ? { movable: true } : {}),
    ...(o.hp ? { hp: { cur: o.hp, max: o.hp } } : {}),
    ...(o.door ? { door: true } : {}),
    ...(o.side ? { side: OBJECT_URL + o.side } : {}),
    ...(o.container ? { container: true } : {}),
    ...(o.use ? { use: o.use } : {}),
    ...(o.seat ? { seat: true } : {}),
  };
}

/** One line about an object for the AI and the DM: what it does on the map. */
export function objectLine(o: CatalogObject): string {
  const rules = [o.block === 'full' ? 'blocks movement and sight' : o.block === 'low' ? 'blocks movement, half cover' : 'no block', o.movable ? 'movable' : '', o.hp ? `${o.hp} hp` : 'unbreakable', o.door ? 'door' : '', o.container ? 'container (holds loot)' : '', o.use ? `use: ${o.use}` : '', o.seat ? 'seat' : ''];
  return `${o.id} (${o.name}${o.set ? `, ${o.set}` : ''}): ${rules.filter(Boolean).join(', ')}`;
}
