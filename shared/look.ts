// Built looks: a character sprite made from parts (Dimraeth-style paper doll), baked in the browser.
// A look is a recipe carried as a sprite id ("look:race=human,hair=short,..."), so it travels everywhere a
// sprite id already does (PCs, NPCs, the library, the AI's tools) and costs a few bytes in a save. The parts
// art is one shared atlas (assets/looks/parts.png + parts.json, made by tools/build-look-parts.ts); each
// browser poses the parts through every animation into a normal sprite sheet (72x62 cells, the same anim
// names as the hand-made sheets). Pure: no DOM, so the server and the tests can bake too.
//
// Colour: skin, hair and eyes are drawn in the key ramp (the first option of each); baking swaps those exact
// pixels for the chosen authored ramp. Clothes keep their drawn colours. Parts move by whole pixels and
// switch between drawn poses, never rotate, so the pixels stay crisp. Left frames are the right ones mirrored.

export const LOOK_PREFIX = 'look:';
export const CELL_W = 72;
export const CELL_H = 62;

/** 5-shade ramps, outline to highlight. The first entry of each colour slot is the key drawn in the atlas. */
type Ramp = readonly [string, string, string, string, string];
export const SKIN: Record<string, Ramp> = {
  light: ['#4a2a22', '#b97a5a', '#e0a47c', '#f0c49c', '#fadcbc'],
  pale: ['#4a2a2e', '#c08a7e', '#e8b8a0', '#f6d6c0', '#fff0e4'],
  tan: ['#3e2216', '#9a5e3a', '#c4875a', '#dca878', '#ecc496'],
  brown: ['#2e170e', '#6e3e22', '#94593a', '#b07650', '#c8926a'],
  dark: ['#1e0e08', '#462414', '#643822', '#7e4c32', '#966448'],
};
export const HAIR: Record<string, Ramp> = {
  brown: ['#1e120a', '#3e2614', '#5e3c22', '#7e5634', '#9c7048'],
  black: ['#0e0c12', '#1c1a24', '#2e2a3a', '#433e54', '#5c5670'],
  auburn: ['#260c08', '#5c1e12', '#86321c', '#ac4e2a', '#cc6e3c'],
  blond: ['#3a2a0e', '#9c7a30', '#c8a248', '#e2c46a', '#f4e092'],
  grey: ['#26262c', '#6a6a74', '#9494a0', '#b8b8c2', '#dcdce4'],
};
export const EYES: Record<string, Ramp> = {
  brown: ['#1a0e08', '#3c2210', '#6a4020', '#8a5a30', '#a87848'],
  blue: ['#0a1430', '#1e3c7a', '#3a64b0', '#5a8ad0', '#8ab4ec'],
  green: ['#0a2010', '#1e5a2a', '#3a8a3e', '#5aae58', '#8ad07c'],
  grey: ['#1a1c22', '#4a4e5a', '#6e7480', '#949aa6', '#b8bec8'],
};
/** Drawn colours that never change (clothes, eye whites); kept apart from the key ramps. */
export const FIXED: Record<string, Ramp> = {
  tunic: ['#14240e', '#2e4a1e', '#46682c', '#5e8a3a', '#7aa850'],
  robe: ['#0e1430', '#232e66', '#34448e', '#4a5eb0', '#6a7ecc'],
  trousers: ['#1a120c', '#3a2a1c', '#54402a', '#6c563a', '#86704e'],
  boots: ['#100a06', '#2a1a10', '#3e2818', '#523822', '#684a30'],
  belt: ['#120a04', '#4a2e12', '#6a4418', '#8a5e26', '#a87a3a'],
  white: ['#5a5650', '#c8c2b8', '#e2ddd2', '#f4f0e8', '#ffffff'],
  mouth: ['#3a1410', '#6a2a22', '#7a3a30', '#8e4a3e', '#a05a4c'],
};

/** Shape slots (variants in order; the first is the default) and colour slots. */
export const LOOK_SLOTS = {
  race: ['human'],
  outfit: ['tunic', 'robe'],
  hair: ['short', 'long', 'bun', 'none'],
  beard: ['none', 'stubble', 'full'],
} as const;
export const COLOR_SLOTS = { skin: SKIN, hairColor: HAIR, eyes: EYES } as const;

export type ShapeSlot = keyof typeof LOOK_SLOTS;
export type ColorSlot = keyof typeof COLOR_SLOTS;
export type Look = { [K in ShapeSlot]: string } & { [K in ColorSlot]: string };
export const LOOK_KEYS = [...Object.keys(LOOK_SLOTS), ...Object.keys(COLOR_SLOTS)] as (ShapeSlot | ColorSlot)[];

