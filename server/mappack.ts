// Map paint packs (docs/map-workflow.md): the AI DM writes a text layout, the server draws the empty blockout and
// keeps it with a small style sample and the ChatGPT prompt in saves/<campaign>/mappacks/<id>/. The DM copies the
// three into ChatGPT (Scenes tab, Paint packs), pastes the painting back, and the server builds the scene: the
// painting fitted to the blockout's frame, the wall overlay cut with the blockout's mask, walls and doors from the
// layout, every object a catalog map object. Pure file and picture work here; server/app.ts does the table actions.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadSharp } from './mapview.ts'; // lazily: the server starts without sharp (desktop bundle)
import { blockout, BOX, KIND, type BlockoutData } from './blockout.ts';
import { objectProp, type CatalogObject } from '../shared/objects.ts';

export interface PackMeta {
  id: string;
  name: string;
  created: number;
  status: 'paint' | 'done';
  cols: number;
  rows: number;
  px: number;
  style: boolean; // a style sample was cut (style.png)
  sets?: string[]; // catalog looks for the objects, first one first (keep, town...)
  scene?: string; // the scene built from it
}

/** The files the DM may fetch from a pack. */
export const PACK_FILES = ['blockout.png', 'style.png', 'prompt.txt'] as const;
const STYLE_PX = 512; // the style sample's side: a crop, never a whole map (ChatGPT copies a whole map's layout)

/** What the blockout's colours mean, for the characters a layout uses (the prompt's legend). */
const LEGEND: Record<string, string> = {
  '#': 'light grey blocks with a striped grey front face = stone walls',
  H: 'red tops with a beige front = houses with tiled roofs (the front is the house wall facing south)',
  B: 'brown tops with a tan front = timber houses',
  d: 'a house front with a dark doorway = a house entrance',
  C: 'dark blocks with a grey-brown front = raised rock or cliff',
  G: 'a dark stone block with a rust front = a furnace',
  F: 'blue-topped low blocks = a stone fountain',
  R: 'dark brown low blocks = a counter',
  ',': 'green = grass',
  '~': 'blue = water',
  '=': 'brown = a mud street',
  '.': 'plain grey = floor',
  s: 'grey with dark lines = stairs going down',
  r: 'light grey-brown = rubble',
  x: 'near black = darkness',
  _: 'dark brown = rail tracks',
  '-': 'wood brown = planks',
  i: 'tan = sand',
};

