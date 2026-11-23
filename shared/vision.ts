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
import { footprint, sqKey } from './collision.ts';
import { itemFx } from './magic.ts';

type Box = Pick<Token, 'x' | 'y' | 'size'>;
const ft = (sc: Scene) => sc.grid.feet || 5;
// walls that block sight: low ones (Scene.low: tables, counters) don't, they only give half cover
const wallSet = (sc: Scene) => {
  const low = new Set(sc.low || []);
  return new Set((sc.walls || []).filter(k => !low.has(k)));
};
const wallKey = (sc: Scene) => [...wallSet(sc)].join(';');

/** Does a line from the centre of square (ax, ay) to the centre of (bx, by) get past the walls? */
export function lineOfSight(sc: Scene, ax: number, ay: number, bx: number, by: number, walls = wallSet(sc)) {
  if (!walls.size) return true;
  const nx = Math.abs(bx - ax), ny = Math.abs(by - ay), sx = Math.sign(bx - ax), sy = Math.sign(by - ay);
  let x = ax, y = ay;
  for (let ix = 0, iy = 0; ix < nx || iy < ny; ) {
    // which grid line the line crosses next: compare (ix + 0.5) / nx with (iy + 0.5) / ny in integers
    const d = (1 + 2 * ix) * ny - (1 + 2 * iy) * nx;
    if (d === 0) {
      if (walls.has(sqKey(x + sx, y)) && walls.has(sqKey(x, y + sy))) return false; // a sealed corner
      x += sx, y += sy, ix++, iy++;
    } else if (d < 0) x += sx, ix++;
    else y += sy, iy++;
    if ((x !== bx || y !== by) && walls.has(sqKey(x, y))) return false;
  }
  return true;
}

/** Can anything of token box `a` see anything of box `b` (any square of one to any square of the other)? */
export function boxesSee(sc: Scene, a: Box, b: Box, walls = wallSet(sc)) {
  const fa = footprint(Math.round(a.x), Math.round(a.y), a.size), fb = footprint(Math.round(b.x), Math.round(b.y), b.size);
  return fa.some(([ax, ay]) => fb.some(([bx, by]) => lineOfSight(sc, ax, ay, bx, by, walls)));
}

/** Cover a target has against an attacker (the AC bonus: 0, 2 half, 5 three-quarters). From the attacker's
 *  centre to the four corners of the target's square (pulled in a little): 1-2 of them blocked by walls =
 *  half, 3+ = three-quarters; another creature on the centre line = at least half. */
export function coverOf(sc: Scene, att: Box, tgt: Box, others: Box[] = []) {
  const walls = wallSet(sc);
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
  const wallAt = (x: number, y: number) => walls.has(sqKey(Math.floor(x), Math.floor(y)));
  const n = walls.size ? corners.filter(([x, y]) => blocked(x, y, wallAt)).length : 0;
  let cover = n >= 3 ? 5 : n >= 1 ? 2 : 0;
  const low = new Set(sc.low || []);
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
  return Math.max(baseDarkvision(s, c), itemFx(c).darkvision || 0); // Goggles of Night, Robe of Eyes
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
  return memo(`L|${sc.id}|${cols}x${rows}|${base}|${wallKey(sc)}|${JSON.stringify(srcs)}`, () => {
    const out = new Uint8Array(cols * rows).fill(base);
    if (base === 2) return out;
    const walls = wallSet(sc), f = ft(sc);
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
  const eyes = viewers.map(({ t, c }) => ({ x: Math.round(t.x), y: Math.round(t.y), size: t.size, dv: blind(c) ? -1 : darkvisionOf(s, c) / ft(sc) }));
  return memo(`V|${sc.id}|${cols}x${rows}|${wallKey(sc)}|${JSON.stringify(eyes)}|${light.join('')}`, () => {
    const out = new Uint8Array(cols * rows);
    const walls = wallSet(sc);
    for (const e of eyes) {
      if (e.dv < 0) continue;
      const from = footprint(e.x, e.y, e.size);
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < cols; x++) {
          const i = y * cols + x;
          if (out[i] === 3) continue;
          const d = Math.max(0, Math.abs(x - (e.x + (e.size - 1) / 2)) - (e.size - 1) / 2, Math.abs(y - (e.y + (e.size - 1) / 2)) - (e.size - 1) / 2);
          const v = seenAs(light[i], e.dv > 0 && d <= e.dv + 0.01);
          if (v <= out[i]) continue;
          if (from.some(([fx, fy]) => lineOfSight(sc, fx, fy, x, y, walls))) out[i] = v;
        }
    }
    return out;
  });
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
  if ((sc.light || 'bright') === 'bright') return true;
  const light = lightLevels(s, sc), dv = darkvisionOf(s, c), f = ft(sc);
  return footprint(Math.round(to.x), Math.round(to.y), to.size).some(([x, y]) => {
    if (x < 0 || y < 0 || x >= sc.grid.cols || y >= sc.grid.rows) return false;
    if (light[y * sc.grid.cols + x] > 0) return true;
    const dx = Math.max(0, x - (from.x + from.size - 1), from.x - x), dy = Math.max(0, y - (from.y + from.size - 1), from.y - y);
    return dv > 0 && Math.max(dx, dy) * f <= dv;
  });
}

/** Does vision matter on this scene (walls or less than bright light)? Otherwise everyone sees everything. */
export const visionMatters = (sc?: Scene) => !!sc && (wallSet(sc).size > 0 || (sc.light || 'bright') !== 'bright');

/** Vision as the digit string players get (Scene.vis) and back. */
export const visToString = (v: Uint8Array) => v.join('');
export const visFromString = (s: string) => Uint8Array.from(s, ch => ch.charCodeAt(0) - 48);
