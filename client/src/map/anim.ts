// Pure animation timing for the sprite kit (ported from the Mithos patcher's spriteKit): which atlas
// cell to show for idle / walk / one-off actions, effect sheet frames, and walking along a path.
import type { GameEvent } from '../../../shared/protocol.ts';
import { facingTo, type Dir, type Sq } from './geometry.ts';

export type Cell = [number, number]; // top-left of a frame in the atlas, in px
export type Anims = Record<string, Cell[]>;
// fps: frames per second per anim (idle, walk, atk, cast, wave...) for sheets with many frames (PixelLab, 8 per
// anim); those play every frame in order. Without it the hand-timed 3-frame rules below apply.
// v: the PNG's version from the server (file time), appended to its URL so a redrawn sheet is never a stale cached image.
export interface SpriteInfo { id: string; name: string; kind: 'player' | 'npc' | 'fx'; w: number; h: number; anims: Anims; fps?: Record<string, number>; loops?: string[]; v?: string }

/** URL of a sprite sheet's PNG, versioned when the index gives one. */
export const sheetUrl = (s: { id: string; v?: string }) => `/assets/sprites/${s.id}.png${s.v ? `?v=${s.v}` : ''}`;

export const EMOTES = ['wave', 'laugh', 'angry', 'cheer', 'beer', 'bow', 'shrug', 'cry', 'think', 'heart', 'sleep', 'point', 'dance', 'emote']; // sheet anims that loop for 3 s

