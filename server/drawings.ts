// Drawing on the map (pen, shapes, 5e templates, text labels) and the shared measure. Players draw on the
// players' layer (unless the DM turned it off) and erase only their own; the DM's layer never reaches
// players (view.ts). The item cap per scene keeps a spamming client in check.
import { KINDS, LIMITS, measureFeet, PALETTE, TEMPLATES, WIDTHS } from '../shared/drawings.ts';
import type { Drawing, Scene } from '../shared/types.ts';
import { isDmSide, newId, refuse, scene, type Ctx, type Handler } from './table.ts';

const ownerOf = (ctx: Ctx) => (ctx.actor.role === 'player' ? ctx.actor.id : 'dm');
const r2 = (v: number) => Math.round(v * 100) / 100;
const POINTS: Record<string, [number, number]> = { pen: [1, LIMITS.penPoints], line: [2, 2], rect: [2, 2], circle: [2, 2], template: [2, 2], text: [1, 1] };

/** Checked points: finite, on (or just around) the grid, the count the kind needs; null when off. */
function points(sc: Scene, kind: string, pts: unknown): number[] | null {
  const [lo, hi] = POINTS[kind];
  if (!Array.isArray(pts) || pts.length % 2 || pts.length < lo * 2 || pts.length > hi * 2) return null;
  const out: number[] = [];
  for (let i = 0; i < pts.length; i++) {
    const v = Number(pts[i]), max = i % 2 ? sc.grid.rows : sc.grid.cols;
    if (!Number.isFinite(v) || v < -1 || v > max + 1) return null;
    out.push(r2(v));
  }
  return out;
}

export const drawingHandlers: Record<string, Handler> = {
  /** A new drawing on the active scene: {kind, pts, color, width, layer?, text?, shape?, sizeFt?}. */
  draw(ctx, a: Partial<Drawing>) {
    const s = ctx.state, sc = scene(s);
    if (!sc) return refuse('err.noScene');
    const dm = isDmSide(ctx.actor);
    if (!dm && s.settings.noPlayerDraw) return refuse('err.drawOff');
    const layer = a.layer === 'dm' ? 'dm' : 'players';
    if (layer === 'dm' && !dm) return refuse('err.notAllowed');
    const kind = String(a.kind) as Drawing['kind'];
    if (!(KINDS as readonly string[]).includes(kind)) return refuse('err.badDrawing');
    const pts = points(sc, kind, a.pts);
    if (!pts) return refuse('err.badDrawing');
    const color = String(a.color || PALETTE[0]).toLowerCase();
    if (!(PALETTE as readonly string[]).includes(color)) return refuse('err.badDrawing');
    const width = Number(a.width ?? 2);
    if (!(WIDTHS as readonly number[]).includes(width)) return refuse('err.badDrawing');
    const d: Drawing = { id: newId('d'), owner: ownerOf(ctx), layer, kind, pts, color, width };
    if (kind === 'text') {
      const text = String(a.text ?? '').trim().slice(0, LIMITS.text);
      if (!text) return refuse('err.badDrawing');
      d.text = text;
    }
    if (kind === 'template') {
      const sizeFt = Math.round(Number(a.sizeFt));
      if (!(TEMPLATES as readonly string[]).includes(String(a.shape)) || !(sizeFt >= LIMITS.sizeFt[0] && sizeFt <= LIMITS.sizeFt[1])) return refuse('err.badDrawing');
      d.shape = a.shape;
      d.sizeFt = sizeFt;
    }
    if ((sc.drawings?.length || 0) >= LIMITS.perScene) return refuse('err.drawFull', { n: LIMITS.perScene });
    (sc.drawings ??= []).push(d);
    return { data: { id: d.id } };
  },

  /** Removes one drawing (the eraser): players only their own. */
  eraseDrawing(ctx, a: { id: string }) {
    const sc = scene(ctx.state);
    const d = sc?.drawings?.find(x => x.id === a.id);
    // a player can't erase (or learn about) the DM's layer
    if (!d || (!isDmSide(ctx.actor) && d.layer === 'dm')) return refuse('err.noDrawing');
    if (!isDmSide(ctx.actor) && d.owner !== ownerOf(ctx)) return refuse('err.notYourDrawing');
    sc.drawings = sc.drawings!.filter(x => x !== d);
    if (!sc.drawings.length) delete sc.drawings;
  },

  /** Clears drawings on the active scene: scope 'mine' (anyone) or 'all' (the DM; `layer` limits it). */
  clearDrawings(ctx, a: { scope?: string; layer?: string }) {
    const sc = scene(ctx.state);
    if (!sc) return refuse('err.noScene');
    const me = ownerOf(ctx);
    if (a.scope === 'all' && !isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const gone = (d: Drawing) => (a.scope === 'all' ? !a.layer || d.layer === a.layer : d.owner === me);
    const n = sc.drawings?.length || 0;
    sc.drawings = (sc.drawings || []).filter(d => !gone(d));
    if (!sc.drawings.length) delete sc.drawings;
    return { data: { removed: n - (sc.drawings?.length || 0) } };
  },

  /** A measure shown to everyone for a moment (shift + measure): from/to in squares. */
  measure(ctx, a: { from: unknown; to: unknown }) {
    const s = ctx.state, sc = scene(s);
    if (!sc) return refuse('err.noScene');
    const pt = (v: unknown) => (Array.isArray(v) && v.length === 2 && v.every(n => Number.isFinite(Number(n)) && Math.abs(Number(n)) < 1e4) ? ([r2(Number(v[0])), r2(Number(v[1]))] as [number, number]) : null);
    const from = pt(a.from), to = pt(a.to);
    if (!from || !to) return refuse('err.badDrawing');
    const who = ctx.actor.role === 'player' ? s.players[ctx.actor.id]?.name || 'Player' : 'DM';
    ctx.emit({ type: 'measure', a: from, b: to, ft: measureFeet(from[0], from[1], to[0], to[1], sc.grid.feet || 5), who });
  },
};

/** The active scene's drawings a player may see: the players' layer only. */
export const playerDrawings = (sc: Scene) => (sc.drawings ? sc.drawings.filter(d => d.layer === 'players') : undefined);

