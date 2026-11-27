// Line of sight, cover, light and vision on the map grid. Pure functions shared by the server (rules, the
// players' view filter) and the client (the darkness overlay, the DM's "preview as" toggle).
//
// Line of sight: a line from the centre of one square to the centre of another, walked square by square
// (supercover: every square the line touches). A wall square on the way blocks it; the end squares never
// do (you see a wall's face, and a creature standing in a doorway). Corner rule: a line passing exactly
// through a corner is blocked only when BOTH squares beside that corner are walls (you can look past one
// corner, not through a diagonal wall). Creatures and low walls (Scene.low: furniture) never block sight;
// they give half cover.
//
// Light: a scene is bright, dim or dark (Scene.light, default bright); light sources (the DM's placed
// lights, creatures carrying a torch / lantern or under the Light spell) light squares they have line of
// sight to: bright within the bright radius, dim within bright + dim. Darkvision sees dim as bright and
// dark as dim (in grey) within its range.
import type { Character, GameState, Id, Scene, Token } from './types.ts';
import { blockingWalls, footprint, lowCells, sqKey } from './collision.ts';
import { boxFeet, keySet, keysToMask } from './grid.ts';
import { itemFx } from './magic.ts';

type Box = Pick<Token, 'x' | 'y' | 'size'>;
const ft = (sc: Scene) => sc.grid.feet || 5;

/** Walls that block sight as a cell grid (low ones, Scene.low: tables, counters, don't: they only give half
 *  cover). `id` changes with the walls (memo keys). Cached per walls / low list: both are always replaced,
 *  never changed in place. */
type Walls = { size: number; id: number; has: (x: number, y: number) => boolean };
const wallCache = new WeakMap<object, { low: unknown; cols: number; rows: number; w: Walls }>();
const NONE: string[] = [];
let wallIds = 0;
function wallsOf(sc: Scene): Walls {
  const list = blockingWalls(sc), lows = lowCells(sc), { cols, rows } = sc.grid; // walls, closed doors, map objects
  const c = wallCache.get(list);
  if (c && c.low === lows && c.cols === cols && c.rows === rows) return c.w;
  const m = new Uint8Array(cols * rows), low = new Set(lows);
  let size = 0;
  for (const k of list) {
    if (low.has(k)) continue;
    const i = k.indexOf(','), x = +k.slice(0, i), y = +k.slice(i + 1);
    if (x >= 0 && y >= 0 && x < cols && y < rows && !m[y * cols + x]) (m[y * cols + x] = 1), size++;
  }
  const w: Walls = { size, id: size ? ++wallIds : 0, has: (x, y) => x >= 0 && y >= 0 && x < cols && y < rows && m[y * cols + x] === 1 };
  wallCache.set(list, { low: lows, cols, rows, w });
  return w;
}

/** Does a line from the centre of square (ax, ay) to the centre of (bx, by) get past the walls? */
export function lineOfSight(sc: Scene, ax: number, ay: number, bx: number, by: number, walls = wallsOf(sc)) {
  if (!walls.size) return true;
  const nx = Math.abs(bx - ax), ny = Math.abs(by - ay), sx = Math.sign(bx - ax), sy = Math.sign(by - ay);
  let x = ax, y = ay;
  for (let ix = 0, iy = 0; ix < nx || iy < ny; ) {
    // which grid line the line crosses next: compare (ix + 0.5) / nx with (iy + 0.5) / ny in integers
    const d = (1 + 2 * ix) * ny - (1 + 2 * iy) * nx;
    if (d === 0) {
      if (walls.has(x + sx, y) && walls.has(x, y + sy)) return false; // a sealed corner
      x += sx, y += sy, ix++, iy++;
    } else if (d < 0) x += sx, ix++;
    else y += sy, iy++;
    if ((x !== bx || y !== by) && walls.has(x, y)) return false;
  }
  return true;
}

/** The cells a token looks from / is seen at: all of them on 5 ft squares; on fine scenes (a medium token is
 *  25 cells) its centre and four corners, which keeps sight checks cheap. */
function eyeCells(sc: Scene, b: Box): [number, number][] {
  const x = Math.round(b.x), y = Math.round(b.y), n = b.size;
  if (sc.grid.feet !== 1 || n < 3) return footprint(x, y, n);
  const e = n - 1, m = Math.floor(n / 2);
  return [[x + m, y + m], [x, y], [x + e, y], [x, y + e], [x + e, y + e]];
}

