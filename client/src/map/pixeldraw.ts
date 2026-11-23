// Pixel-art rasterizing for the drawings layer: strokes are stamped squares along Bresenham lines on the
// map's art pixel grid (one texel per sprite pixel: a square is 40), circles and cones come out as stepped
// outlines, fills are an ordered dither instead of soft alpha, text is the pixel font with a 1-texel
// outline and no antialiasing. A PixelLayer is a canvas shown as one nearest-neighbour sprite; it is only
// redrawn when what it shows changes.
import { CanvasSource, Sprite, Texture } from 'pixi.js';
import type { Outline } from '../../../shared/drawings.ts';
import type { Grid } from './tokens.ts';

/** Texels per square: 40 (one per sprite pixel), fewer on huge grids so the canvas stays under `max`. */
export const texelsPer = (g: Grid, max = 4096) => Math.max(4, Math.min(40, Math.floor(max / Math.max(g.cols + 2, g.rows + 2))));
export type Box = { x: number; y: number; w: number; h: number }; // texels

/** Draws into a 2D context in absolute texels (the grid's top left = 0,0), shifted by the canvas origin. */
export class Raster {
  ctx: CanvasRenderingContext2D;
  ox: number;
  oy: number;
  d: number;
  constructor(ctx: CanvasRenderingContext2D, ox: number, oy: number, d: number) {
    this.ctx = ctx;
    this.ox = ox;
    this.oy = oy;
    this.d = d;
  }
  color(c: string, alpha = 1) {
    this.ctx.fillStyle = c;
    this.ctx.globalAlpha = alpha;
  }
  /** A w x w texel stamp centred on (x, y). */
  px(x: number, y: number, w = 1) {
    const h = w >> 1;
    this.ctx.fillRect(Math.round(x) - h - this.ox, Math.round(y) - h - this.oy, w, w);
  }
  /** Bresenham from (x0,y0) to (x1,y1) in texels, stamping w x w squares. */
  line(x0: number, y0: number, x1: number, y1: number, w = 1) {
    x0 = Math.round(x0), y0 = Math.round(y0), x1 = Math.round(x1), y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (let n = 0; n < 100000; n++) {
      this.px(x0, y0, w);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) (err += dy), (x0 += sx);
      if (e2 <= dx) (err += dx), (y0 += sy);
    }
  }
  /** A polyline through points given in squares. */
  path(p: number[], w: number, closed = false) {
    const d = this.d;
    if (p.length === 2) return this.px(p[0] * d, p[1] * d, w);
    for (let i = 0; i + 3 < p.length; i += 2) this.line(p[i] * d, p[i + 1] * d, p[i + 2] * d, p[i + 3] * d, w);
    if (closed && p.length > 4) this.line(p[p.length - 2] * d, p[p.length - 1] * d, p[0] * d, p[1] * d, w);
  }
  /** Points around an ellipse (squares), enough that neighbours are about a texel apart. */
  ellipsePts(cx: number, cy: number, rx: number, ry: number) {
    const n = Math.max(12, Math.ceil(2 * Math.PI * Math.max(rx, ry) * this.d));
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push(cx + Math.cos((2 * Math.PI * i) / n) * rx, cy + Math.sin((2 * Math.PI * i) / n) * ry);
    return out;
  }
  /** Ordered-dither fill (one texel in four, staggered) of the texels inside `inside` (squares), over `box` (squares). */
  dither(inside: (x: number, y: number) => boolean, x0: number, y0: number, x1: number, y1: number) {
    const d = this.d;
    for (let y = Math.floor(y0 * d); y <= Math.ceil(y1 * d); y++) {
      if (y & 1) continue;
      for (let x = Math.floor(x0 * d) + ((y >> 1) & 1); x <= Math.ceil(x1 * d); x += 2)
        if (inside((x + 0.5) / d, (y + 0.5) / d)) this.ctx.fillRect(x - this.ox, y - this.oy, 1, 1);
    }
  }
  /** One outline shape (squares): stroke w texels, optionally dither-filled. */
  outline(o: Outline, w: number, fill: boolean) {
    if ('text' in o) return;
    if ('circle' in o) {
      const [cx, cy, r] = o.circle;
      if (fill) this.dither((x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r, cx - r, cy - r, cx + r, cy + r);
      return this.path(this.ellipsePts(cx, cy, r, r), w, true);
    }
    if ('ellipse' in o) {
      const [cx, cy, rx, ry] = o.ellipse;
      return this.path(this.ellipsePts(cx, cy, Math.max(rx, 0.5 / this.d), Math.max(ry, 0.5 / this.d)), w, true);
    }
    if ('poly' in o) {
      if (fill) {
        const p = o.poly, xs = p.filter((_, i) => !(i % 2)), ys = p.filter((_, i) => i % 2);
        this.dither((x, y) => inPoly(x, y, p), Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
      }
      return this.path(o.poly, w, true);
    }
    this.path(o.path, w);
  }
  /** Text in the pixel font, `h` texels tall, left edge at x and centred on y (texels), with a black
   *  1-texel outline; the font's antialiasing is thresholded away. Returns its width in texels. */
  text(s: string, x: number, y: number, color: string, h: number, font: string) {
    const tmp = scratch(), c = tmp.getContext('2d', { willReadFrequently: true })!;
    c.font = `${h}px ${font}`;
    const w = Math.ceil(c.measureText(s).width) + 4, H = h + 6;
    tmp.width = Math.max(1, w);
    tmp.height = H;
    c.font = `${h}px ${font}`;
    c.textBaseline = 'middle';
    c.fillStyle = '#fff';
    c.fillText(s, 2, H / 2);
    const a = c.getImageData(0, 0, w, H).data, on = (i: number, j: number) => i >= 0 && j >= 0 && i < w && j < H && a[(j * w + i) * 4 + 3] >= 120;
    const left = Math.round(x) - 2, top = Math.round(y - H / 2);
    const alpha = this.ctx.globalAlpha;
    this.color('#000', alpha);
    for (let j = -1; j <= H; j++) for (let i = -1; i <= w; i++)
      if (!on(i, j) && (on(i - 1, j) || on(i + 1, j) || on(i, j - 1) || on(i, j + 1))) this.ctx.fillRect(left + i - this.ox, top + j - this.oy, 1, 1);
    this.color(color, alpha);
    for (let j = 0; j < H; j++) for (let i = 0; i < w; i++) if (on(i, j)) this.ctx.fillRect(left + i - this.ox, top + j - this.oy, 1, 1);
    return w;
  }
}

let tmpCanvas: HTMLCanvasElement | null = null;
const scratch = () => (tmpCanvas ??= document.createElement('canvas'));

const inPoly = (x: number, y: number, p: number[]) => {
  let inside = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2)
    if (p[i + 1] > y !== p[j + 1] > y && x < ((p[j] - p[i]) * (y - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) inside = !inside;
  return inside;
};

/** Bounds of an outline in squares: [x0, y0, x1, y1]. */
export function outlineBounds(o: Outline): [number, number, number, number] {
  if ('text' in o) return [o.text[0], o.text[1], o.text[0], o.text[1]];
  if ('circle' in o) return [o.circle[0] - o.circle[2], o.circle[1] - o.circle[2], o.circle[0] + o.circle[2], o.circle[1] + o.circle[2]];
  if ('ellipse' in o) return [o.ellipse[0] - o.ellipse[2], o.ellipse[1] - o.ellipse[3], o.ellipse[0] + o.ellipse[2], o.ellipse[1] + o.ellipse[3]];
  const p = 'poly' in o ? o.poly : o.path, xs = p.filter((_, i) => !(i % 2)), ys = p.filter((_, i) => i % 2);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** A canvas shown as a nearest-neighbour sprite over part of the grid. The canvas only grows (a new GPU
 *  texture then); otherwise drawing reuses it and uploads it once. */
export class PixelLayer {
  sprite = new Sprite();
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  private source: CanvasSource | null = null;
  private used = { w: 0, h: 0 };

  /** Redraws: `box` = the texels it covers (absolute), `fn` paints through a Raster. Empty box = hide. */
  draw(g: Grid, d: number, box: Box | null, fn: (r: Raster) => void) {
    if (!box || box.w <= 0 || box.h <= 0) {
      this.sprite.visible = false;
      return;
    }
    const w = Math.ceil(box.w), h = Math.ceil(box.h);
    if (!this.source || w > this.canvas.width || h > this.canvas.height) {
      this.canvas.width = Math.max(w, Math.min(4096, Math.ceil(this.canvas.width * 1.25)));
      this.canvas.height = Math.max(h, Math.min(4096, Math.ceil(this.canvas.height * 1.25)));
      this.source?.destroy();
      this.source = new CanvasSource({ resource: this.canvas, scaleMode: 'nearest' });
      this.sprite.texture = new Texture({ source: this.source });
      this.ctx = this.canvas.getContext('2d')!;
    } else this.ctx.clearRect(0, 0, Math.max(this.used.w, w), Math.max(this.used.h, h));
    this.used = { w, h };
    this.ctx.globalAlpha = 1;
    fn(new Raster(this.ctx, Math.floor(box.x), Math.floor(box.y), d));
    this.ctx.globalAlpha = 1;
    this.source.update();
    const k = g.size / d;
    this.sprite.scale.set(k);
    this.sprite.position.set(g.offsetX + Math.floor(box.x) * k, g.offsetY + Math.floor(box.y) * k);
    this.sprite.visible = true;
  }

  destroy() {
    this.source?.destroy();
    this.sprite.destroy();
  }
}
