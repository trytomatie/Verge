// The lobby: who may sit at the table. With `settings.approval` on, a new name that logs in with the
// password waits (Player.lobby = 'waiting', a 'join' item in the DM's queue) until the DM (or the AI, when
// `settings.aiApproves`) lets them in. Known players get in directly; denied or kicked ones may ask again.
// Players live in the game state, so the lobby is per campaign. main.ts sends a waiting player only
// { t: 'lobby' } instead of the state and ignores their actions.
import type { GameState, Id, Player } from '../shared/types.ts';
import { msg } from '../shared/i18n/index.ts';
import { clean } from '../shared/actions/base.ts';
import { isDmSide, newId, type Handler } from './table.ts';

/** May this player see the table? (Players saved before the lobby existed have no `lobby` field.) */
export const admitted = (p: Player | undefined) => !!p && !p.lobby;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const allowed = (s: GameState, name: string) => (s.settings.allowNames || []).some(n => same(n, name));

/** A login with the right password: finds or adds the player by name; new names wait for approval when
 *  the table asks for it. Mutates the state (outside act(), like the old join; no undo step). */
export function joinPlayer(s: GameState, rawName: string): Player {
  const name = clean(String(rawName)).trim().slice(0, 30) || 'Player'; // no control characters (shared/actions/base.ts)
  const ok = !s.settings.approval || allowed(s, name);
  let p = Object.values(s.players).find(pl => same(pl.name, name));
  if (!p) {
    p = { id: newId('p'), name, ...(ok ? {} : { lobby: 'waiting' as const }) };
    s.players[p.id] = p;
  } else if (p.lobby === 'denied') p.lobby = ok ? undefined : 'waiting'; // asks again
  else if (p.lobby === 'waiting' && ok) p.lobby = undefined;
  if (p.lobby === 'waiting' && !s.queue.some(q => q.kind === 'join' && q.from === p.id))
    s.queue.push({ id: newId('q'), kind: 'join', from: p.id, text: name });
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
    p.lobby = undefined;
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
    for (const c of Object.values(s.characters)) if (c.player === p.id) delete c.player;
    for (const [id, pid] of Object.entries(s.combat?.extra || {})) if (pid === p.id) delete s.combat!.extra![id]; // battle extras go back too
    p.charId = undefined;
    p.lobby = 'denied';
    p.online = false;
    s.settings.allowNames = (s.settings.allowNames || []).filter(n => !same(n, p.name));
    dropRequest(s, p.id);
    ctx.log('sys', msg('log.kicked', { name: p.name }));
  },
};
