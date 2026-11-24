// Dev review tool: a screenshot of the page made in the page (no getDisplayMedia prompt). The DOM is drawn with
// modern-screenshot (lazy-loaded, dev only). WebGL canvases (the Pixi map, the 3D dice) can't be read later
// (no preserveDrawingBuffer), so each is copied right after it renders, and its toDataURL hands the copy to the
// DOM renderer while the capture runs.

import { fontKey } from './pure.ts';

export type CaptureResult = { canvas: HTMLCanvasElement; problems: string[] };

type MapHook = { canvas?: HTMLCanvasElement; frame?: () => HTMLCanvasElement };
const mapHook = () => (window as unknown as { __vergeMap?: MapHook }).__vergeMap;

const copyOf = (src: HTMLCanvasElement) => {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  c.getContext('2d')!.drawImage(src, 0, 0);
  return c;
};

/** Copies of every WebGL canvas, taken in an animation frame after the page's own loops drew (and the map
 *  rendered on purpose), before the browser clears the buffers. */
function snapCanvases(problems: string[]): Promise<Map<HTMLCanvasElement, HTMLCanvasElement>> {
  return new Promise(ok =>
    requestAnimationFrame(() => {
      const out = new Map<HTMLCanvasElement, HTMLCanvasElement>();
      const hook = mapHook();
      for (const c of Array.from(document.querySelectorAll('canvas'))) {
        if (c.closest('[data-review-root]') || !c.width || !c.height) continue;
        try {
          if (hook?.canvas === c && hook.frame) out.set(c, copyOf(hook.frame()));
          else out.set(c, copyOf(c)); // a WebGL one is still whole here; a 2D one is copied too (harmless)
        } catch (e) {
          problems.push(`canvas ${c.className || c.id || ''}: ${(e as Error).message}`);
        }
      }
      ok(out);
    }),
  );
}

let fontCache: { key: string; css: string } | null = null;

/** The pixel fonts come from Google Fonts in a stylesheet the page can't read (cross-origin), so the DOM renderer
 *  would fall back to a plain font. Fetches that CSS again and inlines the font files the page actually loaded
 *  (matched by family and unicode-range in document.fonts) as data URLs. */
async function webFontCss(): Promise<string | undefined> {
  const link = document.querySelector<HTMLLinkElement>('link[rel="stylesheet"][href*="fonts.googleapis.com"]');
  if (!link) return undefined;
  const loaded = new Set(Array.from(document.fonts).filter(f => f.status === 'loaded').map(f => fontKey(f.family, f.unicodeRange)));
  const key = [...loaded].sort().join(';');
  if (fontCache?.key === key) return fontCache.css;
  const css = await (await fetch(link.href)).text();
  const faces = await Promise.all(
    (css.match(/@font-face\s*\{[^}]*\}/g) || []).map(async block => {
      const family = /font-family:\s*['"]?([^;'"]+)/.exec(block)?.[1] ?? '';
      const url = /url\(([^)]+)\)/.exec(block)?.[1];
      if (!url || !loaded.has(fontKey(family, /unicode-range:\s*([^;]+)/.exec(block)?.[1]))) return '';
      const blob = await (await fetch(url.replace(/['"]/g, ''))).blob();
      const data = await new Promise<string>(ok => {
        const r = new FileReader();
        r.onload = () => ok(String(r.result));
        r.readAsDataURL(blob);
      });
      return block.replace(url, `"${data}"`);
    }),
  );
  fontCache = { key, css: faces.filter(Boolean).join('\n') };
  return fontCache.css || undefined;
}

/** The page as a canvas at devicePixelRatio, without the review overlay. */
export async function capturePage(): Promise<CaptureResult> {
  const problems: string[] = [];
  const cssText = await webFontCss().catch(e => (problems.push(`web fonts not embedded: ${(e as Error).message}`), undefined));
  const snaps = await snapCanvases(problems);
  const undo: (() => void)[] = [];
  for (const [c, copy] of snaps) {
    const own = Object.getOwnPropertyDescriptor(c, 'toDataURL');
    c.toDataURL = ((...a: Parameters<HTMLCanvasElement['toDataURL']>) => copy.toDataURL(...a)) as HTMLCanvasElement['toDataURL'];
    undo.push(() => (own ? Object.defineProperty(c, 'toDataURL', own) : delete (c as { toDataURL?: unknown }).toDataURL));
  }
  const w = window.innerWidth, h = window.innerHeight, scale = window.devicePixelRatio || 1;
  try {
    const { domToCanvas } = await import('modern-screenshot');
    const canvas = await domToCanvas(document.documentElement, {
      width: w,
      height: h,
      scale,
      backgroundColor: getComputedStyle(document.body).backgroundColor || '#000',
      filter: n => !(n instanceof HTMLElement && n.dataset.reviewRoot !== undefined),
      timeout: 8000,
      fetch: { requestInit: { cache: 'force-cache' } },
      ...(cssText ? { font: { cssText } } : {}),
    });
    return { canvas, problems };
  } catch (e) {
    // shortcut: when the DOM renderer fails, the shot is the map alone on black; the JSON says why
    problems.push(`DOM capture failed: ${(e as Error).message}`);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const [c, copy] of snaps) {
      const r = c.getBoundingClientRect();
      ctx.drawImage(copy, r.left * scale, r.top * scale, r.width * scale, r.height * scale);
    }
    return { canvas, problems };
  } finally {
    undo.forEach(f => f());
  }
}

export type DrawMark = { n: number; kind: 'pin' | 'box'; x: number; y: number; w?: number; h?: number; note: string };
export const MARK = '#ff2bd6', MARK_EDGE = '#000', MARK_TEXT = '#fff';

/** Draws the marks onto a copy of the shot (CSS px times `scale`), in the overlay's look. */
export function withMarks(shot: HTMLCanvasElement, marks: DrawMark[], scale: number) {
  const c = copyOf(shot);
  const ctx = c.getContext('2d')!;
  ctx.save();
  ctx.scale(scale, scale);
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  const label = (n: number, note: string, x: number, y: number) => {
    const text = note ? `${n}. ${note.length > 48 ? note.slice(0, 47) + '…' : note}` : String(n);
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = MARK_EDGE;
    ctx.fillRect(x - 1, y - 11, tw + 12, 22);
    ctx.fillStyle = MARK;
    ctx.fillRect(x, y - 10, tw + 10, 20);
    ctx.fillStyle = MARK_TEXT;
    ctx.fillText(text, x + 5, y + 1);
  };
  for (const m of marks) {
    if (m.kind === 'box') {
      ctx.lineWidth = 5;
      ctx.strokeStyle = MARK_EDGE;
      ctx.strokeRect(m.x, m.y, m.w || 0, m.h || 0);
      ctx.lineWidth = 3;
      ctx.strokeStyle = MARK;
      ctx.strokeRect(m.x, m.y, m.w || 0, m.h || 0);
      label(m.n, m.note, m.x, Math.max(11, m.y - 12));
    } else {
      ctx.beginPath();
      ctx.arc(m.x, m.y, 12, 0, Math.PI * 2);
      ctx.fillStyle = MARK;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = MARK_EDGE;
      ctx.stroke();
      ctx.fillStyle = MARK_TEXT;
      ctx.textAlign = 'center';
      ctx.fillText(String(m.n), m.x, m.y + 1);
      ctx.textAlign = 'left';
      if (m.note) label(m.n, m.note, m.x + 16, m.y);
    }
  }
  ctx.restore();
  return c;
}
