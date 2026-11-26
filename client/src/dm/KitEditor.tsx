// The tile kit editor (DM): a campaign's tile kits (server/kits.ts, docs/map-workflow-pixellab.md) with their two masks
// painted over the tiles: collision (red: solid for walls and sight) and "covers characters" (blue: drawn above the
// tokens). Two views: the kit's sheet (scenes tab, "Tile kits"), or a piece of a kit scene's map around a clicked
// square (DM tools, "Tile collision"): there each stroke lands on the kit tile under it, so every copy of that tile
// follows. Left button paints, right button erases; Save stores the masks and the server rebuilds every scene built
// from the kit. Opened through openKitEditor(); KitEditorHost is mounted on the DM screen.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../../shared/i18n/index.ts';
import { toast } from '../ui.tsx';
import { perSquare } from '../../../shared/grid.ts';
import type { GameState, Id, Scene } from '../../../shared/types.ts';

type Layer = 'collision' | 'over';
interface KitTile { x: number; y: number; corners: number[] }
interface Kit { id: string; name: string; tile: number; w: number; h: number; tiles: KitTile[]; sheet: string; collision: string; over: string }
/** Where the editor opens on a map: the scene and the 5 ft square clicked. */
export interface KitSpot { scene: Id; sx: number; sy: number }

const COLOR: Record<Layer, [number, number, number]> = { collision: [255, 60, 60], over: [60, 200, 255] };
const UNDO_MAX = 30;
const AROUND = 2; // map view: this many squares each side of the clicked one (5 x 5)
// the last tool, brush size, tolerance and layer, kept in this browser (a convenience: works without storage too)
const PREFS = 'verge.kitEditor';
type Prefs = { layer: Layer; brush: number; tool: 'brush' | 'bucket'; tol: number };
function loadPrefs(): Prefs {
  const d: Prefs = { layer: 'collision', brush: 2, tool: 'brush', tol: 20 };
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) || '{}');
    return {
      layer: p.layer === 'over' ? 'over' : d.layer,
      brush: [1, 2, 4, 8].includes(p.brush) ? p.brush : d.brush,
      tool: p.tool === 'bucket' ? 'bucket' : d.tool,
      tol: Number.isInteger(p.tol) && p.tol >= 0 && p.tol <= 100 ? p.tol : d.tol,
    };
  } catch {
    return d;
  }
}

let opener: ((v: { at?: KitSpot } | null) => void) | null = null;
/** Opens the tile kit editor: on the kit sheets, or on a kit scene's map around a square. */
export const openKitEditor = (at?: KitSpot) => opener?.({ at });

export function KitEditorHost({ state }: { state: GameState }) {
  const [open, setOpen] = useState<{ at?: KitSpot } | null>(null);
  useEffect(() => {
    opener = setOpen;
    return () => void (opener = null);
  }, []);
  if (!open) return null;
  const sc = open.at ? state.scenes[open.at.scene] : undefined;
  return <KitEditor key={open.at ? `${open.at.scene}:${open.at.sx}:${open.at.sy}` : 'sheet'} spot={sc?.kit && open.at ? { ...open.at, sc } : undefined} onClose={() => setOpen(null)} />;
}

const loadImg = (src: string) =>
  new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = src;
  });

/** A mask as a canvas the size of the sheet (empty when the kit has none yet). */
async function maskCanvas(src: string, w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  if (src) c.getContext('2d')!.drawImage(await loadImg(src), 0, 0);
  return c;
}

/** What the canvas shows: pieces of the sheet placed in view pixels, and view pixel -> sheet pixel. */
interface View {
  w: number;
  h: number;
  blits: { sx: number; sy: number; dx: number; dy: number; w: number; h: number }[]; // sheet pixels at (sx,sy) to (dx,dy)
  frames: { x: number; y: number; n: number }[]; // tile outlines
  focus?: { x: number; y: number; n: number }; // the clicked square
  toSheet: (x: number, y: number) => [number, number] | null;
}

function sheetView(k: Kit): View {
  return {
    w: k.w,
    h: k.h,
    blits: [{ sx: 0, sy: 0, dx: 0, dy: 0, w: k.w, h: k.h }],
    frames: k.tiles.map(t => ({ x: t.x, y: t.y, n: k.tile })),
    toSheet: (x, y) => (x >= 0 && y >= 0 && x < k.w && y < k.h ? [x, y] : null),
  };
}