export const optionsOf = (k: ShapeSlot | ColorSlot): string[] => (k in LOOK_SLOTS ? [...LOOK_SLOTS[k as ShapeSlot]] : Object.keys(COLOR_SLOTS[k as ColorSlot]));
export const DEFAULT_LOOK = Object.fromEntries(LOOK_KEYS.map(k => [k, optionsOf(k)[0]])) as Look;

export const isLook = (id: string | undefined | null): id is string => typeof id === 'string' && id.startsWith(LOOK_PREFIX);

/** The recipe in a sprite id; unknown keys are dropped and unknown or missing values take the default. */
export function parseLook(id: string): Look {
  const out = { ...DEFAULT_LOOK };
  for (const pair of id.slice(id.startsWith(LOOK_PREFIX) ? LOOK_PREFIX.length : 0).split(',')) {
    const [k, v] = pair.split('=');
    if ((LOOK_KEYS as string[]).includes(k) && optionsOf(k as ShapeSlot).includes(v)) out[k as ShapeSlot] = v;
  }
  return out;
}
/** The sprite id of a recipe, every key in a fixed order (equal looks give equal ids, so they share a bake). */
export const lookId = (l: Partial<Look>) => LOOK_PREFIX + LOOK_KEYS.map(k => `${k}=${optionsOf(k).includes(l[k] as string) ? l[k] : DEFAULT_LOOK[k]}`).join(',');

/** A sprite id as given by a client: a sprite file name, or a look (rewritten in its normal form); else undefined. */
export const cleanSpriteId = (id: unknown): string | undefined =>
  typeof id !== 'string' || !id ? undefined : isLook(id) ? lookId(parseLook(id)) : /^[\w-]{1,40}$/.test(id) ? id : undefined;

/** How to write a look id, for the AI's tool descriptions (from the lists above, so it stays in step). */
export const LOOK_HELP = `a built look "${LOOK_PREFIX}${LOOK_KEYS.map(k => `${k}=${optionsOf(k).join('|')}`).join(',')}" (keys left out take the first option; vary them so NPCs differ)`;

/** A random look (rnd = Math.random or a seeded one). */
export const randomLook = (rnd: () => number = Math.random): Look =>
  Object.fromEntries(LOOK_KEYS.map(k => { const o = optionsOf(k); return [k, o[Math.floor(rnd() * o.length) % o.length]]; })) as Look;

/* ------------------------------------------------------------------ the rig */

export type Facing = 'down' | 'up' | 'right';
type Joint = 'root' | 'body' | 'head' | 'armL' | 'armR' | 'legL' | 'legR';
type Move = { dx?: number; dy?: number; pose?: string };
type Frame = Partial<Record<Joint, Move>>;

/** Where each joint sits in a cell when standing still. Arms and the head hang off the body; legs off the root.
 *  For 'right', armL/legL are the far side. */
const JOINTS: Record<Facing, Record<Exclude<Joint, 'root'>, [number, number]>> = {
  down: { body: [36, 52], head: [36, 40], armL: [25, 38], armR: [47, 38], legL: [32, 51], legR: [40, 51] },
  up: { body: [36, 52], head: [36, 40], armL: [25, 38], armR: [47, 38], legL: [32, 51], legR: [40, 51] },
  right: { body: [36, 52], head: [37, 40], armL: [34, 39], armR: [39, 39], legL: [34, 51], legR: [38, 51] },
};
const PARENT: Record<Exclude<Joint, 'root'>, Joint> = { body: 'root', head: 'body', armL: 'body', armR: 'body', legL: 'root', legR: 'root' };

/** One piece to draw: which atlas piece (part, layer) on which joint. */
type Draw = { part: 'head' | 'hair' | 'beard' | 'body' | 'arm' | 'leg'; layer: string; at: Exclude<Joint, 'root'> };
const ARM = (at: 'armL' | 'armR'): Draw => ({ part: 'arm', layer: 'hang', at });
const ORDER: Record<Facing, Draw[]> = {
  down: [{ part: 'hair', layer: 'back', at: 'head' }, { part: 'leg', layer: 'base', at: 'legL' }, { part: 'leg', layer: 'base', at: 'legR' }, { part: 'body', layer: 'base', at: 'body' },
    ARM('armL'), ARM('armR'), { part: 'head', layer: 'base', at: 'head' }, { part: 'beard', layer: 'base', at: 'head' }, { part: 'hair', layer: 'front', at: 'head' }],
  up: [{ part: 'leg', layer: 'base', at: 'legL' }, { part: 'leg', layer: 'base', at: 'legR' }, ARM('armL'), ARM('armR'), { part: 'body', layer: 'base', at: 'body' },
    { part: 'head', layer: 'base', at: 'head' }, { part: 'hair', layer: 'back', at: 'head' }, { part: 'hair', layer: 'front', at: 'head' }],
  right: [ARM('armL'), { part: 'leg', layer: 'base', at: 'legL' }, { part: 'leg', layer: 'base', at: 'legR' }, { part: 'hair', layer: 'back', at: 'head' }, { part: 'body', layer: 'base', at: 'body' },
    { part: 'head', layer: 'base', at: 'head' }, { part: 'beard', layer: 'base', at: 'head' }, { part: 'hair', layer: 'front', at: 'head' }, ARM('armR')],
};

