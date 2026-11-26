// The map in words, for the AI DM's look_at_table: one short line per creature on the active scene, built from
// the same engine functions the rules use, so it never disagrees with them: the named area it stands in
// (shared/areas.ts), who is next to it / in its reach (core gap + opportunity reachOf), its nearest foes with
// the distance (boxFeet, fine scenes too), whether each foe sees it (vision sees), its cover from that foe
// (core coverAc, as in the attack roll; no line of sight = full cover, as the attack refusal), and the light it
// stands in. During a fight creatures near the action get the full line, the rest only area and light; out of a
// fight a shorter form (nearest foe, no cover). Empty parts are left out, empty lines too.
import type { Character, GameState, Scene, Token } from '../shared/types.ts';
import { boxesSee, lightLevels, sees } from '../shared/vision.ts';
import { footprint } from '../shared/collision.ts';
import { keySet } from '../shared/grid.ts';
import { fmtDist } from '../shared/units.ts';
import { areasAt } from '../shared/areas.ts';
import { adjFt, bodies, coverAc, gap, has, hostile, isOut } from './rules/core.ts';
import { reachOf } from './rules/opportunity.ts';
import { areaLine } from './areas-mcp.ts';
import { encounterLines } from './encounters.ts';

type Body = { t: Token; c: Character };
const NEAR_FT = 60; // a foe this close puts a creature "near the action"
const FOES_FIGHT = 3, FOES_CALM = 1;
const ft = (n: number) => fmtDist(n, 'ft', 'en'); // the AI reads feet

/** The light a creature stands in, if it isn't bright: magical darkness, fog, darkness or dim light. */
function lightOf(s: GameState, sc: Scene, t: Token, levels: Uint8Array | null): string {
  const cells = footprint(Math.round(t.x), Math.round(t.y), t.size).filter(([x, y]) => x >= 0 && y >= 0 && x < sc.grid.cols && y < sc.grid.rows);
  const dark = sc.obscured?.dark?.length ? keySet(sc.obscured.dark) : null, fog = sc.obscured?.fog?.length ? keySet(sc.obscured.fog) : null;
  if (dark && cells.some(([x, y]) => dark.has(`${x},${y}`))) return 'magical darkness';
  if (fog && cells.some(([x, y]) => fog.has(`${x},${y}`))) return 'in fog';
  if (!levels) return '';
  const best = Math.max(0, ...cells.map(([x, y]) => levels[y * sc.grid.cols + x]));
  return best === 0 ? 'darkness' : best === 1 ? 'dim light' : '';
}

/** One foe as seen from `me`: "Archer 25 ft, sees it, half cover" (cover only in a fight). */
function foeText(s: GameState, sc: Scene, me: Body, f: Body, fight: boolean): string {
  const bits = [`${f.c.sheet.name} ${ft(gap(s, me.t, f.t))}`];
  if (!boxesSee(sc, f.t, me.t)) bits.push('full cover');
  else {
    bits.push(sees(s, f.c, f.t, me.t) ? 'sees it' : "can't see it");
    if (fight) {
      const cover = coverAc(s, f.c, f.t, me.c, me.t);
      if (cover) bits.push(cover >= 5 ? 'three-quarters cover' : 'half cover');
    }
  }
  return bits.join(', ');
}

/** The creature lines ("Where ...:" and one "- " line each), or [] when there is nothing to say; `only` = one token's line. */
export function whereLines(s: GameState, only?: string): string[] {
  const sc = s.scenes[s.activeScene];
  if (!sc) return [];
  const all = bodies(s).filter(b => !has(b.c, 'dead'));
  if (!all.length) return [];
  const fight = !!s.combat;
  const turn = s.combat?.order[s.combat.turn]?.tokenId;
  const levels = (sc.light || 'bright') !== 'bright' ? lightLevels(s, sc) : null;
  const near = adjFt(s);
  const out: string[] = [];
  for (const me of all) {
    if (only && me.t.id !== only) continue;
    const others = all.filter(o => o !== me).map(o => ({ o, d: gap(s, me.t, o.t) })).sort((a, b) => a.d - b.d);
    const foes = others.filter(x => hostile(me.c, x.o.c) && !isOut(x.o.c));
    const full = !fight || me.t.id === turn || foes.some(x => x.d <= NEAR_FT);
    const areas = areasAt(sc, me.t).map(a => a.name);
    const tags = [isOut(me.c) ? 'down' : '', areas.length ? `in ${areas.join(', ')}` : ''].filter(Boolean);
    const parts: string[] = [];
    if (full) {
      const reach = Math.max(near, reachOf(me.c));
      const next = others.filter(x => x.d <= near).map(x => x.o.c.sheet.name);
      const inReach = others.filter(x => x.d > near && x.d <= reach).map(x => x.o.c.sheet.name);
      if (next.length) parts.push(`next to ${next.join(', ')}`);
      if (inReach.length) parts.push(`in reach ${inReach.join(', ')}`);
      for (const x of foes.slice(0, fight ? FOES_FIGHT : FOES_CALM)) parts.push(foeText(s, sc, me, x.o, fight));
    }
    const light = lightOf(s, sc, me.t, levels);
    if (light) parts.push(light);
    if (!tags.length && !parts.length) continue;
    out.push(`- ${me.c.sheet.name}${tags.length ? ` (${tags.join(', ')})` : ''}${parts.length ? `: ${parts.join('; ')}` : ''}`);
  }
  if (!out.length) return [];
  const head = fight
    ? 'Where (engine view; next to = within 5 ft, in reach = its longer reach; per foe: distance, whether that foe sees it, its cover from that foe):'
    : 'Where (engine view; per creature its nearest foe and whether that foe sees it):';
  return [head, ...out];
}

/** Everything look_at_table says about the active scene's layout beyond the token list: named areas, where each
 *  creature stands, and the prepared fights. One call from look(), so its own code stays put. */
export function sceneWords(s: GameState): string[] {
  const sc = s.scenes[s.activeScene];
  if (!sc) return [];
  return [areaLine(sc), collisionLine(sc), ...whereLines(s), ...encounterLines(s)].filter(Boolean);
}

/** A map without walls or doors: what the picture shows (houses, rocks) blocks nothing, so the AI shouldn't steer
 *  around it or think a token stands "inside" a building. */
export const collisionLine = (sc: GameState['scenes'][string]) =>
  sc.walls?.length || sc.doors?.length ? '' : 'Collision: none drawn on this map. Buildings and objects in the picture block nothing; any free square is fine to stand on.';
