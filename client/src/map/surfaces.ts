// Surfaces on the ground (Scene.surfaces, optional rule Settings.surfaces; shared/surfaces.ts): drawn in code as
// pixel art, no art files. One small canvas over the surfaces' box at a fixed number of texels per cell (16 per
// 5 ft square), shown nearest-neighbour, repainted 10 times a second (stepped animation, like sprite frames).
// Each kind is a little "shader" per texel from hashed value noise, cut to a few palette colours: rippling water,
// cracked ice with glints, grease and oil with a moving sheen, bubbling acid, flickering fire with rising embers,
// dithered drifting steam. Edges are ragged pixel outlines where the kind changes. Fire's bright texels feed the
// map's bloom (post.ts). Drawn under the fog and the darkness overlay, so players see only what they can see.
import { CanvasSource, Sprite, Texture } from 'pixi.js';
import type { Scene } from '../../../shared/types.ts';
import type { Surface, SurfaceKind } from '../../../shared/surfaces.ts';

type RGBA = [number, number, number, number];
const FPS = 10;
// texels per 5 ft: one texel = 2x2 sprite pixels (sprites have 40 per 5 ft, stage.ts spx), so the ground sits on the
// same integer pixel grid as the tokens at every zoom step
const TEXELS = 20;

/** Integer hash to [0, 1). */
function hash(x: number, y: number, s = 0) {
  let n = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 982451653)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
/** Value noise, smooth between lattice points. */
function noise(x: number, y: number, s = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + 0.5) / 16);
const bayer = (x: number, y: number) => BAYER[(y & 3) * 4 + (x & 3)];
const SHEEN: RGBA[] = [[150, 80, 190, 220], [70, 140, 200, 220], [80, 190, 110, 220], [200, 170, 70, 220]];

/** One texel of a kind: x, y in texels (absolute, so the pattern doesn't swim when the box moves), `q` = texels
 *  per 16 (scale of the patterns), t = seconds (stepped), rim = on the ragged edge. null = transparent. */
function texel(kind: SurfaceKind, x: number, y: number, q: number, t: number, rim: boolean): RGBA | null {
  const X = x / q, Y = y / q; // in 16ths of a 5 ft square
  switch (kind) {
    case 'water': {
      if (rim) return [130, 190, 235, 195];
      // wavy contour lines drifting over the pool (classic pixel water), on a slightly mottled base
      const n = noise(X / 10 + t * 0.1, Y / 10 - t * 0.04, 5) * 2 + noise(X / 6 - t * 0.2, Y / 6 + t * 0.15, 6) * 0.25;
      const band = (((n * 2.4 + t * 0.4) % 1) + 1) % 1;
      if (band < 0.05) return [185, 225, 250, 215];
      if (band < 0.11) return [90, 150, 210, 180];
      return n > 1.5 ? [44, 98, 165, 160] : [30, 78, 145, 150];
    }
    case 'ice': {
      if (rim) return [225, 245, 255, 215];
      if (hash(x, y, Math.floor(t * 4)) > 0.996) return [255, 255, 255, 255]; // a glint
      const n = noise(X / 6, Y / 6, 7);
      if (Math.abs(n - 0.5) < 0.03) return [230, 246, 255, 215]; // cracks
      return n > 0.64 ? [168, 214, 240, 160] : [120, 180, 225, 140];
    }
    case 'grease':
    case 'oil': {
      if (rim) return kind === 'oil' ? [10, 8, 6, 225] : [40, 30, 12, 220];
      const n = noise(X / 7 + t * 0.15, Y / 7 - t * 0.05, kind === 'oil' ? 3 : 4);
      if (Math.abs(n - 0.5) < 0.04) return kind === 'oil' ? SHEEN[(Math.floor(n * 40 + t * 2) % 4 + 4) % 4] : [170, 140, 70, 215];
      if (kind === 'oil') return n > 0.6 ? [32, 26, 22, 205] : [18, 14, 12, 200];
      return n > 0.6 ? [88, 70, 32, 195] : [64, 50, 22, 190];
    }
    case 'acid': {
      if (rim) return [160, 235, 80, 210];
      const n = noise(X / 5 - t * 0.2, Y / 5 + t * 0.1, 9);
      return n > 0.62 ? [110, 196, 48, 175] : n > 0.4 ? [72, 150, 32, 165] : [52, 118, 26, 160];
    }
    case 'fire': {
      // two layers of noise scrolling upward, cut into a heat palette
      const f = noise(X / 4, Y / 4 + t * 3.2, 11) * 0.62 + noise(X / 2, Y / 2 + t * 5.5, 12) * 0.38 + (rim ? -0.18 : 0);
      if (f > 0.76) return [255, 248, 200, 255];
      if (f > 0.62) return [255, 196, 60, 245];
      if (f > 0.47) return [238, 104, 22, 225];
      if (f > 0.33) return [160, 38, 12, 205];
      return rim ? null : [64, 16, 8, 170];
    }
    case 'steam': {
      const d = noise(X / 7 + t * 0.35, Y / 7 - t * 0.6, 13) * 0.75 + (rim ? 0 : 0.2);
      if (bayer(x, y) >= d) return null; // ordered dither instead of soft alpha
      return d > 0.7 ? [250, 252, 255, 210] : [214, 222, 232, 170];
    }
  }
}