function mapView(k: Kit, sc: Scene, sx: number, sy: number): View {
  const F = perSquare(sc.grid), cols = Math.ceil(sc.grid.cols / F), rows = Math.ceil(sc.grid.rows / F), T = k.tile;
  const n = 2 * AROUND + 1;
  const ox = Math.max(0, Math.min(sx - AROUND, cols - n)), oy = Math.max(0, Math.min(sy - AROUND, rows - n));
  const tileAt = (i: number, j: number) => {
    const x = ox + i, y = oy + j;
    return x < cols && y < rows ? k.tiles[sc.kit!.tiles[y * cols + x]] : undefined;
  };
  const blits: View['blits'] = [], frames: View['frames'] = [];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const tl = tileAt(i, j);
      if (!tl) continue;
      blits.push({ sx: tl.x, sy: tl.y, dx: i * T, dy: j * T, w: T, h: T });
      frames.push({ x: i * T, y: j * T, n: T });
    }
  return {
    w: n * T,
    h: n * T,
    blits,
    frames,
    focus: { x: (sx - ox) * T, y: (sy - oy) * T, n: T },
    toSheet: (x, y) => {
      if (x < 0 || y < 0) return null;
      const tl = tileAt(Math.floor(x / T), Math.floor(y / T));
      return tl ? [tl.x + (x % T), tl.y + (y % T)] : null;
    },
  };
}