/** Can anything of token box `a` see anything of box `b` (any square of one to any square of the other)? */
export function boxesSee(sc: Scene, a: Box, b: Box, walls = wallsOf(sc)) {
  if (!walls.size) return true;
  const fa = eyeCells(sc, a), fb = eyeCells(sc, b);
  return fa.some(([ax, ay]) => fb.some(([bx, by]) => lineOfSight(sc, ax, ay, bx, by, walls)));
}

/** Cover a target has against an attacker (the AC bonus: 0, 2 half, 5 three-quarters). From the attacker's
 *  centre to the four corners of the target's square (pulled in a little): 1-2 of them blocked by walls =
 *  half, 3+ = three-quarters; another creature on the centre line = at least half. */
export function coverOf(sc: Scene, att: Box, tgt: Box, others: Box[] = []) {
  const walls = wallsOf(sc);
  const ax = Math.round(att.x) + att.size / 2, ay = Math.round(att.y) + att.size / 2;
  const tx = Math.round(tgt.x), ty = Math.round(tgt.y), s = tgt.size, k = 0.15;
  const corners = [[tx + k, ty + k], [tx + s - k, ty + k], [tx + k, ty + s - k], [tx + s - k, ty + s - k]];
  const near = (x: number, y: number, b: Box) => x >= b.x && x < b.x + b.size && y >= b.y && y < b.y + b.size;
  const blocked = (px: number, py: number, test: (x: number, y: number) => boolean) => {
    const n = Math.ceil(Math.hypot(px - ax, py - ay) / 0.1);
    for (let i = 1; i < n; i++) {
      const x = ax + ((px - ax) * i) / n, y = ay + ((py - ay) * i) / n;
      if (near(x, y, att) || near(x, y, tgt)) continue;
      if (test(x, y)) return true;
    }
    return false;
  };
  const wallAt = (x: number, y: number) => walls.has(Math.floor(x), Math.floor(y));
  const n = walls.size ? corners.filter(([x, y]) => blocked(x, y, wallAt)).length : 0;
  let cover = n >= 3 ? 5 : n >= 1 ? 2 : 0;
  const low = keySet(lowCells(sc));
  if (!cover && low.size && blocked(tx + s / 2, ty + s / 2, (x, y) => low.has(sqKey(Math.floor(x), Math.floor(y))))) cover = 2;
  if (!cover && others.length && blocked(tx + s / 2, ty + s / 2, (x, y) => others.some(o => near(x, y, o)))) cover = 2;
  return cover;
}

/* ------------------------------------------------------------------ light */

const LIGHT_SPELL = 'light'; // the condition the Light spell (or the DM) puts on a creature

/** The light a creature carries, in feet: a lantern 30 + 30, a torch or the Light spell 20 + 20. */
export function carriedLight(c: Character): { bright: number; dim: number } | null {
  if (c.conditions.includes('dead')) return null;
  const inv = c.sheet.inventory.join('\n');
  if (/lantern/i.test(inv)) return { bright: 30, dim: 30 };
  if (/\btorch/i.test(inv) || c.conditions.includes(LIGHT_SPELL)) return { bright: 20, dim: 20 };
  return null;
}

const DARKVISION_RACES = /dwarf|elf|gnome|orc|tiefling|goblin|kobold|bugbear|aasimar|genasi|tabaxi|firbolg|yuan-ti|triton/i;

/** Darkvision range in feet: the stat block's senses, a feature naming it, or the race (60 ft; drow 120). */
export function darkvisionOf(s: GameState, c: Character) {
  return Math.max(baseDarkvision(s, c), itemFx(c).darkvision || 0, c.conditions.includes('darkvision') ? 60 : 0); // Goggles of Night, Robe of Eyes; the Darkvision spell
}
function baseDarkvision(s: GameState, c: Character) {
  const txt = [c.libraryId && s.library[c.libraryId]?.senses, ...c.sheet.features].filter(Boolean).join('\n');
  const m = /darkvision\s*(\d+)?/i.exec(txt);
  if (m) return m[1] ? +m[1] : 60;
  const race = c.sheet.race || '';
  if (/drow|deep gnome|duergar/i.test(race)) return 120;
  return DARKVISION_RACES.test(race) && !/half-?ling/i.test(race) ? 60 : 0;
}