export class SurfaceLayer {
  readonly root = new Sprite();
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  private source: CanvasSource | null = null;
  private img: ImageData | null = null;
  private sig = '';
  private cells: { x: number; y: number; k: SurfaceKind }[] = [];
  private map = new Map<string, SurfaceKind>();
  private box = { x: 0, y: 0, w: 0, h: 0 }; // in cells, one spare row above for embers and steam
  private grid: Scene['grid'] | null = null;
  private d = TEXELS; // texels per cell
  private frame = -1;

  /** Takes the scene's surfaces (on = the table rule is on); repaints when the frame step comes round. */
  update(sc: Scene, on: boolean) {
    const list = on ? sc.surfaces : undefined;
    const sig = JSON.stringify([sc.grid, list && Object.entries(list).map(([k, s]) => k + (s as Surface).k)]);
    if (sig === this.sig) return;
    this.sig = sig;
    this.grid = sc.grid;
    this.d = TEXELS * (sc.grid.feet || 5) / 5; // fine scenes: 4 per 1 ft cell
    this.map.clear();
    this.cells = [];
    for (const [k, s] of Object.entries(list || {})) {
      const i = k.indexOf(','), x = +k.slice(0, i), y = +k.slice(i + 1);
      this.cells.push({ x, y, k: s.k });
      this.map.set(k, s.k);
    }
    if (!this.cells.length) {
      this.root.visible = false;
      return;
    }
    const xs = this.cells.map(c => c.x), ys = this.cells.map(c => c.y);
    const x0 = Math.min(...xs), y0 = Math.min(...ys) - 1;
    this.box = { x: x0, y: y0, w: Math.max(...xs) - x0 + 1, h: Math.max(...ys) - y0 + 1 };
    this.frame = -1; // repaint now
    this.tick(performance.now());
  }

  /** Every frame: repaint at FPS steps. */
  tick(now: number) {
    if (!this.cells.length || !this.grid) return;
    const step = Math.floor((now / 1000) * FPS);
    if (step === this.frame) return;
    this.frame = step;
    this.paint(step / FPS);
  }

