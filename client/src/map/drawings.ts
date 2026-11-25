// The drawings layer of the map: saved drawings (pen, shapes, 5e templates, text) under the tokens as pixel
// art (pixeldraw.ts), the stroke being drawn, and the measure tool (drag with the Measure tool or
// while holding M; shift on release shows it to everyone for a moment). MapStage hands it pointer and key
// input first while a drawing tool is active; geometry and rules come from shared/drawings.ts.
import { Container, Text } from 'pixi.js';
import { outlineBounds, PixelLayer, type Raster, texelsPer } from './pixeldraw.ts';
import { t } from '../../../shared/i18n/index.ts';
import { dragFeet, hitDrawing, LIMITS, measureFeet, outlineOf, thinPoints } from '../../../shared/drawings.ts';
import type { GameEvent } from '../../../shared/protocol.ts';
import type { Drawing, Scene } from '../../../shared/types.ts';
import type { DrawTool, MapViewProps } from './api.ts';
import type { Grid } from './tokens.ts';

const FONT = '"Trebuchet MS", system-ui, sans-serif';
const SHARED_MS = 3500; // a shared measure stays this long (fading out at the end)
const MEASURE_COLOR = '#fde047';
const PIXEL_FONT = "'DotGothic16', monospace"; // the UI's pixel font (index.html loads it)
const TEXT_PX = 12; // label height in sprite pixels
type P = { x: number; y: number };

export interface DrawHost {
  grid(): Grid;
  zoom(): number;
  toWorld(sx: number, sy: number): P;
  toScreen(x: number, y: number): P;
  props(): MapViewProps;
  canvas(): HTMLCanvasElement;
}

type Stroke = { tool: DrawTool['tool']; pts: number[]; erased?: Set<string> };
type Shared = { a: [number, number]; b: [number, number]; ft: number; who: string; t0: number; label: Text };


export class DrawLayer {
  world = new Container(); // under the tokens
  screen = new Container(); // labels
  private g = new PixelLayer(); // saved drawings, redrawn only when they change
  private live = new PixelLayer(); // the stroke in progress, measures, the eraser ring (just their box)
  private textW = new Map<string, number>(); // text label widths in squares (the eraser's hit box)
  private lastScene: Scene | undefined;
  private sig = '';
  private cur: Stroke | null = null;
  private mHeld = false;
  private shared: Shared[] = [];
  private label: Text;
  private ptr: P | null = null; // pointer in squares
  private shift = false;
  private host: DrawHost;

  constructor(host: DrawHost) {
    this.host = host;
    this.world.addChild(this.g.sprite, this.live.sprite);
    // labels need the pixel font: draw again once it has loaded
    if (!document.fonts.check(`16px ${PIXEL_FONT}`)) void document.fonts.load(`16px ${PIXEL_FONT}`).then(() => ((this.sig = ''), this.sync(this.lastScene)));
    this.label = new Text({ text: '', style: { fontFamily: FONT, fontWeight: '800', fontSize: 14, fill: 0xfff3b0, stroke: { color: 0x000000, width: 4, join: 'round' } } });
    this.label.visible = false;
    this.screen.addChild(this.label);
  }

  private get tool(): DrawTool | null {
    const d = this.host.props().draw;
    if (this.mHeld) return { tool: 'measure', color: '', width: 1, layer: 'players' };
    return d || null;
  }
  /** Is a drawing tool (or held M) taking the left mouse button? */
  get active() { return !!this.tool; }
  private sq(sx: number, sy: number) {
    const g = this.host.grid(), w = this.host.toWorld(sx, sy);
    return { x: (w.x - g.offsetX) / g.size, y: (w.y - g.offsetY) / g.size };
  }
  private wx = (x: number) => this.host.grid().offsetX + x * this.host.grid().size;
  private wy = (y: number) => this.host.grid().offsetY + y * this.host.grid().size;

  /* ------------------------------------------------------------- saved drawings */

