// Setting up a table, the pure parts: the Getting started card's steps (DM screen), a scene name from a picture's
// file name, the walking speed choices behind Settings.animMs, and whether a character has story data.
import type { GameState, Memory } from './types.ts';

export type SetupStep = 'map' | 'creatures' | 'players';
export const SETUP_STEPS: SetupStep[] = ['map', 'creatures', 'players'];

/** Which first steps a campaign has done: a scene with a map picture, a creature in the library, a player who joined. */
export function setupSteps(s: GameState): Record<SetupStep, boolean> {
  return {
    map: Object.values(s.scenes).some(sc => !!sc.map),
    creatures: Object.keys(s.library).length > 0,
    players: Object.values(s.players).some(p => !p.seat),
  };
}

/** The Getting started card shows until the DM hides it (settings.setupHidden, per campaign) or every step is done. */
export const showSetup = (s: GameState) => !s.settings.setupHidden && !SETUP_STEPS.every(k => setupSteps(s)[k]);

/** "2 Guild Hall 0d2dbcdf.png" -> "Guild Hall": the file name without the extension, leading numbers, hashes and
 *  version / size tags; dashes and underscores become spaces. Falls back to the plain name when nothing is left. */
export function sceneNameFromFile(file: string): string {
  const base = file.replace(/\.[a-z0-9]{2,5}$/i, '');
  const words = base.replace(/[-_.]+/g, ' ').split(/\s+/).filter(Boolean);
  const junk = (w: string) =>
    /^\d+$/.test(w) || // numbers (an order prefix, a size)
    (/^[0-9a-f]{6,}$/i.test(w) && /\d/.test(w)) || // hashes like 0d2dbcdf
    /^v\d+$/i.test(w) || // versions
    /^\d+x\d+$/i.test(w) || // sizes like 1920x1080
    /^(?:final|copy|hd|4k)$/i.test(w) || // export words
    /^\(\d+\)$/.test(w); // "(1)" from a second download
  const kept = words.filter(w => !junk(w));
  const name = (kept.length ? kept : words).join(' ');
  return name.slice(0, 60);
}

/** Walking speed in Settings: ms per square (Settings.animMs; 0 = tokens jump). */
export const WALK_SPEEDS = { off: 0, fast: 160, normal: 280, slow: 450 } as const;
export type WalkSpeed = keyof typeof WALK_SPEEDS;
/** The choice an animMs value is, or null for a value set some other way (shown as its own option). */
export const walkSpeedOf = (ms: number): WalkSpeed | null => (Object.keys(WALK_SPEEDS) as WalkSpeed[]).find(k => WALK_SPEEDS[k] === ms) ?? null;

/** Does this memory hold story data (summary, facts, feelings, traits)? Plain monsters have none: their card keeps the
 *  Memory and relationship fields folded away behind "Add story details". */
export function hasStory(m: Memory | undefined): boolean {
  if (!m) return false;
  const tr = m.traits;
  return !!(m.summary || m.earlier || m.facts?.length || Object.keys(m.feelings || {}).length || (tr && (tr.romance || tr.likes || tr.dislikes || tr.boundaries)));
}