/** The ChatGPT prompt for a pack, one paragraph (a line break would send it early in ChatGPT's box). */
export function packPrompt(layout: string, o: { cols: number; rows: number; px: number; style: boolean; look?: string; outside?: string }): string {
  const used = new Set([...layout.replace(/\s/g, ''), o.outside ?? ',']);
  const legend = Object.entries(LEGEND).filter(([c]) => used.has(c) || (c === '.' && [...used].some(u => !LEGEND[u] && !BOX[u]))).map(([, t]) => t);
  const W = o.cols * o.px, H = o.rows * o.px;
  return [
    `Use image generation. Image 1 is a blockout of an empty battle map in a top-down 3/4 view, ${W}x${H}, on a ${o.px} px grid: ${legend.join('; ')}.`,
    o.look ? `The place: ${o.look.replace(/\s+/g, ' ').trim()}.` : '',
    o.style ? 'Image 2 is only a small style sample: copy its pixel-art style, palette and detail, not its layout.' : 'Paint it as detailed pixel art in a 16-bit RPG style.',
    'Strict rule: do not change any silhouette: every wall, roof and house front covers exactly the pixels of its block in image 1, at the same position, depth and height; do not add, move or resize anything. Same framing and size.',
    'The rooms and streets stay empty: no furniture, doors, objects, people or plants; only flat ground detail.',
  ].filter(Boolean).join(' ');
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'map';
const packDir = (dir: string, id: string) => (/^[a-z0-9-]+$/.test(id) ? path.join(dir, id) : undefined);

/** Makes a pack: the empty blockout, its mask and data, the style sample (a centre crop of `style`) and the prompt. */
export async function makePack(dir: string, a: { name: string; layout: string; outside?: string; look?: string; sets?: string[]; style?: Buffer }, now = Date.now()): Promise<PackMeta | string> {
  const lines = a.layout.replace(/\r/g, '').split('\n').filter(l => l.length);
  const cols = Math.max(0, ...lines.map(l => l.length)), rows = lines.length;
  if (cols < 4 || rows < 4 || cols > 60 || rows > 60) return 'The layout needs 4 to 60 squares each way (24 x 16 fits ChatGPT\'s landscape picture)';
  if (a.outside && a.outside.length !== 1) return 'outside is one layout character';
  const sharp = loadSharp();
  if (typeof sharp === 'string') return sharp;
  const b = await blockout(lines.join('\n'), { empty: true, outside: a.outside });
  const id = `${slug(a.name)}-${crypto.randomBytes(3).toString('hex')}`, d = path.join(dir, id);
  fs.mkdirSync(d, { recursive: true });
  let style = false;
  if (a.style) {
    try {
      const img = sharp(a.style), m = await img.metadata(), w = Math.min(STYLE_PX, m.width || 0), h = Math.min(STYLE_PX, m.height || 0);
      await img.extract({ left: Math.floor(((m.width || 0) - w) / 2), top: Math.floor(((m.height || 0) - h) / 2), width: w, height: h }).png().toFile(path.join(d, 'style.png'));
      style = true;
    } catch { /* not a picture: the prompt asks for a style in words */ }
  }
  fs.writeFileSync(path.join(d, 'blockout.png'), b.png);
  fs.writeFileSync(path.join(d, 'mask.png'), b.mask);
  fs.writeFileSync(path.join(d, 'blockout.json'), JSON.stringify(b.data));
  fs.writeFileSync(path.join(d, 'layout.txt'), lines.join('\n'));
  fs.writeFileSync(path.join(d, 'prompt.txt'), packPrompt(lines.join('\n'), { cols, rows, px: b.data.px, style, look: a.look, outside: a.outside }));
  const meta: PackMeta = { id, name: a.name.slice(0, 80), created: now, status: 'paint', cols, rows, px: b.data.px, style, ...(a.sets?.length ? { sets: a.sets } : {}) };
  fs.writeFileSync(path.join(d, 'pack.json'), JSON.stringify(meta));
  return meta;
}

export function readPack(dir: string, id: string): PackMeta | undefined {
  const d = packDir(dir, id);
  try {
    return d ? (JSON.parse(fs.readFileSync(path.join(d, 'pack.json'), 'utf8')) as PackMeta) : undefined;
  } catch {
    return undefined;
  }
}

/** Every pack, newest first. */
export function listPacks(dir: string): PackMeta[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).map(id => readPack(dir, id)).filter((m): m is PackMeta => !!m).sort((a, b) => b.created - a.created);
}

/** A pack file the DM may fetch (PACK_FILES), or undefined. */
export function packFile(dir: string, id: string, file: string): string | undefined {
  const d = packDir(dir, id);
  const f = d && (PACK_FILES as readonly string[]).includes(file) ? path.join(d, file) : undefined;
  return f && fs.existsSync(f) ? f : undefined;
}

export function removePack(dir: string, id: string): boolean {
  const d = packDir(dir, id);
  if (!d || !fs.existsSync(path.join(d, 'pack.json'))) return false;
  fs.rmSync(d, { recursive: true, force: true });
  return true;
}

/** The painting fitted onto the blockout's frame (ChatGPT keeps the layout and at most changes the picture's size)
 *  and the wall overlay: the painting's own pixels where the blockout's mask is white. */
