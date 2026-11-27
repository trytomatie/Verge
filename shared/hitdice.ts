// Hit dice (5e): a creature has one die per level, its size from the class (PCs and NPCs with a class id) or from
// a library stat block's hit dice ("4d8+4"). Spent dice are `Sheet.hitDiceUsed`; a long rest gives back half the
// total (rounded down, at least 1). On a short rest each die heals die + CON modifier (at least 0); Durable makes
// that at least twice the CON modifier (min 2), a Periapt of Wound Closure doubles it. Multiclassed sheets have a pool
// per die size (hitDiceOf). The engine side (spending, the short rest window) is server/rules/hitdice.ts.
import { CLASSES } from './classes/index.ts';
import { classLevels, mod } from './classes/common.ts';
import { hasFeat } from './feats.ts';
import { activeItems } from './magic.ts';
import type { Character, GameState, Sheet } from './types.ts';

export interface HitDice {
  die: number; // 8 = d8: the next die spent (multiclassed: the biggest one left)
  total: number;
  used: number;
  left: number;
  pools?: { die: number; total: number; left: number }[]; // multiclassed: one pool per die size, biggest first
}

/** The pool from a sheet (class die x level), or from stat block hit dice like "4d8+4"; undefined = none.
 *  Multiclassed sheets have a pool per die size; `hitDiceUsed` counts them all, the biggest dice spent first.
 *  shortcut: spending always takes the biggest die left and a long rest gives back the biggest spent ones (the picks
 *  players would make anyway); a pick per die when players ask. */
export function hitDiceOf(sh: Sheet, hpDice?: string): HitDice | undefined {
  let die = 0, total = 0;
  const def = sh.classId ? CLASSES[sh.classId] : undefined;
  const multi = classLevels(sh);
  if (multi.length > 1) {
    const by = new Map<number, number>();
    for (const e of multi) by.set(CLASSES[e.id].hitDie, (by.get(CLASSES[e.id].hitDie) || 0) + e.level);
    const sizes = [...by.entries()].sort((a, b) => b[0] - a[0]);
    total = sizes.reduce((n, [, k]) => n + k, 0);
    const used = Math.max(0, Math.min(total, Math.floor(Number(sh.hitDiceUsed) || 0)));
    let spent = used;
    const pools = sizes.map(([d, k]) => {
      const gone = Math.min(k, spent);
      spent -= gone;
      return { die: d, total: k, left: k - gone };
    });
    return { die: pools.find(p => p.left)?.die || sizes[sizes.length - 1][0], total, used, left: total - used, pools };
  }
  if (def) [die, total] = [def.hitDie, Math.max(1, Math.min(20, sh.level || 1))];
  else {
    const m = /^(\d+)d(\d+)/i.exec(String(hpDice || '').trim());
    if (m) [total, die] = [Number(m[1]), Number(m[2])];
  }
  if (!die || !total) return;
  const used = Math.max(0, Math.min(total, Math.floor(Number(sh.hitDiceUsed) || 0)));
  return { die, total, used, left: total - used };
}

/** A creature's pool (an NPC copy without a class reads its library template's hit dice). A temporary body
 *  (Wild Shape, Polymorph) spends none. */
export function hitDice(s: GameState, c: Character): HitDice | undefined {
  if (c.form) return;
  return hitDiceOf(c.sheet, c.libraryId ? s.library[c.libraryId]?.hpDice : undefined);
}

/** "2/3 d8": dice left / total and the size. */
export const hdText = (p: HitDice) => (p.pools ? p.pools.map(x => `${x.left}/${x.total} d${x.die}`).join(" + ") : `${p.left}/${p.total} d${p.die}`);

/** What one die heals: the lowest and highest result and the rounded-down average (Durable, Periapt included). */
export function dieRange(c: Character, die: number): { min: number; max: number; avg: number } {
  const one = dieHeal(c);
  let sum = 0;
  for (let n = 1; n <= die; n++) sum += one(n);
  return { min: one(1), max: one(die), avg: Math.floor(sum / die) };
}

/** Rolled die -> HP: + CON modifier, at least 0 (Durable: at least twice the modifier, min 2; Periapt: doubled). */
export function dieHeal(c: Character): (rolled: number) => number {
  const con = mod(c.sheet.abilities.con);
  const floor = hasFeat(c, 'durable') ? Math.max(2, 2 * con) : 0;
  const x = periapt(c) ? 2 : 1;
  return n => Math.max(0, floor, n + con) * x;
}

/** Wears an attuned Periapt of Wound Closure. */
export const periapt = (c: Character) => activeItems(c.sheet).some(([, d]) => d.key === 'periapt-of-wound-closure');

/** Old saves: no count yet = every die is there; clamps to the pool. */
export function migrateHitDice(sh: Sheet) {
  const n = Math.floor(Number(sh.hitDiceUsed));
  sh.hitDiceUsed = Number.isFinite(n) ? Math.max(0, Math.min(Math.max(1, sh.level || 1), n)) : 0;
}
