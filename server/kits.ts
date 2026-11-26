// Tile kits (PixelLab building kits, docs/map-workflow-pixellab.md) of the open campaign: saves/<campaign>/kits/<id>/ holds
// sheet.png (the tiles), kit.json (tile size and each tile's place and corner pattern), collision.png and over.png
// (masks the size of the sheet: a non-transparent pixel is solid / is drawn above the tokens). The DM edits the
// two masks in the kit editor (client/src/dm/KitEditor.tsx); tools/pixellab/kit.mjs imports a kit,
// tools/pixellab/map.mjs builds maps from it. Pictures are served under /c/kits/<id>/.
import fs from 'node:fs';
import path from 'node:path';
import type { Scene } from '../shared/types.ts';
import { perSquare } from '../shared/grid.ts';
import { loadSharp } from './mapview.ts';
import { imageInfo } from './scenes.ts';

export const KIT_LAYERS = ['collision', 'over'] as const;
export type KitLayer = (typeof KIT_LAYERS)[number];
export interface KitTile { x: number; y: number; corners: number[] } // place on the sheet; corners NW NE SW SE (0 floor, 1 rock, 2 wall face)
export interface KitInfo { id: string; name: string; tile: number; w: number; h: number; tiles: KitTile[]; sheet: string; collision: string; over: string }

const ID = /^[a-z0-9][a-z0-9-]{0,59}$/;
const ENC: Record<string, number> = { lower: 0, upper: 1, transition: 2 };

/** The kits in `dir` (saves/<campaign>/kits), with picture URLs that change when a mask is saved. */
export function listKits(dir: string): KitInfo[] {
  if (!fs.existsSync(dir)) return [];
  const out: KitInfo[] = [];
  for (const id of fs.readdirSync(dir).sort()) {
    const d = path.join(dir, id);
    if (!ID.test(id) || !fs.existsSync(path.join(d, 'kit.json')) || !fs.existsSync(path.join(d, 'sheet.png'))) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(d, 'kit.json'), 'utf8'));
      const info = imageInfo(fs.readFileSync(path.join(d, 'sheet.png')));
      if (!info) continue;
      const url = (f: string) => {
        const p = path.join(d, f);
        return fs.existsSync(p) ? `/c/kits/${id}/${f}?v=${Math.round(fs.statSync(p).mtimeMs).toString(36)}` : '';
      };
      const tiles: KitTile[] = (meta.tileset_data?.tiles || []).map((t: any) => ({
        x: t.bounding_box.x,
        y: t.bounding_box.y,
        corners: [t.corners.NW, t.corners.NE, t.corners.SW, t.corners.SE].map((c: string) => ENC[c] ?? 0),
      }));
      out.push({ id, name: String(meta.name || id).replace(/ building kit$/i, ''), tile: meta.tile_size?.width || 32, w: info.w, h: info.h, tiles, sheet: url('sheet.png'), collision: url('collision.png'), over: url('over.png') });
    } catch {
      // a broken kit folder is left out
    }
  }
  return out;
}

/** Saves an edited mask (a PNG the size of the kit's sheet); returns the kit's new info or a refusal. */
export function saveKitMask(dir: string, id: string, layer: string, bytes: Buffer): KitInfo | string {
  if (!ID.test(id)) return 'No such kit';
  if (!(KIT_LAYERS as readonly string[]).includes(layer)) return 'Unknown layer';
  const d = path.join(dir, id);
  if (!fs.existsSync(path.join(d, 'sheet.png'))) return 'No such kit';
  const sheet = imageInfo(fs.readFileSync(path.join(d, 'sheet.png')));
  const info = imageInfo(bytes);
  if (!info || info.ext !== 'png') return 'Not a PNG picture';
  if (!sheet || info.w !== sheet.w || info.h !== sheet.h) return `The mask must be ${sheet?.w}x${sheet?.h} like the sheet`;
  fs.writeFileSync(path.join(d, `${layer}.png`), bytes);
  return listKits(dir).find(k => k.id === id)!;
}

/* ------------------------------------------------------------------ scenes built from a kit */

// sharp loads lazily (mapview.ts loadSharp): without it only the rebuild of kit scenes fails, not the server
async function rawMask(file: string) {
  const sharp = loadSharp();
  if (typeof sharp === 'string') throw new Error(sharp);
  return sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
}

/** A kit scene's walls from the kit's collision mask: per cell, a wall when half its pixels are solid (fine
 *  scenes: 5 cells per square; 5 ft scenes: the square). The same rule as tools/pixellab/map.mjs. */
export async function kitWalls(dir: string, sc: Scene): Promise<string[] | string> {
  const kit = sc.kit && listKits(dir).find(k => k.id === sc.kit!.id);
  if (!kit || !sc.kit) return 'No such kit';
  const col = path.join(dir, kit.id, 'collision.png');
  if (!fs.existsSync(col)) return [];
  const m = await rawMask(col), T = kit.tile, F = perSquare(sc.grid), sqCols = Math.ceil(sc.grid.cols / F);
  const cell = T / F, walls: string[] = [];
  for (let cy = 0; cy < sc.grid.rows; cy++)
    for (let cx = 0; cx < sc.grid.cols; cx++) {
      const sx = Math.floor(cx / F), sy = Math.floor(cy / F), tl = kit.tiles[sc.kit.tiles[sy * sqCols + sx]];
      if (!tl) continue;
      const ox = (cx % F) * cell, oy = (cy % F) * cell;
      let n = 0, s = 0;
      for (let y = Math.floor(oy); y < Math.floor(oy + cell); y++)
        for (let x = Math.floor(ox); x < Math.floor(ox + cell); x++) n++, (s += m.data[((tl.y + y) * m.info.width + tl.x + x) * 4 + 3] > 0 ? 1 : 0);
      if (n && s * 2 >= n) walls.push(`${cx},${cy}`);
    }
  return walls;
}

/** A kit scene's overlay picture (PNG) from the kit's sheet and "covers characters" mask. */
export async function kitOverlay(dir: string, sc: Scene): Promise<Buffer | string> {
  const kit = sc.kit && listKits(dir).find(k => k.id === sc.kit!.id);
  if (!kit || !sc.kit) return 'No such kit';
  const sheet = await rawMask(path.join(dir, kit.id, 'sheet.png'));
  const overFile = path.join(dir, kit.id, 'over.png');
  const over = fs.existsSync(overFile) ? await rawMask(overFile) : null;
  const T = kit.tile, F = perSquare(sc.grid), sqCols = Math.ceil(sc.grid.cols / F), sqRows = Math.ceil(sc.grid.rows / F);
  const W = sqCols * T, H = sqRows * T, out = Buffer.alloc(W * H * 4), sw = sheet.info.width;
  if (over)
    for (let sy = 0; sy < sqRows; sy++)
      for (let sx = 0; sx < sqCols; sx++) {
        const tl = kit.tiles[sc.kit.tiles[sy * sqCols + sx]];
        if (!tl) continue;
        for (let y = 0; y < T; y++)
          for (let x = 0; x < T; x++) {
            const s = ((tl.y + y) * sw + tl.x + x) * 4;
            if (over.data[s + 3] > 0) sheet.data.copy(out, ((sy * T + y) * W + sx * T + x) * 4, s, s + 4);
          }
      }
  const sharp = loadSharp();
  if (typeof sharp === 'string') return sharp;
  return sharp(out, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
}
