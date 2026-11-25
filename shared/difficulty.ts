// The table's difficulty setting (Settings.difficulty) and what it means for a fight: the target band in adjusted
// XP (5e DMG, shared/encounter.ts), the rating of the enemies in a fight against the party, suggestions from the
// campaign library when a fight is off target, and the plan scaleFight (server/difficulty.ts) follows to bring a
// fight up to the band. Shared: the DM's initiative tag (client) rates the same way as the server.
import { assess, partyBudget, xpOfCr, multiplier, type Assessment, type Difficulty } from './encounter.ts';
import { crNum } from './statblock.ts';
import type { Character, GameState, NpcTemplate } from './types.ts';

export type DifficultySetting = 'story' | 'normal' | 'hard' | 'brutal';
export const DIFFICULTY_SETTINGS: DifficultySetting[] = ['story', 'normal', 'hard', 'brutal'];
/** The setting of the table; unset (or anything odd) = normal. */
export const difficultyOf = (s: GameState): DifficultySetting =>
  DIFFICULTY_SETTINGS.includes(s.settings.difficulty as DifficultySetting) ? (s.settings.difficulty as DifficultySetting) : 'normal';

/** Never plan past this many times the deadly line, whatever the setting. */
export const DEADLY_CAP = 1.5;
/** Each setting's band: from the start of the first difficulty to the end of the second. */
const BANDS: Record<DifficultySetting, [Difficulty, Difficulty]> = { story: ['easy', 'medium'], normal: ['medium', 'hard'], hard: ['hard', 'hard'], brutal: ['deadly', 'deadly'] };
const NEXT: Record<Difficulty, Difficulty | undefined> = { easy: 'medium', medium: 'hard', hard: 'deadly', deadly: undefined };
export const SETTING_NAME: Record<DifficultySetting, string> = { story: 'Story', normal: 'Normal', hard: 'Hard', brutal: 'Brutal' };

export interface Target { setting: DifficultySetting; from: Difficulty; to: Difficulty; lo: number; hi: number }
/** The adjusted XP band of the setting for this budget: lo inclusive, hi inclusive. */
export function targetOf(budget: Record<Difficulty, number>, setting: DifficultySetting): Target {
  const [from, to] = BANDS[setting];
  const next = NEXT[to];
  const hi = next ? budget[next] - 1 : Math.round(budget.deadly * DEADLY_CAP);
  return { setting, from, to, lo: budget[from], hi };
}
/** "medium to hard" / "hard" */
export const bandName = (t: Target) => (t.from === t.to ? t.from : `${t.from} to ${t.to}`);

type Foe = { name: string; cr?: string; libraryId?: string; tokenId?: string };

const alive = (c: Character) => !c.conditions.includes('dead') && c.sheet.hp.cur > 0;

/** The party's levels: living PCs on the party side; during a fight those in it (when any are). */
export function partyLevels(s: GameState): number[] {
  const pcs = Object.values(s.characters).filter(c => c.kind === 'pc' && c.side === 'party' && !c.conditions.includes('dead'));
  const order = new Set((s.combat?.order || []).map(o => s.scenes[s.activeScene]?.tokens[o.tokenId]?.charId));
  const fighting = pcs.filter(c => order.has(c.id));
  return (fighting.length ? fighting : pcs).map(c => c.sheet.level || 1);
}

/** The enemies of the fight: living NPCs on the enemy side in the order (out of a fight: on the active scene). */
export function fightFoes(s: GameState): Foe[] {
  const sc = s.scenes[s.activeScene];
  if (!sc) return [];
  const toks = s.combat ? s.combat.order.map(o => sc.tokens[o.tokenId]).filter(Boolean) : Object.values(sc.tokens);
  return toks.flatMap(t => {
    const c = t.charId ? s.characters[t.charId] : undefined;
    if (!c || c.kind !== 'npc' || c.side !== 'enemy' || !alive(c)) return [];
    return [{ name: c.sheet.name, cr: c.libraryId ? s.library[c.libraryId]?.cr : undefined, libraryId: c.libraryId, tokenId: t.id }];
  });
}

export interface Rating { a: Assessment; target: Target; verdict: 'below' | 'on' | 'above'; party: number }
export function rate(levels: number[], foes: Foe[], setting: DifficultySetting): Rating {
  const a = assess(levels, foes);
  const target = targetOf(a.budget, setting);
  return { a, target, verdict: a.adjusted < target.lo ? 'below' : a.adjusted > target.hi ? 'above' : 'on', party: levels.length };
}
/** The running (or about to start) fight on the active scene rated against the setting; undefined without PCs or foes. */
export function rateTable(s: GameState): Rating | undefined {
  const levels = partyLevels(s), foes = fightFoes(s);
  if (!levels.length || !foes.length) return undefined;
  return rate(levels, foes, difficultyOf(s));
}