const still: Frame = {};
const breathe: Frame = { body: { dy: 1 } };
const walkV = (s: 1 | -1): Frame => (s > 0 ? { legL: { dy: -2 }, armR: { dy: -1 }, body: { dy: -1 } } : { legR: { dy: -2 }, armL: { dy: -1 }, body: { dy: -1 } });
const walkH = (s: 1 | -1): Frame => ({ legL: { dx: -2 * s }, legR: { dx: 2 * s }, armL: { dx: s }, armR: { dx: -s }, body: { dy: -1 } });

/** Every animation the bake makes: name -> frames per facing ('all' = one undirected strip, drawn facing down). */
const ANIMS: { name: string; frames: Partial<Record<Facing | 'all', Frame[]>> }[] = [
  { name: 'idle', frames: { down: [still, breathe], up: [still, breathe], right: [still, breathe] } },
  { name: 'walk', frames: { down: [walkV(1), still, walkV(-1)], up: [walkV(1), still, walkV(-1)], right: [walkH(1), still, walkH(-1)] } },
  {
    name: 'atk', frames: {
      down: [{ armR: { pose: 'up' } }, { armR: { dy: 2 }, body: { dy: 1 } }, still],
      up: [{ armR: { pose: 'up' } }, { armR: { dy: 1 }, body: { dy: -1 } }, still],
      right: [{ armR: { pose: 'up' }, body: { dx: -1 } }, { armR: { pose: 'fwd' }, body: { dx: 2 }, legR: { dx: 2 } }, still],
    },
  },
  { name: 'cast', frames: { all: [{ armL: { pose: 'up' }, armR: { pose: 'up' } }, { armL: { pose: 'up', dy: -1 }, armR: { pose: 'up', dy: -1 } }, { armL: { pose: 'up', dy: -1 }, armR: { pose: 'up', dy: -1 }, body: { dy: -1 } }] } },
  { name: 'wave', frames: { all: [{ armR: { pose: 'up' } }, { armR: { pose: 'up', dx: 2 } }] } },
  { name: 'cheer', frames: { all: [{ armL: { pose: 'up' }, armR: { pose: 'up' }, body: { dy: -1 } }, breathe] } },
];
const DIRS = ['down', 'up', 'right', 'left'] as const;

/** The atlas index (assets/looks/parts.json): piece key -> [x, y, w, h, anchorX, anchorY]. */
export interface PartsIndex { w: number; h: number; pieces: Record<string, [number, number, number, number, number, number]> }
/** RGBA pixels, row-major. */
export interface Pixels { w: number; h: number; data: Uint8Array | Uint8ClampedArray }
/** Same shape as the client's SpriteInfo (anims: name -> top-left of each frame in the sheet). */
export interface BakedInfo { id: string; name: string; kind: 'player'; w: number; h: number; anims: Record<string, [number, number][]> }

/** The atlas key of a piece; `variant` is the race, outfit, hair or beard. */
export const pieceKey = (part: string, variant: string, facing: Facing, layer: string) => `${part}:${variant}:${facing}:${layer}`;

/** Every piece a facing of a look may draw, in the atlas's key form (the up view falls back to the down one). */
function pieceFor(parts: PartsIndex, l: Look, d: Draw, facing: Facing, pose?: string) {
  const variant = d.part === 'head' ? l.race : d.part === 'hair' ? l.hair : d.part === 'beard' ? l.beard : l.outfit;
  const layer = d.part === 'arm' ? pose || 'hang' : d.layer;
  for (const f of facing === 'up' ? (['up', 'down'] as const) : [facing]) {
    const p = parts.pieces[pieceKey(d.part, variant, f, layer)];
    if (p) return p;
  }
  return null;
}

