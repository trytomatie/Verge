// What each client may see. The DM gets everything; players get the active scene without hidden
// tokens or fogged NPCs, no DM notes, no NPC stat details (only a rough HP bar), no secret rolls.
import { voiceOf } from '../shared/audio.ts';
import { heldBy, holderOf } from '../shared/hotbar.ts';
import type { GameEvent } from '../shared/protocol.ts';
import type { Character, Fight, FightFrame, FightInfo, GameState, Id, Settings, Sheet, Token } from '../shared/types.ts';
import type { Who } from './auth.ts';
import { playerDrawings } from './drawings.ts';
import { playerHandouts } from './handouts.ts';
import { playerRewards } from './rewards.ts';
import { grantDeciders } from './aigrants.ts';
import { journalFor } from './journal.ts';
import { boxSeen, visionFor, visionMatters, visToString } from '../shared/vision.ts';
import { isFine, keySet } from '../shared/grid.ts';
import { playerDoors } from '../shared/doors.ts';

/** Is the token under the fog? Its top-left square; on fine scenes (a medium token is 5 x 5 cells) its middle. */
const fogged = (s: GameState, t: Token) => {
  const sc = s.scenes[s.activeScene], fog = sc?.fog;
  if (!fog) return false;
  const m = isFine(sc.grid) ? Math.floor(t.size / 2) : 0;
  return !keySet(fog.revealed).has(m ? `${Math.round(t.x) + m},${Math.round(t.y) + m}` : `${t.x},${t.y}`);
};

/** The party as the stream page sees it: every PC and the creatures a PC commands (summons, thralls). */
export const partyIds = (s: GameState): Id[] =>
  Object.values(s.characters).filter(c => c.kind === 'pc' || (c.owner && s.characters[c.owner]?.kind === 'pc')).map(c => c.id);

/** What this player's PCs on the scene see together (shared/vision.ts), or null: no limit (the DM, no PC
 *  on the map, or a scene without walls in bright light). The stream page sees what the whole party sees. */
export function visionOf(s: GameState, who?: Who) {
  const sc = s.scenes[s.activeScene];
  if (!who || who.role === 'dm' || !visionMatters(sc)) return null;
  const vis = visionFor(s, who.role === 'stream' ? partyIds(s) : heldBy(s, who.id).map(c => c.id)); // their own PC and their battle extras
  if (!vis || !sc.fog) return vis;
  // fog the DM keeps (manual, or not lifted yet) stays black: no grey darkvision map or dim squares under it
  const open = keySet(sc.fog.revealed), cols = sc.grid.cols;
  return vis.map((v, i) => (v && open.has(`${i % cols},${(i / cols) | 0}`) ? v : 0));
}

/** Can players see this token? Not hidden, and PCs always, NPCs only outside the fog and (given the player)
 *  inside what their PCs see, or on the square they just attacked from (Token.seenAt). */
export function tokenVisible(s: GameState, tokenId: Id, who?: Who, vis = visionOf(s, who)) {
  if (s.settings.prep) return false; // behind the curtain
  const sc = s.scenes[s.activeScene], t = sc?.tokens[tokenId];
  if (!t || t.hidden) return false;
  if (t.charId && s.characters[t.charId]?.kind === 'pc') return true;
  if (t.seenAt && t.seenAt === `${Math.round(t.x)},${Math.round(t.y)}`) return true; // it attacked from there (server/sight.ts)
  return !fogged(s, t) && (!vis || boxSeen(vis, sc, t));
}

/** The event as a player may see it, or null: secret rolls and anything done by or to an unseen token
 *  are dropped; an unseen NPC's speech keeps its words but loses its token (no bubble gives it away). */
export function eventFor(s: GameState, e: GameEvent, who?: Who): GameEvent | null {
  if ('secret' in e && e.secret) return null; // also every 'job' event (DM-only, server/jobs.ts)
  // table rule: no damage numbers for players (the hit still shows)
  if (e.type === 'damage' && s.settings.showDamage === false && !e.heal) e = { ...e, amount: 0, noNum: true };
  const vis = visionOf(s, who);
  if (e.type === 'say') return e.token && !tokenVisible(s, e.token, who, vis) ? { ...e, token: undefined } : e;
  // a creature players see swinging or casting at one they don't: the swing still plays, aimed at nothing
  // (no target and no square, so the unseen one isn't given away)
  if (e.type === 'anim' && e.target && tokenVisible(s, e.token, who, vis) && !tokenVisible(s, e.target, who, vis)) {
    const { target: _t, at: _a, ...rest } = e;
    return rest;
  }
  const ids = [(e as { token?: Id }).token, (e as { from?: Id }).from, (e as { to?: Id }).to, (e as { target?: Id }).target];
  return ids.every(id => !id || tokenVisible(s, id, who, vis)) ? e : null;
}

