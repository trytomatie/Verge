// Surfaces like BG3 (optional table rule Settings.surfaces, off by default): fire, water, ice, grease, oil, acid
// and steam lying on the ground, one per cell (Scene.surfaces "x,y" -> Surface). Spells and thrown flasks leave
// them, damage types react with them, and they react with each other:
// - fire lights grease and oil (the whole connected patch catches), and turns water and ice into steam
// - cold freezes water (the whole connected pool) and puts fire out
// - lightning runs through water (the whole connected pool shocks everyone standing in it)
// - water and ice put fire out (steam); grease or oil poured into fire burns
// Steam blocks sight like fog (shared/vision.ts via Scene.obscured), ice and grease are difficult terrain and make
// creatures save or fall prone, fire and acid hurt (server/rules/surfaces.ts). Surfaces count down at each new
// round of a fight; fire burns out, the end of a fight puts out fire and steam, a rest clears the ground.
// This file is pure (no state access): the reaction table, the spell table and flood fills, shared by the server
// and the tests; the client draws Scene.surfaces (client/src/map/surfaces.ts).
import type { Id } from './types.ts';

export type SurfaceKind = 'fire' | 'water' | 'ice' | 'grease' | 'oil' | 'acid' | 'steam';
export const SURFACE_KINDS: SurfaceKind[] = ['fire', 'water', 'ice', 'grease', 'oil', 'acid', 'steam'];
/** A damage type that reacts with what lies on the ground. */
export type Element = 'fire' | 'cold' | 'lightning';

/** One cell's surface. `r` = rounds left; `dc` = the save DC to keep standing (grease); `by` = who made it (damage
 *  is theirs); `from` = the spell effect it belongs to (Grease, Sleet Storm: their own zone does the saves). */
export interface Surface {
  k: SurfaceKind;
  r: number;
  dc?: number;
  by?: Id;
  from?: Id;
}
export type SurfaceMap = Record<string, Surface>;

/** How many rounds a surface lasts unless the spell says otherwise. */
export const SURFACE_ROUNDS: Record<SurfaceKind, number> = { fire: 3, steam: 2, acid: 3, water: 10, ice: 10, grease: 10, oil: 10 };
/** Moving into these cells costs double. */
export const SLOW_SURFACES: SurfaceKind[] = ['ice', 'grease'];
/** What a surface does to a creature entering it or starting its turn in it. */
export const SURFACE_HARM: Partial<Record<SurfaceKind, { dmg?: string; type?: string; save?: 'dex'; dc?: number; cond?: string }>> = {
  fire: { dmg: '1d6', type: 'fire' },
  acid: { dmg: '1d4', type: 'acid' },
  ice: { save: 'dex', dc: 10, cond: 'prone' },
  grease: { save: 'dex', dc: 10, cond: 'prone' },
};
/** Lightning running through water: a CON save against the caster's DC, 2d6 lightning and no reactions on a fail,
 *  half the damage on a success. Cold freezing water: a DEX save or restrained until the end of its next turn. */
export const SHOCK_DMG = '2d6';

/** Spells that leave a surface (every fire, cold or lightning spell also reacts with what is there: that comes
 *  from its damage type). `rounds` overrides the surface's own; `area` = an aimed area for a spell the data
 *  keeps as utility (Create or Destroy Water). Area spells cover their area, others the target's squares. */
export const SURFACE_SPELLS: Record<string, { leave: SurfaceKind; rounds?: number; area?: { shape: 'cube' | 'circle'; size: number }; looks?: boolean }> = {
  grease: { leave: 'grease', looks: true }, // looks: the surface is its look on the map (the zone's wash isn't drawn)
  'create or destroy water': { leave: 'water', area: { shape: 'cube', size: 30 } },
  'sleet storm': { leave: 'ice' },
  'ice storm': { leave: 'ice', rounds: 2 }, // the ground stays icy until the end of the caster's next turn
  'acid splash': { leave: 'acid' },
  "melf's acid arrow": { leave: 'acid' },
};

