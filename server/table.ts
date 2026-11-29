// The table: applies actions to the game state and reports changes and events.
// Every change goes through act(): clients, the DM and the AI (MCP) all use the same handlers.
import type { Action, GameEvent } from '../shared/protocol.ts';
import { hasRaceTrait } from '../shared/races.ts';
import type { Actor, Character, GameState, Id, LogEntry, Scene, Token } from '../shared/types.ts';
import { SFX, type SfxName } from '../shared/sfx.ts';
import { cryptoRng, roll, type Rng } from './dice.ts';
import { rulesHandlers } from './rules/index.ts';
import { sceneHandlers } from './scenes.ts';
import { drawingHandlers } from './drawings.ts';
import { handoutHandlers } from './handouts.ts';
import { rewardHandlers } from './rewards.ts';
import { journalHandlers, metNpc } from './journal.ts';
import { libraryHandlers } from './library.ts';
import { chatHandlers } from './chat.ts';
import { askHandlers } from './ask.ts';
import { memoryHandlers } from './memory.ts';
import { dmToolHandlers, trackHints, trackPace } from './dmtools.ts';
import { jobHandlers } from './jobs.ts';
import { shopHandlers } from './shop.ts';
import { lobbyHandlers } from './lobby.ts';
import { audioHandlers } from './audio.ts';
import { lightHandlers } from './light.ts';
import { areaHandlers } from './areas.ts';
import { encounterHandlers, fireTriggers, triggerSnap } from './encounters.ts';
import { streamHandlers } from './stream.ts';
import { askSceneChange, sceneReadyHandlers } from './sceneready.ts';
import { timeHandlers } from './time.ts';
import { provokingWalk } from './rules/opportunity.ts';
import { advance } from './rules/combat.ts';
import { moveHooks, spellHooks, stuckBy } from './rules/core.ts';
import { battleAfter } from './rules/bactions.ts';
import { sizeSquares } from '../shared/statblock.ts';
import { cellFeet, cellsToSquares, perSquare, sizeCells } from '../shared/grid.ts';
import { english, msg, parseMsg, type Params } from '../shared/i18n/index.ts';
import { blockingWalls, crowd, findPath, lineCrosses, moveCost, moveFeet, segmentClear } from '../shared/collision.ts';
import { arrivalSquares } from '../shared/scenes.ts';
import { crawlCost, moveSpeed } from '../shared/spells.ts';
import { cleanSpriteId } from '../shared/look.ts';
import { actingChar, holderOf } from '../shared/hotbar.ts';
import { liftFog } from './sight.ts';
import { actionEmote } from '../shared/speech.ts';
import { editDoors } from '../shared/doors.ts';
import { syncItems } from '../shared/magic.ts';
import { syncZones } from './rules/zones.ts';
import { talkAfter } from './rules/talk.ts';
import { itemsAfter } from './rules/items.ts';
import { beginFight, finishFight, openFight, recordStep } from './replay.ts';
import { carryOf, carryOver } from './undo.ts';
import { checkAction } from './validate.ts';
import { sameSiteImage } from '../shared/portrait.ts';
import { aiGrantCheck, grantHandlers, holdGrant } from './aigrants.ts';

export interface Ctx {
  state: GameState;
  actor: Actor;
  rng: Rng;
  emit(e: GameEvent): void;
  log(kind: LogEntry['kind'], text: string, extra?: Partial<LogEntry>): LogEntry;
  /** No DM at all right now: no human DM connected and the AI DM away (TableOpts.dmAway; false when unknown). */
  dmAway: boolean;
}

/** A handler returns nothing (ok), an error message, or { data } to hand back to the caller. Refusals people
 *  see are keyed: return refuse(key, params) (English comes from shared/i18n/en.ts). */
export type Result = void | string | { data: unknown };
export type Handler = (ctx: Ctx, a: any) => Result;
/** A keyed refusal: still a string (so every `typeof r === 'string'` check holds), unpacked by act(). */
export const refuse = (key: string, params?: Params) => msg(key, params);
export type ActResult = { ok: boolean; error?: string; errorKey?: string; errorParams?: Params; data?: unknown };

const LOG_KEEP = 300;
const UNDO_KEEP = 40;
// Frequent, harmless actions don't get an undo step each.
const NO_UNDO = new Set(['move', 'say', 'talkExpire', 'ping', 'roll', 'undo', 'redo', 'sfx', 'emote', 'measure', 'dmChat', 'aiReply', 'askDm', 'answerAsk', 'jobAdd', 'jobClaim', 'jobDone', 'jobFail', 'jobCancel', 'jobRetry',
  // memory: the AI writes it often, and its steps must not stand between the DM and the fight's undo
  'memoryRemember', 'memoryFeel', 'memoryForget', 'memoryEdit', 'memorySummary', 'memoryMoment', 'memoryStageCheck', 'memoryTraits',
  // the AI's topic notes (server/dmtools.ts), same reason
  'topicNote', 'ruling',
  // the Twitch chat hooks (server/stream.ts): chat must not fill the undo list
  'streamLog', 'cheer',
  // moving the calendar clock widget (server/time.ts): layout, not a game step
  'placeClock']);
// While the DM has the curtain down (settings.prep) players wait: nothing they do on the map goes through.
// Their sheet, the shop, chat and the scene ready check still work.
const CURTAIN_LOCKED = new Set(['move', 'use', 'ready', 'creative', 'react', 'nextTurn', 'joinFight', 'rollInitiative', 'deathSave', 'door', 'ping', 'emote',
  'talk', 'talkReply', 'lootPile', 'dropItem', 'draw', 'measure']);

/* ------------------------------------------------------------ helpers (used by rules too) */

/** Squares "x,y" inside the scene's grid, normalised; [] when absent, null when anything is off. */
function squares(sc: Scene, list: unknown): string[] | null {
  if (list === undefined) return [];
  if (!Array.isArray(list)) return null;
  const out: string[] = [];
  for (const k of list) {
    const m = /^\s*(-?\d+)\s*,\s*(-?\d+)\s*$/.exec(String(k));
    if (!m || +m[1] < 0 || +m[2] < 0 || +m[1] >= sc.grid.cols || +m[2] >= sc.grid.rows) return null;
    out.push(`${+m[1]},${+m[2]}`);
  }
  return out;
}

export const isDmSide = (a: Actor) => a.role === 'dm' || a.role === 'ai';
export const scene = (s: GameState) => s.scenes[s.activeScene];
export const tokenOf = (s: GameState, id: Id): Token | undefined => scene(s)?.tokens[id];
export const charOfToken = (s: GameState, id: Id): Character | undefined => {
  const t = tokenOf(s, id);
  return t?.charId ? s.characters[t.charId] : undefined;
};
export const tokenOfChar = (s: GameState, charId: Id): Token | undefined =>
  Object.values(scene(s)?.tokens || {}).find(t => t.charId === charId);
/** Makes `id` the active scene. With `party`, the PCs standing on the scene left behind come along, and the
 *  creatures they command (a familiar, a steed, other summons: Character.owner): their tokens move to the new
 *  scene's entry (or middle), next to each other (shared/scenes.ts arrivalSquares). Returns how many PCs came. */
