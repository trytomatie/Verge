// A map blockout: a text layout (one character per 5 ft square) drawn as simple 3D boxes in the maps' tilted
// top-down view (a box's top is raised by its height, its front face shows below; nearer rows are drawn last).
// ChatGPT paints over the blockout; because the layout is ours, the wall mask and the grid come out exact.
// Used by the map paint packs (server/mappack.ts) and the command line (tools/blockout.mjs). docs/map-workflow.md.
//
//   node tools/blockout.mjs <layout.txt> <out prefix> [--px 64] [--wall 0.6] [--empty] [--outside ,]
//     writes <out>.png (the blockout), <out>-mask.png (walls, top and face, as seen: white) and <out>.json
//     ({ px, cols, rows, walls: ["x,y"] (walls, houses: Scene.walls), doors: ["x,y"] (Scene.doors),
//     objects: [{ kind, x, y, box: [x, y, w, h] px }] }).
//     --empty leaves out doors and furniture (open doorways, bare rooms): those become map objects (Token.prop)
//     placed on the painted map, their pictures cut from a painting of the full blockout (map-over.mjs props).
// Layout characters:  # wall   . floor   , grass   = mud street   ~ water   s stairs going down (floor-level)
//                     r rubble (broken stone, walkable)   x darkness (outside a building: use --outside x for interiors)   _ rail track   - wooden planks (catwalks, bridges)   i sand
//   buildings (a full square each, one square tall: roof on top, house front below, hide what stands behind):
//                     H house   B timber house (the lodging house)   d house front with an entrance
//                     C rock / cliff (a raised block of rock: hillsides, cave walls)   G furnace
//   objects (map objects, left out with --empty):
//                     D door (in a wall line)   b bed   c crate   t table   o barrel   m market stall   w well
//                     k cart   n notice board   p guard post   a sack   j jars   u bush   f flower box   y hay bale
//                     e bench   l lantern post   g woodpile
//                     ruins: q rubble pile   v junk pile   h broken stall frame   z fallen beam
//                     mines: M mine cart   U giant mushroom   O ore heap   S timber prop   P tribute pile   Q fence
//                     keep:  A weapon rack   L siege ladder (lying)
//   low structures painted into the map (kept with --empty; collision like a wall, no overlay):
//                     F fountain (fills its squares; 2x2 makes one fountain)   R counter (a bar or shop counter)
//   turned 90 degrees (the catalog's side picture, the token faces right): E bench   T table   K cart
// Anything else is floor.
import { loadSharp } from './mapview.ts'; // lazily: the server starts without sharp (desktop bundle)

export interface Box { h: number; top: string; face: string; mask: boolean; inset?: number; insetX?: number; insetY?: number; door?: boolean; building?: boolean; entrance?: boolean; structure?: boolean; turned?: boolean }
export interface BlockoutObject { kind: string; facing?: 'right'; x: number; y: number; box: [number, number, number, number] }
/** The blockout's data: walls = every square a wall, house or low structure stands on (Scene.walls), low = the low
 *  structures (half cover, no sight block), doors, the objects with their drawn boxes in px. */
export interface BlockoutData { px: number; cols: number; rows: number; walls: string[]; low: string[]; doors: string[]; objects: BlockoutObject[] }
export interface BlockoutOpts { px?: number; wall?: number; empty?: boolean; outside?: string }

