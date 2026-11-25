// Darkness on the map: what the viewer's PCs see (shared/vision.ts digits: 0 unseen, 1 grey/darkvision,
// 2 dim, 3 bright) drawn as a dark overlay with soft-edged pixel shapes, a greyscale copy of the map where
// only darkvision sees, and "explored" memory: squares seen before but not now stay dimmed. Players get
// their vision from the server (Scene.vis); the DM sees everything, or previews one PC (the DM tools'
// Vision slot) computed here from the full state.
import { useSyncExternalStore } from 'react';
import { CanvasSource, ColorMatrixFilter, Container, Graphics, Sprite, Texture } from 'pixi.js';
import type { Character, GameState, Id, Scene } from '../../../shared/types.ts';
import { t } from '../../../shared/i18n/index.ts';
import type { ClientAction as Action } from '../../../shared/actions/index.ts';
import { visFromString, visionFor, visionMatters } from '../../../shared/vision.ts';

/* ------------------------------------------------- the DM's "preview as" toggle */

let preview: Id | null = null;
const subs = new Set<() => void>();
export const previewAs = () => preview;
export function setPreview(id: Id | null) {
  preview = id;
  subs.forEach(f => f());
}
export const onPreview = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const usePreview = () => useSyncExternalStore(onPreview, previewAs);

/** The DM tools' light slots (ToolsBar): the light brush, the scene's light level, the vision preview. */
export function lightTool(id: string, state: GameState, cur: Id | null, brush: ToolDef, send: (a: Action) => unknown): ToolDef {
  const sc = state.scenes[state.activeScene];
  if (id === 'light') return brush;
  if (id === 'lightLevel') {
    const lv = sc?.light || 'bright';
    const next = lv === 'bright' ? 'dim' : lv === 'dim' ? 'dark' : 'bright';
    return { icon: 'icon_dm_light_level', label: t('dm.tool.lightLevel', { level: t(`light.${lv}`) }), short: t(`light.${lv}`), tip: t('dm.tool.lightLevelTip'), on: lv !== 'bright', run: () => void send({ type: 'light', level: next }) };
  }
  // vision: click through the PCs on the map, then off
  const pcs = Object.values(sc?.tokens || {}).map(tk => tk.charId && state.characters[tk.charId]).filter(c => c && c.kind === 'pc') as Character[];
  const at = pcs.findIndex(c => c.id === cur);
  const who = at >= 0 ? pcs[at] : undefined;
  return {
    icon: 'icon_dm_vision', label: who ? t('dm.tool.visionAs', { name: who.sheet.name }) : t('dm.tool.vision'), short: who?.sheet.name, tip: t('dm.tool.visionTip'), on: !!who,
    run: () => setPreview(pcs[at + 1]?.id ?? null),
  };
}
type ToolDef = { icon?: string; label: string; tip: string; on?: boolean; short?: string; run: () => void };

/** The vision to draw: the player's from the server, the DM's preview, or null (no darkness at all). */
export function visionToDraw(state: GameState, dm: boolean): Uint8Array | null {
  const sc = state.scenes[state.activeScene];
  if (!sc) return null;
  if (!dm) return sc.vis ? visFromString(sc.vis) : null;
  return preview && visionMatters(sc) ? visionFor(state, [preview]) : null;
}

/* ------------------------------------------------------------ the overlay */

const PX = 8; // overlay pixels per square: soft edges, still chunky (scaled up nearest-neighbour)
const STEPS = 8; // alpha steps; flat areas sit exactly on a step, only the soft edges get dithered
// darkness per vision digit (in steps): unseen (never / explored), grey, dim, bright
const SHADE = { never: 8, explored: 5, grey: 3, dim: 2, bright: 0 };
const BAYER = [0.125, 0.625, 0.875, 0.375]; // 2x2 ordered dither thresholds

export class VisionLayer {
  root = new Container();
  private grey = new Sprite(); // the map in greyscale, shown where only darkvision sees
  private greyMask = new Sprite();
  private dark = new Sprite();
  private marks = new Graphics(); // the DM's placed lights
  private cv = document.createElement('canvas');
  private mcv = document.createElement('canvas');
  private sig = '';
  private explored = new Map<string, Uint8Array>(); // per scene + viewer

  constructor() {
    const f = new ColorMatrixFilter();
    f.desaturate();
    f.brightness(0.8, true);
    this.grey.filters = [f];
    this.grey.mask = this.greyMask;
    this.root.addChild(this.grey, this.greyMask, this.dark, this.marks);
    this.root.eventMode = 'none';
  }

