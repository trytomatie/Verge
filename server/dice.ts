import { randomInt } from 'node:crypto';

export type Rng = (sides: number) => number; // 1..sides
export const cryptoRng: Rng = sides => randomInt(1, sides + 1);

export interface RollResult {
  expr: string;
  dice: number[]; // every die rolled, in order (both d20s for adv/dis)
  total: number;
  kept?: number; // the d20 that counted, for adv/dis
}

const TERM = /([+-])?\s*(?:(\d*)d(\d+)|(\d+))/gi;

/** Rolls "2d6+3", "d20 - 1", "1d8+1d6+2". `adv` > 0 = advantage, < 0 = disadvantage (first d20 only).
 *  `crit` doubles the number of dice (5e critical hit); with `critMax` the extra dice count as their maximum
 *  (table rule "max dice + a roll"); `reroll` n rerolls each die showing n or less once (not the d20 of adv/dis). Returns null for text that isn't dice. */
export function roll(expr: string, rng: Rng = cryptoRng, opts: { adv?: number; crit?: boolean; critMax?: boolean; reroll?: number } = {}): RollResult | null {
  const clean = expr.replace(/\s+/g, '');
  if (!clean || !/^[+-]?(\d*d\d+|\d+)([+-](\d*d\d+|\d+))*$/i.test(clean)) return null;
  const dice: number[] = [];
  let total = 0;
  let kept: number | undefined;
  let advDone = false;
  for (const m of clean.matchAll(TERM)) {
    const sign = m[1] === '-' ? -1 : 1;
    if (m[4]) {
      total += sign * Number(m[4]);
      continue;
    }
    const sides = Number(m[3]);
    let count = m[2] ? Number(m[2]) : 1;
    if (count > 100 || sides > 1000 || sides < 1) return null;
    const base = count;
    if (opts.crit) count *= 2;
    for (let i = 0; i < count; i++) {
      if (opts.critMax && i >= base) {
        dice.push(sides);
        total += sign * sides;
        continue;
      }
      if (sides === 20 && opts.adv && !advDone) {
        advDone = true;
        const a = rng(20), b = rng(20);
        dice.push(a, b);
        kept = opts.adv > 0 ? Math.max(a, b) : Math.min(a, b);
        total += sign * kept;
        continue;
      }
      let d = rng(sides);
      if (opts.reroll && d <= opts.reroll && sides > opts.reroll) d = rng(sides); // Great Weapon Fighting: once, keep the new one
      dice.push(d);
      total += sign * d;
    }
  }
  return { expr: clean, dice, total, kept };
}

/** Test helper: an rng that returns the given values in order (then repeats the last). */
export function fixedRng(values: number[]): Rng {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
}
