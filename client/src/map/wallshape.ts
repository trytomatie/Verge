// The DM's wall line and box tools (a Brush with `shape`, ToolsBar's Line / Box switches over the Wall,
// Furniture and Erase brushes). Line: press, drag, release = one straight segment; or click corner by corner
// for a polyline, ended by clicking the last corner again (a double-click), Enter, or Esc / right-click to
// drop it. Box: drag from corner to corner (or click both corners); filled (solid collision); Alt gives only the outline (a room's walls). Shift snaps
// a line to 0 / 45 / 90 degrees and a box to a square. The cells come from shared/wallshapes.ts (the same
// rasteriser as the AI's set_walls lines) and go to onBrush in one call: one action, one undo step.
import type { Brush } from './api.ts';
import { snap45, snapSquare, wallLineCells, wallRectCells, type Pt } from '../../../shared/wallshapes.ts';
import { t } from '../../../shared/i18n/index.ts';

type Grid = { cols: number; rows: number; feet: number };
type Opts = { brush: () => Brush | null | undefined; grid: () => Grid; commit: (cells: string[]) => void };

const same = (a: Pt, b: Pt) => a[0] === b[0] && a[1] === b[1];

/** Cells "x,y" as row runs [x, y, width]: a thick line's preview in a few rectangles instead of thousands. */
export function cellRuns(cells: string[]): [number, number, number][] {
  const xy = cells.map(k => k.split(',').map(Number)).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const out: [number, number, number][] = [];
  for (const [x, y] of xy) {
    const r = out[out.length - 1];
    if (r && r[1] === y && r[0] + r[2] === x) r[2]++;
    else out.push([x, y, 1]);
  }
  return out;
}

export class WallShape {
  private pts: Pt[] = []; // the corners placed so far
  private pressed = false;
  private fresh = false; // this press started the shape (a drag from it is one segment / the whole box)
  private hover: Pt | null = null;
  private shift = false;
  private alt = false;
  private memo = { sig: '', cells: [] as string[] };
  private o: Opts;
  constructor(o: Opts) {
    this.o = o;
  }

  /** The armed shape brush, if any (a line or box over Wall, Furniture or Erase). */
  private brush() {
    const b = this.o.brush();
    return b?.shape && (b.mode === 'wall' || b.mode === 'low' || b.mode === 'rough' || b.mode === 'erase' || b.mode === 'area') ? b : undefined;
  }
  /** Thickness in cells: the brush size on fine (1 ft) scenes, one square otherwise (an area's box: its cells). */
  private thick(b: Brush) {
    return this.o.grid().feet === 1 && b.mode !== 'area' ? Math.max(1, b.size) : 1;
  }
  /** The corner the pointer gives, snapped with Shift. */
  private target(b: Brush, sq: Pt): Pt {
    const last = this.pts[this.pts.length - 1];
    if (!this.shift || !last) return sq;
    return b.shape === 'rect' ? snapSquare(last, sq) : snap45(last, sq);
  }
  private mods(e: { shiftKey: boolean; altKey: boolean }) {
    this.shift = e.shiftKey;
    this.alt = e.altKey;
  }

  /** Drops a shape in progress; true when there was one. */
  cancel() {
    const had = this.pts.length > 0;
    this.pts = [];
    this.pressed = false;
    return had;
  }

  /** Left press on square `sq`: true when the tool took it. */
  down(sq: Pt, e: PointerEvent): boolean {
    const b = this.brush();
    if (!b) return this.cancel(), false;
    this.mods(e);
    this.fresh = !this.pts.length;
    if (this.fresh) this.pts = [sq];
    this.pressed = true;
    this.hover = sq;
    return true;
  }

  move(sq: Pt, e: PointerEvent) {
    this.mods(e);
    this.hover = sq;
  }

  /** Left release: a drag ends the segment or box, a click adds a corner (the last corner again ends it). */
  up(sq: Pt, e: PointerEvent): boolean {
    if (!this.pressed) return false;
    this.pressed = false;
    const b = this.brush();
    if (!b || !this.pts.length) return this.cancel(), true;
    this.mods(e);
    const p = this.target(b, sq), last = this.pts[this.pts.length - 1];
    if (same(p, last)) {
      if (!this.fresh) this.finish(); // a click on the last corner (a double-click): done
      return true; // the first click: the shape starts here
    }
    this.pts.push(p);
    if (this.fresh || b.shape === 'rect') this.finish();
    return true;
  }

  /** Keys while a shape is under way: Enter ends it, Esc drops it; Shift / Alt redraw the preview. True = handled. */
  key(e: KeyboardEvent, down: boolean): boolean {
    if (e.key === 'Shift' || e.key === 'Alt') {
      this.mods(e);
      if (e.key === 'Alt' && this.brush()) e.preventDefault(); // no browser menu while drawing a box
      return false;
    }
    if (!down || !this.pts.length || !this.brush()) return false;
    if (e.key === 'Escape') return this.cancel();
    if (e.key === 'Enter') return this.finish(), true;
    return false;
  }

  private finish() {
    const b = this.brush(), cells = b ? this.cellsOf(b, this.pts) : [];
    this.cancel();
    if (cells.length) this.o.commit(cells);
  }

  private cellsOf(b: Brush, pts: Pt[]): string[] {
    const g = this.o.grid(), n = this.thick(b);
    const sig = JSON.stringify([b.shape, n, this.alt, g.cols, g.rows, pts]);
    if (sig === this.memo.sig) return this.memo.cells;
    const cells = b.shape === 'rect' ? wallRectCells(pts[0], pts[1] || pts[0], n, !this.alt, g.cols, g.rows) : wallLineCells(pts, n, g.cols, g.rows);
    this.memo = { sig, cells };
    return cells;
  }

  /** The points of the shape as it stands, with the pointer as the next corner. */
  private live(b: Brush): Pt[] {
    if (!this.pts.length) return [];
    const p = this.hover && this.target(b, this.hover);
    return p && !same(p, this.pts[this.pts.length - 1]) ? [...this.pts, p] : this.pts;
  }

  /** The cells the shape would fill now (the preview), as row runs; nothing while no shape is under way. */
  preview(): [number, number, number][] {
    const b = this.brush();
    if (!b) return this.cancel(), [];
    const pts = this.live(b);
    return pts.length ? cellRuns(this.cellsOf(b, pts)) : [];
  }

  /** The pointer label: the segment's length, or the box's sides. */
  label(): string {
    const b = this.brush(), pts = b ? this.live(b) : [];
    if (pts.length < 2) return '';
    const ft = this.o.grid().feet, [a, c] = b!.shape === 'rect' ? [pts[0], pts[1]] : pts.slice(-2);
    const w = (Math.abs(c[0] - a[0]) + 1) * ft, h = (Math.abs(c[1] - a[1]) + 1) * ft;
    return b!.shape === 'rect' ? t('map.boxFt', { w, h }) : t('map.ft', { ft: Math.max(w, h) });
  }
}