  /** Redraws when anything that shows changed. `map` = the map texture (for the grey copy). */
  update(sc: Scene, vis: Uint8Array | null, who: string, map: Texture | null, dm: boolean) {
    const g = sc.grid;
    const lights = dm ? (sc.lights || []).map(l => `${l.x},${l.y}`).join(';') : '';
    const sig = [sc.id, who, JSON.stringify(g), sc.map?.w, sc.map?.h, vis ? vis.join('') : '-', map ? map.uid : 0, lights].join('|'); // a new map picture is a new texture
    if (sig === this.sig) return;
    this.sig = sig;
    this.drawMarks(sc, dm);
    this.root.visible = true;
    if (!vis) {
      this.grey.visible = this.dark.visible = false;
      return;
    }
    const { cols, rows } = g;
    const key = `${sc.id}|${who}`;
    let mem = this.explored.get(key);
    if (!mem || mem.length !== vis.length) mem = this.loadMem(key, vis.length);
    let grew = false;
    for (let i = 0; i < vis.length; i++) if (vis[i] && !mem[i]) (mem[i] = 1), (grew = true);
    if (grew) this.saveMem(key, mem);
    // darkness: one alpha per square, scaled up smoothly to PX px per square, then dithered alpha steps (pixel art)
    const px = g.feet === 1 ? 2 : PX; // fine scenes (1 ft cells): 2 px per cell is the same 10 px per 5 ft
    const W = cols * px, H = rows * px;
    const raw = document.createElement('canvas');
    raw.width = cols;
    raw.height = rows;
    const rc = raw.getContext('2d')!;
    const img = rc.createImageData(cols, rows);
    for (let i = 0; i < vis.length; i++) {
      const v = vis[i];
      const a = v === 3 ? SHADE.bright : v === 2 ? SHADE.dim : v === 1 ? SHADE.grey : mem[i] ? SHADE.explored : SHADE.never;
      img.data[i * 4 + 3] = Math.round((a / STEPS) * 255);
    }
    rc.putImageData(img, 0, 0);
    this.cv.width = W;
    this.cv.height = H;
    const c = this.cv.getContext('2d')!;
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    c.drawImage(raw, 0, 0, W, H);
    const d = c.getImageData(0, 0, W, H);
    for (let i = 0; i < W * H; i++) {
      const x = i % W, y = (i / W) | 0;
      const v = (d.data[i * 4 + 3] / 255) * STEPS, lo = Math.floor(v);
      const step = lo + (v - lo > BAYER[(x & 1) + 2 * (y & 1)] ? 1 : 0); // between two steps: an ordered dither
      d.data[i * 4] = 4, d.data[i * 4 + 1] = 5, d.data[i * 4 + 2] = 12; // near-black, a little blue
      d.data[i * 4 + 3] = Math.round((Math.min(STEPS, step) / STEPS) * 255);
    }
    c.putImageData(d, 0, 0);
    this.dark.texture = this.tex(this.dark.texture, this.cv);
    this.dark.visible = true;
    // the grey map where only darkvision sees
    const any = vis.includes(1);
    this.grey.visible = this.greyMask.visible = any && !!map;
    if (any && map) {
      this.mcv.width = cols;
      this.mcv.height = rows;
      const m = this.mcv.getContext('2d')!;
      const mi = m.createImageData(cols, rows);
      for (let i = 0; i < vis.length; i++) if (vis[i] === 1) mi.data.set([255, 255, 255, 255], i * 4);
      m.putImageData(mi, 0, 0);
      this.greyMask.texture = this.tex(this.greyMask.texture, this.mcv, true);
      this.grey.texture = map;
      this.grey.width = sc.map?.w || cols * g.size;
      this.grey.height = sc.map?.h || rows * g.size;
    }
    for (const s of [this.dark, this.greyMask]) {
      s.x = g.offsetX;
      s.y = g.offsetY;
      s.width = cols * g.size;
      s.height = rows * g.size;
    }
  }

  /** DM only: a small flame-coloured diamond on every placed light. */
  private drawMarks(sc: Scene, dm: boolean) {
    const m = this.marks.clear();
    if (!dm) return;
    const { size, offsetX: ox, offsetY: oy } = sc.grid;
    for (const l of sc.lights || []) {
      const cx = ox + (l.x + 0.5) * size, cy = oy + (l.y + 0.5) * size, r = size * 0.16;
      m.poly([cx, cy - r, cx + r, cy, cx, cy + r, cx - r, cy]).fill({ color: 0xffc44d, alpha: 0.9 }).stroke({ width: 2, color: 0x3a2008, pixelLine: true });
    }
  }

  /** The texture over canvas `cv`: the same one refreshed while the size holds, else a new one (the old one
   *  is freed a moment later, once no draw call holds it). */
  private tex(old: Texture, cv: HTMLCanvasElement, linear = false) {
    const src = old?.source as CanvasSource | undefined;
    if (src && src.resource === cv && src.pixelWidth === cv.width && src.pixelHeight === cv.height) {
      src.update();
      return old;
    }
    if (old && old !== Texture.EMPTY) setTimeout(() => old.destroy(true), 500);
    return new Texture({ source: new CanvasSource({ resource: cv, scaleMode: linear ? 'linear' : 'nearest' }) });
  }

  private loadMem(key: string, n: number) {
    let mem = new Uint8Array(n);
    try {
      const s = localStorage.getItem(`verge.explored.${key}`);
      if (s && s.length === n) mem = Uint8Array.from(s, ch => (ch === '1' ? 1 : 0));
    } catch { /* private window: memory for this visit only */ }
    this.explored.set(key, mem);
    return mem;
  }

  private saveMem(key: string, mem: Uint8Array) {
    try {
      localStorage.setItem(`verge.explored.${key}`, mem.join(''));
    } catch { /* ignore */ }
  }
}