/** The sheet layout: one row per anim and direction, frames left to right (same as the hand-made sheets). */
export function sheetLayout(id: string, name = 'Custom'): BakedInfo {
  const anims: BakedInfo['anims'] = {};
  let row = 0;
  for (const a of ANIMS) {
    const strips: [string, Frame[]][] = a.frames.all ? [[a.name, a.frames.all]] : DIRS.map(d => [`${a.name}_${d}`, a.frames[d === 'left' ? 'right' : d]!]);
    for (const [key, frames] of strips) {
      anims[key] = frames.map((_f, i) => [i * CELL_W, row * CELL_H]);
      row++;
    }
  }
  return { id, name, kind: 'player', w: CELL_W, h: CELL_H, anims };
}

const hex = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const rgbKey = (r: number, g: number, b: number) => (r << 16) | (g << 8) | b;

/** Key-ramp colour -> chosen ramp colour, for the recolourable slots. */
function recolour(l: Look): Map<number, number[]> {
  const m = new Map<number, number[]>();
  const add = (table: Record<string, Ramp>, pick: string) => {
    const key = Object.values(table)[0];
    const to = table[pick] || key;
    key.forEach((c, i) => m.set(rgbKey(...(hex(c) as [number, number, number])), hex(to[i])));
  };
  add(SKIN, l.skin);
  add(HAIR, l.hairColor);
  add(EYES, l.eyes);
  return m;
}

/** Bake a look into a sprite sheet: the pixels and the sheet's info (`id` = the look's sprite id). */
export function bakeLook(id: string, atlas: Pixels, parts: PartsIndex, name?: string): { pixels: Pixels; info: BakedInfo } {
  const l = parseLook(id);
  const info = sheetLayout(id, name);
  const rows = Object.values(info.anims).reduce((m, f) => Math.max(m, f[0][1] / CELL_H + 1), 0);
  const cols = Object.values(info.anims).reduce((m, f) => Math.max(m, f.length), 0);
  const W = cols * CELL_W;
  const H = rows * CELL_H;
  const out = new Uint8ClampedArray(W * H * 4);
  const swap = recolour(l);

  const blit = (p: PartsIndex['pieces'][string], cx: number, cy: number, ox: number, oy: number) => {
    const [px, py, pw, ph, ax, ay] = p;
    for (let y = 0; y < ph; y++) {
      for (let x = 0; x < pw; x++) {
        const si = ((py + y) * atlas.w + px + x) * 4;
        if (atlas.data[si + 3] < 128) continue;
        const tx = cx - ax + x;
        const ty = cy - ay + y;
        if (tx < 0 || ty < 0 || tx >= CELL_W || ty >= CELL_H) continue;
        const di = ((oy + ty) * W + ox + tx) * 4;
        const c = swap.get(rgbKey(atlas.data[si], atlas.data[si + 1], atlas.data[si + 2]));
        out[di] = c ? c[0] : atlas.data[si];
        out[di + 1] = c ? c[1] : atlas.data[si + 1];
        out[di + 2] = c ? c[2] : atlas.data[si + 2];
        out[di + 3] = 255;
      }
    }
  };

  const drawFrame = (facing: Facing, f: Frame, ox: number, oy: number, mirror: boolean) => {
    const at = (j: Joint): [number, number] => {
      if (j === 'root') return [f.root?.dx || 0, f.root?.dy || 0];
      const [px, py] = at(PARENT[j]);
      const [bx, by] = JOINTS[facing][j];
      const base = PARENT[j] === 'root' ? [bx, by] : [bx - JOINTS[facing][PARENT[j] as 'body'][0], by - JOINTS[facing][PARENT[j] as 'body'][1]];
      return [px + base[0] + (f[j]?.dx || 0), py + base[1] + (f[j]?.dy || 0)];
    };
    for (const d of ORDER[facing]) {
      const p = pieceFor(parts, l, d, facing, f[d.at]?.pose);
      if (!p) continue;
      const [x, y] = at(d.at);
      blit(p, x, y, ox, oy);
    }
    if (mirror) {
      for (let y = 0; y < CELL_H; y++) {
        for (let x = 0; x < CELL_W / 2; x++) {
          const a = ((oy + y) * W + ox + x) * 4;
          const b = ((oy + y) * W + ox + CELL_W - 1 - x) * 4;
          for (let k = 0; k < 4; k++) [out[a + k], out[b + k]] = [out[b + k], out[a + k]];
        }
      }
    }
  };

  for (const a of ANIMS) {
    if (a.frames.all) a.frames.all.forEach((f, i) => drawFrame('down', f, i * CELL_W, info.anims[a.name][0][1], false));
    else for (const d of DIRS) a.frames[d === 'left' ? 'right' : d]!.forEach((f, i) => drawFrame(d === 'left' ? 'right' : d, f, i * CELL_W, info.anims[`${a.name}_${d}`][0][1], d === 'left'));
  }
  return { pixels: { w: W, h: H, data: out }, info };
}
