// The lobby: who may sit at the table. With `settings.approval` on, a new name that logs in with the
// password waits (Player.lobby = 'waiting', a 'join' item in the DM's queue) until the DM (or the AI, when
// `settings.aiApproves`) lets them in. Known players get in directly; denied or kicked ones may ask again.
// One request per name: a newer login of a waiting name replaces the older one, and a request leaves the queue
// when the page that asked closes (it comes back if that page connects again), so Let in never admits a closed browser.
// Players live in the game state, so the lobby is per campaign. main.ts sends a waiting player only
// { t: 'lobby' } instead of the state and ignores their actions.
import type { GameState, Id, Player } from '../shared/types.ts';
import { msg } from '../shared/i18n/index.ts';
import { cleanPlayerName, nameSkeleton, reservedName } from '../shared/safetext.ts';
import { isDmSide, newId, type Handler } from './table.ts';

/** May this player see the table? (Players saved before the lobby existed have no `lobby` field.) */
export const admitted = (p: Player | undefined) => !!p && !p.lobby;

/** Two names are the same when they look the same (shared/safetext.ts nameSkeleton): "Alice", "alice", "Alice"
 *  with a zero-width space or a Cyrillic letter in it. So nobody poses as a known player by a look-alike name. */
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase() || (nameSkeleton(a) !== '' && nameSkeleton(a) === nameSkeleton(b));
const allowed = (s: GameState, name: string) => (s.settings.allowNames || []).some(n => same(n, name));

/** A login name: NFKC, one line, no control or invisible characters (shared/safetext.ts). */
const cleanName = (raw: string) => cleanPlayerName(raw) || 'Player';
/** The player who owns this name (a pending claim on it doesn't count). */
const byName = (s: GameState, name: string) => Object.values(s.players).find(pl => same(pl.name, name) && !pl.claims);
/** A record that only waits (or was turned away) goes with its request; its open page gets "gone" (app.ts closes
 *  the sockets of unknown players). */
const forget = (s: GameState, id: Id) => {
  delete s.players[id];
  dropRequest(s, id);
};

/** Puts a waiting player's request in the DM's queue unless it is there (a login, or their page connecting again).
 *  True when it added one. */
export function requestJoin(s: GameState, p: Player): boolean {
  if (p.lobby !== 'waiting' || s.queue.some(q => q.kind === 'join' && q.from === p.id)) return false;
  s.queue.push({ id: newId('q'), kind: 'join', from: p.id, text: p.claims ? `${p.name} (a known name, from a new browser)` : p.name });
  return true;
}

/** A waiting player's last page closed: their request leaves the queue (it comes back when they connect again).
 *  True when it removed one. */
export function leaveLobby(s: GameState, id: Id): boolean {
  if (s.players[id]?.lobby !== 'waiting') return false;
  const n = s.queue.length;
  dropRequest(s, id);
  return s.queue.length !== n;
}

/** A login with the right password from a browser that may carry a player's cookie (`cookieId`, resolved).
 *  A new name, or a known name with that player's own cookie, joins as joinPlayer does. A known name without
 *  it is someone else (or the same person on a new device): refused while that player is connected or is an
 *  AI seat ('taken'), otherwise it waits for the DM as a claim (Player.claims); approving it lets this login
 *  play as the known player (GameState.aliases), denying it leaves the known player untouched. */
export function loginPlayer(s: GameState, rawName: string, cookieId?: Id): Player | 'taken' | 'reserved' {
  const name = cleanName(rawName);
  if (reservedName(name)) return 'reserved'; // "DM", "System", "AI"...: no player passes for the DM or the game
  const known = byName(s, name);
  if (known?.lobby === 'waiting' && known.id !== cookieId) {
    // nobody let this name in yet: the newest login replaces the older one (a closed browser, a second try)
    for (const o of Object.values(s.players)) if (o.claims === known.id) forget(s, o.id);
    forget(s, known.id);
    return joinPlayer(s, name);
  }
  if (!known || known.id === cookieId) return joinPlayer(s, name);
  if (known.online || known.seat) return 'taken';
  let p = cookieId ? s.players[cookieId] : undefined;
  if (p?.claims !== known.id) {
    // a new claim; older claims on this name go (one request per name: the newest)
    for (const o of Object.values(s.players)) if (o.claims === known.id) forget(s, o.id);
    p = { id: newId('p'), name: known.name, lobby: 'waiting', claims: known.id };
    s.players[p.id] = p;
  } else if (p.lobby === 'denied') p.lobby = 'waiting'; // asks again
  requestJoin(s, p);
  return p;
}