/** Light sources on the scene: the DM's lights and every creature carrying one. */
export function lightSources(s: GameState, sc: Scene) {
  const out = (sc.lights || []).map(l => ({ x: l.x, y: l.y, size: 1, bright: l.bright, dim: l.dim }));
  for (const t of Object.values(sc.tokens)) {
    const c = t.charId ? s.characters[t.charId] : undefined;
    const l = c && carriedLight(c);
    if (l) out.push({ x: Math.round(t.x), y: Math.round(t.y), size: t.size, ...l });
  }
  return out;
}

const LEVEL = { dark: 0, dim: 1, bright: 2 } as const;
const arrIds = new WeakMap<Uint8Array, number>();
let arrN = 0;
/** A memo key for a (memoised, never changed) light array: cheaper than joining 30k cells. */
const idOf = (a: Uint8Array) => {
  let n = arrIds.get(a);
  if (!n) arrIds.set(a, (n = ++arrN));
  return n;
};
const cache = new Map<string, Uint8Array>();
function memo(key: string, f: () => Uint8Array) {
  let v = cache.get(key);
  if (!v) {
    v = f();
    if (cache.size > 64) cache.delete(cache.keys().next().value!);
    cache.set(key, v);
  }
  return v;
}

/** Light on every square (row by row): 0 dark, 1 dim, 2 bright. */
export function lightLevels(s: GameState, sc: Scene): Uint8Array {
  const { cols, rows } = sc.grid;
  const base = LEVEL[sc.light || 'bright'];
  const srcs = base === 2 ? [] : lightSources(s, sc);
  return memo(`L|${sc.id}|${cols}x${rows}|${base}|${wallsOf(sc).id}|${JSON.stringify(srcs)}`, () => {
    const out = new Uint8Array(cols * rows).fill(base);
    if (base === 2) return out;
    const walls = wallsOf(sc), f = ft(sc);
    for (const l of srcs) {
      const r = (l.bright + l.dim) / f, rb = l.bright / f;
      const cx = l.x + (l.size - 1) / 2, cy = l.y + (l.size - 1) / 2;
      for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(rows - 1, Math.ceil(cy + r)); y++)
        for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(cols - 1, Math.ceil(cx + r)); x++) {
          const d = Math.hypot(x - cx, y - cy);
          if (d > r + 0.01) continue;
          const lv = d <= rb + 0.01 ? 2 : 1;
          if (out[y * cols + x] >= lv) continue;
          if (lineOfSight(sc, Math.round(cx), Math.round(cy), x, y, walls)) out[y * cols + x] = lv;
        }
    }
    return out;
  });
}

/* ----------------------------------------------------------------- vision */

/** What a viewer makes of a square it has line of sight to: 0 nothing, 1 grey (darkvision in the dark),
 *  2 dim, 3 bright. */
const seenAs = (light: number, inDv: boolean) => (light === 2 ? 3 : light === 1 ? (inDv ? 3 : 2) : inDv ? 1 : 0);
const blind = (c: Character) => ['dead', 'blinded', 'down', 'asleep', 'unconscious'].some(x => c.conditions.includes(x));

/** Squares the given characters see together (row by row): 0 unseen, 1 grey (darkvision), 2 dim, 3 bright.
 *  null when none of them is on the scene (no vision limit then). */