/** NPC HP for players (table rule enemyHp): a percentage, a coarse bar (quarters), the real numbers (full) or
 *  nothing (max 0). */
function publicHp(hp: { cur: number; max: number; temp?: number }, mode: GameState['settings']['enemyHp']): Sheet['hp'] {
  if (mode === 'hidden' || !hp.max) return { cur: 0, max: 0, temp: 0 };
  if (mode === 'full') return { cur: hp.cur, max: hp.max, temp: hp.temp || 0 };
  const pct = Math.ceil((100 * hp.cur) / hp.max);
  return { cur: mode === 'bar' ? Math.ceil(pct / 25) * 25 : pct, max: 100, temp: 0 };
}

/** The finished fights (server/replay.ts) as every view lists them; the steps come with fightFor. */
const fightList = (s: GameState): FightInfo[] | undefined => {
  const done = (s.fights || []).filter(f => f.end);
  return done.length ? done.map(f => ({ id: f.id, name: f.name, start: f.start, end: f.end!, rounds: f.frames.at(-1)?.round || 1 })) : undefined;
};

/** A finished fight as this viewer may watch it, or undefined. The DM gets all of it; a player only the tokens
 *  they saw in each step (FightToken.see), NPC HP as the table rule shows it, no secret log lines, no turn of
 *  an unseen creature, only the creatures they saw at some point, and no steps where nothing they see happens. */
export function fightFor(s: GameState, id: Id, who: Who): Fight | undefined {
  const f = s.fights?.find(x => x.id === id && x.end);
  if (!f || who.role === 'dm') return f;
  if (s.settings.prep || who.role === 'stream') return undefined; // the stream page watches the live table only
  const seen = new Set<Id>();
  const frames: FightFrame[] = [];
  let last = '';
  for (const fr of f.frames) {
    const tokens = fr.tokens.filter(t => t.see === undefined || (t.see !== 0 && t.see.includes(who.id))).map(t => {
      seen.add(t.id);
      const { see: _, ...rest } = t;
      if (f.cast[t.id]?.kind === 'pc' || t.max === undefined) return rest;
      const hp = publicHp({ cur: t.hp || 0, max: t.max }, s.settings.enemyHp);
      return { ...rest, hp: hp.cur, max: hp.max };
    });
    const turn = fr.turn && tokens.some(t => t.id === fr.turn) ? fr.turn : undefined;
    const log = fr.log.filter(e => !e.secret);
    const sig = JSON.stringify([fr.round, turn, tokens]);
    if (!log.length && sig === last) continue;
    last = sig;
    frames.push({ round: fr.round, ...(turn ? { turn } : {}), tokens, log });
  }
  const cast = Object.fromEntries(Object.entries(f.cast).filter(([tid]) => seen.has(tid)));
  return { ...f, cast, frames };
}

/** NPC sheet as players see it: name, looks, HP as a percentage and AC (for the BG3-style hit chance). */
function publicSheet(sh: Sheet, hpMode?: GameState['settings']['enemyHp']): Sheet {
  return {
    name: sh.name,
    portrait: sh.portrait,
    sprite: sh.sprite,
    level: 0,
    abilities: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
    ac: sh.ac,
    speed: 0,
    initBonus: 0,
    hp: publicHp(sh.hp, hpMode),
    saves: {},
    saveProf: [],
    skills: {},
    attacks: [],
    spells: [],
    features: [],
    inventory: [],
    gold: 0,
  };
}

/** The shops open to a player's PC (closed ones and the others' private shops stay hidden). */
function playerShops(s: GameState, playerId: Id | undefined) {
  const ch = playerId ? s.players[playerId]?.charId : undefined;
  const open = Object.values(s.shops || {}).filter(sh => sh.open && ch && (!sh.for?.length || sh.for.includes(ch)));
  return open.length ? Object.fromEntries(open.map(sh => [sh.id, { ...sh, for: undefined }])) : undefined;
}