  /** State changed: redraw when the drawings (or the grid) did. */
  sync(sc: Scene | undefined) {
    this.lastScene = sc;
    const list = sc?.drawings || [];
    const sig = JSON.stringify([sc?.id, sc?.grid, list]);
    if (sig === this.sig) return;
    this.sig = sig;
    const g = this.host.grid(), d = texelsPer(g);
    this.textW.clear();
    // the whole grid (drawings may reach a square past its edge)
    const box = list.length ? { x: -d, y: -d, w: (g.cols + 2) * d, h: (g.rows + 2) * d } : null;
    this.g.draw(g, d, box, r => {
      for (const x of list) {
        if (x.kind !== 'text') this.paint(r, x, x.layer === 'dm' ? 0.6 : 1);
        else {
          r.color(x.color, x.layer === 'dm' ? 0.7 : 1);
          const w = r.text(x.text || '', x.pts[0] * d, x.pts[1] * d, x.color, Math.max(8, Math.round((TEXT_PX * d) / 40)), PIXEL_FONT);
          this.textW.set(x.id, w / d);
        }
      }
    });
  }

  /** One drawing on the pixel grid: widths are whole sprite pixels, template areas a dither. */
  private paint(r: Raster, x: Pick<Drawing, 'kind' | 'pts' | 'shape' | 'sizeFt' | 'color' | 'width'>, alpha = 1) {
    const g = this.host.grid();
    r.color(x.color, alpha);
    r.outline(outlineOf(x, g.feet || 5), Math.max(1, Math.round((x.width * r.d) / 40)), x.kind === 'template');
  }

  /* --------------------------------------------------------------------- input */

  /** Left button down; true = taken (the stage does nothing else with it). */
  down(sx: number, sy: number, e: PointerEvent): boolean {
    const tool = this.tool;
    if (!tool) return false;
    const p = this.sq(sx, sy);
    this.shift = e.shiftKey;
    if (tool.tool === 'text') {
      const text = (tool.text || '').trim();
      if (text) this.send({ kind: 'text', pts: [p.x, p.y], text });
      return true;
    }
    // templates start on a grid corner (the 5e grid rule); everything else where pressed
    const start = tool.tool === 'template' ? [Math.round(p.x), Math.round(p.y)] : [p.x, p.y];
    this.cur = { tool: tool.tool, pts: [...start, p.x, p.y], erased: tool.tool === 'erase' ? new Set() : undefined };
    if (tool.tool === 'pen') this.cur.pts = [p.x, p.y];
    if (tool.tool === 'erase') this.eraseAt(sx, sy);
    this.drawLive();
    return true;
  }

  move(sx: number, sy: number, e: PointerEvent): boolean {
    this.ptr = this.sq(sx, sy);
    this.shift = e.shiftKey;
    const c = this.cur;
    if (!c) {
      if (this.active) this.drawLive();
      return false;
    }
    const p = this.ptr;
    if (c.tool === 'pen') {
      const n = c.pts.length;
      if (Math.hypot(p.x - c.pts[n - 2], p.y - c.pts[n - 1]) > 0.04) c.pts.push(p.x, p.y);
    } else if (c.tool === 'erase') this.eraseAt(sx, sy);
    else (c.pts[2] = p.x), (c.pts[3] = p.y);
    this.drawLive();
    return true;
  }

  up(_sx: number, _sy: number, e: PointerEvent): boolean {
    const c = this.cur, tool = this.tool;
    this.cur = null;
    if (!c) return false;
    const [x0, y0, x1, y1] = c.pts, moved = Math.hypot(x1 - x0, y1 - y0) > 0.05;
    if (c.tool === 'pen') {
      let pts = thinPoints(c.pts);
      while (pts.length > LIMITS.penPoints * 2) pts = pts.filter((_, i) => i % 4 < 2 || i >= pts.length - 2); // every other point
      this.send({ kind: 'pen', pts });
    } else if ((c.tool === 'line' || c.tool === 'rect' || c.tool === 'circle') && moved) this.send({ kind: c.tool, pts: c.pts });
    else if (c.tool === 'template' && tool) {
      const shape = tool.shape || 'sphere', feet = this.host.grid().feet || 5;
      const sizeFt = tool.sizeFt || dragFeet(x1 - x0, y1 - y0, feet);
      this.send({ kind: 'template', pts: c.pts, shape, sizeFt });
    } else if (c.tool === 'measure' && (e.shiftKey || this.shift) && moved) {
      const [a, b] = this.measureEnds(c.pts);
      void this.host.props().send({ type: 'measure', from: a, to: b });
    }
    this.drawLive();
    return true;
  }

