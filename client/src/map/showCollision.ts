// The DM's "Show collision" switch (DM tools, walls group; quick bar): the walls (red), low furniture (teal)
// and door cells the DM sees on the map. Off hides them, except while a wall-group brush is armed, so
// painting still shows what is painted. Remembered in localStorage `verge.showCollision` (on by default).
// Players never see collision at all (stage.ts draws it for the DM only).
import { useSyncExternalStore } from 'react';
import type { Brush } from './api.ts';

const KEY = 'verge.showCollision';
/** The brushes that paint collision: Wall, Furniture, Door, Erase (their line / box shapes too) and Tile collision. */
const WALL_MODES: ReadonlySet<string> = new Set(['wall', 'low', 'rough', 'door', 'erase', 'kit']);

/** Does the DM's map show the collision overlays? On, or a wall-group brush armed. */
export const collisionShown = (on: boolean, brush?: Pick<Brush, 'mode'> | null) => on || (!!brush && WALL_MODES.has(brush.mode));

let on: boolean | undefined;
const subs = new Set<() => void>();
export function showCollision(): boolean {
  if (on === undefined) {
    try {
      on = localStorage.getItem(KEY) !== 'false';
    } catch {
      on = true;
    }
  }
  return on;
}
export function setShowCollision(v: boolean) {
  on = v;
  try {
    localStorage.setItem(KEY, String(v));
  } catch {
    // shortcut: blocked storage just doesn't remember the switch
  }
  subs.forEach(f => f());
}
export const onCollision = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const useShowCollision = () => useSyncExternalStore(onCollision, showCollision);
