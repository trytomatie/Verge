// For the hotbar tooltip: "1d6+3 piercing" -> the dice, the type and the 4~9 range BG3 shows.

/** Splits a hotbar damage text into the dice expression and the damage type. */
export function splitDamage(s: string): { expr: string; type?: string } {
  const [expr, ...rest] = s.trim().split(/\s+/);
  return { expr, type: rest.join(' ') || undefined };
}

/** The lowest and highest result of a dice expression like 2d6+3 or 1d4-1; undefined if it isn't one. */
export function diceRange(expr: string): { min: number; max: number } | undefined {
  const s = expr.replace(/\s+/g, '');
  if (!/^[+-]?\d+(d\d+)?([+-]\d+(d\d+)?)*$/i.test(s)) return undefined;
  let min = 0;
  let max = 0;
  for (const [, sign, n, sides] of s.matchAll(/([+-]?)(\d+)(?:d(\d+))?/gi)) {
    const k = sign === '-' ? -1 : 1;
    const lo = Number(n);
    const hi = sides ? lo * Number(sides) : lo;
    if (k > 0) (min += lo, max += hi);
    else (min -= hi, max -= lo);
  }
  return { min: Math.max(0, min), max: Math.max(0, max) };
}