/** A login with the right password: finds or adds the player by name; new names wait for approval when
 *  the table asks for it. Mutates the state (outside act(), like the old join; no undo step). Trusted callers
 *  only (a campaign switch moves connected players by name); logins go through loginPlayer. */
export function joinPlayer(s: GameState, rawName: string): Player {
  const name = cleanName(rawName);
  const ok = !s.settings.approval || allowed(s, name);
  let p = byName(s, name);
  if (!p) {
    p = { id: newId('p'), name, ...(ok ? {} : { lobby: 'waiting' as const }) };
    s.players[p.id] = p;
  } else if (p.lobby === 'denied') p.lobby = ok ? undefined : 'waiting'; // asks again
  else if (p.lobby === 'waiting' && ok) p.lobby = undefined;
  requestJoin(s, p);
  return p;
}

const dropRequest = (s: GameState, player: Id) => (s.queue = s.queue.filter(q => !(q.kind === 'join' && q.from === player)));

/** DM always; the AI only when the DM allowed it in the settings. */
const mayDecide = (s: GameState, role: string) => role === 'dm' || (role === 'ai' && !!s.settings.aiApproves);

export const lobbyHandlers: Record<string, Handler> = {
  /** Let a waiting (or denied) player in; `always` adds the name to the auto-approve list. */
  approve(ctx, a: { player: Id; always?: boolean }) {
    const s = ctx.state, p = s.players[a.player];
    if (!mayDecide(s, ctx.actor.role)) return 'Only the DM lets players in (Settings: AI may approve)';
    if (!p) return 'No such player';
    if (!p.lobby) return `${p.name} is already at the table`; // a second Let in: no second "joins the table"
    const known = p.claims ? s.players[p.claims] : undefined;
    if (known) {
      // a claim on a known name: this login plays as that player from now on (app.ts resolves the alias)
      s.aliases = { ...s.aliases, [p.id]: known.id };
      delete s.players[p.id];
      dropRequest(s, p.id);
      known.lobby = undefined;
      ctx.log('sys', msg('log.approved', { name: known.name }));
      return;
    }
    p.lobby = undefined;
    delete p.claims; // its player is gone: a new player of that name
    if (a.always && !allowed(s, p.name)) s.settings.allowNames = [...(s.settings.allowNames || []), p.name];
    dropRequest(s, p.id);
    ctx.log('sys', msg('log.approved', { name: p.name }));
  },

  deny(ctx, a: { player: Id }) {
    const s = ctx.state, p = s.players[a.player];
    if (!mayDecide(s, ctx.actor.role)) return 'Only the DM turns players away (Settings: AI may approve)';
    if (!p) return 'No such player';
    if (!p.lobby) return `${p.name} is already at the table (kick them instead)`;
    p.lobby = 'denied';
    dropRequest(s, p.id);
    ctx.log('sys', msg('log.denied', { name: p.name }));
  },

  /** Throw a player out: their sockets close (main.ts), their PC is let go, the name needs approval again. */
  kick(ctx, a: { player: Id }) {
    if (!isDmSide(ctx.actor) || !mayDecide(ctx.state, ctx.actor.role)) return 'Only the DM kicks players';
    const s = ctx.state, p = s.players[a.player];
    if (!p) return 'No such player';
    for (const c of Object.values(s.characters)) if (c.player === p.id) (delete c.player, delete c.kept);
    for (const [id, pid] of Object.entries(s.combat?.extra || {})) if (pid === p.id) delete s.combat!.extra![id]; // battle extras go back too
    p.charId = undefined;
    p.lobby = 'denied';
    p.online = false;
    s.settings.allowNames = (s.settings.allowNames || []).filter(n => !same(n, p.name));
    dropRequest(s, p.id);
    ctx.log('sys', msg('log.kicked', { name: p.name }));
  },
};