export async function paintPack(dir: string, id: string, painting: Buffer): Promise<{ meta: PackMeta; data: BlockoutData; map: Buffer; over: Buffer } | string> {
  const meta = readPack(dir, id), d = packDir(dir, id);
  if (!meta || !d) return 'No such paint pack';
  const sharp = loadSharp();
  if (typeof sharp === 'string') return sharp;
  const data = JSON.parse(fs.readFileSync(path.join(d, 'blockout.json'), 'utf8')) as BlockoutData;
  const W = data.cols * data.px, H = data.rows * data.px;
  let rgb: Buffer;
  try {
    rgb = await sharp(painting).flatten().resize(W, H, { fit: 'fill', kernel: 'nearest' }).removeAlpha().raw().toBuffer();
  } catch {
    return 'Not a picture (paste or pick the PNG, JPEG or WEBP ChatGPT made)';
  }
  const mk = await sharp(path.join(d, 'mask.png')).resize(W, H, { kernel: 'nearest' }).greyscale().raw().toBuffer();
  const out = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    if (mk[i] < 128) continue;
    out[i * 4] = rgb[i * 3];
    out[i * 4 + 1] = rgb[i * 3 + 1];
    out[i * 4 + 2] = rgb[i * 3 + 2];
    out[i * 4 + 3] = 255;
  }
  const map = await sharp(rgb, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
  const over = await sharp(out, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
  return { meta, data, map, over };
}

export function markDone(dir: string, id: string, scene: string) {
  const meta = readPack(dir, id), d = packDir(dir, id);
  if (meta && d) fs.writeFileSync(path.join(d, 'pack.json'), JSON.stringify({ ...meta, status: 'done', scene }));
}

/** The catalog object for each blockout object (a door takes the door-ew / door-ns look of its wall line; the first
 *  listed set that has the kind wins) and the objects no catalog entry fits. */
export function packObjects(data: BlockoutData, catalog: CatalogObject[], sets: string[] = []) {
  const walls = new Set(data.walls), rank = (o: CatalogObject) => (o.set && sets.includes(o.set) ? sets.indexOf(o.set) : sets.length);
  const placed: { name: string; x: number; y: number; facing?: 'right'; prop: ReturnType<typeof objectProp> }[] = [], missing: string[] = [];
  for (const o of data.objects) {
    const kind = o.kind !== 'door' ? o.kind : walls.has(`${o.x - 1},${o.y}`) || walls.has(`${o.x + 1},${o.y}`) ? 'door-ew' : 'door-ns';
    const e = catalog.filter(c => c.kind === kind).sort((a, b) => rank(a) - rank(b))[0];
    if (e) placed.push({ name: e.name, x: o.x, y: o.y, ...(o.facing ? { facing: o.facing } : {}), prop: objectProp(e) });
    else missing.push(`${kind} (${o.x},${o.y})`);
  }
  return { placed, missing };
}

type Act = (a: Record<string, unknown>) => { ok: boolean; error?: string; data?: unknown };
type Store = (bytes: Buffer, name: string) => { url: string; w: number; h: number } | string;

/** The scene from a pasted painting: map + overlay stored, sceneAdd with the blockout's grid, walls and low
 *  structures, its doors, every object placed from the catalog (on the new scene, so play goes on meanwhile). */
export async function buildPackScene(dir: string, id: string, painting: Buffer, o: { store: Store; act: Act; catalog: CatalogObject[]; activate?: boolean }): Promise<{ scene: string; objects: number; missing: string[] } | string> {
  const p = await paintPack(dir, id, painting);
  if (typeof p === 'string') return p;
  const { meta, data } = p;
  const map = o.store(p.map, meta.name), over = o.store(p.over, `${meta.name}-over`);
  if (typeof map === 'string') return map;
  if (typeof over === 'string') return over;
  const add = o.act({ type: 'sceneAdd', name: meta.name, map: { url: map.url, w: map.w, h: map.h, over: over.url }, grid: { size: data.px, cols: data.cols, rows: data.rows }, walls: data.walls, ...(data.low.length ? { low: data.low } : {}), ...(o.activate ? { activate: true } : {}) });
  if (!add.ok) return add.error || 'The scene was refused';
  const scene = (add.data as { scene: string }).scene;
  if (data.doors.length) o.act({ type: 'doors', scene, add: data.doors.map(k => [k]) });
  const { placed, missing } = packObjects(data, o.catalog, meta.sets);
  for (const t of placed) o.act({ type: 'placeToken', scene, ...t });
  markDone(dir, id, scene);
  return { scene, objects: placed.length, missing };
}

/** The layout characters an AI may use, for the tool description. */
export const LAYOUT_HELP =
  '# stone wall, H house (roof + front), B timber house, d house front with an entrance, C rock/cliff, G furnace, F fountain, R counter; ' +
  "ground: . floor, , grass, = mud street, ~ water, s stairs down, r rubble, x darkness, _ rails, - planks, i sand; objects (become catalog map objects): " +
  Object.entries(KIND).filter(([c]) => !'ETK'.includes(c)).map(([c, k]) => `${c} ${k}`).join(', ') + '; turned 90 degrees: E bench, T table, K cart';