export const BOX: Record<string, Box> = {
  '#': { h: 0.5, top: '#d2cec8', face: '#8e8790', mask: true },
  D: { h: 0.5, top: '#6b4423', face: '#8b5a2b', mask: false, door: true }, // a door fills its whole wall slot
  b: { h: 0.22, top: '#3f5592', face: '#5a3a1e', mask: false, inset: 0.12 },
  c: { h: 0.5, top: '#c48a4e', face: '#94602e', mask: false, inset: 0.12 },
  t: { h: 0.35, top: '#a8703c', face: '#6e4520', mask: false, inset: 0.06 },
  o: { h: 0.5, top: '#8a5a32', face: '#5e3a1c', mask: false, inset: 0.22 },
  H: { h: 1, top: '#8e3a2c', face: '#c9b28a', mask: true, building: true },
  B: { h: 1, top: '#6b4a2e', face: '#9a7448', mask: true, building: true },
  G: { h: 1, top: '#4e4440', face: '#7a3a20', mask: true, building: true }, // furnace (tall stone block)
  C: { h: 0.5, top: '#2e2924', face: '#6e6458', mask: true, building: true },
  d: { h: 1, top: '#8e3a2c', face: '#c9b28a', mask: true, building: true, entrance: true },
  m: { h: 0.8, top: '#e8e0d0', face: '#8a5a2b', mask: false, inset: 0.06 },
  w: { h: 0.45, top: '#3c6e9a', face: '#8e8790', mask: false, inset: 0.1 },
  k: { h: 0.45, top: '#a8703c', face: '#6e4520', mask: false, inset: 0.06 },
  n: { h: 0.9, top: '#c8a070', face: '#6e4520', mask: false, inset: 0.2 },
  p: { h: 1.1, top: '#7a2e2e', face: '#8b5a2b', mask: false, inset: 0.05 },
  a: { h: 0.35, top: '#c8b088', face: '#9a8058', mask: false, inset: 0.25 },
  j: { h: 0.3, top: '#b0683c', face: '#7a4424', mask: false, inset: 0.25 },
  u: { h: 0.5, top: '#4f8a3a', face: '#3a6a2a', mask: false, inset: 0.1 },
  f: { h: 0.3, top: '#c05a6a', face: '#6e4520', mask: false, inset: 0.12 },
  y: { h: 0.45, top: '#d8b860', face: '#b09040', mask: false, inset: 0.08 },
  e: { h: 0.3, top: '#a8703c', face: '#6e4520', mask: false, inset: 0.1 },
  l: { h: 1.2, top: '#f0c860', face: '#4a3a2a', mask: false, inset: 0.38 },
  g: { h: 0.4, top: '#8a5a32', face: '#5e3a1c', mask: false, inset: 0.06 },
  // ruins
  q: { h: 0.35, top: '#9a948c', face: '#6e6860', mask: false, inset: 0.08 },
  v: { h: 0.4, top: '#8a6a4a', face: '#5a4430', mask: false, inset: 0.1 },
  h: { h: 0.8, top: '#6e4a2a', face: '#4e3218', mask: false, inset: 0.06 },
  z: { h: 0.25, top: '#6e4520', face: '#4e2e14', mask: false, insetX: 0.02, insetY: 0.3 },
  // mines
  M: { h: 0.5, top: '#6a6a72', face: '#4a3a2a', mask: false, insetX: 0.12, insetY: 0.1 },
  U: { h: 1.1, top: '#e0d8c8', face: '#b8b0a0', mask: false, inset: 0.04 },
  O: { h: 0.4, top: '#7a7068', face: '#4e4640', mask: false, inset: 0.08 },
  S: { h: 1.2, top: '#8a5a32', face: '#5e3a1c', mask: false, inset: 0.36 },
  P: { h: 0.35, top: '#b08850', face: '#7a5a34', mask: false, inset: 0.1 },
  Q: { h: 0.45, top: '#8a6a44', face: '#5e4428', mask: false, insetX: 0, insetY: 0.38 },
  // keep
  A: { h: 0.9, top: '#6e4a2a', face: '#4e3218', mask: false, insetX: 0.08, insetY: 0.3 },
  L: { h: 0.12, top: '#9a7448', face: '#6e4a2a', mask: false, insetX: 0.02, insetY: 0.28 },
  // low structures: part of the painted map, collision like a wall, not in the overlay
  F: { h: 0.4, top: '#5a8ab8', face: '#9a948c', mask: false, structure: true },
  R: { h: 0.45, top: '#7a4a26', face: '#4e2e16', mask: false, structure: true },
  // turned 90 degrees (long side running north-south): narrow across, long down
  E: { h: 0.3, top: '#a8703c', face: '#6e4520', mask: false, insetX: 0.32, insetY: 0.04, turned: true },
  T: { h: 0.35, top: '#a8703c', face: '#6e4520', mask: false, insetX: 0.24, insetY: 0.04, turned: true },
  K: { h: 0.45, top: '#a8703c', face: '#6e4520', mask: false, insetX: 0.24, insetY: 0.04, turned: true },
};
export const KIND: Record<string, string> = { D: 'door', b: 'bed', c: 'crate', t: 'table', o: 'barrel', m: 'stall', w: 'well', k: 'cart', n: 'notice', p: 'post', a: 'sack', j: 'jars', u: 'bush', f: 'flowers', y: 'hay', e: 'bench', l: 'lantern', g: 'woodpile', E: 'bench', T: 'table', K: 'cart', q: 'rubble', v: 'junk', h: 'frame', z: 'beam', M: 'minecart', U: 'mushroom', O: 'ore', S: 'prop', P: 'tribute', Q: 'fence', A: 'rack', L: 'ladder' };
const thinWall = (b: Box | undefined) => b === BOX['#'] || !!b?.door; // walls and doors are pulled in; buildings fill their squares
export const GROUND: Record<string, string> = { ',': '#4f7d3a', '~': '#3c6e9a', s: '#4a4a50', '=': '#7a6248', r: '#9c9284', x: '#1c1a20', _: '#6a5038', '-': '#8a6a44', i: '#c8a86a' };
const FLOOR = '#58555a';

