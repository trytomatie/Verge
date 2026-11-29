// "Add what's new from a campaign": brings the scenes, NPCs, library entries, quests, handouts and shops a
// campaign's seed has and the running game doesn't (by id) into the game, plus the seed's files. Nothing the
// game already has is changed: a later act written into the seed reaches a game that started before it.
// Used by app.ts (op pullPreview / pull); the files part is in server/campaigns.ts (pullFiles).
import type { Character, GameState, Id, Scene } from '../shared/types.ts';

export interface PullSummary {
  scenes: string[];
  characters: string[];
  library: string[];
  quests: string[];
  handouts: string[];
  shops: string[];
}

const low = (s: unknown) => String(s ?? '').trim().toLowerCase();

/** Adds to `live` (in place) what `seed` has and it doesn't; returns the names of what was added.
 *  Scenes come with their tokens: a seed PC the game doesn't have loses its token (the party arrives with the scene
 *  switch; one the game has keeps its starting spot), a token of a
 *  character the game has under another id but the same name (a companion who became a PC, say) points at that
 *  one, and any other missing character comes along. Characters on no new scene stay out (one the game removed
 *  must not come back). */
export function pullNew(live: GameState, seed: GameState): PullSummary {
  const out: PullSummary = { scenes: [], characters: [], library: [], quests: [], handouts: [], shops: [] };
  const byName = new Map<string, Id>();
  for (const c of Object.values(live.characters)) byName.set(low(c.sheet.name), c.id);
  const remap = new Map<Id, Id | null>(); // seed character id -> the game's (null: drop its tokens)
  const charFor = (id: Id): Id | null => {
    if (remap.has(id)) return remap.get(id)!;
    let to: Id | null = null;
    const c: Character | undefined = seed.characters[id];
    if (live.characters[id]) to = id;
    else if (!c || c.kind === 'pc') to = null;
    else if (byName.has(low(c.sheet.name))) to = byName.get(low(c.sheet.name))!;
    else {
      const copy = structuredClone(c);
      delete copy.player;
      delete copy.kept;
      live.characters[id] = copy;
      byName.set(low(c.sheet.name), id);
      out.characters.push(c.sheet.name);
      to = id;
    }
    remap.set(id, to);
    return to;
  };

  for (const [id, sc] of Object.entries(seed.scenes)) {
    if (live.scenes[id]) continue;
    const copy: Scene = structuredClone(sc);
    for (const [tid, tk] of Object.entries(copy.tokens)) {
      if (!tk.charId) continue;
      const to = charFor(tk.charId);
      if (to) tk.charId = to;
      else delete copy.tokens[tid];
    }
    live.scenes[id] = copy;
    out.scenes.push(sc.name);
  }
  // the same name is the same thing (an entry the live DM made under its own id: no second one)
  const libNames = new Set(Object.values(live.library || {}).map(e => low(e.sheet?.name)));
  for (const [id, e] of Object.entries(seed.library || {})) {
    if ((live.library ||= {})[id] || libNames.has(low(e.sheet?.name))) continue;
    live.library[id] = structuredClone(e);
    out.library.push(e.sheet?.name || id);
  }
  for (const [id, sh] of Object.entries(seed.shops || {})) {
    if ((live.shops ||= {})[id] || Object.values(live.shops).some(x => low(x.name) === low(sh.name))) continue;
    live.shops[id] = structuredClone(sh);
    out.shops.push(sh.name || id);
  }
  const hs = (live.handouts ||= []);
  for (const h of seed.handouts || []) {
    if (hs.some(x => x.id === h.id || low(x.title) === low(h.title))) continue;
    hs.push(structuredClone(h));
    out.handouts.push(h.title || h.id);
  }
  if (seed.journal?.quests?.length) {
    const j = (live.journal ||= { quests: [], notes: [], entries: [] });
    const qs = (j.quests ||= []);
    for (const q of seed.journal.quests) {
      if (qs.some(x => x.id === q.id || low(x.title) === low(q.title))) continue;
      qs.push(structuredClone(q));
      out.quests.push(q.title || q.id);
    }
  }
  return out;
}

export const pullCount = (s: PullSummary) => Object.values(s).reduce((n, l) => n + l.length, 0);