/* ------------------------------------------------------------------ kin and plans */

const firstWord = (n: string) => n.toLowerCase().match(/[a-z]+/)?.[0] || '';
const subtype = (t?: string) => /\(([^)]+)\)/.exec(t || '')?.[1]?.toLowerCase().trim() || '';
const mainType = (t?: string) => firstWord(t || '');
/** How much a library creature belongs with the ones in the fight: 3 the same creature or name ("Kobold
 *  foreman" with "Kobold"), 2 the same subtype ("humanoid (kobold)"), 1 the same type, 0 none. */
export function kinOf(tpl: NpcTemplate, present: NpcTemplate[], names: string[] = []): number {
  let k = 0;
  const w = firstWord(tpl.sheet.name);
  for (const p of present) {
    if (p.id === tpl.id || (w && w === firstWord(p.sheet.name))) return 3;
    if (subtype(tpl.type) && subtype(tpl.type) === subtype(p.type)) k = Math.max(k, 2);
    else if (mainType(tpl.type) && mainType(tpl.type) === mainType(p.type)) k = Math.max(k, 1);
  }
  if (w && names.some(n => firstWord(n) === w)) return 3; // a placed creature without a library entry
  return k;
}

export interface Plan { adds: NpcTemplate[]; before: Assessment; after: Assessment; target: Target; reached: boolean }
const MAX_ADDS = 8, MAX_FOES = 24;

/** Library creatures that could join: a known CR, not on the party side, not stronger than the party's level or
 *  the strongest creature already in the fight; by kin, then by CR closest to the fight's own. */
export function candidates(levels: number[], foes: Foe[], library: NpcTemplate[]) {
  const present = foes.flatMap(f => library.filter(t => t.id === f.libraryId));
  const avg = levels.reduce((a, b) => a + b, 0) / Math.max(1, levels.length);
  const top = Math.max(avg, ...foes.map(f => (xpOfCr(f.cr) !== undefined ? crNum(f.cr) : 0)));
  const mid = foes.length ? foes.reduce((n, f) => n + (xpOfCr(f.cr) !== undefined ? crNum(f.cr) : 0), 0) / foes.length : avg / 2;
  return library
    .filter(t => t.side !== 'party' && (xpOfCr(t.cr) || 0) >= 25 && crNum(t.cr) <= top)
    .map(t => ({ t, xp: xpOfCr(t.cr)!, kin: kinOf(t, present, foes.map(f => f.name)) }))
    .sort((p, q) => q.kin - p.kin || Math.abs(crNum(p.t.cr) - mid) - Math.abs(crNum(q.t.cr) - mid));
}

/** The adds that bring the fight into the setting's band with the fewest, most fitting creatures: one kind
 *  repeated, or two kinds. Never past the band's top (for Brutal: 1.5x deadly). When nothing reaches the band,
 *  the add that gets closest from below; none when the fight is already in or above the band. */
export function planScale(levels: number[], foes: Foe[], library: NpcTemplate[], setting: DifficultySetting): Plan {
  const before = assess(levels, foes);
  const target = targetOf(before.budget, setting);
  const none = { adds: [], before, after: before, target, reached: before.adjusted >= target.lo };
  if (before.adjusted >= target.lo || !levels.length) return none;
  const known = foes.filter(f => xpOfCr(f.cr) !== undefined);
  const xp0 = known.reduce((n, f) => n + xpOfCr(f.cr)!, 0), n0 = known.length;
  const room = Math.min(MAX_ADDS, MAX_FOES - foes.length);
  const adj = (xp: number, n: number) => Math.round(xp * multiplier(n, levels.length));
  const cands = candidates(levels, foes, library);
  const top = cands.slice(0, 12);
  const mid = (target.lo + target.hi) / 2, width = Math.max(1, target.hi - target.lo);
  type Opt = { parts: [typeof cands[number], number][]; adj: number; score: number };
  let best: Opt | undefined, closest: Opt | undefined;
  const consider = (parts: Opt['parts']) => {
    const n = parts.reduce((k, [, c]) => k + c, 0);
    const a = adj(xp0 + parts.reduce((k, [c, m]) => k + c.xp * m, 0), n0 + n);
    if (a > target.hi) return;
    const kin = parts.reduce((k, [c, m]) => k + c.kin * m, 0) / n;
    const o = { parts, adj: a, score: 4 * kin - n - Math.abs(a - mid) / width };
    if (a >= target.lo) { if (!best || o.score > best.score) best = o; }
    else if (!closest || a > closest.adj || (a === closest.adj && o.score > closest.score)) closest = o;
  };
  for (const c of cands) for (let m = 1; m <= room; m++) consider([[c, m]]);
  for (let i = 0; i < top.length; i++) for (let j = i + 1; j < top.length; j++)
    for (let m = 1; m < room; m++) for (let k = 1; m + k <= room; k++) consider([[top[i], m], [top[j], k]]);
  const pick = best || closest;
  if (!pick) return none;
  const adds = pick.parts.flatMap(([c, m]) => Array<NpcTemplate>(m).fill(c.t));
  const after = assess(levels, [...foes, ...adds.map(t => ({ name: t.sheet.name, cr: t.cr }))]);
  return { adds, before, after, target, reached: after.adjusted >= target.lo };
}