const rect = (x: number, y: number, w: number, h: number, fill: string, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"${extra}/>`;
const line = '#16141a';

/** The blockout picture, its wall mask (walls and houses as seen: white, one channel) and its data. empty: doors and
 *  furniture left out (open doorways, bare rooms): they become map objects. wall: a wall's width in squares.
 *  outside: what lies past the map's edge (',' grass; 'x' for interiors and caves). */
export async function blockout(layout: string, o: BlockoutOpts = {}): Promise<{ png: Buffer; mask: Buffer; data: BlockoutData }> {
  const sharp = loadSharp();
  if (typeof sharp === 'string') throw new Error(sharp);
  const px = o.px ?? 64, empty = !!o.empty, wallW = o.wall ?? 0.6, outside = o.outside ?? ',';
  const lines = layout.replace(/\r/g, '').split('\n').filter(l => l.length);
  const rows = lines.length, cols = Math.max(...lines.map(l => l.length));
  const at = (x: number, y: number) => lines[y]?.[x] ?? outside;
  const W = cols * px, H = rows * px;

  /** The ground under a square: its own, or for an object or a building the ground most common around it. */
  function groundAt(x: number, y: number): string {
    const c = at(x, y);
    if (GROUND[c] || c === '.' || !BOX[c]) return GROUND[c] || FLOOR;
    const n: Record<string, number> = {};
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const k = at(x + dx, y + dy);
      if (!BOX[k]) n[GROUND[k] || FLOOR] = (n[GROUND[k] || FLOOR] || 0) + ((k === outside && outside !== ',') || k === '_' ? 0.1 : 1); // inside ground wins over --outside; rails only under rails
    }
    return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || FLOOR;
  }

  /** A house front's entrance looks like the building it is part of (the house left or right of it). */
  function styleOf(x: number, y: number): Box | undefined {
    const b = BOX[at(x, y)];
    if (!b?.entrance) return b;
    const n = [BOX[at(x - 1, y)], BOX[at(x + 1, y)]].find(o => o?.building && !o.entrance);
    return n ? { ...b, top: n.top, face: n.face } : b;
  }

  function draw(mask: boolean) {
    const g: string[] = [];
    // ground
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const c = at(x, y);
        if (mask) continue;
        g.push(rect(x * px, y * px, px, px, groundAt(x, y)));
        // a wall's pulled-in sides show the ground next to it (grass outside, floor inside)
        if (thinWall(BOX[c])) {
          const t = Math.round(((1 - wallW) / 2) * px), l = at(x - 1, y), r = at(x + 1, y);
          if (GROUND[l] && !BOX[l]) g.push(rect(x * px, y * px, t, px, GROUND[l]));
          if (GROUND[r] && !BOX[r]) g.push(rect((x + 1) * px - t, y * px, t, px, GROUND[r]));
          const n = at(x, y - 1);
          if (GROUND[n] && !BOX[n]) g.push(rect(x * px, y * px, px, 2 * t, GROUND[n]));
        }
        if (c === 's') for (let k = 1; k < 4; k++) g.push(rect(x * px, y * px + (k * px) / 4 - 1, px, 2, line)); // steps
      }
    // boxes, north to south, so nearer ones cover farther ones
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const b = styleOf(x, y);
        if (!b || (empty && !b.mask && !b.structure)) continue;
        const i = (b.insetX ?? b.inset ?? 0) * px, iy = (b.insetY ?? b.inset ?? 0) * px, h = Math.round(b.h * px);
        // a wall's side with no wall or door next to it is pulled in: a north-south wall comes out --wall wide
        // (ChatGPT paints those thinner than a square and won't keep a full-square silhouette)
        const solid = (n: string) => BOX[n]?.mask || BOX[n]?.door;
        const thin = thinWall(b) ? ((1 - wallW) / 2) * px : 0;
        const x0 = Math.round(x * px + i + (solid(at(x - 1, y)) ? 0 : thin)), x1 = Math.round((x + 1) * px - i - (solid(at(x + 1, y)) ? 0 : thin));
        // an east-west wall is --wall deep too, on the south side of its square (its base stays on the grid line)
        const y0 = Math.round(y * px + iy + (thin && !solid(at(x, y - 1)) ? 2 * thin : 0)), y1 = Math.round((y + 1) * px - iy);
        // walls join their neighbours: no inset, and the top runs on into a wall to the south
        const topY = y0 - h, faceY = y1 - h;
        const southWall = (BOX[at(x, y + 1)] === b && (b === BOX['#'] || b.structure)) || (b.building && BOX[at(x, y + 1)]?.building);
        if (mask) {
          const fill = b.mask ? '#fff' : '#000';
          g.push(rect(x0, topY, x1 - x0, y1 - topY, fill));
        } else {
          // a door in a north-south wall is seen from above: a wooden slab instead of the lintel
          g.push(rect(x0, topY, x1 - x0, (southWall && y + 1 >= rows ? y1 : faceY) - topY, b.top)); // on the bottom edge a block running on off the map shows its top to the edge
          if (!southWall) g.push(rect(x0, faceY, x1 - x0, y1 - faceY, b.face), rect(x0, faceY, x1 - x0, 2, line), rect(x0, y1 - 2, x1 - x0, 2, line));
          if (b === BOX['#'] && !southWall) for (let k = 1; k < 3; k++) g.push(rect(x0, faceY + Math.round(((y1 - faceY) * k) / 3), x1 - x0, 1, '#5e5862')); // brick courses
          if (b.building && b !== BOX.C && b !== BOX.G && !southWall) for (let k = 16; k < x1 - x0; k += 32) g.push(rect(x0 + k, faceY + 4, 3, y1 - faceY - 6, '#6e4a2a')); // timber posts
          if (b.entrance && !southWall) g.push(rect(x0 + 18, faceY + 22, x1 - x0 - 36, y1 - faceY - 22, '#2a1c12'));
          if (b.door) g.push(rect(x0 + 6, faceY + 2, x1 - x0 - 12, y1 - faceY - 2, b.face), rect(x0 + 6, faceY + 2, 3, y1 - faceY - 2, line), rect(x1 - 9, faceY + 2, 3, y1 - faceY - 2, line), rect(x0 + Math.round((x1 - x0) / 2), faceY + 4, 1, y1 - faceY - 6, line));
          // outlines on the sides where the neighbour is not the same kind of box
          const same = (n: string) => BOX[n] === b || (b.mask || b.door) && (BOX[n]?.mask || BOX[n]?.door);
          if (!same(at(x - 1, y))) g.push(rect(x0, topY, 2, y1 - topY, line));
          if (!same(at(x + 1, y))) g.push(rect(x1 - 2, topY, 2, y1 - topY, line));
          if (BOX[at(x, y - 1)] !== b && !(b.building && BOX[at(x, y - 1)]?.building)) g.push(rect(x0, topY, x1 - x0, 2, line));
          if (at(x, y) === 'b') g.push(rect(x0 + 4, topY + 4, x1 - x0 - 8, Math.round(px * 0.18), '#d8d0c4')); // pillow
        }
      }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" shape-rendering="crispEdges">${mask ? rect(0, 0, W, H, '#000') : ''}${g.join('')}</svg>`;
  }

  const png = await sharp(Buffer.from(draw(false))).png().toBuffer();
  const mask = await sharp(Buffer.from(draw(true))).extractChannel(0).png().toBuffer();
  const walls: string[] = [], low: string[] = [], doors: string[] = [], objects: BlockoutObject[] = [];
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      const c = at(x, y), b = BOX[c];
      if (b?.mask || b?.structure) walls.push(`${x},${y}`);
      if (b?.structure) low.push(`${x},${y}`); // a fountain, a counter: blocks movement, half cover, not sight
      if (b?.door) doors.push(`${x},${y}`);
      if (!b || b.mask || b.structure) continue;
      // the object's own box as drawn (top and face): its picture is cut there (sprite-sheet.mjs)
      const solid = (n: string) => BOX[n]?.mask || BOX[n]?.door, i = (b.insetX ?? b.inset ?? 0) * px, iy = (b.insetY ?? b.inset ?? 0) * px, thin = b.door ? ((1 - wallW) / 2) * px : 0;
      const x0 = Math.round(x * px + i + (solid(at(x - 1, y)) ? 0 : thin)), x1 = Math.round((x + 1) * px - i - (solid(at(x + 1, y)) ? 0 : thin));
      const y1 = Math.round((y + 1) * px - iy), topY = Math.round(y * px + iy + (thin && !solid(at(x, y - 1)) ? 2 * thin : 0)) - Math.round(b.h * px);
      objects.push({ kind: KIND[c], ...(b.turned ? { facing: 'right' as const } : {}), x, y, box: [x0, topY, x1 - x0, y1 - topY] });
    }
  return { png, mask, data: { px, cols, rows, walls, low, doors, objects } };
}
