// Scene changes the players confirm: when the DM (or the AI) switches scenes while players are online and
// Settings.readyCheck is on (default), the switch waits in GameState.sceneChange until every online player has
// pressed Ready (client/src/sceneready.tsx). Then it runs through the normal `scene` handler (table.ts core).
import type { Actor, GameState, Id, Player } from '../shared/types.ts';
import { msg } from '../shared/i18n/index.ts';
import { core, isDmSide, refuse, type Ctx, type Handler, type Result, type Table } from './table.ts';

export const readyCheckOn = (s: GameState) => s.settings.readyCheck !== false;

/** The players a scene change waits for: online, let in, seated with a PC. AI player seats don't count
 *  (they have no Ready button). */
export const waitedFor = (s: GameState): Player[] =>
  Object.values(s.players).filter(p => p.online && !p.lobby && !p.seat && p.charId && s.characters[p.charId]);

/** The online players who haven't pressed Ready yet. */
export function notReady(s: GameState): Player[] {
  const ready = new Set(s.sceneChange?.ready || []);
  return waitedFor(s).filter(p => !ready.has(p.id));
}

/** Called by every scene switch (`scene`, `sceneAdd activate`): starts a ready check instead when one is
 *  needed and returns the reply; undefined = switch now as usual. */
export function askSceneChange(ctx: Ctx, to: Id, party: boolean, now?: boolean): Result | undefined {
  const s = ctx.state;
  const waiting = waitedFor(s);
  if (now || !readyCheckOn(s) || to === s.activeScene || !waiting.length) {
    delete s.sceneChange; // switching at once replaces a waiting change
    return undefined;
  }
  const name = s.scenes[to].name;
  s.sceneChange = { to, name, by: ctx.actor.role === 'ai' ? 'ai' : 'dm', party, ready: [], startedAt: Date.now() }; // a new request replaces the old one
  ctx.log('sys', msg('log.sceneAsk', { scene: name }));
  return { data: { scene: to, waiting: waiting.map(p => p.name) } };
}

/** Clears the pending change and switches through the normal `scene` handler (as the DM side who asked). */
function finish(ctx: Ctx, everyone: boolean): Result {
  const s = ctx.state, sc = s.sceneChange!;
  delete s.sceneChange;
  if (!s.scenes[sc.to]) return; // removed meanwhile: nothing to switch to
  if (everyone) ctx.log('sys', msg('log.sceneGo', { scene: s.scenes[sc.to].name }));
  const actor: Actor = { role: sc.by };
  return core.scene({ ...ctx, actor, state: s }, { id: sc.to, party: sc.party, now: true });
}

export const sceneReadyHandlers: Record<string, Handler> = {
  /** A player is ready for the waiting scene change (ready:false takes it back); the last one switches. */
  sceneReady(ctx, a: { ready?: boolean }) {
    const s = ctx.state, me = ctx.actor.role === 'player' ? ctx.actor.id : undefined;
    if (!me) return 'Only players confirm scene changes';
    if (!s.sceneChange) return refuse('err.noSceneChange');
    if (!waitedFor(s).some(p => p.id === me)) return refuse('err.notWaitedFor');
    const ready = s.sceneChange.ready.filter(id => id !== me);
    if (a.ready !== false) ready.push(me);
    s.sceneChange.ready = ready;
    if (!notReady(s).length && !s.combat) return finish(ctx, true);
  },

  /** DM: switch to the waiting scene now, ready or not. */
  sceneGo(ctx) {
    if (!isDmSide(ctx.actor)) return 'Only the DM switches scenes';
    if (!ctx.state.sceneChange) return refuse('err.noSceneChange');
    return finish(ctx, false);
  },

  /** DM: call the waiting scene change off. */
  sceneCancel(ctx) {
    if (!isDmSide(ctx.actor)) return 'Only the DM switches scenes';
    const sc = ctx.state.sceneChange;
    if (!sc) return refuse('err.noSceneChange');
    delete ctx.state.sceneChange;
    ctx.log('sys', msg('log.sceneCancel', { scene: ctx.state.scenes[sc.to]?.name || sc.name }));
  },

  /** The server, after presence changed: switches when nobody it waits for is left unready. */
  sceneSettle(ctx) {
    if (!isDmSide(ctx.actor)) return 'Only the DM switches scenes';
    if (!ctx.state.sceneChange) return refuse('err.noSceneChange');
    if (!due(ctx.state)) return 'Still waiting for players';
    return finish(ctx, true);
  },
};

/** Should the pending change go ahead without anyone pressing anything (everyone left is ready, or its scene is gone)? */
const due = (s: GameState) => !!s.sceneChange && (!s.scenes[s.sceneChange.to] || (!notReady(s).length && !s.combat));

/** Presence changed (a player connected or left, an AI seat timed out): finish a change nobody waits on any
 *  more. Cheap when nothing is pending; app.ts calls it before every broadcast. */
export function settleSceneChange(table: Table) {
  const s = table.state;
  if (due(s)) table.act({ role: 'dm' }, { type: 'sceneSettle' }); // as the DM: the AI hears the log line as news (its own lines it skips)
}
