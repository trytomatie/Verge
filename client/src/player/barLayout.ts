// The hotbar's pages (BG3-like tabs): Custom, the player's own arrangement, and one page per cost filled
// automatically. Custom is a fixed slot grid saved per character in localStorage (verge.bar.<charId>);
// slots are numbered row by row, the first row is keys 1-9, 0.
import type { HotbarEntry } from '../../../shared/rules-api.ts';
import { SFX } from '../../../shared/sfx.ts';
import { AMBIENCES, MUSIC_MOODS, TRACK_IDS } from '../../../shared/audio.ts';

export const COLS = 10;
export const ROWS = 3;
// no Free tab: free entries (Stand up, Stop concentrating, Talk...) sit at the end of Actions; Cantrips lists every cantrip
export const TABS = ['custom', 'action', 'bonus', 'reaction', 'cantrip'] as const;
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
export function page(entries: HotbarEntry[], tab: Exclude<Tab, 'custom'>): Layout {
  const on = (e: HotbarEntry) => (tab === 'cantrip' ? e.kind === 'spell' && !e.slot && !e.innate : tab === 'action' ? e.cost === 'action' || e.cost === 'free' : e.cost === tab);
  const ids: Layout = [...entries.filter(e => on(e) && e.cost !== 'free'), ...entries.filter(e => on(e) && e.cost === 'free')].map(e => e.id);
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

/* The DM tools hotbar: TOOL_PAGES pages of 12 x 3 small slots, each slot a tool id or
   `npc:<libraryId>` (a quick-spawn slot). Page 1 starts with the table tools (map row, then fight and
   rest row), page 2 with the sounds, page 3 with the music (what doesn't fit goes on page 4); the rest start empty. */
export const TOOL_COLS = 12;
export const TOOL_SLOTS = TOOL_COLS * 3;
export const TOOL_PAGES = 5;
const ROW1 = ['reveal', 'hide', 'size', 'revealAll', 'fogAll', 'wall', 'erase', 'prep', 'hidden', 'startFight', 'nextTurn', 'endFight'];
const ROW2 = ['restore', 'shortRest', 'longRest', 'light', 'lightLevel', 'vision', 'low', 'fogAuto', 'door', 'wallLine', 'wallRect', 'kitTile'];
const SOUNDS = SFX.map(s => `sfx:${s}`);
/** The music page (client/src/audio/ui.tsx musicTool): moods, stop, ambience layers, stop, the mixer; then
 *  the built-in tracks on the second row. */
export const MUSIC = [...MUSIC_MOODS.map(m => `music:${m}`), 'music:stop', ...AMBIENCES.map(m => `amb:${m}`), 'amb:stop', 'music:mixer', ...TRACK_IDS.map(m => `music:${m}`)];
// map drawing (client/src/draw): the tools, then the layer switch (everyone / DM only); page 1, row 3
const DRAW = ['draw_pen', 'draw_line', 'draw_rect', 'draw_circle', 'draw_text', 'draw_template', 'draw_measure', 'draw_erase', 'draw_layer'];
// surfaces on the ground (optional rule): the brush and what it puts down; page 1, row 3 after the drawing tools
const SURFACE = ['surface', 'surfaceKind'];
// the Show collision switch (map/showCollision.ts); page 1, row 3's last slot
const COLLISION = ['showCollision'];
/** Tools only in the drawer and their group, not on the default pages (page 1 is full): the difficult terrain brush (Scene.rough). */
export const DRAWER_ONLY = ['rough'];
/** Every DM tool (the "All tools" drawer's order). */
export const DM_TOOLS = [...ROW1, ...ROW2, ...DRAW, ...SURFACE, ...COLLISION, ...DRAWER_ONLY, ...SOUNDS, ...MUSIC];
export type ToolPages = Layout[];

/** The drawer's groups. A whole group can go onto a slot as `group:<id>`: a dropdown slot that opens its tools.
 *  `npc` lists the NPC library (filled in by the tools bar). */
export const TOOL_GROUPS: { id: string; tools: string[] }[] = [
  { id: 'fog', tools: ['reveal', 'hide', 'size', 'revealAll', 'fogAll', 'fogAuto'] },
  { id: 'walls', tools: ['wall', 'low', 'door', 'erase', 'wallLine', 'wallRect', 'kitTile', ...DRAWER_ONLY, ...COLLISION] },
  { id: 'scene', tools: ['prep', 'hidden'] },
  { id: 'fight', tools: ['startFight', 'nextTurn', 'endFight', 'restore'] },
  { id: 'rest', tools: ['shortRest', 'longRest'] },
  { id: 'light', tools: ['light', 'lightLevel', 'vision'] },
  { id: 'draw', tools: DRAW },
  { id: 'surface', tools: SURFACE },
  { id: 'sfx', tools: SOUNDS },
  { id: 'music', tools: MUSIC.filter(m => m.startsWith('music:')) },
  { id: 'amb', tools: MUSIC.filter(m => m.startsWith('amb:')) },
  { id: 'npc', tools: [] },
];
const GROUP_IDS = TOOL_GROUPS.map(g => `group:${g.id}`);

/** A page holding only sounds is labelled "Sounds" instead of its number. */
export const isSoundPage = (l: Layout) => l.some(Boolean) && l.every(x => !x || x.startsWith('sfx:'));
/** A page holding only music tools is labelled "Music". */
export const isMusicPage = (l: Layout) => l.some(Boolean) && l.every(x => !x || MUSIC.includes(x));

const isTool = (id: unknown): id is string => typeof id === 'string' && (DM_TOOLS.includes(id) || GROUP_IDS.includes(id) || /^npc:./.test(id));
const fit = (l: unknown): Layout => empty(TOOL_SLOTS).map((_, i) => (Array.isArray(l) && isTool(l[i]) ? l[i] : null));

/** Saved pages, fitted to the current size (unknown ids dropped); nothing saved = the default pages. */
export function toolPages(saved?: unknown): ToolPages {
  if (!Array.isArray(saved)) return [fit([...ROW1, ...ROW2, ...empty(TOOL_COLS - ROW2.length), ...DRAW, ...SURFACE, ...COLLISION]),fit(SOUNDS), fit(MUSIC), fit(MUSIC.slice(TOOL_SLOTS)), ...Array.from({ length: TOOL_PAGES - 4 }, () => empty(TOOL_SLOTS))];
  return Array.from({ length: TOOL_PAGES }, (_, p) => fit(saved[p]));
}

const onPage = (pages: ToolPages, p: number, f: (l: Layout) => void) => pages.map((l, i) => (i === p ? (l = l.slice(), f(l), l) : l));

/** Puts `id` into slot `to` of page `p`: from slot `from` of the same page it swaps, otherwise it replaces what was there. */
export const setTool = (pages: ToolPages, p: number, to: number, id: string, from?: number) =>
  onPage(pages, p, l => {
    if (from !== undefined && l[from] === id) [l[from], l[to]] = [l[to], id];
    else l[to] = id;
  });

/** Empties slot `i` of page `p`. */
export const clearTool = (pages: ToolPages, p: number, i: number) => onPage(pages, p, l => (l[i] = null));

/** Adds `id` to the first free slot of page `p` (unchanged when it's there already or the page is full). */
export const addTool = (pages: ToolPages, p: number, id: string) =>
  pages[p].includes(id) || !pages[p].includes(null) ? pages : onPage(pages, p, l => (l[l.indexOf(null)] = id));

export const loadTools = (dm: string) => toolPages(load(`verge.dmtools.${dm}`));
export const saveTools = (dm: string, pages: ToolPages) => save(`verge.dmtools.${dm}`, pages);
export const loadToolPage = (dm: string) => (n => (typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < TOOL_PAGES ? n : 0))(load<number>(`verge.dmtoolpage.${dm}`));
export const saveToolPage = (dm: string, p: number) => save(`verge.dmtoolpage.${dm}`, p);

/* The DM's quick bar (dm/QuickBar.tsx): QUICK_SLOTS slots down the map's left edge, always on screen
   whatever the dock shows. A slot is a tool id or `npc:<libraryId>` (no group dropdowns); a tool sits on
   it at most once. Saved per DM in localStorage `verge.dmquick.<dmId>`. */
export const QUICK_SLOTS = 8;
const QUICK = ['showCollision', 'revealAll', 'fogAll', 'prep', 'hidden', 'startFight', 'nextTurn', 'endFight'];
/** Can this id sit on the quick bar? Any tool or spawn slot, not a whole group. */
export const quickable = (id: unknown): id is string => isTool(id) && !id.startsWith('group:');

/** The saved quick bar fitted to its size (unknown ids and doubles dropped); nothing saved = the defaults. */
export function quickBar(saved?: unknown): Layout {
  if (!Array.isArray(saved)) return QUICK.slice();
  return empty(QUICK_SLOTS).map((_, i) => (quickable(saved[i]) && saved.indexOf(saved[i]) === i ? saved[i] : null));
}

/** Puts `id` into quick slot `to`: a tool already on the bar (or from slot `from`) swaps places, otherwise it replaces what was there. */
export function setQuick(l: Layout, to: number, id: string, from?: number): Layout {
  if (!quickable(id) || to < 0 || to >= l.length) return l;
  const n = l.slice(), at = from !== undefined && n[from] === id ? from : n.indexOf(id);
  if (at >= 0) [n[at], n[to]] = [n[to], id];
  else n[to] = id;
  return n;
}

/** Empties quick slot `i`. */
export const clearQuick = (l: Layout, i: number): Layout => l.map((x, j) => (j === i ? null : x));

export const loadQuick = (dm: string) => quickBar(load(`verge.dmquick.${dm}`));
export const saveQuick = (dm: string, l: Layout) => save(`verge.dmquick.${dm}`, l);
