// Interface juice, the pure part (unit-tested in tests/uifx.test.ts): the HP bar's lagging chunk, what a
// character gained between two states (gold, items, a level), which refused actions shake the action bar,
// and how many coins fly for a gold gain.
import { parseLine } from '../../../shared/items.ts';

/* ------------------------------------------------------------------- HP bar */

/** HP as a bar width in percent (0..100). */
export const hpPct = (cur: number, max: number) => (max > 0 ? Math.max(0, Math.min(100, (100 * cur) / max)) : 0);

/** What an HP bar shows: `pct` the fill, `lag` the right edge of the lost chunk behind it (lag > pct while a
 *  hit drains), `phase` what just happened: 'hit' (the chunk flashes, then shrinks), 'heal' (the fill grows
 *  smoothly, no chunk) or 'idle'. */
export type HpShown = { pct: number; lag: number; phase: 'idle' | 'hit' | 'heal' };

export const hpStart = (pct: number): HpShown => ({ pct, lag: pct, phase: 'idle' });

/** The next HP bar view when HP goes to `next` percent. A second hit while the chunk is still there keeps the
 *  chunk's old right edge, so a flurry reads as one growing loss. */
export function hpChange(s: HpShown, next: number): HpShown {
  if (next < s.pct) return { pct: next, lag: Math.max(s.lag, s.pct), phase: 'hit' };
  if (next > s.pct) return { pct: next, lag: next, phase: 'heal' };
  return s;
}

/** After the flash: the chunk shrinks to the fill. */
export const hpSettle = (s: HpShown): HpShown => ({ pct: s.pct, lag: s.pct, phase: 'idle' });

/** ms the lost chunk stays lit before it shrinks, and how long the shrink / the heal fill take. */
export const HP_FLASH = 220, HP_DRAIN = 300, HP_FILL = 300;

/* -------------------------------------------------------------------- gains */

type Held = { id: string; level: number; levelUps: number; gold: number; inventory: string[] };

/** The parts of a character the gains compare. */
export const heldOf = (c: { id: string; levelUps?: number; sheet: { level: number; gold: number; inventory: string[] } }): Held => ({
  id: c.id, level: c.sheet.level, levelUps: c.levelUps || 0, gold: c.sheet.gold || 0, inventory: c.sheet.inventory,
});

const counts = (inv: string[]) => {
  const m = new Map<string, number>();
  for (const l of inv) {
    const p = parseLine(l);
    m.set(p.name, (m.get(p.name) || 0) + p.n);
  }
  return m;
};

/** What a character gained from `a` to `b`: gold (gp, > 0 only), item names that are new or grew (a stack
 *  that grew counts too), and whether a level arrived: the DM granted one (levelUps went up) or a level was
 *  taken that wasn't waiting (the DM levelled the PC directly). Another character (a switch) gains nothing. */
export function gainsOf(a: Held | undefined, b: Held): { gold: number; items: string[]; level: boolean } {
  const none = { gold: 0, items: [], level: false };
  if (!a || a.id !== b.id) return none;
  const gold = Math.round((b.gold - a.gold) * 100) / 100;
  const before = counts(a.inventory), items: string[] = [];
  for (const [name, n] of counts(b.inventory)) if (n > (before.get(name) || 0)) items.push(name);
  const level = b.levelUps > a.levelUps || (b.level > a.level && a.levelUps === 0);
  return { gold: gold > 0 ? gold : 0, items, level };
}

/** How many coins fly for a gold gain: 3 for pocket change, up to 10 for a hoard. */
export const coinCount = (gp: number) => (gp <= 0 ? 0 : Math.max(3, Math.min(10, Math.round(3 + Math.log10(gp) * 2.5))));

/** At most this many item icons fly at once (a looted chest: the first few). */
export const MAX_FLY_ITEMS = 4;

/* ------------------------------------------------------------------ refusals */

/** Refused actions that mean "you can't do that right now" from the bar or the map (out of actions, out of
 *  range, not your turn, out of movement): these shake the action bar with a soft tick. Other refusals (a DM
 *  form, settings) only toast. */
const DENIABLE = new Set(['use', 'move', 'creative', 'deathSave', 'nextTurn', 'react']);
export const isDenial = (type: string) => DENIABLE.has(type);
