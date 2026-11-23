// What each client may see. The DM gets everything; players get the active scene without hidden
// tokens or fogged NPCs, no DM notes, no NPC stat details (only a rough HP bar), no secret rolls.
import type { GameEvent } from '../shared/protocol.ts';
import type { GameState, Id, Sheet } from '../shared/types.ts';
import type { Who } from './auth.ts';

const fogged = (s: GameState, x: number, y: number) => {
  const fog = s.scenes[s.activeScene]?.fog;
  return !!fog && !fog.revealed.includes(`${x},${y}`);
};

/** Can players see this token? Not hidden, and PCs always, NPCs only outside the fog. */
export function tokenVisible(s: GameState, tokenId: Id) {
  if (s.settings.prep) return false; // behind the curtain
  const t = s.scenes[s.activeScene]?.tokens[tokenId];
  if (!t || t.hidden) return false;
  return (t.charId && s.characters[t.charId]?.kind === 'pc') || !fogged(s, t.x, t.y);
}

/** The event as a player may see it, or null: secret rolls and anything done by or to an unseen token
 *  are dropped; an unseen NPC's speech keeps its words but loses its token (no bubble gives it away). */
export function eventFor(s: GameState, e: GameEvent): GameEvent | null {
  if ('secret' in e && e.secret) return null;
  if (e.type === 'say') return e.token && !tokenVisible(s, e.token) ? { ...e, token: undefined } : e;
  const ids = [(e as { token?: Id }).token, (e as { from?: Id }).from, (e as { to?: Id }).to, (e as { target?: Id }).target];
  return ids.every(id => !id || tokenVisible(s, id)) ? e : null;
}

/** NPC sheet as players see it: name, looks, HP as a percentage and AC (for the BG3-style hit chance). */
function publicSheet(sh: Sheet): Sheet {
  return {
    name: sh.name,
    portrait: sh.portrait,
    sprite: sh.sprite,
    level: 0,
    abilities: { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
    ac: sh.ac,
    speed: 0,
    initBonus: 0,
    hp: { cur: sh.hp.max ? Math.ceil((100 * sh.hp.cur) / sh.hp.max) : 0, max: 100, temp: 0 },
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

export function viewFor(s: GameState, who: Who): GameState {
  if (who.role === 'dm') return s;
  const sc = s.scenes[s.activeScene];
  const tokens = Object.fromEntries(Object.entries(sc?.tokens || {}).filter(([id]) => tokenVisible(s, id)));
  const visibleChars = new Set(Object.values(tokens).map(t => t.charId).filter(Boolean) as Id[]);
  const characters = Object.fromEntries(
    Object.values(s.characters)
      .filter(c => c.kind === 'pc' || visibleChars.has(c.id))
      .map(c => [c.id, c.kind === 'pc' ? c : { ...c, sheet: publicSheet(c.sheet), resources: undefined, effects: undefined, form: undefined }]), // an NPC's spells (DCs, targets) stay secret
  );
  return {
    ...s,
    // while the DM prepares, players get no map at all (the client shows a curtain)
    scenes: sc && !s.settings.prep ? { [sc.id]: { ...sc, tokens, notes: undefined } } : {},
    characters,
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
    requests: undefined, // DM -> AI requests
  };
}