export function switchScene(s: GameState, id: Id, party: boolean) {
  const from = scene(s), to = s.scenes[id];
  s.activeScene = id;
  if (!party || !from || from === to) return 0;
  const pcOf = (charId: Id | undefined, depth = 0): Character | undefined => {
    const c = charId ? s.characters[charId] : undefined;
    return !c || depth > 5 ? undefined : c.kind === 'pc' ? c : c.owner && c.owner !== c.id ? pcOf(c.owner, depth + 1) : undefined;
  };
  const pcs = Object.values(from.tokens).filter(t => t.charId && s.characters[t.charId]?.kind === 'pc');
  const here = new Set(pcs.map(t => t.charId));
  // a companion comes with its PC (one on this scene); a summon left on another scene stays there
  const followers = Object.values(from.tokens).filter(t => !here.has(t.charId) && here.has(pcOf(t.charId)?.id));
  const moving = [...pcs, ...followers];
  const coming = new Set(moving.map(t => t.charId));
  for (const t of Object.values(to.tokens)) if (coming.has(t.charId)) delete to.tokens[t.id]; // left here last time
  // sizes follow the new scene's unit (a medium PC is 1 square, or 5 cells on a fine scene)
  const sizes = moving.map(t => sizeCells(cellsToSquares(t.size, from.grid), to.grid));
  const spots = arrivalSquares(to, sizes, Object.values(to.tokens));
  moving.forEach((t, i) => {
    delete from.tokens[t.id];
    to.tokens[t.id] = { ...t, ...spots[i], size: sizes[i], seenAt: undefined };
  });
  return pcs.length;
}

/** Keeps Scene.low a subset of the walls (dropped when empty). */
export function tidyLow(sc: Scene) {
  const walls = new Set(sc.walls || []);
  const low = (sc.low || []).filter(k => walls.has(k));
  if (low.length) sc.low = [...new Set(low)];
  else delete sc.low;
}

export const nameOf = (s: GameState, tokenId: Id) => charOfToken(s, tokenId)?.sheet.name || tokenOf(s, tokenId)?.name || '?';
/** Distance in feet between cells (5e default: diagonals cost the same as straight moves; straight-line
 *  feet on fine scenes, shared/grid.ts). */
export const feet = (s: GameState, ax: number, ay: number, bx: number, by: number) => cellFeet(bx - ax, by - ay, scene(s)?.grid.feet || 5);

/** May this actor control this character? DM and AI: always; players: their own PC and their battle extras. */
export function controls(ctx: Ctx, charId: Id | undefined) {
  if (isDmSide(ctx.actor)) return true;
  if (!charId || ctx.actor.role !== 'player') return false;
  return holderOf(ctx.state, ctx.state.characters[charId]) === ctx.actor.id;
}

/** The character the current combat turn belongs to. */
export function turnChar(s: GameState): Character | undefined {
  const c = s.combat?.order[s.combat.turn];
  return c ? charOfToken(s, c.tokenId) : undefined;
}

/** Speech bubble time, same as the Mithos kit: 6.5 to 20 s by length. */
export const sayMs = (text: string) => Math.max(6500, Math.min(20000, 2500 + text.length * 70));
/** A spoken line whose stage direction names an emote ("*laughs* Fine.", shared/speech.ts) plays it on the speaker. */
export function sayEmote(ctx: Ctx, token: Id | undefined, text: string) {
  const emote = token && actionEmote(text);
  if (emote) ctx.emit({ type: 'emote', token, emote });
}