/** The stream page (OBS on Twitch): what the whole party sees, read-only. Built from an allowlist, not by
 *  dropping DM fields, so nothing added to GameState later reaches the audience by accident: the active scene
 *  with the tokens some PC sees (no hidden tokens, nothing under the fog, no named areas, prepared fights,
 *  scene notes or DM drawings), PCs in full, seen NPCs as name / looks / AC / HP by the enemyHp rule, the
 *  fight's order of seen creatures (no tactics), and the newest public log lines. */
export function partyView(s: GameState): GameState {
  const who: Who = { role: 'stream' };
  const sc = s.scenes[s.activeScene];
  const vis = visionOf(s, who);
  const tokens = Object.fromEntries(Object.entries(sc?.tokens || {}).filter(([id]) => tokenVisible(s, id, who, vis)));
  const seen = new Set(Object.values(tokens).map(t => t.charId).filter(Boolean) as Id[]);
  const characters = Object.fromEntries(
    Object.values(s.characters)
      .filter(c => c.kind === 'pc' || seen.has(c.id))
      .map(c => {
        if (c.kind !== 'pc') return [c.id, { id: c.id, kind: c.kind, side: c.side, libraryId: c.libraryId, owner: c.owner, conditions: c.conditions, sheet: { ...publicSheet(c.sheet, s.settings.enemyHp), voice: voiceOf(s, c) } }];
        const { ask: _ask, levelUps: _lv, ...pc } = c;
        return [c.id, s.settings.deathSavesPublic === false ? { ...pc, deathSaves: undefined } : pc];
      }),
  );
  const order = s.combat ? s.combat.order.filter(c => tokens[c.tokenId]) : [];
  return {
    v: 1,
    campaign: s.campaign,
    settings: { ...s.settings, allowNames: undefined },
    activeScene: s.activeScene,
    scenes: sc && !s.settings.prep ? { [sc.id]: { id: sc.id, name: sc.name, grid: sc.grid, map: sc.map, tokens, light: sc.light, walls: sc.walls, low: sc.low, fog: sc.fog, fogManual: sc.fogManual, zones: sc.zones, difficult: sc.difficult, obscured: sc.obscured, winds: sc.winds, surfaces: sc.surfaces, doors: playerDoors(sc.doors), drawings: playerDrawings(sc), vis: vis ? visToString(vis) : undefined } } : {},
    characters,
    library: {},
    players: Object.fromEntries(Object.values(s.players).filter(p => !p.lobby).map(p => [p.id, { id: p.id, name: p.name, charId: p.charId, online: p.online }])),
    combat: s.combat && {
      round: s.combat.round,
      order,
      turn: order.findIndex(c => c.tokenId === s.combat!.order[s.combat!.turn]?.tokenId), // -1 while an unseen creature has its turn
      economy: Object.fromEntries(Object.entries(s.combat.economy).filter(([id]) => characters[id])),
    },
    log: s.log.filter(e => !e.secret).slice(-40),
    queue: [],
    narration: s.narration,
    audio: s.audio,
    time: s.time,
    clock: s.clock,
    logN: s.logN,
  };
}

