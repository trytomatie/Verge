// How much "game juice" this viewer wants (per browser, localStorage verge.juice): 'full' = hit-stop, screen
// shake, camera eases, knockback; 'reduced' = numbers and text still show, only simple fades (no shake, no
// hit-stop, no camera moves). Without a saved choice it follows the system's prefers-reduced-motion.
// The map (map/stage.ts) and the HUD read it; the settings toggle (audio/ui.tsx JuiceRow) sets it.
import { useSyncExternalStore } from 'react';

export type JuiceLevel = 'full' | 'reduced';
const KEY = 'verge.juice';
const listeners = new Set<(l: JuiceLevel) => void>();
let cached: JuiceLevel | undefined;

function systemLevel(): JuiceLevel {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'full';
  } catch {
    return 'full';
  }
}

function read(): JuiceLevel {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'full' || v === 'reduced') return v;
  } catch {
    /* private window or no storage: the system's choice */
  }
  return systemLevel();
}

/** The current level (read once, then kept in memory: the map asks per event). */
export const juiceLevel = (): JuiceLevel => (cached ??= read());

/** Full juice? (shorthand for the map's checks) */
export const juiceFull = () => juiceLevel() === 'full';

export function setJuiceLevel(l: JuiceLevel) {
  cached = l;
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* private window: this page only */
  }
  for (const f of listeners) f(l);
}

/** Calls `f` with the new level on every change; returns the unsubscribe. */
export function onJuice(f: (l: JuiceLevel) => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}

/** React: the level, re-rendering when it changes. */
export const useJuice = (): JuiceLevel => useSyncExternalStore(onJuice, juiceLevel, juiceLevel);

/** Tests: forget the cached level. */
export const resetJuiceCache = () => void (cached = undefined);