export function visionFor(s: GameState, charIds: Id[]): Uint8Array | null {
  const sc = s.scenes[s.activeScene];
  if (!sc) return null;
  const viewers = Object.values(sc.tokens).flatMap(t => {
    const c = t.charId && charIds.includes(t.charId) ? s.characters[t.charId] : undefined;
    return c ? [{ t, c }] : [];
  });
  if (!viewers.length) return null;
  const { cols, rows } = sc.grid;
  const light = lightLevels(s, sc);
  const ob = obscureOf(sc);
  const eyes = viewers.map(({ t, c }) => ({ x: Math.round(t.x), y: Math.round(t.y), size: t.size, dv: blind(c) ? -1 : darkvisionOf(s, c) / ft(sc), ...(ob ? { see: seeRange(s, c) } : {}) }));
  const fine = sc.grid.feet === 1; // 1 ft cells: straight-line distances, one eye in the token's middle
  return memo(`V|${sc.id}|${cols}x${rows}|${wallsOf(sc).id}|${JSON.stringify(eyes)}|${idOf(light)}|${ob?.id || 0}`, () => {
    const out = new Uint8Array(cols * rows);
    const walls = wallsOf(sc), f = ft(sc);
    for (const e of eyes) {
      if (e.dv < 0) continue;
      const m = Math.floor(e.size / 2);
      const from: [number, number][] = fine ? [[e.x + m, e.y + m]] : footprint(e.x, e.y, e.size);
      const dist = (x: number, y: number) => {
        const ex = Math.max(0, Math.abs(x - (e.x + (e.size - 1) / 2)) - (e.size - 1) / 2), ey = Math.max(0, Math.abs(y - (e.y + (e.size - 1) / 2)) - (e.size - 1) / 2);
        return fine ? Math.hypot(ex, ey) : Math.max(ex, ey);
      };
      // magical darkness and fog: unseen and opaque, but for Devil's Sight / True Seeing (darkness) and blindsight
      const hid = ob && e.see ? (x: number, y: number) => hiddenAt(ob, cols, x, y, dist(x, y) * f, e.see!) : undefined;
      const sight: Walls = hid ? { size: walls.size + 1, id: -1, has: (x, y) => walls.has(x, y) || (x >= 0 && y >= 0 && x < cols && y < rows && hid(x, y)) } : walls;
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x;
          if (out[i] === 3) continue;
          if (hid?.(x, y)) continue;
          const d = dist(x, y);
          const lit = ob?.dark?.[i] && e.see && e.see.dark >= d * f ? 2 : light[i]; // Devil's Sight: sees normally in the darkness
          const v = seenAs(lit, e.dv > 0 && d <= e.dv + 0.01);
          if (v <= out[i]) continue;
          if (from.some(([fx, fy]) => lineOfSight(sc, fx, fy, x, y, sight))) out[i] = v;
        }
    }
    return out;
  });
}

/* ------------------------------------------------------- magical darkness, fog */

type Obscure = { id: number; dark: Uint8Array | null; fog: Uint8Array | null };
const obsMemo = new WeakMap<object, Obscure>();
let obsN = 0;
/** The scene's magical darkness and fog (Scene.obscured, from the server's spell zones) as cell masks. */
function obscureOf(sc: Scene): Obscure | null {
  const o = sc.obscured;
  if (!o || (!o.dark?.length && !o.fog?.length)) return null;
  let m = obsMemo.get(o);
  if (!m) {
    const { cols, rows } = sc.grid;
    m = { id: ++obsN, dark: o.dark?.length ? keysToMask(o.dark, cols, rows) : null, fog: o.fog?.length ? keysToMask(o.fog, cols, rows) : null };
    obsMemo.set(o, m);
  }
  return m;
}
/** How far a creature sees into magical darkness (Devil's Sight, True Seeing: 120 ft; truesight) and into fog
 *  (blindsight only), in feet. */
export function seeRange(s: GameState, c: Character) {
  const txt = [c.libraryId && s.library[c.libraryId]?.senses, ...c.sheet.features, JSON.stringify(c.sheet.choices || {})].filter(Boolean).join('\n');
  const n = (re: RegExp) => { const m = re.exec(txt); return m ? Number(m[1]) || 60 : 0; };
  const blindsight = n(/blindsight\s*(\d+)?/i);
  const dark = Math.max(blindsight, n(/truesight\s*(\d+)?/i), /devil'?s[ -]sight/i.test(txt) || c.conditions.includes('true seeing') ? 120 : 0);
  return { dark, fog: blindsight };
}
/** Is this cell hidden from a viewer `d` ft away (in fog, or in magical darkness it can't see through)? */
const hiddenAt = (ob: Obscure, cols: number, x: number, y: number, d: number, see: { dark: number; fog: number }) => {
  const i = y * cols + x;
  return (!!ob.fog?.[i] && see.fog < d) || (!!ob.dark?.[i] && see.dark < d);
};
/** Does magical darkness or fog lie between the two boxes (either end included) for this viewer? */
function obscuredLine(s: GameState, sc: Scene, c: Character, from: Box, to: Box, ob: Obscure) {
  const see = seeRange(s, c), f = ft(sc), { cols, rows } = sc.grid, d = boxFeet(from, to, f);
  const ax = Math.round(from.x + (from.size - 1) / 2), ay = Math.round(from.y + (from.size - 1) / 2);
  const bx = Math.round(to.x + (to.size - 1) / 2), by = Math.round(to.y + (to.size - 1) / 2);
  const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1);
  for (let k = 0; k <= n; k++) {
    const x = Math.round(ax + ((bx - ax) * k) / n), y = Math.round(ay + ((by - ay) * k) / n);
    if (x >= 0 && y >= 0 && x < cols && y < rows && hiddenAt(ob, cols, x, y, d, see)) return true;
  }
  return false;
}