export function viewFor(s: GameState, who: Who): GameState {
  if (who.role === 'dm') {
    // players' private notes stay theirs; the fights' steps come on request (fightFor)
    return { ...s, journal: journalFor(s, who), fights: undefined, fightList: fightList(s) };
  }
  if (who.role === 'stream') return partyView(s);
  const sc = s.scenes[s.activeScene];
  const vis = visionOf(s, who);
  const tokens = Object.fromEntries(Object.entries(sc?.tokens || {}).filter(([id]) => tokenVisible(s, id, who, vis)));
  const visibleChars = new Set(Object.values(tokens).map(t => t.charId).filter(Boolean) as Id[]);
  const characters = Object.fromEntries(
    Object.values(s.characters)
      .filter(c => c.kind === 'pc' || visibleChars.has(c.id))
      .map(c => [c.id, c.kind === 'pc' || (c.owner && holderOf(s, c) === who.id) ? otherPc(s, c, holderOf(s, c) === who.id) : publicNpc(s, c)]), // an NPC's spells (DCs, targets) stay secret; a summon or thrall the player commands shows in full
  );
  const order = s.combat ? s.combat.order.filter(c => tokens[c.tokenId]) : [];
  const seen = <T>(rec: Record<Id, T> | undefined) => rec && Object.fromEntries(Object.entries(rec).filter(([id]) => characters[id]));
  // An allowlist, like partyView: a field added to GameState later stays DM-only until it is named here.
  return {
    v: 1,
    campaign: s.campaign,
    settings: playerSettings(s.settings),
    activeScene: s.activeScene,
    // while the DM prepares, players get no map at all (the client shows a curtain); no scene notes, named areas,
    // prepared fights, DM drawings, placed lights, kit tiles or entry point
    scenes: sc && !s.settings.prep ? { [sc.id]: { id: sc.id, name: sc.name, map: sc.map, grid: sc.grid, tokens, fog: sc.fog, fogManual: sc.fogManual, zones: sc.zones, difficult: sc.difficult, obscured: sc.obscured, winds: sc.winds, surfaces: sc.surfaces, walls: sc.walls, low: sc.low, doors: playerDoors(sc.doors), light: sc.light, space: sc.space, drawings: playerDrawings(sc), vis: vis ? visToString(vis) : undefined } } : {},
    characters,
    // not the ones waiting in the lobby; the creation dice only for this player
    players: Object.fromEntries(Object.values(s.players).filter(p => !p.lobby).map(p => [p.id, { id: p.id, name: p.name, charId: p.charId, online: p.online, seat: p.seat, rolls: p.id === who.id ? p.rolls : undefined }])),
    library: {},
    combat: s.combat && {
      round: s.combat.round,
      order,
      // index into the filtered order; -1 while a hidden creature has its turn
      turn: order.findIndex(c => c.tokenId === s.combat!.order[s.combat!.turn]?.tokenId),
      economy: seen(s.combat.economy)!, // only the creatures the player sees
      extra: seen(s.combat.extra),
    },
    log: s.log.filter(e => !e.secret || e.for === who.id),
    // their own requests, and in full AI DM mode the AI's grants this player may decide (server/aigrants.ts):
    // only the card's words, not the held action
    queue: s.queue.filter(q => q.from === who.id && q.kind !== 'aiGrant').concat(s.queue.filter(q => grantDeciders(s, q).includes(who.id)).map(q => ({ id: q.id, kind: q.kind, text: q.text, data: { msg: (q.data as { msg?: string } | undefined)?.msg } }))),
    narration: s.narration,
    talk: s.talk?.tokenId && !tokens[s.talk.tokenId] ? { ...s.talk, tokenId: undefined } : s.talk, // an unseen speaker keeps its words, not its token
    shops: playerShops(s, who.id), // only open ones this player's PC may trade with
    handouts: playerHandouts(s, who), // only the ones shown to this player
    rewards: playerRewards(s, who), // only the ones for the party or this player's PCs
    journal: journalFor(s, who), // no hidden quests/entries, DM notes or others' private notes
    audio: s.audio,
    time: s.time,
    clock: s.clock,
    fightList: s.settings.prep ? undefined : fightList(s), // the fights' steps come on request, filtered (fightFor)
    sceneChange: s.sceneChange,
    rest: s.rest,
    logN: s.logN,
  };
}

/** A PC as a player sees it: their own in full; another's without its reaction prompt (the held hit and its damage
 *  are for the one deciding) and, with the table rule, without its death saves. */
function otherPc(s: GameState, c: Character, mine: boolean): Character {
  if (mine) return c;
  const { ask: _ask, ...rest } = c;
  return s.settings.deathSavesPublic === false ? { ...rest, deathSaves: undefined } : rest;
}

/** A visible NPC as players see it: who it is, its side and conditions, the public sheet; no spells, resources or forms. */
const publicNpc = (s: GameState, c: Character): Character => ({
  id: c.id, kind: c.kind, side: c.side, libraryId: c.libraryId, owner: c.owner, player: c.player, ai: c.ai, conditions: c.conditions, timed: c.timed, deathSaves: c.deathSaves,
  sheet: { ...publicSheet(c.sheet, s.settings.enemyHp), voice: voiceOf(s, c) },
});

/** The table rules and switches the player's screen follows; not the lobby (names let in), AI setup or Twitch channel. */
function playerSettings(st: Settings): Settings {
  const { creativeCharges, aiRole, dmCalcs, animMs, potionBonus, prep, allowCreate, noPlayerDraw, showDamage, playerEndTurn, enemyHp, hitChance, critRule, flanking, deathSavesPublic, playersRollInit, feats, prepRest, surfaces, readyCheck } = st;
  return { creativeCharges, aiRole, dmCalcs, animMs, potionBonus, prep, allowCreate, noPlayerDraw, showDamage, playerEndTurn, enemyHp, hitChance, critRule, flanking, deathSavesPublic, playersRollInit, feats, prepRest, surfaces, readyCheck };
}
