// The tile kit editor (DM, scenes tab): a campaign's tile kits (server/kits.ts, docs/map-workflow.md) with their two
// masks painted over the sheet: collision (red: solid for walls and sight) and "covers characters" (blue: drawn
// above the tokens). Left button paints, right button erases; saved masks are used by every map built from the kit
// afterwards (tools/pixellab/map.mjs). Opened through openKitEditor(); KitEditorHost is mounted on the DM screen.
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../../../shared/i18n/index.ts';

type Layer = 'collision' | 'over';
interface KitTile { x: number; y: number; corners: number[] }
interface Kit { id: string; name: string; tile: number; w: number; h: number; tiles: KitTile[]; sheet: string; collision: string; over: string }

const COLOR: Record<Layer, [number, number, number]> = { collision: [255, 60, 60], over: [60, 200, 255] };
const UNDO_MAX = 30;

let opener: ((v: boolean) => void) | null = null;
/** Opens the tile kit editor. */
export const openKitEditor = () => opener?.(true);

export function KitEditorHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    opener = setOpen;
    return () => void (opener = null);
  }, []);
  return open ? <KitEditor onClose={() => setOpen(false)} /> : null;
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

function KitEditor({ onClose }: { onClose: () => void }) {
  const [kits, setKits] = useState<Kit[] | null>(null);
  const [sel, setSel] = useState('');
  const [layer, setLayer] = useState<Layer>('collision');
  const [brush, setBrush] = useState(2);
  const [tool, setTool] = useState<'brush' | 'bucket'>('brush');
  const [tol, setTol] = useState(20); // bucket: how different a colour may be and still fill (0-100)
  const [zoom, setZoom] = useState(4);
  const [dirty, setDirty] = useState<Record<Layer, boolean>>({ collision: false, over: false });
  const [msg, setMsg] = useState('');
  const [sure, setSure] = useState(false); // close with unsaved changes: click again
  const view = useRef<HTMLCanvasElement>(null);
  const data = useRef<{ kit: Kit; sheet: HTMLImageElement; px: Uint8ClampedArray; masks: Record<Layer, HTMLCanvasElement> } | null>(null);
  const hover = useRef<[number, number] | null>(null); // the pixel under the pointer: the reticle
  const undo = useRef<{ layer: Layer; img: ImageData }[]>([]);
  const painting = useRef<{ erase: boolean; last: [number, number] | null } | null>(null);
  const kit = kits?.find(k => k.id === sel);

  const refresh = useCallback(async () => {
    const r = await fetch('/api/kits');
    const list: Kit[] = r.ok ? await r.json() : [];
    setKits(list);
    setSel(s => (list.some(k => k.id === s) ? s : list[0]?.id || ''));
  }, []);
  useEffect(() => void refresh(), [refresh]);

  const draw = useCallback(() => {
    const d = data.current, cv = view.current;
    if (!d || !cv) return;
    const { kit: k, sheet, masks } = d;
    cv.width = k.w * zoom;
    cv.height = k.h * zoom;
    const g = cv.getContext('2d')!;
    g.imageSmoothingEnabled = false;
    g.drawImage(sheet, 0, 0, cv.width, cv.height);
    const other: Layer = layer === 'collision' ? 'over' : 'collision';
    g.globalAlpha = 0.18;
    g.drawImage(masks[other], 0, 0, cv.width, cv.height);
    g.globalAlpha = 0.6;
    g.drawImage(masks[layer], 0, 0, cv.width, cv.height);
    g.globalAlpha = 1;
    g.strokeStyle = 'rgba(255,255,255,.35)';
    g.lineWidth = 1;
    for (const tl of k.tiles) g.strokeRect(tl.x * zoom + 0.5, tl.y * zoom + 0.5, k.tile * zoom - 1, k.tile * zoom - 1);
    // the reticle: the brush's square (the bucket: the one pixel it starts from), dark and light so it shows anywhere
    const h = hover.current;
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
      data.current = { kit, sheet, px: sg.getImageData(0, 0, kit.w, kit.h).data, masks: { collision: col, over } };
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
      if (e.key === 'Escape') (e.stopPropagation(), tryClose());
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') (e.preventDefault(), doUndo());
    };
    addEventListener('keydown', esc, true);
    return () => removeEventListener('keydown', esc, true);
  });

  const stamp = (x: number, y: number, erase: boolean) => {
    const d = data.current!;
    const g = d.masks[layer].getContext('2d')!, [r, gr, b] = COLOR[layer];
    const r0 = Math.floor((brush - 1) / 2);
    if (erase) g.clearRect(x - r0, y - r0, brush, brush);
    else {
      g.fillStyle = `rgb(${r},${gr},${b})`;
      g.fillRect(x - r0, y - r0, brush, brush);
    }
  };
  /** The bucket: from (x, y), every pixel of the same tile whose colour on the sheet is within the tolerance of
   *  the start pixel's, reached through such pixels (4 neighbours), is painted (or erased). */
  const fill = (x: number, y: number, erase: boolean) => {
    const d = data.current!, k = d.kit, tl = k.tiles.find(t => x >= t.x && y >= t.y && x < t.x + k.tile && y < t.y + k.tile);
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
    const rc = view.current!.getBoundingClientRect();
    return [Math.floor((e.clientX - rc.left) / zoom), Math.floor((e.clientY - rc.top) / zoom)];
  };
  const down = (e: React.PointerEvent) => {
    if (!data.current) return;
    e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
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
    painting.current = { erase: e.button === 2, last: null };
    move(e);
    setDirty(v => ({ ...v, [layer]: true }));
    setSure(false);
  };
  const move = (e: React.PointerEvent) => {
    const p = painting.current;
    const [x, y] = at(e);
    hover.current = [x, y];
    if (!p) return draw();
    // a line from the last point, so a fast stroke has no holes
    const [x0, y0] = p.last || [x, y], n = Math.max(Math.abs(x - x0), Math.abs(y - y0), 1);
    for (let i = 0; i <= n; i++) stamp(Math.round(x0 + ((x - x0) * i) / n), Math.round(y0 + ((y - y0) * i) / n), p.erase);
    p.last = [x, y];
    draw();
  };
  const up = () => void (painting.current = null);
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
    setDirty({ collision: false, over: false });
    setMsg(followed.size ? t('kit.savedScenes', { n: followed.size }) : t('kit.saved'));
    setSure(false);
  };
  const tryClose = () => {
    if ((dirty.collision || dirty.over) && !sure) return setSure(true);
    onClose();
  };

  const changed = dirty.collision || dirty.over;
  return createPortal(
    <div className="ce-back" onMouseDown={e => e.target === e.currentTarget && tryClose()}>
      <div className="win col kit-dlg" role="dialog" aria-label={t('kit.title')}>
        <div className="row">
          <span className="ttl grow">{t('kit.title')}</span>
          <button className="icon-btn" onClick={tryClose} aria-label={t('ui.close')}>✕</button>
        </div>
        {kits && !kits.length && <p className="muted">{t('kit.none')}</p>}
        {kit && (
          <>
            <div className="row kit-bar">
              <select value={sel} onChange={e => setSel(e.target.value)} aria-label={t('kit.pick')}>
                {kits!.map(k => <option key={k.id} value={k.id}>{k.name}</option>)}
              </select>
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
            <p className="muted kit-hint">{t(layer === 'collision' ? 'kit.hintCollision' : 'kit.hintOver')} {tool === 'bucket' && t('kit.hintBucket')}</p>
            <div className="scroll kit-view">
              <canvas ref={view} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => ((hover.current = null), draw())} onContextMenu={e => e.preventDefault()} />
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
