// Scenes as campaign content: the DM (or the AI) adds, edits and removes them; map pictures are uploaded
// into the save folder (saves/<campaign>/maps/, served under /c/maps/ next to the seed's maps).
// Refusals here are DM-only and stay English (see HANDOFF, Languages).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GRID_LIMITS, gridFit, type Grid } from '../shared/scenes.ts';
import { convertScene, isFine, perSquare } from '../shared/grid.ts';
import { clipAreas } from '../shared/areas.ts';
import type { Scene } from '../shared/types.ts';
import { isDmSide, switchScene, tidyLow, type Handler } from './table.ts';
import { askSceneChange } from './sceneready.ts';
import { requestFinished } from './jobs.ts';

export const MAP_MAX_BYTES = 25 * 1024 * 1024;
const MAX_PX = 16384;

/* ------------------------------------------------------------------ map pictures */

/** Type and size of a PNG, JPEG or WEBP from its first bytes (magic bytes, never the file name); null otherwise. */
export function imageInfo(b: Buffer): { ext: 'png' | 'jpg' | 'webp'; w: number; h: number } | null {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a && b.toString('latin1', 12, 16) === 'IHDR')
    return ok('png', b.readUInt32BE(16), b.readUInt32BE(20));
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; } // fill byte
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return ok('jpg', b.readUInt16BE(i + 7), b.readUInt16BE(i + 5));
      i += 2 + b.readUInt16BE(i + 2);
    }
    return null;
  }
  if (b.length > 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const chunk = b.toString('latin1', 12, 16);
    if (chunk === 'VP8 ') return ok('webp', b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff);
    if (chunk === 'VP8L') return ok('webp', 1 + (((b[22] & 0x3f) << 8) | b[21]), 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)));
    if (chunk === 'VP8X') return ok('webp', 1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3));
  }
  return null;
}
function ok(ext: 'png' | 'jpg' | 'webp', w: number, h: number) {
  return w > 0 && h > 0 && w <= MAX_PX && h <= MAX_PX ? { ext, w, h } : null;
}

/** File-name-safe slug ("Hobb's Cellar!" -> "hobb-s-cellar"), never empty. */
export const slug = (s: string, n = 40) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, n) || 'map';

