// Encounter difficulty by the 5e DMG rules (p. 82): XP thresholds per character level, monster XP by CR,
// and the multiplier for the number of monsters (one step up for parties under 3, down for 6 or more).
// Used by the AI's MCP tool `encounter` (server/mcp.ts).
import { crNum } from './statblock.ts';

export type Difficulty = 'easy' | 'medium' | 'hard' | 'deadly';
export const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard', 'deadly'];

/** XP thresholds per character level 1-20: [easy, medium, hard, deadly]. */
const THRESHOLDS: [number, number, number, number][] = [
  [25, 50, 75, 100], [50, 100, 150, 200], [75, 150, 225, 400], [125, 250, 375, 500], [250, 500, 750, 1100],
  [300, 600, 900, 1400], [350, 750, 1100, 1700], [450, 900, 1400, 2100], [550, 1100, 1600, 2400], [600, 1200, 1900, 2800],
  [800, 1600, 2400, 3600], [1000, 2000, 3000, 4500], [1100, 2200, 3400, 5100], [1250, 2500, 3800, 5700], [1400, 2800, 4300, 6400],
  [1600, 3200, 4800, 7200], [2000, 3900, 5900, 8800], [2100, 4200, 6300, 9500], [2400, 4900, 7300, 10900], [2800, 5700, 8500, 12700],
];

/** XP by challenge rating ("0", "1/8", ..., "30"). */
const CR_XP: Record<string, number> = {
  '0': 10, '1/8': 25, '1/4': 50, '1/2': 100, '1': 200, '2': 450, '3': 700, '4': 1100, '5': 1800, '6': 2300, '7': 2900, '8': 3900,
  '9': 5000, '10': 5900, '11': 7200, '12': 8400, '13': 10000, '14': 11500, '15': 13000, '16': 15000, '17': 18000, '18': 20000,
  '19': 22000, '20': 25000, '21': 33000, '22': 41000, '23': 50000, '24': 62000, '25': 75000, '26': 90000, '27': 105000,
  '28': 120000, '29': 135000, '30': 155000,
};
export const xpOfCr = (cr?: string): number | undefined => CR_XP[String(cr ?? '').trim()];

/** The party's budget: adjusted XP at which each difficulty starts. */
export function partyBudget(levels: number[]): Record<Difficulty, number> {
  const out = { easy: 0, medium: 0, hard: 0, deadly: 0 };
  for (const l of levels) {
    const t = THRESHOLDS[Math.max(1, Math.min(20, Math.round(l) || 1)) - 1];
    DIFFICULTIES.forEach((d, i) => (out[d] += t[i]));
  }
  return out;
}

const STEPS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5];
/** The multiplier for `monsters` creatures against a party of `party` characters. */
export function multiplier(monsters: number, party: number): number {
  if (monsters <= 0) return 1;
  let i = monsters === 1 ? 1 : monsters === 2 ? 2 : monsters <= 6 ? 3 : monsters <= 10 ? 4 : monsters <= 14 ? 5 : 6;
  if (party < 3) i++;
  else if (party >= 6) i--;
  return STEPS[i];
}

export interface Assessment {
  xp: number; // the sum of the monsters' XP (what the party earns)
  adjusted: number; // xp x multiplier: what difficulty is measured on
  mult: number;
  rating: Difficulty | 'trivial';
  budget: Record<Difficulty, number>;
  unknown: string[]; // creatures without a known CR (not counted)
  warnings: string[];
}

/** Rates a group of creatures (`cr` per creature) against the party's levels. */
export function assess(levels: number[], creatures: { name: string; cr?: string }[]): Assessment {
  const budget = partyBudget(levels);
  const known = creatures.filter(c => xpOfCr(c.cr) !== undefined);
  const unknown = creatures.filter(c => xpOfCr(c.cr) === undefined).map(c => c.name);
  const xp = known.reduce((n, c) => n + xpOfCr(c.cr)!, 0);
  const mult = multiplier(known.length, levels.length);
  const adjusted = Math.round(xp * mult);
  const rating = [...DIFFICULTIES].reverse().find(d => adjusted >= budget[d]) || 'trivial';
  const warnings: string[] = [];
  const avg = levels.length ? levels.reduce((a, b) => a + b, 0) / levels.length : 1;
  for (const c of known) if (crNum(c.cr) > avg) warnings.push(`${c.name} (CR ${c.cr}) is above the party's level ${Math.round(avg * 10) / 10}: it may drop a PC in one round`);
  if (budget.deadly && adjusted >= 2 * budget.deadly) warnings.push(`${Math.round((adjusted / budget.deadly) * 10) / 10}x the deadly line: expect a TPK unless they can run or parley`);
  if (levels.length && levels.length < 3) warnings.push(`only ${levels.length} PC(s): action economy favours the monsters`);
  return { xp, adjusted, mult, rating, budget, unknown, warnings: [...new Set(warnings)] };
}
