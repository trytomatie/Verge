// Built looks in the browser: loads the shared parts atlas once (assets/looks) and bakes a look's sprite id
// into a sprite sheet canvas on first use (shared/look.ts does the work; a few ms). Equal looks share one bake.
import { bakeLook, isLook, type PartsIndex, type Pixels } from '../../../shared/look.ts';
import type { SpriteInfo } from './anim.ts';

const BASE = '/assets/looks/';
let atlas: { px: Pixels; parts: PartsIndex } | null = null;
let loading: Promise<void> | null = null;
const baked = new Map<string, { info: SpriteInfo; canvas: HTMLCanvasElement }>();

/** Load the parts atlas (once). Resolves even when it's missing: looks then stay unbaked. */
export function loadLooks(): Promise<void> {
  return (loading ||= Promise.all([
    fetch(BASE + 'parts.json').then(r => (r.ok ? r.json() : null)),
    new Promise<HTMLImageElement | null>(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = BASE + 'parts.png'; }),
  ]).then(([parts, im]) => {
    if (!parts || !im) return;
    const cv = document.createElement('canvas');
    cv.width = im.naturalWidth;
    cv.height = im.naturalHeight;
    const g = cv.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(im, 0, 0);
    atlas = { px: { w: cv.width, h: cv.height, data: g.getImageData(0, 0, cv.width, cv.height).data }, parts };
  }).catch(() => {}));
}

/** The baked sheet of a look id, baking it now if the atlas is loaded; null for other ids or before then. */
export function lookSheet(id: string | undefined): { info: SpriteInfo; canvas: HTMLCanvasElement } | null {
  if (!isLook(id) || !atlas) return null;
  const hit = baked.get(id);
  if (hit) return hit;
  const { pixels, info } = bakeLook(id, atlas.px, atlas.parts);
  const cv = document.createElement('canvas');
  cv.width = pixels.w;
  cv.height = pixels.h;
  cv.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.w, pixels.h), 0, 0);
  const out = { info: info as SpriteInfo, canvas: cv };
  baked.set(id, out);
  return out;
}