let idN = 0;
export const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(idN++).toString(36)}`;

/* ------------------------------------------------------------------- core handlers */

export const core: Record<string, Handler> = { // also run by prepared fights (server/encounters.ts)
  move(ctx, a: { token: Id; x: number; y: number; free?: boolean; run?: boolean; force?: boolean; reason?: string }) {
    const s = ctx.state;
    const t = tokenOf(s, a.token);
    if (!t) return refuse('err.noToken');
    const ch = t.charId ? s.characters[t.charId] : undefined;
    if (!controls(ctx, t.charId)) return refuse('err.notYourToken');
    const g = scene(s).grid;
    // free = WASD walking off the grid (positions to 1/100 square, true distance); else snapped squares
    const snap = (v: number) => (a.free ? Math.round(v * 100) / 100 : Math.round(v));
    const x = snap(Number(a.x)), y = snap(Number(a.y));
    if (!(x >= 0 && y >= 0 && x + t.size <= g.cols && y + t.size <= g.rows)) return refuse('err.offMap');
    if (x === t.x && y === t.y) return;
    // no WASD in a fight: fighters move square by square (click to walk); the DM may still nudge
    if (a.free && !isDmSide(ctx.actor) && s.combat?.order.some(o => o.tokenId === t.id)) return refuse('err.noWasdInCombat');
    if (ch && (ch.conditions.includes('down') || ch.conditions.includes('dead')) && !isDmSide(ctx.actor)) return refuse('err.isDown', { name: ch.sheet.name });
    const stuck = ch && !isDmSide(ctx.actor) ? stuckBy(ch) : undefined; // paralyzed, asleep... can't move (the DM may still nudge)
    if (ch && stuck) return refuse('err.stuck', { name: ch.sheet.name, _cond: `cond.${stuck}` });
    // walls: WASD slides in a straight line and stops at one (the client tries another key); clicks walk
    // around them on the shortest path. Where no path leads, the DM's hand picks the token up and sets it down
    // there (`lift`: drawn as a carry, provokes nothing); WASD never goes through, not even for the DM.
    const sc0 = scene(s), from = { x: t.x, y: t.y };
    // sitting on a seat: the move stands it up, and the seat's square doesn't block the way off it
    const seat = t.pose === 'sit' ? Object.values(sc0.tokens).find(k => k.prop?.seat && k.x === t.x && k.y === t.y) : undefined;
    const sc = seat ? { ...sc0, tokens: Object.fromEntries(Object.entries(sc0.tokens).filter(([k]) => k !== seat.id)) } : sc0;
    // a player's fighter walks around enemies (through allies, and through a foe two sizes apart) and never stops on
    // another creature (shared/collision.ts crowd); the DM's drags stay free
    let occupied: ((x: number, y: number) => boolean) | undefined;
    if (ch && ctx.actor.role === 'player' && s.combat?.order.some(o => o.tokenId === t.id)) {
      const others = Object.values(sc.tokens).flatMap(o => {
        const oc = o.id !== t.id && !o.hidden && o.charId ? s.characters[o.charId] : undefined;
        return oc && !oc.conditions.includes('dead') && !oc.conditions.includes('down') ? [{ x: o.x, y: o.y, size: o.size, side: oc.side }] : [];
      });
      const near = crowd({ x: t.x, y: t.y, size: t.size, side: ch.side, nimble: hasRaceTrait(ch.sheet, 'halfling_nimbleness') }, others, perSquare(g));
      if (near.taken(x, y)) return refuse('err.occupied');
      occupied = near.occupied;
    }
    let path: [number, number][] = [[t.x, t.y], [x, y]], lift = false;
    if (!segmentClear(sc, from, { x, y }, t.size) || (occupied && lineCrosses(from, { x, y }, occupied))) {
      const p = a.free ? null : findPath(sc, from, { x, y }, t.size, undefined, occupied);
      if (p) path = p;
      else if (ctx.actor.role !== 'dm' || a.free) return refuse('err.blocked');
      else lift = true;
    }
    const dist = a.free ? Math.hypot(x - t.x, y - t.y) * (g.feet || 5) : moveFeet(sc, path, g.feet || 5, t.size); // difficult terrain costs double
    // In combat players move on their own turn, within their speed (the rules may add Dash etc.).
    if (s.combat && ch && ctx.actor.role === 'player') {
      if (turnChar(s)?.id !== ch.id) return refuse('err.notYourTurn');
      if (s.combat.order[s.combat.turn]?.waiting) return refuse('err.rollInitFirst');
      const eco = s.combat.economy[ch.id];
      const speed = moveSpeed(ch);
      // crawling while prone: one more foot per foot (difficult terrain on top: 3, not 4; shared/collision.ts moveCost)
      const cost = a.free ? dist * crawlCost(ch) : moveCost(sc, path, t.size, crawlCost(ch) > 1);
      if (eco && eco.moved + cost > speed + 0.01) return refuse('err.tooFarLeft', { ft: Math.max(0, (speed - eco.moved) / crawlCost(ch)) });
      if (eco) eco.moved += cost;
    }
    // the AI DM moves a fighter like a player does (on its turn, within its speed, difficult ground, Dash), unless
    // it says why it must go further (force + reason: a DM-only log line); the human DM's drags stay free
    if (s.combat && ch && ctx.actor.role === 'ai' && s.combat.order.some(o => o.tokenId === t.id)) {
      if (a.force) {
        const why = String(a.reason ?? '').trim().slice(0, 200);
        if (!why) return refuse('err.forceReason');
        ctx.log('sys', msg('log.forceMove', { name: ch.sheet.name, why }), { secret: true });
      } else {
        if (turnChar(s)?.id !== ch.id) return refuse('err.moveNotTurn', { name: ch.sheet.name });
        const eco = s.combat.economy[ch.id];
        const speed = moveSpeed(ch), cost = dist * crawlCost(ch);
        if (eco && eco.moved + cost > speed + 0.01) return refuse('err.aiTooFar', { name: ch.sheet.name, ft: Math.max(0, Math.floor((speed - eco.moved) / crawlCost(ch))), d: Math.round(dist) });
        if (eco) eco.moved += cost;
      }
    }
    // in a fight, the creature whose turn it is provokes opportunity attacks when it leaves a reach
    if (s.combat && ch && turnChar(s)?.id === ch.id && !lift) return provokingWalk(ctx, t, path, { free: !!a.free, run: !!a.run });
    const [lx, ly] = path.at(-2)!; // face the way the last step goes
    const facing = Math.abs(x - lx) >= Math.abs(y - ly) ? (x > lx ? 'right' : 'left') : y > ly ? 'down' : 'up';
    ctx.emit({ type: 'walk', token: t.id, path, ...(a.run ? { run: true as const } : {}), ...(lift ? { lift: true as const } : {}) });
    Object.assign(t, { x, y, facing });
    delete t.pose;
    if (!lift) moveHooks.drag?.(ctx, t, path); // a grappler drags the creature it holds (server/rules/bactions.ts)
  },

  /** Sit on a seat object next to you (a bench): the creature moves onto its square, seated, facing the way the
   *  seat faces (a turned bench: its side; else down). Its next move stands it up. In a fight: on your turn, 5 ft. */
  sit(ctx, a: { token: Id; object: Id }) {
    const s = ctx.state, sc = scene(s), g = sc.grid;
    const t = tokenOf(s, a.token), o = tokenOf(s, a.object);
    if (!t || !o) return refuse('err.noToken');
    const ch = t.charId ? s.characters[t.charId] : undefined;
    if (!ch || !controls(ctx, t.charId)) return refuse('err.notYourToken');
    if (!o.prop?.seat) return refuse('err.notASeat');
    if (ch.conditions.includes('down') || ch.conditions.includes('dead')) return refuse('err.isDown', { name: ch.sheet.name });
    const stuck = !isDmSide(ctx.actor) ? stuckBy(ch) : undefined;
    if (stuck) return refuse('err.stuck', { name: ch.sheet.name, _cond: `cond.${stuck}` });
    const n = perSquare(g), ts = t.size || 1;
    const gapX = Math.max(o.x - (t.x + ts), t.x - (o.x + n)), gapY = Math.max(o.y - (t.y + ts), t.y - (o.y + n));
    if (gapX > 0 || gapY > 0) return refuse('err.notNextTo');
    if (Object.values(sc.tokens).some(k => k.id !== t.id && k.pose === 'sit' && k.x === o.x && k.y === o.y)) return refuse('err.seatTaken');
    if (s.combat && ctx.actor.role === 'player') {
      if (turnChar(s)?.id !== ch.id) return refuse('err.notYourTurn');
      const eco = s.combat.economy[ch.id], cost = g.feet || 5;
      if (eco && eco.moved + cost > moveSpeed(ch) + 0.01) return refuse('err.tooFarLeft', { ft: Math.max(0, moveSpeed(ch) - eco.moved) });
      if (eco) eco.moved += cost;
    }
    if (t.x !== o.x || t.y !== o.y) ctx.emit({ type: 'walk', token: t.id, path: [[t.x, t.y], [o.x, o.y]] });
    Object.assign(t, { x: o.x, y: o.y, facing: o.facing === 'left' || o.facing === 'right' ? o.facing : 'down', pose: 'sit' as const });
    ctx.log('act', msg('log.sit', { name: ch.sheet.name, obj: o.name || 'seat' }));
  },

  /** Push a movable map object (Token.prop.movable) one square straight away, or pull it: step one square back
   *  and the object follows into the square you left. The creature must stand next to it; the squares it goes to
   *  must be free (no wall, blocking object or creature). In a fight: on your turn, 5 ft of your movement. */
  shove(ctx, a: { token: Id; object: Id; pull?: boolean }) {
    const s = ctx.state, sc = scene(s), g = sc.grid;
    const t = tokenOf(s, a.token), o = tokenOf(s, a.object);
    if (!t || !o) return refuse('err.noToken');
    const ch = t.charId ? s.characters[t.charId] : undefined;
    if (!ch || !controls(ctx, t.charId)) return refuse('err.notYourToken');
    if (!o.prop?.movable) return refuse('err.notMovable');
    if (ch.conditions.includes('down') || ch.conditions.includes('dead')) return refuse('err.isDown', { name: ch.sheet.name });
    const stuck = !isDmSide(ctx.actor) ? stuckBy(ch) : undefined;
    if (stuck) return refuse('err.stuck', { name: ch.sheet.name, _cond: `cond.${stuck}` });
    // next to it: the object's square touches the creature's box (corners count)
    const n = perSquare(g), ts = t.size || 1;
    const gapX = Math.max(o.x - (t.x + ts), t.x - (o.x + n), -1), gapY = Math.max(o.y - (t.y + ts), t.y - (o.y + n), -1);
    if (gapX > 0 || gapY > 0 || (gapX < 0 && gapY < 0)) return refuse('err.notNextTo');
    const sx = Math.sign(o.x - t.x) * n, sy = Math.sign(o.y - t.y) * n; // the way from the creature to the object
    // a square is free: on the grid, no wall or other blocking object (this one is lifted), no creature on it
    const rest = { ...sc, tokens: Object.fromEntries(Object.entries(sc.tokens).filter(([k]) => k !== o.id)) };
    const walls = new Set(blockingWalls(rest));
    const free = (x: number, y: number, size: number, skip: Id[]) => {
      if (x < 0 || y < 0 || x + size > g.cols || y + size > g.rows) return false;
      for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) if (walls.has(`${x + dx},${y + dy}`)) return false;
      return !Object.values(sc.tokens).some(k => !skip.includes(k.id) && !k.loot && (k.charId || k.prop?.block) && x < k.x + (k.size || 1) && k.x < x + size && y < k.y + (k.size || 1) && k.y < y + size);
    };
    const to = a.pull ? { x: t.x, y: t.y } : { x: o.x + sx, y: o.y + sy };
    const back = a.pull ? { x: t.x - sx, y: t.y - sy } : null;
    if (back && !free(back.x, back.y, ts, [t.id, o.id])) return refuse('err.noRoomBehind');
    if (!a.pull && !free(to.x, to.y, n, [o.id])) return refuse('err.blocked');
    if (s.combat && ctx.actor.role === 'player') {
      if (turnChar(s)?.id !== ch.id) return refuse('err.notYourTurn');
      const eco = s.combat.economy[ch.id], cost = g.feet || 5;
      if (eco && eco.moved + cost > moveSpeed(ch) + 0.01) return refuse('err.tooFarLeft', { ft: Math.max(0, moveSpeed(ch) - eco.moved) });
      if (eco) eco.moved += cost;
    }
    if (back) {
      ctx.emit({ type: 'walk', token: t.id, path: [[t.x, t.y], [back.x, back.y]] });
      Object.assign(t, back);
    }
    ctx.emit({ type: 'walk', token: o.id, path: [[o.x, o.y], [to.x, to.y]] });
    Object.assign(o, to);
    ctx.log('act', msg(a.pull ? 'log.pull' : 'log.push', { name: ch.sheet.name, obj: o.name || 'object' }));
  },

  say(ctx, a: { text: string; token?: Id; as?: string; to?: Id }) {
    const text = String(a.text || '').trim().slice(0, 500);
    if (!text) return refuse('err.nothingToSay');
    const s = ctx.state;
    let token = a.token;
    if (ctx.actor.role === 'player') {
      const mine = actingChar(s, ctx.actor.id); // with battle extras: the one whose turn it is
      token = mine && tokenOfChar(s, mine.id)?.id;
    }
    // `as` (a name to speak under) is the DM side's, for voicing NPCs; a player speaks as their own PC or name
    let who = (isDmSide(ctx.actor) && a.as) || (token ? nameOf(s, token) : ctx.actor.role === 'player' ? s.players[ctx.actor.id]?.name || 'Player' : 'DM');
    // spoken to someone (the Talk action): "Wen → Snikkle", so the AI DM knows who should answer
    if (a.to && tokenOf(s, a.to)) who = `${who} → ${nameOf(s, a.to)}`;
    // a hidden character who speaks out loud gives itself away: shown on the map (else players read words from nobody)
    const spk = token ? tokenOf(s, token) : undefined;
    if (spk?.hidden) spk.hidden = false;
    const pl = ctx.actor.role === 'player' ? { pl: ctx.actor.id } : {}; // a player's words: labelled as theirs for the AI (server/ailog.ts)
    ctx.emit({ type: 'say', token, who, text, ms: sayMs(text), ...pl });
    sayEmote(ctx, token, text);
    ctx.log('say', text, { who, ...pl });
    metNpc(ctx, token); // a library NPC's first words: suggested for the journal's People
  },

  narrate(ctx, a: { text: string; banner?: boolean }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM narrates';
    const text = String(a.text || '').trim();
    if (!text) return 'Nothing to narrate';
    const banner = a.banner !== false;
    if (banner) ctx.state.narration = { text, n: (ctx.state.narration?.n || 0) + 1 };
    ctx.emit({ type: 'narrate', text, banner });
    ctx.log('narr', text);
  },

  roll(ctx, a: { expr: string; label?: string; secret?: boolean; adv?: number; as?: string }) {
    const r = roll(String(a.expr || ''), ctx.rng, { adv: a.adv });
    if (!r) return refuse('err.cantRoll', { expr: String(a.expr) });
    const secret = !!a.secret && isDmSide(ctx.actor);
    // players always roll as themselves (their PC); only the DM side may roll for others
    const pl = ctx.actor.role === 'player' ? ctx.state.players[ctx.actor.id] : undefined;
    const who = pl ? actingChar(ctx.state, pl.id)?.sheet.name || pl.name : a.as || (ctx.actor.role === 'ai' ? 'AI DM' : 'DM');
    const label = String(a.label || r.expr).slice(0, 80);
    ctx.emit({ type: 'roll', who, label, expr: r.expr, dice: r.dice, total: r.total, secret, ...(pl ? { pl: pl.id } : {}) }); // pl: a player's roll (the AI DM's wake limit, server/aidm.ts)
    ctx.log('roll', msg('log.roll', { label, total: r.total, dice: r.dice.join(', ') }), { who, secret });
    return { data: r };
  },

  ping(ctx, a: { x: number; y: number }) {
    const who = ctx.actor.role === 'player' ? ctx.state.players[ctx.actor.id]?.name || 'Player' : 'DM';
    ctx.emit({ type: 'ping', x: Number(a.x), y: Number(a.y), who });
  },

  setHp(ctx, a: { char: Id; hp?: number; delta?: number; temp?: number }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM sets HP';
    const c = ctx.state.characters[a.char];
    if (!c) return 'No such character';
    const hp = c.sheet.hp;
    const next = a.hp ?? hp.cur + Number(a.delta || 0);
    const before = hp.cur;
    hp.cur = Math.max(0, Math.min(hp.max, Math.round(next)));
    if (a.temp !== undefined) hp.temp = Math.max(0, a.temp);
    const tok = tokenOfChar(ctx.state, c.id);
    if (tok && hp.cur !== before) ctx.emit({ type: 'damage', token: tok.id, amount: Math.abs(hp.cur - before), heal: hp.cur > before });
    markDown(ctx, c, hp.cur > 0); // the DM may bring the dead back with HP (temp HP or 0 HP leaves them dead)
  },

  claim(ctx, a: { char: Id }) {
    if (ctx.actor.role !== 'player') return refuse('err.onlyPlayersClaim');
    const s = ctx.state;
    const c = s.characters[a.char];
    if (!c || c.kind !== 'pc') return refuse('err.noChar');
    // a PC held by someone who's offline can be taken over (stale claims must not lock a character);
    // your own PC is always yours to take back (also from someone playing it as a battle extra)
    const holder = holderOf(s, c);
    if (c.player !== ctx.actor.id && holder && holder !== ctx.actor.id && s.players[holder]?.online) return refuse('err.taken', { name: c.sheet.name });
    if (c.kept && c.player && c.player !== ctx.actor.id) return refuse('err.kept', { name: c.sheet.name, player: String(s.players[c.player]?.name) });
    bind(s, ctx.actor.id, c.id);
    ctx.log('sys', msg('log.plays', { player: s.players[ctx.actor.id].name, name: c.sheet.name }));
  },

  /** A player lets go of their character (to pick another; the AI plays it meanwhile). */
  release(ctx) {
    if (ctx.actor.role !== 'player') return refuse('err.onlyPlayersRelease');
    if (!ctx.state.players[ctx.actor.id]?.charId) return refuse('err.noCharacter');
    bind(ctx.state, ctx.actor.id, undefined);
  },

  assign(ctx, a: { player: Id; char?: Id }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM assigns characters';
    if (!ctx.state.players[a.player]) return 'No such player';
    if (a.char && ctx.state.characters[a.char]?.kind !== 'pc') return 'No such character';
    bind(ctx.state, a.player, a.char);
    if (a.char) ctx.state.characters[a.char].kept = true; // the DM's pick lasts: offline or not, it stays theirs until the DM changes it
  },

  /** DM side, during a fight: a player plays this PC too until the fight ends (a battle extra, Combat.extra);
   *  no `player` hands it back (to its own player, or to the AI DM). The player keeps their own PC. */
  assignBattle(ctx, a: { char: Id; player?: Id }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const s = ctx.state, cb = s.combat, c = s.characters[a.char];
    if (!cb) return refuse('err.battleOnly');
    if (!c || c.kind !== 'pc') return refuse('err.noChar');
    const extra = (cb.extra ||= {});
    const was = extra[c.id];
    if (!a.player) {
      if (!was) return refuse('err.notExtra', { name: c.sheet.name });
      delete extra[c.id];
      if (!Object.keys(extra).length) delete cb.extra;
      ctx.log('sys', backMsg(s, c, was));
      return;
    }
    const p = s.players[a.player];
    if (!p || p.lobby) return refuse('err.noPlayer');
    if (c.player === p.id) return refuse('err.ownPc', { player: p.name, name: c.sheet.name });
    if (was === p.id) return refuse('err.alreadyExtra', { player: p.name, name: c.sheet.name });
    // a PC its online player is playing stays theirs (hand it over with assign instead)
    if (!was && c.player && s.players[c.player]?.online) return refuse('err.taken', { name: c.sheet.name });
    extra[c.id] = p.id;
    ctx.log('sys', msg('log.extraGiven', { player: p.name, name: c.sheet.name }));
  },

  placeToken(ctx, a: { charId?: Id; libraryId?: Id; name?: string; x: number; y: number; hidden?: boolean; size?: number; prop?: Token['prop']; facing?: Token['facing']; scene?: Id }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM places tokens';
    // a map object may go on a scene that isn't active (a paint pack builds its scene while play goes on)
    if (a.scene && !a.prop) return 'Only map objects go on another scene';
    if (a.scene && !ctx.state.scenes[a.scene]) return 'No such scene';
    // a map object: a marker token with a picture (from the object catalog, /assets/objects/..., or an uploaded map
    // picture, /c/maps/...) and its rules (block, movable, hp), one square
    let prop: Token['prop'];
    if (a.prop) {
      const p = a.prop;
      if (a.charId || a.libraryId) return 'A map object is a marker, not a character';
      const pic = (u: string) => /^\/(c\/maps|assets\/objects)\/[\w.-]+$/.test(u);
      if (!pic(p.url) || (p.side && !pic(p.side)) || !(p.px >= 8 && p.px <= 1024)) return 'The object picture must be a catalog or uploaded map picture';
      const hp = p.hp && p.hp.max >= 1 ? { max: Math.round(p.hp.max), cur: Math.max(0, Math.min(Math.round(p.hp.max), Math.round(p.hp.cur ?? p.hp.max))) } : undefined;
      prop = { url: p.url, px: p.px, ...(p.obj ? { obj: String(p.obj) } : {}), ...(p.door ? { door: true } : {}), ...(p.block === 'full' || p.block === 'low' ? { block: p.block } : {}), ...(p.movable ? { movable: true } : {}), ...(hp ? { hp } : {}), ...(p.side ? { side: p.side } : {}), ...(p.container ? { container: true } : {}), ...(p.use ? { use: String(p.use).slice(0, 200) } : {}), ...(p.seat ? { seat: true } : {}) };
    }
    const s = ctx.state;
    let charId = a.charId;
    if (a.libraryId) {
      const tpl = s.library[a.libraryId];
      if (!tpl) return 'No such NPC';
      const same = Object.values(s.characters).filter(c => c.libraryId === tpl.id).length;
      charId = newId('c');
      const sheet = structuredClone(tpl.sheet);
      if (same) sheet.name = `${tpl.sheet.name} ${same + 1}`;
      s.characters[charId] = { id: charId, kind: 'npc', side: tpl.side, sheet, libraryId: tpl.id, conditions: [] };
    } else if (charId && !s.characters[charId]) return 'No such character';
    // a character already on the map is picked up and set down there: the same token, so a fighter keeps its
    // place in the initiative order (and its turn, when it is its turn)
    const old = charId ? tokenOfChar(s, charId) : undefined;
    const id = old?.id || newId('t');
    const sc = a.scene ? s.scenes[a.scene] : scene(s);
    const size = old && !a.size ? old.size : sizeCells(a.size || sizeSquares(a.libraryId && s.library[a.libraryId]?.size), sc.grid);
    sc.tokens[id] = { ...old, id, charId, name: a.name ?? old?.name, x: Math.round(a.x), y: Math.round(a.y), size, hidden: a.hidden, seenAt: undefined, ...(prop ? { prop, size: sizeCells(1, sc.grid), ...(prop.container ? { loot: { items: [], gold: 0 } } : {}) } : {}), ...(a.facing ? { facing: a.facing } : {}) };
    // placed during a fight (and visible): rolls initiative and joins it
    if (s.combat && !a.hidden && charId && !s.combat.order.some(o => o.tokenId === id)) rulesHandlers.joinFight(ctx, { token: id });
    return { data: { token: id, char: charId } };
  },

  removeToken(ctx, a: { token: Id }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM removes tokens';
    const s = ctx.state;
    if (!tokenOf(s, a.token)) return 'No such token';
    const cb = s.combat;
    // removed on its own turn: its turn ends and the next creature's starts (a new round after the last one);
    // never back to itself (with everyone else dead nobody gets the turn)
    if (cb && cb.order[cb.turn]?.tokenId === a.token) advance(ctx, id => id === a.token);
    delete scene(s).tokens[a.token];
    if (cb) {
      const cur = cb.order[cb.turn]?.tokenId;
      cb.order = cb.order.filter(c => c.tokenId !== a.token);
      const i = cb.order.findIndex(c => c.tokenId === cur);
      cb.turn = i >= 0 ? i : Math.min(cb.turn, Math.max(0, cb.order.length - 1));
    }
  },

  updateToken(ctx, a: { token: Id; hidden?: boolean; size?: number; name?: string; facing?: Token['facing']; use?: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM edits tokens';
    const t = tokenOf(ctx.state, a.token);
    if (!t) return 'No such token';
    if (a.hidden !== undefined) t.hidden = !!a.hidden;
    // revealed during a fight: joins it (if it isn't in the order yet)
    const cb = ctx.state.combat;
    if (a.hidden === false && cb && t.charId && !cb.order.some(o => o.tokenId === t.id)) rulesHandlers.joinFight(ctx, { token: t.id });
    if (a.size) t.size = sizeCells(Math.max(0.5, Math.min(6, a.size)), scene(ctx.state).grid); // size in 5 ft squares (1 = medium)
    if (a.name !== undefined) t.name = String(a.name);
    if (a.facing) t.facing = a.facing; // a map object with a side picture turns (DM menu: Turn)
    // what players can do with a map object, "|" between choices (their right-click menu); '' clears it
    if (a.use !== undefined && t.prop) {
      const use = String(a.use).split('|').map(x => x.trim()).filter(Boolean).join('|').slice(0, 200);
      if (use) t.prop.use = use;
      else delete t.prop.use;
    }
  },

  /** Switch everyone to a scene; `party` (default on) brings the PCs along (switchScene). With players online it
   *  waits for them to be ready first unless `now` (server/sceneready.ts). */
  scene(ctx, a: { id: Id; party?: boolean; now?: boolean }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM switches scenes';
    if (!ctx.state.scenes[a.id]) return 'No such scene';
    if (ctx.state.combat) return 'End the fight first';
    if (a.id === ctx.state.activeScene) return { data: { scene: a.id, party: 0 } }; // already there
    const wait = askSceneChange(ctx, a.id, a.party !== false, a.now);
    if (wait) return wait;
    const party = switchScene(ctx.state, a.id, a.party !== false);
    ctx.log('sys', msg('log.scene', { scene: ctx.state.scenes[a.id].name }));
    return { data: { scene: a.id, party } };
  },

  setSheet(ctx, a: { char: Id; patch: Record<string, unknown> }) {
    const c = ctx.state.characters[a.char];
    if (!c) return 'No such character';
    // Players may edit their own notes and look (sprite, portrait); everything else (gold, inventory too) is the DM's.
    if (!a.patch || typeof a.patch !== 'object') return 'Nothing to change';
    if (!isDmSide(ctx.actor)) {
      const own = ['notes', 'sprite', 'portrait'], { notes, portrait } = a.patch;
      if (!(controls(ctx, c.id) && Object.keys(a.patch).every(k => own.includes(k)))) return refuse('err.notAllowed');
      if (notes != null && (typeof notes !== 'string' || notes.length > 5000)) return 'Notes are text, up to 5000 characters';
      // only a picture on this server (/c/..., /assets/...): an outside link would tell its host every viewer's IP (shared/portrait.ts)
      if (portrait && (typeof portrait !== 'string' || portrait.length > 500 || !sameSiteImage(portrait))) return refuse('err.portraitSite');
    } else if (typeof a.patch.portrait === 'string' && a.patch.portrait && !sameSiteImage(a.patch.portrait)) {
      // the DM may link an outside picture (their choice), but nothing that could break out of a CSS url("...")
      if (!/^https?:\/\/[^\s"'<>\\`()]{1,490}$/i.test(a.patch.portrait)) return 'A portrait is a picture on this server (/c/..., /assets/...) or an http(s) link';
    }
    for (const [k, v] of Object.entries(a.patch)) {
      if (k === 'hp') continue;
      if (k === 'sprite') {
        // null / '' clears it; anything else must be a sprite file name or a built look (cleanSpriteId)
        const sp = v ? cleanSpriteId(v) : undefined;
        if (v && !sp) return 'Unknown sprite';
        c.sheet.sprite = sp;
      } else if (k === 'portrait') {
        c.sheet.portrait = typeof v === 'string' && v ? v.slice(0, 500) : undefined;
        // an outside link the DM set on a PC is shown (shared/portrait.ts portraitOf); one in an old save is not
        if (c.sheet.portrait && !sameSiteImage(c.sheet.portrait) && isDmSide(ctx.actor)) c.sheet.portraitDm = true;
        else delete c.sheet.portraitDm;
      } else if (k !== 'portraitDm') (c.sheet as any)[k] = v;
    }
  },

  setConditions(ctx, a: { char: Id; conditions: string[] }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM sets conditions';
    const c = ctx.state.characters[a.char];
    if (!c) return 'No such character';
    const before = c.conditions;
    c.conditions = a.conditions.map(String);
    for (const k of c.conditions) if (!before.includes(k)) spellHooks.cond?.(ctx, c, k); // stunned, asleep...: concentration ends
  },

  /** Which side a creature fights on (an enemy that surrenders turns neutral, a charmed one an ally). */
  /** `team`: a third faction (two NPC groups fighting each other): creatures that both have a team fight when the
   *  teams differ, whatever their sides (rules/core.ts hostile); '' or null clears it. */
  setSide(ctx, a: { char: Id; side: string; team?: string | null }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM sets sides';
    const c = ctx.state.characters[a.char];
    if (!c) return 'No such character';
    if (a.side !== 'party' && a.side !== 'enemy' && a.side !== 'neutral') return 'Side is party, enemy or neutral';
    c.side = a.side;
    if (a.team === null || a.team === '') delete c.team;
    else if (a.team !== undefined) c.team = String(a.team).trim().slice(0, 40) || undefined;
  },

  /** An NPC that falls unconscious at 0 HP instead of dying (on = knocked out), or dies like any monster. */
  setKnockOut(ctx, a: { char: Id; on: boolean }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM decides that';
    const c = ctx.state.characters[a.char];
    if (!c) return 'No such character';
    if (c.kind !== 'npc') return 'Only NPCs';
    c.knockOut = !!a.on;
    ctx.log('sys', msg(a.on ? 'log.koOn' : 'log.koOff', { name: c.sheet.name }), { secret: true });
  },

  settings(ctx, a: { patch: Partial<GameState['settings']> }) {
    // the AI may raise/lower the curtain; everything else is the human DM's
    const onlyPrep = Object.keys(a.patch || {}).every(k => k === 'prep');
    if (ctx.actor.role !== 'dm' && !(onlyPrep && isDmSide(ctx.actor))) return 'Only the DM changes settings';
    Object.assign(ctx.state.settings, a.patch);
  },

  queueDone(ctx, a: { id: Id }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM clears the queue';
    if (ctx.actor.role !== 'dm' && ctx.state.queue.some(q => q.id === a.id && q.kind === 'aiGrant')) return `Your grant waits for ${ctx.state.settings.aiRole === 'full' ? 'a player\'s' : 'the human DM\'s'} OK: leave it in the queue`; // server/aigrants.ts
    ctx.state.queue = ctx.state.queue.filter(q => q.id !== a.id);
  },

  notes(ctx, a: { scene?: Id; text: string }) {
    if (!isDmSide(ctx.actor)) return 'DM only';
    if (a.scene) {
      if (!ctx.state.scenes[a.scene]) return 'No such scene';
      ctx.state.scenes[a.scene].notes = String(a.text);
    } else ctx.state.notes = String(a.text);
  },

  /** Blocked squares of a scene (the active one by default): `set` replaces them, then `add`, then `remove`.
   *  `low`: the set/added squares are low furniture (block movement, not sight); otherwise they're full walls.
   *  `doors`: the removed squares stop being doors too, and difficult terrain (the DM's erase brush and line: one undo step).
   *  `rough`: set / add / remove work on the DM's difficult terrain (Scene.rough) instead of the walls. */
  walls(ctx, a: { scene?: Id; add?: string[]; remove?: string[]; set?: string[]; low?: boolean; doors?: boolean; rough?: boolean }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const sc = a.scene ? ctx.state.scenes[a.scene] : scene(ctx.state);
    if (!sc) return 'No such scene';
    const set = squares(sc, a.set), add = squares(sc, a.add), remove = squares(sc, a.remove);
    if (!set || !add || !remove) return `Squares are "x,y" inside the ${sc.grid.cols}x${sc.grid.rows} grid`;
    const rough = new Set(a.rough && a.set !== undefined ? set : sc.rough || []);
    if (a.rough) for (const k of add) rough.add(k);
    if (a.rough || a.doors) for (const k of remove) rough.delete(k);
    if (rough.size) sc.rough = [...rough];
    else delete sc.rough;
    if (a.rough) return { data: { rough: rough.size } };
    const walls = new Set(a.set !== undefined ? set : sc.walls || []);
    const low = new Set(a.set !== undefined ? [] : sc.low || []);
    for (const k of [...set, ...add]) a.low ? low.add(k) : low.delete(k);
    for (const k of add) walls.add(k);
    for (const k of remove) walls.delete(k);
    sc.walls = walls.size ? [...walls] : undefined;
    sc.low = [...low];
    tidyLow(sc);
    if (a.doors && remove.length && sc.doors?.length) {
      const list = editDoors(sc.doors, [], remove, {}, () => newId('d'));
      sc.doors = list.length ? list : undefined;
    }
    return { data: { walls: walls.size, low: sc.low?.length || 0 } };
  },

  /** Fog of war on a scene (the active one by default): `all` 'hide' covers everything, 'reveal' lifts it
   *  (no fog); then `reveal` / `hide` squares. Players don't see NPC tokens under the fog (view.ts). `auto`:
   *  whether the fog lifts by itself where the PCs see (server/sight.ts liftFog; default on). */
  fog(ctx, a: { scene?: Id; all?: string; reveal?: string[]; hide?: string[]; auto?: boolean }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const sc = a.scene ? ctx.state.scenes[a.scene] : scene(ctx.state);
    if (!sc) return 'No such scene';
    const reveal = squares(sc, a.reveal), hide = squares(sc, a.hide);
    if (!reveal || !hide) return `Squares are "x,y" inside the ${sc.grid.cols}x${sc.grid.rows} grid`;
    if (a.all !== undefined && a.all !== 'hide' && a.all !== 'reveal') return 'all is "hide" or "reveal"';
    if (a.auto === false) sc.fogManual = true;
    if (a.auto === true) delete sc.fogManual;
    if (a.all === 'reveal') sc.fog = undefined;
    if (a.all === 'hide') sc.fog = { revealed: [] };
    if (hide.length && !sc.fog) {
      const every: string[] = [];
      for (let y = 0; y < sc.grid.rows; y++) for (let x = 0; x < sc.grid.cols; x++) every.push(`${x},${y}`);
      sc.fog = { revealed: every };
    }
    if (sc.fog) {
      const open = new Set(sc.fog.revealed);
      for (const k of reveal) open.add(k);
      for (const k of hide) open.delete(k);
      sc.fog.revealed = [...open];
    }
    return { data: { fogged: sc.fog ? sc.grid.cols * sc.grid.rows - sc.fog.revealed.length : 0 } };
  },

  /** A sound effect on every client (the DM's soundboard, the AI's `sfx` tool). */
  sfx(ctx, a: { name: string }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    if (!(SFX as readonly string[]).includes(a.name)) return `Sounds: ${SFX.join(', ')}`;
    ctx.emit({ type: 'sfx', name: a.name as SfxName });
  },
};

