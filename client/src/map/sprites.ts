// The sprite kit in the browser: loads assets/sprites (index.json + one atlas png per sheet) and hands
// out Pixi textures per frame. Each frame is cut once into its own canvas with a 1 px transparent
// border (drawing straight from a packed atlas at fractional zoom samples the neighbouring cells).
// 1 sprite px = token width / 40; textures use nearest scaling. Shared by every MapView. Built looks
// ("look:..." ids, map/looks.ts) are baked into a canvas on first use and then work like any sheet.
import { CanvasSource, Texture } from 'pixi.js';
import { animOf, fxFrame, fxLen, sheetUrl, type Cell, type SpriteInfo } from './anim.ts';
import { loadLooks, lookSheet } from './looks.ts';

const BASE = '/assets/sprites/';

export class SpriteKit {
  byId = new Map<string, SpriteInfo>();
  fxSheet = new Map<string, SpriteInfo>(); // effect name -> its sheet
  private imgs = new Map<string, HTMLImageElement | HTMLCanvasElement>();
  private frames = new Map<string, Texture>();
  private smoothOn = false;

  /** Linear filtering + mipmaps while sprites are drawn below 1:1 (zoomed out), crisp nearest otherwise. */
  smooth(on: boolean) {
    if (on === this.smoothOn) return;
    this.smoothOn = on;
    for (const t of this.frames.values()) setSmooth(t, on);
  }
  private heads = new Map<string, number>();
  ready: Promise<void>;

  constructor() {
    this.ready = Promise.all([this.loadIndex(), loadLooks()]).then(() => {});
  }

  /** The server's sprite list; again later adds new ids and swaps redrawn sheets (`v` changed). */
  private loadIndex() {
    return fetch(BASE + 'index.json')
      .then(r => (r.ok ? r.json() : []))
      .then((list: SpriteInfo[]) => {
        for (const s of list) {
          const old = this.byId.get(s.id);
          if (old && old.v === s.v) continue;
          if (old) this.forget(s.id);
          this.byId.set(s.id, s);
          if (s.kind === 'fx') for (const n of Object.keys(s.anims)) this.fxSheet.set(n, s);
          this.image(s); // start decoding now
        }
      })
      .catch(() => {});
  }
  private forget(id: string) {
    this.imgs.delete(id);
    for (const k of [...this.frames.keys()]) if (k.startsWith(id + ':')) this.frames.delete(k);
  }
  private askedAt = -1e9;
  /** A sprite id this page doesn't know (another campaign opened, a sheet made since): fetch the list again, at
   *  most every 5 s. Tokens rebuild when the list grows (their signature has the kit's size). */
  private missing() {
    const now = performance.now();
    if (now - this.askedAt < 5000) return;
    this.askedAt = now;
    void this.loadIndex();
  }

  /** A token sprite (not an effect sheet) by id; a built look is baked here on first use. */
  info(id: string | undefined): SpriteInfo | undefined {
    if (id && !this.byId.has(id)) {
      const b = lookSheet(id);
      if (b) (this.byId.set(id, b.info), this.imgs.set(id, b.canvas));
    }
    const s = id ? this.byId.get(id) : undefined;
    if (id && !s) this.missing();
    return s && s.kind !== 'fx' ? s : undefined;
  }

  private image(s: SpriteInfo): HTMLImageElement | HTMLCanvasElement | null {
    let im = this.imgs.get(s.id);
    if (!im) {
      im = new Image();
      im.src = sheetUrl(s);
      this.imgs.set(s.id, im);
    }
    return im instanceof HTMLCanvasElement || (im.complete && im.naturalWidth) ? im : null;
  }

  /** Texture of one atlas cell (w+2 x h+2 incl. the border), null while the atlas still loads. */
  frame(s: SpriteInfo, c: Cell): Texture | null {
    const k = `${s.id}:${c[0]}:${c[1]}`;
    const hit = this.frames.get(k);
    if (hit) return hit;
    const im = this.image(s);
    if (!im) return null;
    const cv = document.createElement('canvas');
    cv.width = s.w + 2;
    cv.height = s.h + 2;
    const g = cv.getContext('2d')!;
    g.imageSmoothingEnabled = false;
    g.drawImage(im, c[0], c[1], s.w, s.h, 1, 1, s.w, s.h);
    const tex = new Texture({ source: new CanvasSource({ resource: cv, scaleMode: 'nearest' }) });
    if (this.smoothOn) setSmooth(tex, true);
    this.frames.set(k, tex);
    return tex;
  }

  /** Height of the figure in sprite px (feet to the top of the head, from the idle frame), so speech
   *  bubbles sit over the head and not over the empty rows of the cell. */
  head(s: SpriteInfo): number {
    const v = this.heads.get(s.id);
    if (v !== undefined) return v;
    const im = this.image(s);
    const c = animOf(s.anims, 'idle', 'down')?.[0] || animOf(s.anims, 'walk', 'down')?.[0];
    if (!im || !c) return s.h;
    let h = s.h;
    try {
      const cv = document.createElement('canvas');
      cv.width = s.w;
      cv.height = s.h;
      const g = cv.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(im, c[0], c[1], s.w, s.h, 0, 0, s.w, s.h);
      const d = g.getImageData(0, 0, s.w, s.h).data;
      let top = 0;
      scan: for (; top < s.h; top++) for (let x = 0; x < s.w; x++) if (d[(top * s.w + x) * 4 + 3] > 40) break scan;
      h = s.h - top;
    } catch {}
    this.heads.set(s.id, h);
    return h;
  }

  fxHas = (name: string) => this.fxSheet.has(name);
  fxLen(name: string) {
    const s = this.fxSheet.get(name);
    return s ? fxLen(name, s.anims[name].length, s) : 0;
  }
  /** Effect frame `t` ms in, with the sheet (for its size). */
  fx(name: string, t: number): { tex: Texture; s: SpriteInfo } | null {
    const s = this.fxSheet.get(name);
    if (!s) return null;
    const arr = s.anims[name];
    const tex = this.frame(s, arr[Math.max(0, Math.min(arr.length - 1, fxFrame(name, arr.length, t, s)))]);
    return tex ? { tex, s } : null;
  }
}

let kit: SpriteKit | null = null;
export const spriteKit = () => (kit ||= new SpriteKit());

function setSmooth(t: Texture, on: boolean) {
  t.source.scaleMode = on ? 'linear' : 'nearest';
  if (on && !t.source.autoGenerateMipmaps) {
    t.source.autoGenerateMipmaps = true;
    t.source.mipmapFilter = 'linear';
    t.source.updateMipmaps();
  }
}