  private paint(t: number) {
    const d = this.d, q = d / 16, b = this.box, W = b.w * d, H = b.h * d;
    if (!this.source || W > this.canvas.width || H > this.canvas.height) {
      this.canvas.width = Math.max(W, this.canvas.width);
      this.canvas.height = Math.max(H, this.canvas.height);
      this.source?.destroy();
      this.source = new CanvasSource({ resource: this.canvas, scaleMode: 'nearest' });
      this.root.texture = new Texture({ source: this.source });
      this.ctx = this.canvas.getContext('2d')!;
    }
    if (!this.img || this.img.width !== this.canvas.width || this.img.height !== this.canvas.height) this.img = this.ctx.createImageData(this.canvas.width, this.canvas.height);
    const img = this.img, px = img.data, IW = img.width;
    px.fill(0);
    const put = (lx: number, ly: number, c: RGBA) => {
      if (lx < 0 || ly < 0 || lx >= W || ly >= H) return;
      const o = (ly * IW + lx) * 4;
      px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = c[3];
    };
    const ragOf = (gx: number, gy: number) => (1 + noise(gx / (4 * q), gy / (4 * q), 21) * 3.2) * q; // edge depth in texels
    for (const c of this.cells) {
      const same = (dx: number, dy: number) => this.map.get(`${c.x + dx},${c.y + dy}`) === c.k;
      const open = { l: !same(-1, 0), r: !same(1, 0), u: !same(0, -1), dn: !same(0, 1) };
      const ox = (c.x - b.x) * d, oy = (c.y - b.y) * d;
      // outer corners (two open sides meeting) are rounded, so a patch reads as a puddle, not a block of squares
      const rr = d * 0.45, round = (i: number, j: number, a: boolean, bb: boolean, cx: number, cy: number) =>
        a && bb && Math.abs(i - cx) < rr && Math.abs(j - cy) < rr ? rr - Math.hypot(rr - Math.abs(i - cx), rr - Math.abs(j - cy)) : 99;
      for (let j = 0; j < d; j++) {
        for (let i = 0; i < d; i++) {
          const gx = c.x * d + i, gy = c.y * d + j;
          // distance to a side where this kind stops (texels); ragged by noise
          const e = Math.min(open.l ? i : 99, open.r ? d - 1 - i : 99, open.u ? j : 99, open.dn ? d - 1 - j : 99,
            round(i, j, open.l, open.u, 0, 0), round(i, j, open.r, open.u, d - 1, 0), round(i, j, open.l, open.dn, 0, d - 1), round(i, j, open.r, open.dn, d - 1, d - 1));
          const rag = e < 99 ? ragOf(gx, gy) : -1;
          if (e < rag - 1) continue;
          const col = texel(c.k, gx, gy, q, t, e < rag);
          if (col) put(ox + i, oy + j, col);
        }
      }
      // particles: embers rise from fire, wisps from steam, bubbles pop in acid
      if (c.k === 'fire' || c.k === 'steam') {
        for (let n = 0; n < (c.k === 'fire' ? 2 : 1); n++) {
          const h = hash(c.x, c.y, 40 + n), speed = c.k === 'fire' ? 0.9 + h * 0.6 : 0.35 + h * 0.2;
          const ph = (t * speed + h * 7) % 1;
          const lx = ox + Math.floor(hash(c.x, c.y, 50 + n) * d + Math.sin((t + h) * 4) * q * 1.5);
          const ly = oy + Math.floor(d * 0.8 - ph * d * 1.7);
          if (c.k === 'fire') put(lx, ly, ph < 0.5 ? [255, 236, 140, 255] : ph < 0.8 ? [255, 150, 40, 235] : [190, 60, 20, 200]);
          else if (bayer(lx, ly) < 1 - ph) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) put(lx + dx, ly + dy, [236, 240, 246, 150]);
        }
      } else if (c.k === 'acid') {
        const h = hash(c.x, c.y, 60), ph = (t * 0.8 + h * 5) % 1, r = Math.round(ph * 2.5 * q);
        const cx = ox + Math.floor((0.25 + hash(c.x, c.y, 61) * 0.5) * d), cy = oy + Math.floor((0.25 + hash(c.x, c.y, 62) * 0.5) * d);
        if (ph < 0.85) for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r]]) put(cx + dx, cy + dy, [205, 255, 130, 230]);
      }
    }
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.putImageData(img, 0, 0);
    this.source.update();
    const g = this.grid!, k = g.size / d;
    this.root.scale.set(k);
    this.root.position.set(g.offsetX + b.x * g.size, g.offsetY + b.y * g.size);
    this.root.visible = true;
  }

  destroy() {
    this.source?.destroy();
    this.root.destroy();
  }
}