/** Player <-> PC, both directions kept consistent: the player's old PC and the PC's old player are let go. */
function bind(s: GameState, playerId: Id, charId: Id | undefined) {
  if (charId && s.combat?.extra?.[charId]) delete s.combat.extra[charId]; // claimed for good: no longer an extra
  for (const c of Object.values(s.characters)) if (c.player === playerId) (delete c.player, delete c.kept);
  if (charId) delete s.characters[charId]?.kept;
  const prev = charId ? s.characters[charId]?.player : undefined;
  if (prev && s.players[prev]) s.players[prev].charId = undefined;
  s.players[playerId].charId = charId;
  if (charId) s.characters[charId].player = playerId;
}

/** The log line for a battle extra going back from `from`: to its own player, or to the AI DM. */
export function backMsg(s: GameState, c: Character, from: Id) {
  const owner = c.player ? s.players[c.player]?.name : undefined;
  const params = { player: s.players[from]?.name || '?', name: c.sheet.name };
  return owner ? msg('log.extraBackTo', { ...params, owner }) : msg('log.extraBack', params);
}

/** Does this NPC fall unconscious at 0 HP instead of dying? Its own choice (Character.knockOut), else its library entry's. */
export const knocksOut = (s: GameState, c: Character) => c.kind === 'npc' && (c.knockOut ?? (!!c.libraryId && !!s.library[c.libraryId]?.knockOut));