/** Thrown inventory things (shared/hotbar.ts throwables): what they leave on the target's square or set off. */
export const SURFACE_THROWN: { re: RegExp; leave?: SurfaceKind; element?: Element }[] = [
  { re: /alchemist'?s? fire/i, leave: 'fire' },
  { re: /\bacid\b/i, leave: 'acid' },
  { re: /\boil\b/i, leave: 'oil' },
  { re: /\btorch/i, element: 'fire' },
];
export const thrownSurface = (item: string) => SURFACE_THROWN.find(x => x.re.test(item));

/** The element a damage type brings (fire, cold, lightning), if any. */
export const elementOf = (type?: string): Element | undefined => (type === 'fire' || type === 'cold' || type === 'lightning' ? type : undefined);

/** What happened, cell lists ("x,y"): the server hurts or saves the creatures standing there and logs it. */
export interface Reacted {
  ignited: string[]; // grease or oil that caught fire (creatures there burn at once)
  steamed: string[]; // water or ice that boiled into steam, fire put out by water
  frozen: string[]; // water frozen by cold (creatures there save or are stuck)
  shocked: string[]; // water lightning ran through (creatures there save or are shocked)
  doused: string[]; // fire put out
  left: string[]; // cells that got the left surface
}

const near4 = (k: string) => {
  const i = k.indexOf(','), x = +k.slice(0, i), y = +k.slice(i + 1);
  return [`${x + 1},${y}`, `${x - 1},${y}`, `${x},${y + 1}`, `${x},${y - 1}`];
};

/** Every cell connected (side by side) to the seeds through surfaces of these kinds, seeds included. */
export function connected(map: SurfaceMap, seeds: string[], kinds: SurfaceKind[]): string[] {
  const seen = new Set<string>(), todo = seeds.filter(k => map[k] && kinds.includes(map[k].k));
  for (const k of todo) seen.add(k);
  while (todo.length) {
    for (const n of near4(todo.pop()!)) {
      if (seen.has(n) || !map[n] || !kinds.includes(map[n].k)) continue;
      seen.add(n);
      todo.push(n);
    }
  }
  return [...seen];
}

export interface SurfaceInput {
  element?: Element; // a damage type hitting these cells
  leave?: SurfaceKind; // a surface put on them (after the element reacted)
  rounds?: number;
  dc?: number;
  by?: Id;
  from?: Id;
}

/** An element hits these cells and/or a surface is left on them. Changes `map` in place. */
export function applySurface(map: SurfaceMap, cells: string[], inp: SurfaceInput): Reacted {
  const out: Reacted = { ignited: [], steamed: [], frozen: [], shocked: [], doused: [], left: [] };
  const meta = { ...(inp.by ? { by: inp.by } : {}), ...(inp.from ? { from: inp.from } : {}) };
  const put = (k: string, kind: SurfaceKind, rounds?: number) => void (map[k] = { k: kind, r: rounds ?? SURFACE_ROUNDS[kind], ...meta, ...(inp.dc && kind === 'grease' ? { dc: inp.dc } : {}) });
  const at = (k: string) => map[k]?.k;
  const ignite = (seeds: string[]) => {
    for (const k of connected(map, seeds, ['grease', 'oil'])) {
      put(k, 'fire');
      out.ignited.push(k);
    }
  };
  const steam = (k: string) => {
    if (at(k) === 'fire') out.doused.push(k);
    put(k, 'steam');
    out.steamed.push(k);
  };
  const el = inp.element;
  if (el === 'fire') {
    for (const k of cells) if (at(k) === 'water' || at(k) === 'ice') steam(k);
    ignite(cells.filter(k => at(k) === 'grease' || at(k) === 'oil'));
  } else if (el === 'cold') {
    for (const k of cells) {
      if (at(k) !== 'fire') continue;
      delete map[k];
      out.doused.push(k);
    }
    for (const k of connected(map, cells, ['water'])) {
      put(k, 'ice', SURFACE_ROUNDS.ice);
      out.frozen.push(k);
    }
  } else if (el === 'lightning') {
    out.shocked.push(...connected(map, cells, ['water']));
  }
  const kind = inp.leave;
  if (kind) {
    const lights: string[] = [];
    for (const k of cells) {
      const was = at(k);
      if (kind === 'fire') {
        if (was === 'grease' || was === 'oil') lights.push(k);
        else if (was === 'water' || was === 'ice') steam(k);
        else (put(k, 'fire', inp.rounds), out.left.push(k));
      } else if (kind === 'water' || kind === 'ice') {
        if (was === 'fire') steam(k);
        else if (kind === 'water' && was === 'ice') continue; // water on ice stays ice
        else (put(k, kind, inp.rounds), out.left.push(k));
      } else if (kind === 'grease' || kind === 'oil') {
        if (was === 'fire') (put(k, 'fire'), out.ignited.push(k)); // poured into the fire: it burns
        else (put(k, kind, inp.rounds), out.left.push(k));
      } else if (kind === 'acid') {
        if (was !== 'fire') (put(k, 'acid', inp.rounds), out.left.push(k));
      } else (put(k, kind, inp.rounds), out.left.push(k));
    }
    ignite(lights);
  }
  return out;
}

/** A new round: every surface counts down; returns the cells that faded (fire burnt out). */
export function tickSurfaces(map: SurfaceMap): string[] {
  const gone: string[] = [];
  for (const [k, sf] of Object.entries(map)) if (--sf.r <= 0) (delete map[k], gone.push(k));
  return gone;
}

/** The cells a token stands on (any part of it; tiny creatures still stand on one cell). */
export function cellsUnder(t: { x: number; y: number; size: number }): string[] {
  const n = Math.max(1, Math.ceil(t.size)), x0 = Math.floor(t.x), y0 = Math.floor(t.y), out: string[] = [];
  for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) out.push(`${x0 + dx},${y0 + dy}`);
  return out;
}

/** The surfaces under a token, one entry per kind (the first cell found of each). */
export function surfacesUnder(map: SurfaceMap | undefined, t: { x: number; y: number; size: number }): Map<SurfaceKind, Surface> {
  const out = new Map<SurfaceKind, Surface>();
  if (!map) return out;
  for (const k of cellsUnder(t)) {
    const sf = map[k];
    if (sf && !out.has(sf.k)) out.set(sf.k, sf);
  }
  return out;
}

/** Counts per kind, for the AI's table summary: "fire 12 cells around (5,4), ...". */
export function surfaceSummary(map: SurfaceMap | undefined): { kind: SurfaceKind; cells: number; box: [number, number, number, number]; rounds: number }[] {
  const by = new Map<SurfaceKind, { cells: number; box: [number, number, number, number]; rounds: number }>();
  for (const [k, sf] of Object.entries(map || {})) {
    const i = k.indexOf(','), x = +k.slice(0, i), y = +k.slice(i + 1);
    const g = by.get(sf.k);
    if (!g) by.set(sf.k, { cells: 1, box: [x, y, x, y], rounds: sf.r });
    else {
      g.cells++;
      g.box = [Math.min(g.box[0], x), Math.min(g.box[1], y), Math.max(g.box[2], x), Math.max(g.box[3], y)];
      g.rounds = Math.max(g.rounds, sf.r);
    }
  }
  return SURFACE_KINDS.filter(k => by.has(k)).map(kind => ({ kind, ...by.get(kind)! }));
}