/** "3 Kobold (CR 1/8)" style list of a plan's adds. */
export function addsText(adds: NpcTemplate[]): string {
  const n = new Map<NpcTemplate, number>();
  for (const t of adds) n.set(t, (n.get(t) || 0) + 1);
  return [...n].map(([t, k]) => `${k} ${t.sheet.name} (CR ${t.cr})`).join(' and ');
}

/** Up to two ways to reach the band, each one kind of creature: "add 3 Kobold guard (CR 1/2) or 1 Kobold
 *  foreman (CR 2)"; '' when none fits. */
export function suggestion(levels: number[], foes: Foe[], library: NpcTemplate[], setting: DifficultySetting): string {
  const before = assess(levels, foes);
  const target = targetOf(before.budget, setting);
  if (before.adjusted >= target.lo) return '';
  const known = foes.filter(f => xpOfCr(f.cr) !== undefined);
  const xp0 = known.reduce((n, f) => n + xpOfCr(f.cr)!, 0);
  const room = Math.min(MAX_ADDS, MAX_FOES - foes.length);
  const ways: { t: NpcTemplate; m: number; kin: number }[] = [];
  for (const c of candidates(levels, foes, library)) {
    for (let m = 1; m <= room; m++) {
      const a = Math.round((xp0 + c.xp * m) * multiplier(known.length + m, levels.length));
      if (a > target.hi) break;
      if (a >= target.lo) { ways.push({ t: c.t, m, kin: c.kin }); break; }
    }
  }
  ways.sort((p, q) => q.kin - p.kin || p.m - q.m);
  const two = ways.slice(0, 1);
  const other = ways.find(w => w !== two[0] && w.m <= 6 && Math.abs(crNum(w.t.cr) - crNum(two[0]?.t.cr)) > 0);
  if (other) two.push(other);
  return two.length ? 'add ' + two.map(w => `${w.m} ${w.t.sheet.name} (CR ${w.t.cr})`).join(' or ') : '';
}

/** look_at_table's header piece: the setting and its band for this party. */
export function difficultyHeader(s: GameState): string {
  const setting = difficultyOf(s), levels = partyLevels(s);
  if (!levels.length) return `difficulty: ${SETTING_NAME[setting]}`;
  const tg = targetOf(partyBudget(levels), setting);
  return `difficulty: ${SETTING_NAME[setting]} (aim fights at ${bandName(tg)}: ${tg.lo}-${tg.hi} adjusted XP for this party of ${levels.length}; check with encounter, raise with scale_fight)`;
}

/** The AI's line about a fight's difficulty: rating vs the setting's target and, when off, what to do. */
export function ratingLine(s: GameState, r: Rating, foes: Foe[] = fightFoes(s)): string {
  const { a, target } = r;
  const head = `Difficulty: ${a.rating.toUpperCase()} for this party of ${r.party} (${a.adjusted} adjusted XP; ${SETTING_NAME[target.setting]} wants ${bandName(target)}: ${target.lo}-${target.hi})`;
  if (r.verdict === 'on') return `${head}: on target.`;
  if (r.verdict === 'above') return `${head}: above the target. Fine for a boss or a fight they can flee or parley; otherwise keep some enemies back or let them break early.`;
  const tip = suggestion(partyLevels(s), foes, Object.values(s.library), target.setting);
  return `${head}: below the target.${tip ? ` To fix: ${tip}` : ''} scale_fight adds fitting creatures near the enemies.`;
}
