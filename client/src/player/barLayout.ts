// The hotbar's pages (BG3-like tabs): Custom, the player's own arrangement, and one page per cost filled
// automatically. Custom is a fixed slot grid saved per character in localStorage (verge.bar.<charId>);
// slots are numbered row by row, the first row is keys 1-9, 0.
import type { HotbarEntry } from '../../../shared/rules-api.ts';

export const COLS = 10;
export const ROWS = 3;
export const TABS = ['custom', 'action', 'bonus', 'free', 'reaction'] as const;
export type Tab = (typeof TABS)[number];

export type Layout = (string | null)[];
/** slots: what sits where; seen: the entries Custom already knows, so one the player removed stays out. */
export interface Bar { slots: Layout; seen: string[] }

const empty = (n = COLS * ROWS): Layout => Array(n).fill(null);
const grow = (l: Layout) => l.push(...empty(COLS)) - COLS; // index of the new row's first slot

/** The saved Custom page fitted to the entries the character has now: gone ones dropped, new ones into the first free slot. */
export function arrange(saved: Bar | undefined, ids: string[]): Bar {
  const have = new Set(ids);
  const seen = new Set(saved?.seen);
  const slots = empty(Math.max(COLS * ROWS, saved?.slots.length || 0)).map((_, i) => {
    const id = saved?.slots[i];
    return id && have.has(id) ? id : null;
  });
  while (slots.length > COLS * ROWS && slots.slice(-COLS).every(x => !x)) slots.length -= COLS;
  for (const id of ids) {
    if (seen.has(id) || slots.includes(id)) continue;
    let i = slots.indexOf(null);
    if (i < 0) i = grow(slots);
    slots[i] = id;
  }
  return { slots, seen: ids };
}

/** Puts entry `id` into slot `to`: moved if it's already on the page (swapping), otherwise added; a pushed-out one goes to the first free slot. */
export function place(bar: Bar, id: string, to: number): Bar {
  const slots = bar.slots.slice();
  const from = slots.indexOf(id);
  const there = slots[to] ?? null;
  if (from >= 0) [slots[from], slots[to]] = [there, id];
  else {
    slots[to] = id;
    if (there) {
      let i = slots.indexOf(null);
      if (i < 0) i = grow(slots);
      slots[i] = there;
    }
  }
  return { ...bar, slots };
}

/** Adds an entry to the first free slot (if it isn't there yet). */
export function add(bar: Bar, id: string): Bar {
  if (bar.slots.includes(id)) return bar;
  const slots = bar.slots.slice();
  let i = slots.indexOf(null);
  if (i < 0) i = grow(slots);
  slots[i] = id;
  return { ...bar, slots };
}

/** Takes the entry in slot `i` off the Custom page (it stays seen, so it doesn't come back by itself). */
export function remove(bar: Bar, i: number): Bar {
  const slots = bar.slots.slice();
  slots[i] = null;
  return { ...bar, slots };
}

/** A cost page: that cost's entries in the bar's order, padded to full rows. */
export function page(entries: HotbarEntry[], cost: Exclude<Tab, 'custom'>): Layout {
  const ids: Layout = entries.filter(e => e.cost === cost).map(e => e.id);
  const n = Math.max(COLS * ROWS, Math.ceil(ids.length / COLS) * COLS);
  return [...ids, ...empty(n - ids.length)];
}

function load<T>(key: string): T | undefined {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null') ?? undefined;
  } catch {
    return undefined;
  }
}
function save(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // shortcut: private windows / blocked storage just don't remember the bar
  }
}

export function loadBar(charId: string): Bar | undefined {
  const v = load<Bar | Layout>(`verge.bar.${charId}`);
  if (Array.isArray(v)) return { slots: v, seen: v.filter((x): x is string => !!x) };
  return v && Array.isArray(v.slots) && Array.isArray(v.seen) ? v : undefined;
}
export const saveBar = (charId: string, bar: Bar) => save(`verge.bar.${charId}`, bar);
export const loadTab = (charId: string): Tab => (t => (TABS.includes(t as Tab) ? (t as Tab) : 'custom'))(load<string>(`verge.bartab.${charId}`));
export const loadHidden = (charId: string) => load<boolean>(`verge.barhide.${charId}`) === true;
export const saveHidden = (charId: string, hidden: boolean) => save(`verge.barhide.${charId}`, hidden);
export const saveTab =(charId: string, tab: Tab) => save(`verge.bartab.${charId}`, tab);