function KitEditor({ spot, onClose }: { spot?: KitSpot & { sc: Scene }; onClose: () => void }) {
  const [kits, setKits] = useState<Kit[] | null>(null);
  const [sel, setSel] = useState(spot?.sc.kit?.id || '');
  const [prefs] = useState(loadPrefs);
  const [layer, setLayer] = useState<Layer>(prefs.layer);
  const [brush, setBrush] = useState(prefs.brush);
  const [tool, setTool] = useState<'brush' | 'bucket'>(prefs.tool);
  const [tol, setTol] = useState(prefs.tol); // bucket: how different a colour may be and still fill (0-100)
  useEffect(() => {
    try {
      localStorage.setItem(PREFS, JSON.stringify({ layer, brush, tool, tol }));
    } catch {
      // no storage (private window): the settings just are not kept
    }
  }, [layer, brush, tool, tol]);
  const [zoom, setZoom] = useState(spot ? 3 : 4);
  const [dirty, setDirty] = useState<Record<Layer, boolean>>({ collision: false, over: false });
  const [msg, setMsg] = useState('');
  const [sure, setSure] = useState(false); // close with unsaved changes: click again
  const canvas = useRef<HTMLCanvasElement>(null);
  const data = useRef<{ kit: Kit; view: View; sheet: HTMLImageElement; px: Uint8ClampedArray; masks: Record<Layer, HTMLCanvasElement> } | null>(null);
  const hover = useRef<[number, number] | null>(null); // the view pixel under the pointer: the reticle
  const undo = useRef<{ layer: Layer; img: ImageData }[]>([]);
  const painting = useRef<{ erase: boolean; last: [number, number] | null } | null>(null);
  const panning = useRef<{ x: number; y: number; left: number; top: number } | null>(null); // middle button: drag the view
  const lastDab = useRef<[number, number] | null>(null); // where the last stroke ended: Shift-click draws a line from it
  const shift = useRef(false);
  const kit = kits?.find(k => k.id === sel);

  const refresh = useCallback(async () => {
    const r = await fetch('/api/kits');
    const list: Kit[] = r.ok ? await r.json() : [];
    setKits(list);
    setSel(s => (list.some(k => k.id === s) ? s : spot ? '' : list[0]?.id || ''));
  }, [spot]);
  useEffect(() => void refresh(), [refresh]);

  const draw = useCallback(() => {
    const d = data.current, cv = canvas.current;
    if (!d || !cv) return;
    const { view: v, sheet, masks } = d;
    cv.width = v.w * zoom;
    cv.height = v.h * zoom;
    const g = cv.getContext('2d')!;
    g.imageSmoothingEnabled = false;
    const paint = (src: CanvasImageSource) => { for (const b of v.blits) g.drawImage(src, b.sx, b.sy, b.w, b.h, b.dx * zoom, b.dy * zoom, b.w * zoom, b.h * zoom); };
    paint(sheet);
    g.globalAlpha = 0.18;
    paint(masks[layer === 'collision' ? 'over' : 'collision']);
    g.globalAlpha = 0.6;
    paint(masks[layer]);
    g.globalAlpha = 1;
    g.lineWidth = 1;
    g.strokeStyle = 'rgba(255,255,255,.35)';
    for (const f of v.frames) g.strokeRect(f.x * zoom + 0.5, f.y * zoom + 0.5, f.n * zoom - 1, f.n * zoom - 1);
    if (v.focus) {
      g.strokeStyle = 'rgba(242,192,88,.95)';
      g.lineWidth = 2;
      g.strokeRect(v.focus.x * zoom + 1, v.focus.y * zoom + 1, v.focus.n * zoom - 2, v.focus.n * zoom - 2);
      g.lineWidth = 1;
    }
    // Shift held: the straight line a click would paint from the last stroke's end
    const h = hover.current, l0 = lastDab.current;
    if (h && l0 && shift.current && tool === 'brush') {
      g.beginPath();
      g.moveTo((l0[0] + 0.5) * zoom, (l0[1] + 0.5) * zoom);
      g.lineTo((h[0] + 0.5) * zoom, (h[1] + 0.5) * zoom);
      g.lineWidth = Math.max(1, brush * zoom);
      g.strokeStyle = 'rgba(255,255,255,.35)';
      g.stroke();
      g.lineWidth = 1;
    }
    // the reticle: the brush's square (the bucket: the one pixel it starts from), dark and light so it shows anywhere
    if (h) {
      const n = tool === 'brush' ? brush : 1, r0 = Math.floor((n - 1) / 2);
      const x = (h[0] - r0) * zoom, y = (h[1] - r0) * zoom, w = n * zoom;
      g.strokeStyle = 'rgba(0,0,0,.85)';
      g.strokeRect(x - 0.5, y - 0.5, w + 1, w + 1);
      g.strokeStyle = 'rgba(255,255,255,.95)';
      g.strokeRect(x + 0.5, y + 0.5, w - 1, w - 1);
    }
  }, [layer, zoom, tool, brush]);

  // load the selected kit's sheet and masks
  useEffect(() => {
    if (!kit) return;
    let dead = false;
    (async () => {
      const [sheet, col, over] = await Promise.all([loadImg(kit.sheet), maskCanvas(kit.collision, kit.w, kit.h), maskCanvas(kit.over, kit.w, kit.h)]);
      if (dead) return;
      // masks show in one colour whatever they were saved in
      for (const [c, l] of [[col, 'collision'], [over, 'over']] as const) {
        const g = c.getContext('2d')!, img = g.getImageData(0, 0, kit.w, kit.h), [r, gr, b] = COLOR[l];
        for (let i = 0; i < img.data.length; i += 4) if (img.data[i + 3] > 0) img.data.set([r, gr, b, 255], i);
        g.putImageData(img, 0, 0);
      }
      const sc = document.createElement('canvas');
      sc.width = kit.w;
      sc.height = kit.h;
      const sg = sc.getContext('2d')!;
      sg.drawImage(sheet, 0, 0);
      const view = spot ? mapView(kit, spot.sc, spot.sx, spot.sy) : sheetView(kit);
      data.current = { kit, view, sheet, px: sg.getImageData(0, 0, kit.w, kit.h).data, masks: { collision: col, over } };
      undo.current = [];
      setDirty({ collision: false, over: false });
      draw();
    })().catch(() => setMsg(t('kit.loadFail')));
    return () => void (dead = true);
    // the URLs change when a mask is saved; a reload after saving would undo nothing new
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kit?.id]);
  useEffect(draw, [draw]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Shift' && shift.current !== (e.type === 'keydown')) (shift.current = e.type === 'keydown'), draw();
      if (e.type !== 'keydown') return;
      if (e.key === 'Escape') (e.stopPropagation(), tryClose());
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') (e.preventDefault(), doUndo());
    };
    addEventListener('keydown', esc, true);
    addEventListener('keyup', esc, true);
    return () => (removeEventListener('keydown', esc, true), removeEventListener('keyup', esc, true));
  });

  /** One dab of the brush at view pixel (x, y): each of its pixels lands on the sheet pixel under it. */
  const stamp = (x: number, y: number, erase: boolean) => {
    const d = data.current!;
    const g = d.masks[layer].getContext('2d')!, [r, gr, b] = COLOR[layer];
    g.fillStyle = `rgb(${r},${gr},${b})`;
    const r0 = Math.floor((brush - 1) / 2);
    for (let j = 0; j < brush; j++)
      for (let i = 0; i < brush; i++) {
        const p = d.view.toSheet(x - r0 + i, y - r0 + j);
        if (!p) continue;
        if (erase) g.clearRect(p[0], p[1], 1, 1);
        else g.fillRect(p[0], p[1], 1, 1);
      }
  };
  /** The bucket: from the sheet pixel under (x, y), every pixel of the same tile whose colour on the sheet is within
   *  the tolerance of the start pixel's, reached through such pixels (4 neighbours), is painted (or erased). */
  const fill = (vx: number, vy: number, erase: boolean) => {
    const d = data.current!, k = d.kit, p = d.view.toSheet(vx, vy);
    if (!p) return;
    const [x, y] = p, tl = k.tiles.find(t => x >= t.x && y >= t.y && x < t.x + k.tile && y < t.y + k.tile);
    if (!tl) return;
    const g = d.masks[layer].getContext('2d')!, img = g.getImageData(0, 0, k.w, k.h), [r, gr, b] = COLOR[layer];
    const i0 = (y * k.w + x) * 4, c0 = [d.px[i0], d.px[i0 + 1], d.px[i0 + 2], d.px[i0 + 3]];
    const max = (tol / 100) * 255 * 2; // summed RGB distance; transparent pixels only match transparent ones
    const near = (i: number) => (d.px[i + 3] === 0 || c0[3] === 0 ? d.px[i + 3] === c0[3] : Math.abs(d.px[i] - c0[0]) + Math.abs(d.px[i + 1] - c0[1]) + Math.abs(d.px[i + 2] - c0[2]) <= max);
    const seen = new Uint8Array(k.tile * k.tile), stack = [[x, y]];
    while (stack.length) {
      const [px, py] = stack.pop()!;
      if (px < tl.x || py < tl.y || px >= tl.x + k.tile || py >= tl.y + k.tile) continue;
      const j = (py - tl.y) * k.tile + (px - tl.x), i = (py * k.w + px) * 4;
      if (seen[j] || !near(i)) continue;
      seen[j] = 1;
      if (erase) img.data[i + 3] = 0;
      else img.data.set([r, gr, b, 255], i);
      stack.push([px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]);
    }
    g.putImageData(img, 0, 0);
  };
  const at = (e: React.PointerEvent): [number, number] => {
    const rc = canvas.current!.getBoundingClientRect();
    return [Math.floor((e.clientX - rc.left) / zoom), Math.floor((e.clientY - rc.top) / zoom)];
  };
  const down = (e: React.PointerEvent) => {
    if (!data.current) return;
    e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
    if (e.button === 1) {
      const box = canvas.current!.parentElement!;
      panning.current = { x: e.clientX, y: e.clientY, left: box.scrollLeft, top: box.scrollTop };
      return;
    }
    if (e.button !== 0 && e.button !== 2) return;
    const d = data.current;
    undo.current.push({ layer, img: d.masks[layer].getContext('2d')!.getImageData(0, 0, d.kit.w, d.kit.h) });
    if (undo.current.length > UNDO_MAX) undo.current.shift();
    setDirty(v => ({ ...v, [layer]: true }));
    setSure(false);
    if (tool === 'bucket') {
      fill(...at(e), e.button === 2);
      draw();
      return;
    }
    // Shift-click: a straight line from where the last stroke ended (move() paints from `last` to here)
    painting.current = { erase: e.button === 2, last: e.shiftKey && lastDab.current ? lastDab.current : null };
    move(e);
  };
  const move = (e: React.PointerEvent) => {
    const pan = panning.current;
    if (pan) {
      const box = canvas.current!.parentElement!;
      box.scrollLeft = pan.left - (e.clientX - pan.x);
      box.scrollTop = pan.top - (e.clientY - pan.y);
      return;
    }
    const p = painting.current;
    const [x, y] = at(e);
    hover.current = [x, y];
    if (!p) return draw();
    // a line from the last point, so a fast stroke has no holes
    const [x0, y0] = p.last || [x, y], n = Math.max(Math.abs(x - x0), Math.abs(y - y0), 1);
    for (let i = 0; i <= n; i++) stamp(Math.round(x0 + ((x - x0) * i) / n), Math.round(y0 + ((y - y0) * i) / n), p.erase);
    p.last = [x, y];
    lastDab.current = [x, y];
    draw();
  };
  const up = () => void ((painting.current = null), (panning.current = null));
  const doUndo = () => {
    const d = data.current, u = undo.current.pop();
    if (!d || !u) return;
    d.masks[u.layer].getContext('2d')!.putImageData(u.img, 0, 0);
    setDirty(v => ({ ...v, [u.layer]: true }));
    draw();
  };

  const save = async () => {
    const d = data.current;
    if (!d) return;
    const followed = new Set<string>(); // scenes built from this kit, rebuilt by the server
    for (const l of ['collision', 'over'] as Layer[]) {
      if (!dirty[l]) continue;
      const blob = await new Promise<Blob | null>(res => d.masks[l].toBlob(res, 'image/png'));
      const r = blob && (await fetch(`/api/kits/mask?id=${encodeURIComponent(d.kit.id)}&layer=${l}`, { method: 'POST', body: blob, headers: { 'content-type': 'image/png' } }));
      if (!r || !r.ok) return setMsg(t('kit.saveFail'));
      for (const sc of ((await r.json()).scenes || []) as string[]) followed.add(sc);
    }
    // saved: the window closes, the toast says what followed
    toast(followed.size ? t('kit.savedScenes', { n: followed.size }) : t('kit.saved'));
    onClose();
  };
  const tryClose = () => {
    if ((dirty.collision || dirty.over) && !sure) return setSure(true);
    onClose();
  };

  const changed = dirty.collision || dirty.over;
  const title = spot ? t('kit.mapTitle', { name: spot.sc.name }) : t('kit.title');
  return createPortal(
    <div className="ce-back" onMouseDown={e => e.target === e.currentTarget && tryClose()}>
      <div className="win col kit-dlg" role="dialog" aria-label={title}>
        <div className="row">
          <span className="ttl grow">{title}</span>
          <button className="icon-btn" onClick={tryClose} aria-label={t('ui.close')}>✕</button>
        </div>
        {kits && !kit && <p className="muted">{t(spot ? 'kit.missing' : 'kit.none')}</p>}
        {kit && (
          <>
            <div className="row kit-bar">
              {!spot && (
                <select value={sel} onChange={e => setSel(e.target.value)} aria-label={t('kit.pick')}>
                  {kits!.map(k => <option key={k.id} value={k.id}>{k.name}</option>)}
                </select>
              )}
              <button className={`btn ${layer === 'collision' ? 'on' : ''}`} onClick={() => setLayer('collision')} aria-pressed={layer === 'collision'}>{t('kit.collision')}</button>
              <button className={`btn ${layer === 'over' ? 'on' : ''}`} onClick={() => setLayer('over')} aria-pressed={layer === 'over'}>{t('kit.over')}</button>
              <span className="muted">{t('kit.brush')}</span>
              {[1, 2, 4, 8].map(b => <button key={b} className={`btn ${tool === 'brush' && brush === b ? 'on' : ''}`} onClick={() => (setTool('brush'), setBrush(b))} aria-pressed={tool === 'brush' && brush === b}>{b}</button>)}
              <button className={`btn ${tool === 'bucket' ? 'on' : ''}`} onClick={() => setTool('bucket')} aria-pressed={tool === 'bucket'}>{t('kit.bucket')}</button>
              {tool === 'bucket' && (
                <label className="row kit-tol">
                  <span className="muted">{t('kit.tolerance')}</span>
                  <input type="range" min={0} max={100} value={tol} onChange={e => setTol(Number(e.target.value))} aria-label={t('kit.tolerance')} />
                  <span className="muted">{tol}</span>
                </label>
              )}
              <button className="btn" onClick={() => setZoom(z => Math.max(2, z - 1))} aria-label={t('kit.zoomOut')}>−</button>
              <button className="btn" onClick={() => setZoom(z => Math.min(10, z + 1))} aria-label={t('kit.zoomIn')}>+</button>
            </div>
            <p className="muted kit-hint">
              {spot && t('kit.hintMap')} {t(layer === 'collision' ? 'kit.hintCollision' : 'kit.hintOver')} {tool === 'bucket' && t('kit.hintBucket')}
            </p>
            <div className="scroll kit-view">
              <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onMouseDown={e => e.button === 1 && e.preventDefault()} onPointerLeave={() => ((hover.current = null), draw())} onContextMenu={e => e.preventDefault()} />
            </div>
          </>
        )}
        <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
          {msg && <span className="muted grow">{msg}</span>}
          {sure && <span className="grow">{t('kit.unsaved')}</span>}
          <button className="btn" onClick={doUndo} disabled={!kit}>{t('kit.undo')}</button>
          <button className="btn" onClick={() => void save()} disabled={!changed}>{t('ce.save')}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