  /** M held = measure; Esc drops the stroke being drawn. True = handled. */
  key(e: KeyboardEvent, down: boolean): boolean {
    if (e.key === 'Shift') this.shift = down;
    if (e.key.toLowerCase() === 'm' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (this.mHeld !== down) {
        this.mHeld = down;
        if (!down && this.cur?.tool === 'measure') this.cur = null;
        this.drawLive();
      }
      return true;
    }
    if (down && e.key === 'Escape' && this.cur) {
      this.cur = null;
      this.drawLive();
      return true;
    }
    return false;
  }

  cancel() {
    this.cur = null;
    this.drawLive();
  }

  private send(d: Pick<Drawing, 'kind' | 'pts'> & Partial<Drawing>) {
    const tool = this.host.props().draw;
    if (!tool) return;
    const props = this.host.props();
    void props.send({ type: 'draw', color: tool.color, width: tool.width, layer: props.me.role === 'dm' ? tool.layer : 'players', ...d });
  }

  /** The eraser: the topmost drawing under the pointer that I may erase (mine, or any for the DM). */
  private eraseAt(sx: number, sy: number) {
    const props = this.host.props(), sc = props.state.scenes[props.state.activeScene], c = this.cur;
    if (!sc?.drawings || !c?.erased) return;
    const g = this.host.grid(), dm = props.me.role === 'dm', p = this.sq(sx, sy), px = this.host.zoom() * g.size;
    for (let i = sc.drawings.length - 1; i >= 0; i--) {
      const d = sc.drawings[i];
      if (c.erased.has(d.id) || (!dm && d.owner !== props.me.id)) continue;
      const tol = 6 / px + (d.width * g.size) / 40 / g.size / 2;
      if (hitDrawing(d, p.x, p.y, tol, g.feet || 5, this.textW.get(d.id) ?? 2)) {
        c.erased.add(d.id);
        void props.send({ type: 'eraseDrawing', id: d.id });
        return;
      }
    }
  }

  /** A measure's ends: the centres of the squares under them. */
  private measureEnds(pts: number[]): [[number, number], [number, number]] {
    const c = (v: number) => Math.floor(v) + 0.5;
    return [[c(pts[0]), c(pts[1])], [c(pts[2]), c(pts[3])]];
  }

  /* ---------------------------------------------------------------- live layer */

