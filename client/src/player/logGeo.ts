// Where the player's log panel sits when pinned (player/logpanel.tsx): position, size and the pin, per
// browser in localStorage verge.logPanel. Pure helpers (no DOM) so the unit tests can check the clamping.

export type Geo = { x: number; y: number; w: number; h: number };
export type LogPrefs = { pinned: boolean; geo?: Geo };

export const LOG_MIN_W = 220;
export const LOG_MIN_H = 140;
const KEY = 'verge.logPanel';

/** The unpinned panel's place: on the right edge, a third down, 340 x 300 (narrower on small screens). */
export function defaultGeo(vw: number, vh: number): Geo {
  const w = Math.min(340, Math.round(vw * 0.7));
  return clampGeo({ x: vw - w, y: Math.round(vh * 0.34), w, h: 300 }, vw, vh);
}

/** Whole pixels, at least the minimum size, no larger than the window, and fully inside it. */
export function clampGeo(g: Geo, vw: number, vh: number): Geo {
  const w = Math.round(Math.min(Math.max(g.w, LOG_MIN_W), vw));
  const h = Math.round(Math.min(Math.max(g.h, LOG_MIN_H), vh));
  const x = Math.round(Math.min(Math.max(g.x, 0), Math.max(0, vw - w)));
  const y = Math.round(Math.min(Math.max(g.y, 0), Math.max(0, vh - h)));
  return { x, y, w, h };
}

const isGeo = (g: unknown): g is Geo =>
  !!g && typeof g === 'object' && ['x', 'y', 'w', 'h'].every(k => Number.isFinite((g as Record<string, unknown>)[k]));

export function parsePrefs(raw: string | null): LogPrefs {
  try {
    const p = JSON.parse(raw || '{}');
    return { pinned: p?.pinned === true, geo: isGeo(p?.geo) ? p.geo : undefined };
  } catch {
    return { pinned: false };
  }
}

export function loadLogPrefs(): LogPrefs {
  try {
    return parsePrefs(localStorage.getItem(KEY));
  } catch {
    return { pinned: false };
  }
}

export function saveLogPrefs(p: LogPrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* private window: this page only */
  }
}
