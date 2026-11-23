// Pure animation timing for the sprite kit (ported from the Mithos patcher's spriteKit): which atlas
// cell to show for idle / walk / one-off actions, effect sheet frames, and walking along a path.
import type { GameEvent } from '../../../shared/protocol.ts';
import { SPELLS } from '../../../shared/spells.ts';
import { facingTo, type Dir, type Sq } from './geometry.ts';

export type Cell = [number, number]; // top-left of a frame in the atlas, in px
export type Anims = Record<string, Cell[]>;
export interface SpriteInfo { id: string; name: string; kind: 'player' | 'npc' | 'fx'; w: number; h: number; anims: Anims }

export const EMOTES = ['wave', 'laugh', 'angry', 'cheer', 'beer'];

/** Event anim names -> kit names: atk, cast, hurt, death or an emote. */
export function normAnim(a: string): string {
  const s = String(a || '').toLowerCase();
  if (/^(atk|attack|melee|strike|shoot|shot|ranged|throw)/.test(s)) return 'atk';
  if (/^(cast|spell|release|channel)/.test(s)) return 'cast';
  if (/^(hurt|hit|hp|damage)/.test(s)) return 'hurt';
  if (/^(death|die|dead|down)/.test(s)) return 'death';
  return s;
}

/** Frames of action `a` facing `dir`: the directional strip, else the down one, else the plain one. */
export function animOf(anims: Anims | undefined, a: string, dir: Dir): Cell[] | null {
  if (!anims) return null;
  const arr = anims[`${a}_${dir}`] || anims[`${a}_down`] || anims[a];
  return arr && arr.length ? arr : null;
}

/** [frame index, ms] steps of a one-off action with n frames, plus the total length (loops repeat). */
function seq(a: string, n: number): { f: [number, number][]; len: number } | null {
  const sum = (f: [number, number][]) => f.reduce((t, x) => t + x[1], 0);
  let f: [number, number][];
  if (a === 'atk') f = Array.from({ length: n }, (_, i) => [i, i === Math.max(0, n - 2) ? 260 : i === n - 1 ? 140 : 85]); // wind-up, strike (held), recover
  else if (a === 'cast') f = Array.from({ length: n }, (_, i) => [i, i === n - 1 ? 320 : 150]);
  else if (a === 'hurt') f = [[0, 320]];
  else if (EMOTES.includes(a)) return { f: [[0, 250], [Math.min(1, n - 1), 250]], len: 3000 };
  else return null;
  return { f, len: sum(f) };
}

/** Length in ms of a one-off action (death: Infinity, it is held). */
export function actLen(a: string, n: number) {
  if (a === 'death') return Infinity;
  return seq(a, n)?.len ?? 0;
}

/** Frame index `t` ms into action `a` (n frames), or null when it is over. Death holds its last frame. */
export function actFrame(a: string, n: number, t: number): number | null {
  if (!(t >= 0)) return null;
  if (a === 'death') return Math.min(n - 1, Math.floor(t / 220));
  const q = seq(a, n);
  if (!q || t >= q.len) return null;
  const cyc = q.f.reduce((s, x) => s + x[1], 0);
  let r = t % cyc;
  for (const [i, ms] of q.f) {
    if (r < ms) return i;
    r -= ms;
  }
  return null;
}

/** The atlas cell: a running action wins over walking, walking over idle. Walking plays 1,2,3,2
 *  (`stepMs` per frame), idle breathes 1,2 at ~1.2 fps (t = clock + a per-token offset). */
export function cellFor(anims: Anims, walking: boolean, dir: Dir, t: number, act?: { a: string; t: number; d?: Dir } | null, stepMs = 125): Cell | null {
  if (act) {
    const arr = animOf(anims, act.a, act.d || dir);
    const i = arr ? actFrame(act.a, arr.length, act.t) : null;
    if (arr && i !== null) return arr[i % arr.length];
  }
  const a = anims[(walking ? 'walk_' : 'idle_') + dir] || anims.idle_down;
  if (!a || !a.length) return null;
  if (walking) return a[[0, 1, 2, 1][Math.floor(t / stepMs) % 4] % a.length];
  return a[Math.floor(t / 830) % a.length];
}

/* ---- effect sheets ---- */

/** ms per frame; [ms, 1] = loops until removed. */
const FXT: Record<string, [number, number?]> = {
  fire_ball: [83, 1], fire_charge: [167, 1], fire_burn: [125, 1], fx_plate: [62, 1], fx_dagger: [100, 1], fx_pebble: [100, 1],
  fire_explode: [83], fire_ember: [67], fire_smoke: [125], fx_jab: [67], fx_scoop: [83], fx_hit: [170], fx_crit: [280],
};
export const fxLoops = (name: string) => !!FXT[name]?.[1];
export function fxLen(name: string, n: number) {
  if (name === 'fire_pillar') return 1650;
  const t = FXT[name] || [100];
  return t[1] ? Infinity : t[0] * n;
}
export function fxFrame(name: string, n: number, t: number) {
  if (name === 'fire_pillar') return t < 800 ? 0 : t < 1400 ? 1 : 2;
  const ft = FXT[name] || [100];
  return ft[1] ? Math.floor(t / ft[0]) % n : Math.min(n - 1, Math.floor(t / ft[0]));
}

/* ---- event order ---- */

/** Tokens an event shows something on (walks themselves are not held back, nor speech). */
export function eventTokens(e: GameEvent): string[] {
  const ids = e.type === 'anim' ? [e.token, e.target] : e.type === 'fx' ? [e.from, e.to] : e.type === 'damage' ? [e.token] : []; // not 'say': talking while walking is fine
  return [...new Set(ids.filter((x): x is string => !!x))];
}