  /** The live layer: shared measures, then the stroke being drawn (or the eraser ring), rasterized into a
   *  canvas just big enough for them. */
  private drawLive() {
    const g = this.host.grid(), tool = this.tool, c = this.cur, d = texelsPer(g), feet = g.feet || 5;
    this.label.visible = false;
    const jobs: { box: [number, number, number, number]; pad: number; run: (r: Raster) => void }[] = [];
    const measure = (a: [number, number], b: [number, number]) =>
      jobs.push({ box: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])], pad: 6, run: r => this.paintMeasure(r, a, b) });
    for (const m of this.shared) measure(m.a, m.b);
    if (tool) {
      const props = this.host.props();
      const style = { color: tool.color || '#f1e7cf', width: tool.width || 2 }, alpha = props.me.role === 'dm' && tool.layer === 'dm' ? 0.6 : 0.9;
      const shape = (x: Pick<Drawing, 'kind' | 'pts' | 'shape' | 'sizeFt'>) =>
        jobs.push({ box: outlineBounds(outlineOf(x, feet)), pad: style.width + 2, run: r => this.paint(r, { ...x, ...style }, alpha) });
      if (c?.tool === 'measure') {
        const [a, b] = this.measureEnds(c.pts);
        measure(a, b);
        this.labelAt(t('draw.ft', { ft: measureFeet(a[0], a[1], b[0], b[1], feet) }) + (this.shift ? ` · ${t('draw.shareHint')}` : ''), b);
      } else if (c?.tool === 'pen') shape({ kind: 'pen', pts: c.pts });
      else if (c && (c.tool === 'line' || c.tool === 'rect' || c.tool === 'circle')) shape({ kind: c.tool, pts: c.pts });
      else if (c?.tool === 'template' || (tool.tool === 'template' && this.ptr && tool.sizeFt)) {
        // a fixed size shows under the pointer before the click; auto follows the drag
        const pts = c ? c.pts : [Math.round(this.ptr!.x), Math.round(this.ptr!.y), this.ptr!.x + 1, this.ptr!.y];
        const sizeFt = tool.sizeFt || dragFeet(pts[2] - pts[0], pts[3] - pts[1], feet);
        shape({ kind: 'template', pts, shape: tool.shape || 'sphere', sizeFt });
        this.labelAt(`${t(`draw.shape.${tool.shape || 'sphere'}`)} ${t('draw.ft', { ft: sizeFt })}`, [pts[2], pts[3]]);
      } else if (tool.tool === 'erase' && this.ptr) {
        const p = this.ptr, rad = Math.max(3 / d, 6 / (this.host.zoom() * g.size));
        jobs.push({ box: [p.x - rad, p.y - rad, p.x + rad, p.y + rad], pad: 2, run: r => (r.color('#ffffff', 0.85), r.outline({ circle: [p.x, p.y, rad] }, 1, false)) });
      }
    }
    if (!jobs.length) return this.live.draw(g, d, null, () => {});
    const x0 = Math.min(...jobs.map(j => j.box[0] * d - j.pad)), y0 = Math.min(...jobs.map(j => j.box[1] * d - j.pad));
    const x1 = Math.max(...jobs.map(j => j.box[2] * d + j.pad)), y1 = Math.max(...jobs.map(j => j.box[3] * d + j.pad));
    this.live.draw(g, d, { x: Math.floor(x0), y: Math.floor(y0), w: Math.ceil(x1 - x0) + 2, h: Math.ceil(y1 - y0) + 2 }, r => jobs.forEach(j => j.run(r)));
  }

  /** A measure: a 1-texel gold line with a dark 3-texel edge and square end dots. */
  private paintMeasure(r: Raster, a: [number, number], b: [number, number]) {
    const d = r.d, w = Math.max(1, Math.round((2 * d) / 40));
    r.color('#000000', 0.6);
    r.line(a[0] * d, a[1] * d, b[0] * d, b[1] * d, w + 2);
    for (const p of [a, b]) r.px(p[0] * d, p[1] * d, w * 3 + 2);
    r.color(MEASURE_COLOR);
    r.line(a[0] * d, a[1] * d, b[0] * d, b[1] * d, w);
    for (const p of [a, b]) r.px(p[0] * d, p[1] * d, w * 3);
  }

  private labelAt(text: string, at: number[]) {
    this.label.text = text;
    this.label.visible = true;
    (this.label as Text & { pos?: number[] }).pos = at;
  }

  /** A shared measure from someone (the 'measure' event). */
  showMeasure(e: Extract<GameEvent, { type: 'measure' }>, now: number) {
    const label = new Text({ text: t('draw.measureBy', { who: e.who, ft: e.ft }), style: { fontFamily: FONT, fontWeight: '800', fontSize: 13, fill: 0xfff3b0, stroke: { color: 0x000000, width: 4, join: 'round' } } });
    label.anchor.set(0, 1);
    this.screen.addChild(label);
    this.shared.push({ ...e, t0: now, label });
    this.drawLive();
  }

  /** Per frame: labels follow the camera, shared measures fade, the cursor shows the tool. */
  tick(now: number) {
    const place = (txt: Text, pos?: number[]) => {
      if (!pos) return;
      const s = this.host.toScreen(this.wx(pos[0]), this.wy(pos[1]));
      txt.position.set(Math.round(s.x), Math.round(s.y));
    };
    if (this.label.visible) {
      place(this.label, (this.label as Text & { pos?: number[] }).pos);
      this.label.position.x += 12;
    }
    if (this.shared.length) {
      const keep = this.shared.filter(m => now - m.t0 < SHARED_MS);
      for (const m of this.shared) if (!keep.includes(m)) m.label.destroy();
      const changed = keep.length !== this.shared.length;
      this.shared = keep;
      for (const m of keep) {
        place(m.label, m.b);
        m.label.position.x += 10;
        m.label.alpha = Math.min(1, (SHARED_MS - (now - m.t0)) / 600);
      }
      this.live.sprite.alpha = keep.length && !this.cur ? Math.min(1, Math.max(...keep.map(m => (SHARED_MS - (now - m.t0)) / 600))) : 1;
      if (changed) this.drawLive();
    } else this.live.sprite.alpha = 1;
    if (this.active) this.host.canvas().style.cursor = this.tool?.tool === 'erase' ? 'cell' : this.tool?.tool === 'text' ? 'text' : 'crosshair';
  }

  destroy() {
    for (const m of this.shared) m.label.destroy();
    this.g.destroy();
    this.live.destroy();
  }
}