/** Event anim names -> kit names: atk, shoot (ranged; sheets without shoot_* play atk), cast, hurt, death or an emote. */
export function normAnim(a: string): string {
  const s = String(a || '').toLowerCase();
  if (/^(shoot|shot|ranged|throw)/.test(s)) return 'shoot';
  if (/^(atk|attack|melee|strike)/.test(s)) return 'atk';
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

/** Length in ms of a one-off action (death: Infinity, it is held). With `fps` every frame plays once (emotes loop 3 s). */
export function actLen(a: string, n: number, fps?: number) {
  if (a === 'death') return Infinity;
  if (fps) return EMOTES.includes(a) ? 3000 : (n * 1000) / fps;
  return seq(a, n)?.len ?? 0;
}

/** Frame index `t` ms into action `a` (n frames), or null when it is over. Death holds its last frame. */
export function actFrame(a: string, n: number, t: number, fps?: number): number | null {
  if (!(t >= 0)) return null;
  if (fps) {
    const i = Math.floor((t * fps) / 1000);
    if (a === 'death') return Math.min(n - 1, i);
    if (EMOTES.includes(a)) return t < 3000 ? i % n : null;
    return i < n ? i : null;
  }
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
 *  (`stepMs` per frame), idle breathes 1,2 at ~1.2 fps (t = clock + a per-token offset). With `fps` (per anim)
 *  walk and idle loop through all their frames at that rate. `run`: run_* (at fps.run) when the sheet has it, else walk_*. */
export function cellFor(anims: Anims, walking: boolean, dir: Dir, t: number, act?: { a: string; t: number; d?: Dir } | null, stepMs = 125, fps?: Record<string, number>, run = false): Cell | null {
  if (act) {
    const arr = animOf(anims, act.a, act.d || dir);
    const i = arr ? actFrame(act.a, arr.length, act.t, fps?.[act.a]) : null;
    if (arr && i !== null) return arr[i % arr.length];
  }
  const base = walking ? (run && anims['run_' + dir]?.length ? 'run' : 'walk') : 'idle';
  const a = anims[base + '_' + dir] || anims.idle_down;
  if (!a || !a.length) return null;
  const r = fps?.[base] ?? (base === 'run' ? fps?.walk : undefined);
  if (r) return a[Math.floor((t * r) / 1000) % a.length];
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
/** An effect's timing: the hand-timed table, else the sheet entry's own `fps` and `loops` (the PixelLab sheets). */
type FxTiming = Pick<SpriteInfo, 'fps' | 'loops'>;
const fxt = (name: string, s?: FxTiming): [number, number?] =>
  FXT[name] || (s?.fps?.[name] ? [1000 / s.fps[name], s.loops?.includes(name) ? 1 : undefined] : [100]);
export function fxLen(name: string, n: number, s?: FxTiming) {
  if (name === 'fire_pillar') return 1650;
  const t = fxt(name, s);
  return t[1] ? Infinity : t[0] * n;
}
export function fxFrame(name: string, n: number, t: number, s?: FxTiming) {
  if (name === 'fire_pillar') return t < 800 ? 0 : t < 1400 ? 1 : 2;
  const ft = fxt(name, s);
  return ft[1] ? Math.floor(t / ft[0]) % n : Math.min(n - 1, Math.floor(t / ft[0]));
}

/* ---- event order ---- */

/** Tokens an event shows something on (walks themselves are not held back, nor speech). */
export function eventTokens(e: GameEvent): string[] {
  const ids = e.type === 'anim' ? [e.token, e.target] : e.type === 'fx' ? [e.from, e.to] : e.type === 'damage' || e.type === 'save' ? [e.token] : []; // not 'say': talking while walking is fine
  return [...new Set(ids.filter((x): x is string => !!x))];
}

/** When an event may play: once every token it involves is done walking and done with the events queued
 *  before it (busy(id) = the later of the two), at most cap ms from now. */
export function releaseAt(ids: string[], busy: (id: string) => number, now: number, cap = 3000): number {
  let t = now;
  for (const id of ids) t = Math.max(t, busy(id));
  return Math.min(t, now + cap);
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

/** "Picked up and set down": how long the hand carries a token `dist` squares (ms). */
export const liftDur = (dist: number) => Math.round(Math.min(1300, 520 + dist * 70));
const LIFT_H = 0.32; // squares up in the air: just off the ground

/** The pick-up at progress k (0..1): `t` = share of the way travelled, `h` = height over the ground (squares),
 *  `sway` = a little swing while carried (radians), `squash` = vertical scale (a bump when it lands).
 *  Rise (first 22 %), carry along a gentle arc, drop, then a small squash. */
export function liftPose(k: number): { t: number; h: number; sway: number; squash: number } {
  k = Math.max(0, Math.min(1, k));
  const ease = (u: number) => u * u * (3 - 2 * u);
  if (k < 0.22) return { t: 0, h: LIFT_H * ease(k / 0.22), sway: 0, squash: 1 };
  if (k < 0.78) {
    const u = (k - 0.22) / 0.56, t = ease(u);
    return { t, h: LIFT_H + Math.sin(Math.PI * u) * 0.08, sway: Math.sin(u * Math.PI * 2) * 0.07, squash: 1 };
  }
  if (k < 0.94) {
    const u = (k - 0.78) / 0.16;
    return { t: 1, h: LIFT_H * (1 - u * u), sway: 0, squash: 1 };
  }
  const u = (k - 0.94) / 0.06;
  return { t: 1, h: 0, sway: 0, squash: 1 - 0.18 * Math.sin(Math.PI * u) };
}

/** The projectile sheet anim (assets/sprites/fx-missiles.png, vfx.png) for a weapon or thrown thing's name, and how
 *  fast it flies (squares per second). */
export function missileFor(name: string): { fx: string; speed: number } {
  const n = name.toLowerCase();
  if (/crossbow/.test(n)) return { fx: 'fx_bolt', speed: 24 };
  if (/bow|arrow/.test(n)) return { fx: 'fx_arrow', speed: 22 };
  if (/javelin|spear|trident|pilum/.test(n)) return { fx: 'fx_javelin', speed: 16 };
  if (/dart|needle|blowgun/.test(n)) return { fx: 'fx_dart', speed: 20 };
  if (/axe|hammer|hatchet/.test(n)) return { fx: 'fx_axe', speed: 13 };
  if (/sling|stone|pebble|rock/.test(n)) return { fx: 'fx_pebble', speed: 18 };
  return { fx: 'fx_dagger', speed: 14 };
}

/* ---- game juice (hits, misses, turns, landings): pure curves, all in ms and squares ---- */

export const HITSTOP_MS = 60; // attacker and target freeze on a damaging hit (full juice only)
export const FLASH_MS = 50; // the target flashes white for about a frame (3 frames at 60 fps would read as a blink)

const clamp01 = (u: number) => (u < 0 ? 0 : u > 1 ? 1 : u);
export const easeOutCubic = (u: number) => 1 - (1 - clamp01(u)) ** 3;
export const easeOutBack = (u: number, s = 1.7) => ((u = clamp01(u) - 1), 1 + u * u * ((s + 1) * u + s));

/** Knockback distance (squares) `t` ms after a hit: out fast (60 ms), eased back (crit: further and longer). */
export function knockback(t: number, crit = false): number {
  const out = 60, back = crit ? 260 : 200, amp = crit ? 0.16 : 0.08;
  if (!(t >= 0) || t >= out + back) return 0;
  return t < out ? amp * easeOutCubic(t / out) : amp * (1 - easeOutCubic((t - out) / back));
}

/** A miss: the target's quick sideways dodge (squares), out and back in 260 ms. */
export function dodge(t: number): number {
  const D = 260;
  if (!(t >= 0) || t >= D) return 0;
  return 0.14 * Math.sin((t / D) * Math.PI) * (1 - (t / D) * 0.3);
}

/** Screen shake offset (screen px) `t` ms into a shake of `dur` ms and `amp` px: fast wobble, decaying. */
export function shake(t: number, dur = 160, amp = 4): { x: number; y: number } {
  if (!(t >= 0) || t >= dur) return { x: 0, y: 0 };
  const k = amp * (1 - t / dur) ** 2;
  return { x: Math.sin(t * 0.11) * k, y: Math.cos(t * 0.13 + 1) * k * 0.7 };
}

/** The active token's hop at its turn start (squares up), once, 320 ms. */
export function turnBounce(t: number): number {
  const D = 320;
  if (!(t >= 0) || t >= D) return 0;
  const u = t / D;
  return u < 0.6 ? 0.14 * Math.sin((u / 0.6) * Math.PI) : 0.03 * Math.sin(((u - 0.6) / 0.4) * Math.PI); // a hop and a little second one
}

/** Squash on landing at the end of a walk (scale x, y), 180 ms. */
export function landSquash(t: number): { x: number; y: number } {
  const D = 180;
  if (!(t >= 0) || t >= D) return { x: 1, y: 1 };
  const s = Math.sin((t / D) * Math.PI) * (1 - t / D / 2);
  return { x: 1 + 0.07 * s, y: 1 - 0.1 * s };
}

/** A floating number's pose `t` ms in, of `dur` ms: pops in (overshoot), arcs up and a little sideways (`side`
 *  = -1 or 1), then fades. y/x in squares (up is negative), s = scale, a = alpha. `heal`: floats straight up.
 *  `reduced`: no pop or arc, a plain rise and fade. */
export function numberPose(t: number, dur: number, side: number, o: { crit?: boolean; heal?: boolean; reduced?: boolean } = {}): { x: number; y: number; s: number; a: number } {
  const u = clamp01(t / dur), a = u > 0.65 ? (1 - u) / 0.35 : 1;
  if (o.reduced) return { x: 0, y: -0.6 * u, s: 1, a: Math.min(a, clamp01(t / 80)) };
  if (o.heal) return { x: 0, y: -0.9 * easeOutCubic(u), s: t < 140 ? 0.7 + 0.3 * easeOutBack(t / 140) : 1, a };
  const m = clamp01(t / 380); // the arc itself is quick; then it hangs and fades
  const pop = o.crit ? 1.7 : 1.35;
  const s = t < 90 ? 0.5 + (pop - 0.5) * (t / 90) : t < 220 ? pop - (pop - 1) * easeOutCubic((t - 90) / 130) : 1;
  return { x: side * (o.crit ? 0.32 : 0.25) * easeOutCubic(m), y: -(o.crit ? 0.75 : 0.55) * Math.sin(m * Math.PI * 0.62) - 0.15 * u, s, a };
}

/** A word tag ("Miss", "Saved") drifting off sideways and up while it fades. */
export function tagPose(t: number, dur: number, side: number, reduced = false): { x: number; y: number; s: number; a: number } {
  const u = clamp01(t / dur), a = u > 0.6 ? (1 - u) / 0.4 : Math.min(1, t / 60);
  return reduced ? { x: 0, y: -0.4 * u, s: 1, a } : { x: side * 0.45 * easeOutCubic(u), y: -0.35 * easeOutCubic(u), s: t < 100 ? 0.8 + 0.2 * (t / 100) : 1, a };
}

/** The turn banner `t` ms in, of `dur` ms: swooshes in from the left (180 ms), holds, swooshes out right. x = offset
 *  in screen widths, a = alpha. `reduced`: fades in and out in place. */
export function bannerPose(t: number, dur: number, reduced = false): { x: number; a: number } {
  const IN = 180, OUT = 220;
  if (!(t >= 0) || t >= dur) return { x: 0, a: 0 };
  if (reduced) return { x: 0, a: Math.min(1, t / 150, (dur - t) / 250) };
  if (t < IN) return { x: -0.6 * (1 - easeOutCubic(t / IN)), a: t / IN };
  if (t > dur - OUT) { const u = (t - (dur - OUT)) / OUT; return { x: 0.6 * u * u, a: 1 - u }; }
  return { x: 0.012 * ((t - IN) / (dur - IN - OUT)), a: 1 }; // a slow drift while it holds
}

/** Camera ease (0..1) toward an acting token, `t` ms into a `dur` ms move. */
export const camEase = (t: number, dur = 380) => easeOutCubic(t / dur);

/** Should the camera ease to a point at screen (x, y) on a W x H view: off-screen, or in the outer `edge` share of it. */
export function camNeeded(x: number, y: number, W: number, H: number, edge = 0.15): boolean {
  return x < W * edge || x > W * (1 - edge) || y < H * edge || y > H * (1 - edge);
}

/** How much of a path line shows `t` ms after it appeared (0..1): drawn in over `dur` ms. */
export const drawIn = (t: number, dur = 160) => easeOutCubic(t / dur);

/** Footstep dust: at most one puff per token every `gap` ms (and none in reduced). */
export const dustDue = (now: number, last: number, gap = 260) => now - last >= gap;
