// The bloom strength, per browser (localStorage verge.bloom): 0 = no bloom, 1 = the normal look, up to 2.
// The settings slider (audio/ui.tsx BloomRow) sets it; the running map (post.ts) follows it live.
// localStorage verge.fx = 'off' still switches every map effect off (post.ts fxOn).

export const BLOOM_MAX = 2;
const KEY = 'verge.bloom';
const listeners = new Set<(v: number) => void>();

export const clampBloom = (v: number) => (Number.isFinite(v) ? Math.min(BLOOM_MAX, Math.max(0, v)) : 1);

export function bloomLevel() {
  try {
    const v = localStorage.getItem(KEY);
    return v === null ? 1 : clampBloom(Number(v));
  } catch {
    return 1;
  }
}

let cached: number | undefined;
/** The level without touching localStorage after the first read (post.ts asks every frame). */
export const currentBloom = () => (cached ??= bloomLevel());

export function setBloom(v: number) {
  const x = clampBloom(v);
  cached = x;
  try {
    localStorage.setItem(KEY, String(x));
  } catch {
    /* private window: this page only */
  }
  for (const f of listeners) f(x);
}

/** Calls `f` with the new level on every change; returns the unsubscribe. */
export function onBloom(f: (v: number) => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}