/** 0 HP: PCs go down (death saves), NPCs die (or are knocked out and stable: knocksOut). Healing clears it, but the
 *  dead stay dead: only the DM setting HP (`revive`) or Revivify brings one back (a dead PC must not stand up from a
 *  stray heal or turn "down"). */
export function markDown(ctx: Ctx, c: Character, revive = false) {
  if (!revive && c.conditions.includes('dead')) return;
  const was = c.conditions.includes('down') || c.conditions.includes('dead');
  c.conditions = c.conditions.filter(x => x !== 'down' && x !== 'dead');
  if (c.sheet.hp.cur <= 0) {
    const ko = knocksOut(ctx.state, c);
    c.conditions.push(c.kind === 'pc' || ko ? 'down' : 'dead');
    if (ko && !c.conditions.includes('stable')) c.conditions.push('stable');
    if (!was) ctx.log('act', msg(c.kind === 'pc' ? 'log.goesDown' : ko ? 'log.knockedOut' : 'log.dies', { name: c.sheet.name }));
    if (!was) spellHooks.cond?.(ctx, c, 'down'); // 0 HP (also set by hand): concentration ends
  } else {
    c.conditions = c.conditions.filter(x => x !== 'stable');
    if (was) {
      c.deathSaves = undefined;
      ctx.log('act', msg('log.backUp', { name: c.sheet.name }));
    }
  }
}