/** When an event may play: once every token it involves is done walking and done with the events queued
 *  before it (busy(id) = the later of the two), at most cap ms from now. */
export function releaseAt(ids: string[], busy: (id: string) => number, now: number, cap = 3000): number {
  let t = now;
  for (const id of ids) t = Math.max(t, busy(id));
  return Math.min(t, now + cap);
}

/* ---- spell looks ---- */

/** How a spell's 'fx' event is drawn: fire uses the fire sheet, the rest pixel particles in its colours.
 *  style: bolt (projectile), darts (Magic Missile), column (light from above), rise (healing sparkles),
 *  aura (sparkles around the target), burst (on the target / at the point), ring (a wave), spray (cone or
 *  line from the caster), blink (teleport). */
export type LookStyle = 'bolt' | 'darts' | 'column' | 'rise' | 'aura' | 'burst' | 'ring' | 'spray' | 'blink';
export interface SpellLook { fire: boolean; style: LookStyle; c: number; c2: number; r?: number }

const TYPE_COL: Record<string, [number, number]> = {
  force: [0x8b5cf6, 0xe9d5ff], radiant: [0xfacc15, 0xfffbeb], cold: [0x38bdf8, 0xe0f2fe], lightning: [0x60a5fa, 0xffffff],
  thunder: [0x93c5fd, 0xffffff], necrotic: [0x7e22ce, 0xa3e635], poison: [0x65a30d, 0xd9f99d], acid: [0x84cc16, 0xecfccb],
  psychic: [0xec4899, 0xfbcfe8], piercing: [0x4d7c0f, 0xbef264],
};
const GOLD: [number, number] = [0xfacc15, 0xfffbeb], BLUE: [number, number] = [0x60a5fa, 0xf0f9ff], GREEN: [number, number] = [0x22c55e, 0xdcfce7];
const NAME_COL: [RegExp, [number, number]][] = [
  [/bless|guidance|shield of faith|divine favor|\baid\b|spare the dying|light|thaumaturgy|resistance|heroism|sanctuary|protection/, GOLD],
  [/hex|bane|hold person|command|charm/, [0x9333ea, 0xf5d0fe]],
  [/hunter's mark|entangle|druidcraft|goodberry|speak with animals|animal/, [0x4d7c0f, 0xbef264]],
  [/faerie fire/, [0xc084fc, 0xfce7f3]],
];

export function spellLook(name: string): SpellLook | null {
  const n = String(name || '').toLowerCase().trim();
  // not in the rules table but clearly magic (Shield, a DM's "holy ward"): a buff look; else the caller decides
  const sp = SPELLS[n] || (/shield|ward|mage|magic|arcane|holy|bless|heal/.test(n) ? { kind: /heal/.test(n) ? 'heal' : 'buff' } as (typeof SPELLS)[string] : undefined);
  if (!sp) return null;
  const fire = sp.type === 'fire' || (!sp.type && /fire|flame|burn/.test(n));
  const [c, c2] = (sp.type && TYPE_COL[sp.type]) || NAME_COL.find(([re]) => re.test(n))?.[1] || (sp.kind === 'heal' ? GREEN : BLUE);
  const look = (style: LookStyle, r?: number): SpellLook => ({ fire, style, c, c2, r });
  if (n === 'magic missile') return look('darts');
  switch (sp.kind) {
    case 'heal': return look('rise');
    case 'atk': case 'auto': return look('bolt');
    case 'save': return look(sp.type === 'radiant' ? 'column' : sp.type === 'psychic' || !sp.type ? 'burst' : 'bolt');
    case 'move': return look('blink');
    case 'area': {
      const r = (sp.size || 5) / 5;
      if (sp.origin === 'self' && (sp.shape === 'cone' || sp.shape === 'line')) return look('spray', r);
      return look(sp.type === 'thunder' || sp.origin === 'self' ? 'ring' : 'burst', sp.shape === 'circle' ? r : r / 2);
    }
    default: return look('aura');
  }
}

/* ---- walking ---- */

/** Duration of a walk: `perSq` ms per square, at most `cap` ms; 0 = no animation. A real walking pace: the
 *  user found a 0.3 s cap far too fast (tokens looked like they teleported). */
export function walkDur(path: Sq[], perSq: number, cap = 2500) {
  if (!(perSq > 0) || path.length < 2) return 0;
  let len = 0;
  for (let i = 1; i < path.length; i++) len += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
  return Math.min(cap, len * perSq);
}

/** Position along a path at progress k (0..1, by length) and the way the current leg faces. */
export function along(path: Sq[], k: number, prev: Dir): { x: number; y: number; dir: Dir } {
  const legs: number[] = [];
  let total = 0;
  for (let i = 1; i < path.length; i++) total += legs[legs.push(Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1])) - 1];
  if (!(total > 0)) return { x: path[path.length - 1][0], y: path[path.length - 1][1], dir: prev };
  let d = Math.max(0, Math.min(1, k)) * total;
  for (let i = 0; i < legs.length; i++) {
    const a = path[i], b = path[i + 1];
    if (d <= legs[i] || i === legs.length - 1) {
      const f = legs[i] ? Math.min(1, d / legs[i]) : 1;
      return { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, dir: facingTo(b[0] - a[0], b[1] - a[1], prev) };
    }
    d -= legs[i];
  }
  return { x: path[0][0], y: path[0][1], dir: prev };
}