/** Is any square of the token seen in this vision (from visionFor)? */
export function boxSeen(vis: Uint8Array, sc: Scene, b: Box) {
  return footprint(Math.round(b.x), Math.round(b.y), b.size).some(([x, y]) => x >= 0 && y >= 0 && x < sc.grid.cols && y < sc.grid.rows && vis[y * sc.grid.cols + x] > 0);
}

/** Can creature `c` (standing on `from`) see the token `to`? Line of sight past the walls, and the target in
 *  light or within darkvision. (Invisible / hidden are conditions the rules check on their own.) */
export function sees(s: GameState, c: Character, from: Box, to: Box) {
  const sc = s.scenes[s.activeScene];
  if (!sc || blind(c)) return false;
  if (!boxesSee(sc, from, to)) return false;
  const ob = obscureOf(sc);
  if (ob && obscuredLine(s, sc, c, from, to, ob)) return false; // Darkness, Fog Cloud: nobody sees into or through them
  if ((sc.light || 'bright') === 'bright') return true;
  const light = lightLevels(s, sc), dv = darkvisionOf(s, c), f = ft(sc);
  return footprint(Math.round(to.x), Math.round(to.y), to.size).some(([x, y]) => {
    if (x < 0 || y < 0 || x >= sc.grid.cols || y >= sc.grid.rows) return false;
    if (light[y * sc.grid.cols + x] > 0) return true;
    if (f === 1) return dv > 0 && boxFeet(from, { x, y, size: 1 }, 1) <= dv;
    const dx = Math.max(0, x - (from.x + from.size - 1), from.x - x), dy = Math.max(0, y - (from.y + from.size - 1), from.y - y);
    return dv > 0 && Math.max(dx, dy) * f <= dv;
  });
}

/** Does creature `c` see invisible creatures `d` ft away? See Invisibility, True Seeing, the wizard's Third Eye
 *  (10 ft), truesight or blindsight in its senses (within their range). */
export function seesInvisible(s: GameState, c: Character, d: number) {
  if (c.conditions.includes('true seeing') || c.conditions.includes('see invisibility')) return true;
  if (c.conditions.includes('third-eye:see-invisibility') && d <= 10) return true;
  const txt = [c.libraryId && s.library[c.libraryId]?.senses, ...c.sheet.features].filter(Boolean).join('\n');
  const n = (re: RegExp) => { const m = re.exec(txt); return m ? Number(m[1]) || 60 : 0; };
  return Math.max(n(/blindsight\s*(\d+)?/i), n(/truesight\s*(\d+)?/i)) >= d;
}

/** "A creature you can see" (spells with SpellDef.sight): `c` on `from` sees the creature on token `to`: line of
 *  sight, light or darkvision, no magical darkness or fog it can't see through (sees), blindsight within range
 *  in plain darkness, and an invisible target only when it sees the invisible. Itself: always. */
export function seesCreature(s: GameState, c: Character, from: Box & { id?: string }, to: Box & { id?: string; charId?: string }) {
  if (to.id && to.id === from.id) return true;
  const sc = s.scenes[s.activeScene];
  if (!sc) return false;
  const d = boxFeet(from, to, ft(sc));
  const blindsight = seeRange(s, c).fog; // blindsight only
  if (!sees(s, c, from, to) && !(blindsight >= d && boxesSee(sc, from, to))) return false;
  const t = to.charId ? s.characters[to.charId] : undefined;
  return !t?.conditions.includes('invisible') || seesInvisible(s, c, d);
}

/** Does vision matter on this scene (walls or less than bright light)? Otherwise everyone sees everything. */
export const visionMatters = (sc?: Scene) => !!sc && (wallsOf(sc).size > 0 || (sc.light || 'bright') !== 'bright' || !!obscureOf(sc));

/** Vision as the digit string players get (Scene.vis) and back. */
export const visToString = (v: Uint8Array) => v.join('');
export const visFromString = (s: string) => Uint8Array.from(s, ch => ch.charCodeAt(0) - 48);
