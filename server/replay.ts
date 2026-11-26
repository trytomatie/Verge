// Fight replay: while a fight is on, the table records a small step after every action and at every turn
// change: token positions, HP, conditions, whose turn it is and the log lines of that step. The last
// FIGHTS_KEEP fights stay in GameState.fights (saved with the game, undone with it). Players get them only
// through view.ts fightFor (what they saw then, no secret lines); the client draws them with the map renderer
// (shared/replay.ts replayState).
import { portraitOf } from '../shared/portrait.ts';
import type { Fight, FightToken, GameState, Id, LogEntry } from '../shared/types.ts';
import { packKeys } from '../shared/grid.ts';
import { visionMatters } from '../shared/vision.ts';
import { tokenVisible, visionOf } from './view.ts';

// Size caps: the fights ride in every undo snapshot and save, so they stay small (a step is ~1 KB with ten
// creatures; a usual fight is under 100 steps).
export const FIGHTS_KEEP = 3;
export const FRAMES_KEEP = 300; // steps per fight; the oldest go first
export const FRAMES_TOTAL = 500; // steps over all kept fights; older fights go first (the newest stays)
const LOG_PER_STEP = 30;

let fightN = 0;

/** The fight being recorded: the newest one, until it ends. */
export const openFight = (s: GameState): Fight | undefined => {
  const f = s.fights?.at(-1);
  return f && !f.end ? f : undefined;
};

/** A fight just started (table.ts act): a new recording; lines after `logFrom` belong to its first step. */
export function beginFight(s: GameState, logFrom: number) {
  const sc = s.scenes[s.activeScene];
  if (!sc || !s.combat) return;
  if (openFight(s)) finishFight(s);
  const f: Fight = { id: `f${Date.now().toString(36)}${(fightN++).toString(36)}`, scene: sc.id, name: sc.name, grid: { ...sc.grid }, start: Date.now(), logN: logFrom, cast: {}, frames: [] };
  if (sc.map) f.map = { ...sc.map };
  (s.fights ||= []).push(f);
  recordStep(s);
  trim(s);
}

/** Records a step of the running fight if anything changed (positions, HP, conditions, the turn) or new log
 *  lines came. Called after every action (table.ts) and at turn changes (rules/combat.ts advance, startTurn). */
export function recordStep(s: GameState) {
  const f = openFight(s), cb = s.combat;
  if (!f || !cb || s.activeScene !== f.scene) return;
  push(s, f, cb.round, cb.order[cb.turn]?.tokenId);
}

/** The fight ended (table.ts act): a last step, the fog as it is now, and the end time. */
export function finishFight(s: GameState) {
  const f = openFight(s);
  if (!f) return;
  if (s.activeScene === f.scene) push(s, f, f.frames.at(-1)?.round ?? 1, undefined);
  const sc = s.scenes[f.scene];
  if (sc?.fog) f.fog = packKeys(sc.fog.revealed, sc.grid.cols, sc.grid.rows);
  f.end = Date.now();
  if (!f.frames.length) s.fights = s.fights!.filter(x => x !== f);
}

const logLine = (e: LogEntry): LogEntry => {
  const out: LogEntry = { n: e.n, t: e.t, kind: e.kind, text: e.text };
  if (e.key) out.key = e.key;
  if (e.params) out.params = e.params;
  if (e.who) out.who = e.who;
  if (e.secret) out.secret = true;
  return out;
};

function push(s: GameState, f: Fight, round: number, turn: Id | undefined) {
  const sc = s.scenes[f.scene];
  const seated = Object.values(s.players).filter(p => !p.lobby);
  let players: { id: Id; who: { role: 'player'; id: Id }; vis: ReturnType<typeof visionOf> }[] | undefined; // made on first need (sight is the costly part)
  const sightOf = () => (players ||= seated.map(p => {
    const who = { role: 'player', id: p.id } as const;
    return { id: p.id, who, vis: visionOf(s, who) };
  }));
  const sight = visionMatters(sc); // walls or darkness: each player sees what their own PCs see
  const tokens: FightToken[] = [];
  for (const t of Object.values(sc.tokens)) {
    const c = t.charId ? s.characters[t.charId] : undefined;
    if (!c) continue; // markers and loot piles
    f.cast[t.id] = { name: c.sheet.name, kind: c.kind, side: c.side, size: t.size, ...(c.sheet.sprite ? { sprite: c.sheet.sprite } : {}), ...(portraitOf(c) ? { portrait: portraitOf(c) } : {}) };
    const ft: FightToken = { id: t.id, x: t.x, y: t.y, hp: c.sheet.hp.cur, max: c.sheet.hp.max };
    if (t.facing) ft.f = t.facing;
    if (c.conditions.length) ft.c = [...c.conditions];
    if (!tokenVisible(s, t.id, undefined, null)) ft.see = 0; // hidden, under the fog, behind the curtain
    else if (sight && seated.length && c.kind !== 'pc') { // PCs: every player sees them
      const see = sightOf().filter(p => tokenVisible(s, t.id, p.who, p.vis)).map(p => p.id);
      if (see.length < seated.length) ft.see = see.length ? see : 0;
    }
    tokens.push(ft);
  }
  const log = s.log.filter(e => e.n > f.logN).slice(-LOG_PER_STEP).map(logLine);
  f.logN = s.logN;
  const prev = f.frames.at(-1);
  if (!log.length && prev && prev.round === round && prev.turn === turn && JSON.stringify(prev.tokens) === JSON.stringify(tokens)) return;
  f.frames.push({ round, ...(turn ? { turn } : {}), tokens, log });
  if (f.frames.length > FRAMES_KEEP) f.frames.splice(0, f.frames.length - FRAMES_KEEP);
  trim(s);
}

/** Drops the oldest fights past FIGHTS_KEEP, or while all their steps together are over FRAMES_TOTAL. */
function trim(s: GameState) {
  const list = s.fights || [];
  let total = list.reduce((n, f) => n + f.frames.length, 0);
  while (list.length > 1 && (list.length > FIGHTS_KEEP || total > FRAMES_TOTAL)) total -= list.shift()!.frames.length;
}
