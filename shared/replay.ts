// Fight replay on the client: a recorded fight (server/replay.ts, filtered by view.ts fightFor) turned into a
// game state the map renderer draws like the live table, one step at a time.
import type { Character, Fight, FightFrame, GameState, Scene, Sheet, Token } from './types.ts';
import { unpackKeys } from './grid.ts';
import type { GameEvent } from './protocol.ts';

/** Replay characters get their own ids, so nothing of the live sheets (actions, spells) shows. */
export const replayChar = (tokenId: string) => `replay:${tokenId}`;

function sheetOf(name: string, hp: number, max: number, sprite?: string, portrait?: string): Sheet {
  return {
    name, sprite, portrait, level: 0, abilities: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 }, ac: 0, speed: 0, initBonus: 0,
    hp: { cur: hp, max, temp: 0 }, saves: {}, saveProf: [], skills: {}, attacks: [], spells: [], features: [], inventory: [], gold: 0,
  };
}

/** The table as it was at step `i` of the fight: the fight's scene (the live one when it is still there: walls,
 *  doors and fog as now; else the recorded map and end fog) with the step's tokens, HP, conditions and turn.
 *  The live drawings, spell areas and sight limits are left out. */
export function replayState(base: GameState, f: Fight, i: number): GameState {
  const fr = f.frames[Math.max(0, Math.min(f.frames.length - 1, i))];
  const live = base.scenes[f.scene];
  const sc: Scene = live
    ? { ...live, tokens: {}, drawings: undefined, zones: undefined, vis: undefined }
    : { id: f.scene, name: f.name, map: f.map, grid: f.grid, tokens: {}, ...(f.fog !== undefined ? { fog: { revealed: unpackKeys(f.fog, f.grid.cols) } } : {}) };
  const characters: Record<string, Character> = {};
  for (const ft of fr?.tokens || []) {
    const cast = f.cast[ft.id];
    if (!cast) continue;
    const id = replayChar(ft.id);
    const t: Token = { id: ft.id, charId: id, x: ft.x, y: ft.y, size: cast.size, ...(ft.f ? { facing: ft.f } : {}), ...(ft.see === 0 ? { hidden: true } : {}) };
    sc.tokens[ft.id] = t;
    characters[id] = { id, kind: cast.kind, side: cast.side, sheet: sheetOf(cast.name, ft.hp ?? 0, ft.max ?? 0, cast.sprite, cast.portrait), conditions: ft.c || [] };
  }
  const order = Object.keys(sc.tokens).map(tokenId => ({ tokenId, init: 0 }));
  const turn = fr?.turn ? order.findIndex(o => o.tokenId === fr.turn) : -1;
  return {
    ...base,
    activeScene: sc.id,
    scenes: { [sc.id]: sc },
    characters,
    combat: { round: fr?.round || 1, turn, order, economy: {} },
    talk: null,
  };
}

/** The hits and heals between two steps, as the map's damage events. Players get NPC HP as a percentage
 *  (view.ts fightFor): then no number (`dm` false). */
export function stepEvents(f: Fight, prev: FightFrame | undefined, next: FightFrame | undefined, dm: boolean): GameEvent[] {
  if (!prev || !next) return [];
  const before = new Map(prev.tokens.map(t => [t.id, t]));
  const out: GameEvent[] = [];
  for (const t of next.tokens) {
    const p = before.get(t.id);
    if (!p || p.hp === undefined || t.hp === undefined || p.hp === t.hp) continue;
    const exact = dm || f.cast[t.id]?.kind === 'pc';
    out.push({ type: 'damage', token: t.id, amount: Math.abs(t.hp - p.hp), ...(t.hp > p.hp ? { heal: true } : {}), ...(exact ? {} : { noNum: true }) });
  }
  return out;
}
