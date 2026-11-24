// What each client may see. The DM gets everything; players get the active scene without hidden
// tokens or fogged NPCs, no DM notes, no NPC stat details (only a rough HP bar), no secret rolls.
import { voiceOf } from '../shared/audio.ts';
import { heldBy, holderOf } from '../shared/hotbar.ts';
import type { GameEvent } from '../shared/protocol.ts';
import type { GameState, Id, Sheet, Token } from '../shared/types.ts';
import type { Who } from './auth.ts';
import { playerDrawings } from './drawings.ts';
import { playerHandouts } from './handouts.ts';
import { playerRewards } from './rewards.ts';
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

/** What this player's PCs on the scene see together (shared/vision.ts), or null: no limit (the DM, no PC
 *  on the map, or a scene without walls in bright light). */
export function visionOf(s: GameState, who?: Who) {
  const sc = s.scenes[s.activeScene];
  if (!who || who.role !== 'player' || !visionMatters(sc)) return null;
  const vis = visionFor(s, heldBy(s, who.id).map(c => c.id)); // their own PC and their battle extras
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
  const ids = [(e as { token?: Id }).token, (e as { from?: Id }).from, (e as { to?: Id }).to, (e as { target?: Id }).target];
  return ids.every(id => !id || tokenVisible(s, id, who, vis)) ? e : null;
}

/** NPC HP for players (table rule enemyHp): a percentage, a coarse bar (quarters) or nothing (max 0). */
function publicHp(sh: Sheet, mode: GameState['settings']['enemyHp']): Sheet['hp'] {
  if (mode === 'hidden' || !sh.hp.max) return { cur: 0, max: 0, temp: 0 };
  const pct = Math.ceil((100 * sh.hp.cur) / sh.hp.max);
  return { cur: mode === 'bar' ? Math.ceil(pct / 25) * 25 : pct, max: 100, temp: 0 };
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
    hp: publicHp(sh, hpMode),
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

export function viewFor(s: GameState, who: Who): GameState {
  if (who.role === 'dm') {
    const j = journalFor(s, who); // players' private notes stay theirs
    return j === s.journal ? s : { ...s, journal: j };
  }
  const sc = s.scenes[s.activeScene];
  const vis = visionOf(s, who);
  const tokens = Object.fromEntries(Object.entries(sc?.tokens || {}).filter(([id]) => tokenVisible(s, id, who, vis)));
  const visibleChars = new Set(Object.values(tokens).map(t => t.charId).filter(Boolean) as Id[]);
  const characters = Object.fromEntries(
    Object.values(s.characters)
      .filter(c => c.kind === 'pc' || visibleChars.has(c.id))
      .map(c => [c.id, c.kind === 'pc' || (c.owner && holderOf(s, c) === who.id) ? (s.settings.deathSavesPublic === false && holderOf(s, c) !== who.id ? { ...c, deathSaves: undefined } : c) : { ...c, sheet: { ...publicSheet(c.sheet, s.settings.enemyHp), voice: voiceOf(s, c) }, resources: undefined, effects: undefined, form: undefined }]), // an NPC's spells (DCs, targets) stay secret; a summon or thrall the player commands shows in full
  );
  return {
    ...s,
    // while the DM prepares, players get no map at all (the client shows a curtain)
    scenes: sc && !s.settings.prep ? { [sc.id]: { ...sc, tokens, notes: undefined, drawings: playerDrawings(sc), doors: playerDoors(sc.doors), vis: vis ? visToString(vis) : undefined } } : {},
    characters,
    players: Object.fromEntries(Object.entries(s.players).filter(([, p]) => !p.lobby)), // not the ones waiting in the lobby
    library: {},
    log: s.log.filter(e => !e.secret),
    queue: s.queue.filter(q => q.from === who.id),
    combat: s.combat && {
      ...s.combat,
      tactics: undefined,
      order: s.combat.order.filter(c => tokens[c.tokenId]),
      // index into the filtered order; -1 while a hidden creature has its turn
      turn: s.combat.order.filter(c => tokens[c.tokenId]).findIndex(c => c.tokenId === s.combat!.order[s.combat!.turn]?.tokenId),
    },
    notes: undefined,
    topics: undefined, // DM notes by topic (server/dmtools.ts)
    rulings: undefined, // the DM's past calls (server/dmtools.ts)
    pace: undefined, // the pacing meter (server/dmtools.ts)
    hints: undefined, // what each player tends to do (server/dmtools.ts)
    memory: undefined, // what characters remember (server/memory.ts) is DM-only
    handouts: playerHandouts(s, who), // only the ones shown to this player
    rewards: playerRewards(s, who), // only the ones for the party or this player's PCs
    journal: journalFor(s, who), // no hidden quests/entries, DM notes or others' private notes
    rewardDrafts: undefined, // prepared rewards are DM-only
    requests: undefined, // DM -> AI requests
    chat: undefined, // the DM <-> AI DM chat
    asks: undefined, // the AI DM's questions to the DM
    jobs: undefined, // background jobs for the AI (server/jobs.ts)
    aiLink: undefined,
    shops: playerShops(s, who.id), // only open ones this player's PC may trade with
  };
}