/** Checks and stores a map picture in `dir` (saves/<campaign>/maps); returns its scene map or a refusal. */
export function storeMap(dir: string, bytes: Buffer, name: string): { url: string; w: number; h: number } | string {
  if (!bytes.length) return 'Empty file';
  if (bytes.length > MAP_MAX_BYTES) return `Map pictures are limited to ${MAP_MAX_BYTES / 1024 / 1024} MB`;
  const info = imageInfo(bytes);
  if (!info) return `Not a PNG, JPEG or WEBP picture (or bigger than ${MAX_PX} px)`;
  const file = `${slug(name)}-${crypto.randomBytes(4).toString('hex')}.${info.ext}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, file), bytes);
  return { url: `/c/maps/${file}`, w: info.w, h: info.h };
}

/* ---------------------------------------------------------------------- handlers */

const num = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number(v));
const inRange = (v: number, [lo, hi]: readonly [number, number]) => Number.isFinite(v) && v >= lo && v <= hi;

/** A full grid from a partial one: missing fields come from `base`, then the map (squares that fit), then defaults. */
export function normGrid(g: Partial<Grid> | undefined, map: Scene['map'], base?: Grid): Grid | string {
  // feet 1 = a fine scene (1 ft cells, shared/grid.ts): smaller cells in px, more of them
  const feet = num(g?.feet) ?? base?.feet ?? 5;
  if (feet !== 1 && !inRange(feet, GRID_LIMITS.feet)) return `Feet per square is 1 (fine grid) or ${GRID_LIMITS.feet[0]}-${GRID_LIMITS.feet[1]}`;
  const fine = feet === 1, sizes = fine ? GRID_LIMITS.fineSize : GRID_LIMITS.size, counts = fine ? GRID_LIMITS.cells : GRID_LIMITS.squares;
  const size = num(g?.size) ?? base?.size ?? (fine ? 20 : 100);
  if (!inRange(size, sizes)) return `Grid size is ${sizes[0]}-${sizes[1]} px`;
  const offsetX = num(g?.offsetX) ?? base?.offsetX ?? 0, offsetY = num(g?.offsetY) ?? base?.offsetY ?? 0;
  if (!(offsetX >= 0 && offsetX < size && offsetY >= 0 && offsetY < size)) return 'Grid offset is 0 up to the square size';
  // a new size or offset refits the squares to the picture unless cols/rows are given too
  const refit = map && (g?.size !== undefined || g?.offsetX !== undefined || g?.offsetY !== undefined || !base);
  const fit = map ? gridFit(map.w, map.h, size, offsetX, offsetY, fine) : undefined;
  const cols = num(g?.cols) ?? (refit ? fit!.cols : base?.cols ?? 20), rows = num(g?.rows) ?? (refit ? fit!.rows : base?.rows ?? 15);
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || !inRange(cols, counts) || !inRange(rows, counts))
    return `A scene is ${counts[0]}-${counts[1]} ${fine ? 'cells' : 'squares'} each way`;
  return { size, offsetX, offsetY, feet, cols, rows };
}

// Uploaded or seed maps only: no outside URLs (players' browsers would load them).
const mapOk = (m: unknown): m is NonNullable<Scene['map']> => {
  const x = m as Scene['map'];
  const pic = (u: unknown) => /^\/c\/maps\/[\w.-]+$/.test(String(u)) && !String(u).includes('..');
  return !!x && pic(x.url) && (x.over === undefined || pic(x.over)) && inRange(Number(x.w), [1, MAX_PX]) && inRange(Number(x.h), [1, MAX_PX]);
};
const cleanName = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
const inGrid = (g: Grid, k: string) => {
  const [x, y] = k.split(',').map(Number);
  return x < g.cols && y < g.rows;
};

export const sceneHandlers: Record<string, Handler> = {
  /** A new scene: name, uploaded map ({url,w,h} from /api/maps), grid (missing parts fitted to the map),
   *  fog: start fully fogged, walls: blocked squares, low: low furniture squares (block movement, not sight),
   *  entry: where the party arrives, activate: switch to it (party: bring the PCs, default on),
   *  request: the DM request it answers. */
  sceneAdd(ctx, a: { name: string; map?: Scene['map']; kit?: Scene['kit']; grid?: Partial<Grid>; fog?: boolean; walls?: string[]; low?: string[]; entry?: string; activate?: boolean; party?: boolean; now?: boolean; request?: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM adds scenes';
    const s = ctx.state;
    const name = cleanName(a.name);
    if (!name) return 'Give the scene a name';
    if (a.map !== undefined && !mapOk(a.map)) return 'The map must be an uploaded picture (/c/maps/...)';
    const map = a.map && { url: String(a.map.url), w: Number(a.map.w), h: Number(a.map.h), ...(a.map.over ? { over: String(a.map.over) } : {}) };
    const grid = normGrid(a.grid, map);
    if (typeof grid === 'string') return grid;
    if (a.activate && s.combat) return 'End the fight first';
    let id = slug(name);
    for (let n = 2; s.scenes[id]; n++) id = `${slug(name)}-${n}`;
    const sc: Scene = { id, name, ...(map ? { map } : {}), grid, tokens: {} };
    if (a.kit !== undefined) {
      // one kit tile per 5 ft square
      const k = a.kit, n = Math.ceil(grid.cols / perSquare(grid)) * Math.ceil(grid.rows / perSquare(grid));
      if (!k || !/^[a-z0-9][a-z0-9-]{0,59}$/.test(String(k.id)) || !Array.isArray(k.tiles) || k.tiles.length !== n || !k.tiles.every(t => Number.isInteger(t) && t >= 0 && t < 1000))
        return `The kit is { id, tiles: ${n} tile numbers, one per square }`;
      sc.kit = { id: k.id, tiles: [...k.tiles] };
    }
    if (a.fog) sc.fog = { revealed: [] };
    const keys = (l: unknown) => (Array.isArray(l) ? l.map(String) : []).filter(k => /^\d+,\d+$/.test(k) && inGrid(grid, k));
    const low = keys(a.low), walls = [...keys(a.walls), ...low];
    if (walls.length) sc.walls = [...new Set(walls)];
    if (low.length) sc.low = [...new Set(low)];
    if (a.entry !== undefined && a.entry !== null && a.entry !== '') {
      if (!keys([a.entry]).length) return `The entry is a square "x,y" inside the ${grid.cols}x${grid.rows} grid`;
      sc.entry = String(a.entry);
    }
    s.scenes[id] = sc;
    let party = 0, waiting: unknown;
    // with players online the switch waits for them to be ready (server/sceneready.ts)
    if (a.activate) {
      const wait = askSceneChange(ctx, id, a.party !== false, !!a.now);
      if (wait && typeof wait === 'object') waiting = (wait.data as { waiting: string[] }).waiting;
      else party = switchScene(s, id, a.party !== false);
    }
    // made for a DM request ("Ask the AI" in the scene editor): mark it done with this scene
    if (a.request) {
      const r = s.requests?.find(x => x.id === a.request);
      if (!r || r.status !== 'open') return `No open request "${a.request}"`;
      r.status = 'done';
      r.result = id;
      requestFinished(ctx, r);
    }
    return { data: { scene: id, cols: grid.cols, rows: grid.rows, ...(a.activate ? { party } : {}), ...(waiting ? { waiting } : {}) } };
  },

  /** Rename a scene, change its grid or its entry ("x,y", '' or null clears it); squares that fall off a
   *  smaller grid lose their walls/fog/entry and tokens move back inside. `fine` (or a grid with feet 1 / 5+)
   *  switches between 5 ft squares and 1 ft cells: tokens, walls, fog and entry convert (shared/grid.ts). */
  sceneUpdate(ctx, a: { id: string; name?: string; grid?: Partial<Grid>; entry?: string | null; fine?: boolean; space?: string | null; over?: string | null; lair?: boolean }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM edits scenes';
    const sc = ctx.state.scenes[a.id];
    if (!sc) return 'No such scene';
    // the scene is a creature's lair: its lair actions go off on initiative 20 (rules/monster-actions.ts)
    if (a.lair === true) sc.lair = true;
    else if (a.lair === false) delete sc.lair;
    if (a.name !== undefined) {
      const name = cleanName(a.name);
      if (!name) return 'Give the scene a name';
      sc.name = name;
    }
    const fine = a.fine ?? (a.grid?.feet !== undefined ? Number(a.grid.feet) === 1 : undefined);
    if (fine !== undefined && fine !== isFine(sc.grid)) {
      if (ctx.state.combat && ctx.state.activeScene === sc.id) return 'End the fight first';
      convertScene(sc, fine ? 'fine' : 'normal');
      if (a.grid && !fine && a.grid.feet === undefined) a.grid = { ...a.grid, feet: 5 };
    }
    if (a.grid) {
      const g = normGrid(a.grid, sc.map, sc.grid);
      if (typeof g === 'string') return g;
      sc.grid = g;
      for (const t of Object.values(sc.tokens)) {
        t.x = Math.max(0, Math.min(t.x, g.cols - t.size));
        t.y = Math.max(0, Math.min(t.y, g.rows - t.size));
      }
      if (sc.walls) sc.walls = sc.walls.filter(k => inGrid(g, k));
      if (sc.walls && !sc.walls.length) delete sc.walls;
      tidyLow(sc);
      if (sc.doors) sc.doors = sc.doors.map(d => ({ ...d, cells: d.cells.filter(k => inGrid(g, k)) })).filter(d => d.cells.length);
      if (sc.doors && !sc.doors.length) delete sc.doors;
      clipAreas(sc, k => inGrid(g, k));
      if (sc.entry && !inGrid(g, sc.entry)) delete sc.entry;
      if (sc.fog) sc.fog.revealed = sc.fog.revealed.filter(k => inGrid(g, k));
    }
    // the map's overlay picture (a tile kit's "covers characters" mask redrawn); null removes it
    if (a.over !== undefined && sc.map) {
      if (a.over === null || a.over === '') delete sc.map.over;
      else if (!mapOk({ ...sc.map, over: a.over })) return 'The overlay must be an uploaded picture (/c/maps/...)';
      else sc.map.over = String(a.over);
    }
    if (a.space === null || a.space === '') delete sc.space;
    else if (a.space !== undefined) {
      if (a.space !== 'outdoor' && a.space !== 'indoor' && a.space !== 'cave') return 'The sound space is outdoor, indoor or cave (empty: guessed)';
      sc.space = a.space;
    }
    if (a.entry === null || a.entry === '') delete sc.entry;
    else if (a.entry !== undefined) {
      const m = /^(\d+),(\d+)$/.exec(String(a.entry).replace(/\s+/g, ''));
      if (!m || !inGrid(sc.grid, `${+m[1]},${+m[2]}`)) return `The entry is a square "x,y" inside the ${sc.grid.cols}x${sc.grid.rows} grid`;
      sc.entry = `${+m[1]},${+m[2]}`;
    }
    return { data: { scene: sc.id, cols: sc.grid.cols, rows: sc.grid.rows } };
  },

  /** Delete a scene with its tokens (the characters stay); never the active one. Undo brings it back. */
  sceneRemove(ctx, a: { id: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM deletes scenes';
    const s = ctx.state;
    const sc = s.scenes[a.id];
    if (!sc) return 'No such scene';
    if (s.activeScene === a.id) return 'Switch to another scene before deleting this one';
    delete s.scenes[a.id];
  },
};
