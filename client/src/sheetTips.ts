// Pure helpers for the character sheet's hover tooltips (no React, so tests can import them).

/** How a check or save bonus is made up: the ability modifier plus proficiency (once or twice = expertise)
 *  plus whatever is left over (items, Jack of All Trades, a stat block's own number). */
export function bonusParts(base: number, total: number, prof: number) {
  const extra = total - base;
  if (extra === 0) return { prof: 0, exp: 0, other: 0 };
  if (extra === 2 * prof) return { prof, exp: prof, other: 0 };
  if (extra >= prof) return { prof, exp: 0, other: extra - prof };
  return { prof: 0, exp: 0, other: extra };
}

/** "Sneak Attack 1d6", "Darkvision 60 ft", "Expertise: Stealth, Deception", "Thieves' Cant" -> a key
 *  ("sneak_attack", "darkvision", "expertise", "thieves_cant") and the name part before any details. */
export function featKey(f: string) {
  const name = f.split(/[:(;.]/)[0].replace(/\s+\d.*$/, '').trim();
  const key = name.toLowerCase().replace(/['’]/g, '').replace(/[^a-z]+/g, '_').replace(/^_|_$/g, '');
  return { key, name };
}