/* ----------------------------------------------------------------------- the table */

export interface TableOpts {
  rng?: Rng;
  onChange?: (s: GameState, action?: Action) => void; // action: what changed it (undefined after undo)
  /** An action's events, in order, once it went through (a refused or crashed action's events are dropped). */
  onEvent?: (e: GameEvent) => void;
  /** Optional: called the moment an event is emitted (the state as it is mid-action); what it returns runs once the
   *  action went through, right after onEvent. server/app.ts filters each player's copy here: what their PCs see
   *  at that moment (a token walking out of sight is still seen leaving). */
  seeEvent?: (e: GameEvent) => (() => void) | void;
  /** Is there clearly no DM (no human DM connected, AI DM away)? server/app.ts knows; players can't attack or cast
   *  then (rules/combat.ts use). Unset: a DM is assumed (tests, tools). */
  dmAway?: () => boolean;
}

/** An undo or redo entry: the state to go back to, and server/undo.ts carryOf right after the step. */
type UndoEntry = { snap: string; after: string };

export function createTable(initial: GameState, opts: TableOpts = {}) {
  let state = initial;
  const undoStack: UndoEntry[] = [];
  const redoStack: UndoEntry[] = []; // what undo took back; any new change clears it
  // log lines of moves (no undo step of their own): an opportunity attack's damage goes back with the step before
  // the move, so its line must not be kept by carryOver (server/undo.ts)
  const moveLog = new Set<number>();
  const handlers: Record<string, Handler> = { ...core, ...sceneHandlers, ...drawingHandlers, ...handoutHandlers, ...rewardHandlers, ...journalHandlers, ...libraryHandlers, ...chatHandlers, ...askHandlers, ...jobHandlers, ...memoryHandlers, ...dmToolHandlers, ...shopHandlers, ...audioHandlers, ...lobbyHandlers, ...lightHandlers, ...areaHandlers, ...encounterHandlers, ...streamHandlers, ...sceneReadyHandlers, ...timeHandlers, ...rulesHandlers, ...grantHandlers(() => handlers) };

  /** Events of the action running now: sent only once it went through (act). */
  let pendingEvents: [GameEvent, (() => void) | void][] = [];

  function makeCtx(actor: Actor): Ctx {
    return {
      get state() {
        return state;
      },
      actor,
      rng: opts.rng || cryptoRng,
      get dmAway() {
        return !!opts.dmAway?.();
      },
      emit: e => void pendingEvents.push([e, opts.seeEvent?.(e)]),
      log(kind, text, extra = {}) {
        const m = parseMsg(text);
        const e: LogEntry = { n: ++state.logN, t: Date.now(), kind, text: m ? english(text) : text, ...(m ? { key: m.key, ...(m.params ? { params: m.params } : {}) } : {}), ...extra };
        if (actor.role === 'ai') e.ai = true;
        state.log.push(e);
        if (state.log.length > LOG_KEEP) state.log.splice(0, state.log.length - LOG_KEEP);
        return e;
      },
    };
  }

  /** Undo / redo: back to `from`'s top snapshot, keeping what the NO_UNDO actions did since (server/undo.ts);
   *  the state left behind goes on `to`. */
  function travel(from: UndoEntry[], to: UndoEntry[]) {
    const e = from.pop()!;
    const now = state, nowText = JSON.stringify(now);
    const next: GameState = JSON.parse(e.snap);
    carryOver(next, e.after, now, moveLog, LOG_KEEP);
    to.push({ snap: nowText, after: carryOf(next) });
    if (to.length > UNDO_KEEP) to.shift();
    state = next;
    opts.onChange?.(state);
    return { ok: true };
  }

  function act(actor: Actor, action: Action): ActResult {
    const outer = pendingEvents; // an act() from inside another one (onChange) keeps its own events
    pendingEvents = [];
    try {
      return run(actor, action);
    } finally {
      pendingEvents = outer;
    }
  }

  function run(actor: Actor, input: Action): ActResult {
    const checked = checkAction(input); // types, sizes, control characters (server/validate.ts)
    if ('refused' in checked) return checked.refused;
    const action = checked.action;
    if (action.type === 'undo') {
      if (actor.role !== 'dm') return { ok: false, error: 'Only the DM can undo' };
      if (!undoStack.length) return { ok: false, error: 'Nothing to undo' };
      return travel(undoStack, redoStack);
    }
    if (action.type === 'redo') {
      if (actor.role !== 'dm') return { ok: false, error: 'Only the DM can redo' };
      if (!redoStack.length) return { ok: false, error: 'Nothing to redo' };
      return travel(redoStack, undoStack);
    }
    let h = Object.hasOwn(handlers, action.type) ? handlers[action.type] : undefined;
    if (!h) return { ok: false, error: `Unknown action "${action.type}"` };
    if (actor.role === 'ai') { // the AI's grants to players' PCs wait for the human DM (server/aigrants.ts)
      const g = aiGrantCheck(state, action as Action & Record<string, any>);
      if (g && 'refuse' in g) return { ok: false, error: g.refuse };
      if (g) h = holdGrant(g.text);
    }
    if (actor.role === 'player' && state.settings.prep && CURTAIN_LOCKED.has(action.type)) return { ok: false, error: english(msg('err.curtain')), errorKey: 'err.curtain' };
    if (!state.combat && openFight(state)) finishFight(state); // a recording left open (no fight any more)
    const hadFight = !!state.combat, logFrom = state.logN;
    const before = JSON.stringify(state);
    const snap = triggerSnap(state); // prepared fights' triggers compare against this (server/encounters.ts)
    let r: Result;
    let fired = false;
    try {
      r = h(makeCtx(actor), action);
      // a PC walked into a prepared fight's area, or its door opened: it starts now, as part of this action
      if (typeof r !== 'string') fired = fireTriggers(makeCtx({ role: 'dm' }), snap);
      if (typeof r !== 'string') itemsAfter(makeCtx({ role: 'dm' })); // a Staff of the Python's dead snake takes the staff along (server/rules/items.ts)
      if (typeof r !== 'string') for (const c of Object.values(state.characters)) syncItems(c); // magic items' AC, scores, speed (shared/magic.ts)
      if (typeof r !== 'string') battleAfter(makeCtx({ role: 'dm' })); // grapples that end, readied actions whose trigger came (server/rules/bactions.ts)
      if (typeof r !== 'string') syncZones(state); // spell areas on the scene: drawn, difficult terrain, darkness (server/rules/zones.ts)
      if (typeof r !== 'string') talkAfter(makeCtx({ role: 'dm' }), !hadFight && !!state.combat); // a talk that can't go on closes (server/rules/talk.ts)
    } catch (err) {
      state = JSON.parse(before); // a crash mid-action must not leave half a change
      console.error(`[table] ${action.type} failed:`, err);
      return { ok: false, error: `Internal error in ${action.type}` };
    }
    if (typeof r === 'string') {
      state = JSON.parse(before); // refused actions change nothing
      const m = parseMsg(r);
      return m ? { ok: false, error: english(r), errorKey: m.key, ...(m.params ? { errorParams: m.params } : {}) } : { ok: false, error: r };
    }
    const step = !NO_UNDO.has(action.type) || fired; // a move that started a fight: one undo takes back both
    if (!step && action.type === 'move') {
      for (const e of state.log) if (e.n > logFrom) moveLog.add(e.n);
      if (moveLog.size > LOG_KEEP) for (const n of moveLog) if (n < (state.log[0]?.n ?? 0)) moveLog.delete(n); // scrolled out of the log
    }
    liftFog(state); // the fog follows the party's sight (server/sight.ts)
    // fight replay (server/replay.ts): a step after every action, a new recording when a fight starts
    if (!hadFight && state.combat) beginFight(state, logFrom);
    else if (state.combat) recordStep(state);
    else if (hadFight) finishFight(state);
    trackPace(state, action); // the AI's pacing meter (server/dmtools.ts)
    trackHints(state, action, actor, r && typeof r === 'object' ? r.data : undefined); // what each player enjoys (server/dmtools.ts)
    if (step) {
      undoStack.push({ snap: before, after: carryOf(state) });
      if (undoStack.length > UNDO_KEEP) undoStack.shift();
      redoStack.length = 0; // a new change: what was undone can't come back on top of it
    }
    // the action went through: now its events go out (a refusal or crash above dropped them)
    const evs = pendingEvents;
    pendingEvents = [];
    for (const [e, send] of evs) {
      opts.onEvent?.(e);
      send?.();
    }
    opts.onChange?.(state, action);
    return { ok: true, data: r && typeof r === 'object' ? r.data : undefined };
  }

  return {
    get state() {
      return state;
    },
    act,
    /** Swaps in another game (campaign switch): no undo across it. */
    replace(s: GameState) {
      state = s;
      undoStack.length = 0;
      redoStack.length = 0;
      opts.onChange?.(state);
    },
    handlerNames: () => Object.keys(handlers),
  };
}
export type Table = ReturnType<typeof createTable>;
