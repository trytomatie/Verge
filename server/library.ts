// The NPC library as campaign content (Creature Creator): the DM or the AI adds, edits and removes
// templates, and the DM asks the AI for content ("create a creature: ...") through requests the AI sees
// in wait_for_events / look_at_table and answers with create_npc (or ai_request_done).
// Refusals here are DM-only and stay English (see HANDOFF, Languages).
import { msg } from '../shared/i18n/index.ts';
import { cleanTemplate } from '../shared/statblock.ts';
import type { AiRequest, GameState, NpcTemplate } from '../shared/types.ts';
import { isDmSide, type Ctx, type Handler } from './table.ts';
import { jobForRequest, requestFinished } from './jobs.ts';

const REQUESTS_KEEP = 30;

/** A free library id from the name: "Bog Lurker" -> "bog-lurker", "bog-lurker-2", ... */
function freeId(s: GameState, name: string) {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'creature';
  let id = base;
  for (let n = 2; s.library[id]; n++) id = `${base}-${n}`;
  return id;
}

/** Marks an open request done (with what was made) or failed (with why). A string = refused. */
function finishRequest(ctx: Ctx, id: string, status: 'done' | 'failed', result?: string, reason?: string): string | void {
  const r = ctx.state.requests?.find(x => x.id === id);
  if (!r) return `No request "${id}"`;
  if (r.status !== 'open') return `Request ${id} is already ${r.status}`;
  r.status = status;
  if (result) r.result = result;
  if (reason) r.reason = String(reason).slice(0, 500);
  requestFinished(ctx, r);
}

export const libraryHandlers: Record<string, Handler> = {
  /** Adds a creature (any shape cleanTemplate accepts); `request` marks that DM request done with it. */
  libraryAdd(ctx, a: { npc: unknown; request?: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM edits the library';
    const t = cleanTemplate(a.npc);
    if (typeof t === 'string') return t;
    t.id = freeId(ctx.state, t.sheet.name);
    ctx.state.library[t.id] = t;
    if (a.request) {
      const r = finishRequest(ctx, a.request, 'done', t.id);
      if (r) return r;
    }
    return { data: { id: t.id } };
  },

  libraryUpdate(ctx, a: { id: string; npc: unknown }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM edits the library';
    if (!ctx.state.library[a.id]) return 'No such NPC';
    const t = cleanTemplate(a.npc);
    if (typeof t === 'string') return t;
    t.id = a.id; // placed copies keep their own sheets; only new placements use the change
    ctx.state.library[a.id] = t as NpcTemplate;
  },

  libraryRemove(ctx, a: { id: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM edits the library';
    if (!ctx.state.library[a.id]) return 'No such NPC';
    delete ctx.state.library[a.id];
  },

  /** The DM asks the AI to make something ("creature", "scene", ...): kept in state, logged (secret) for the AI. */
  aiRequest(ctx, a: { kind: string; text: string }) {
    if (ctx.actor.role !== 'dm') return 'Only the DM asks the AI';
    const kind = String(a.kind || '').toLowerCase();
    const text = String(a.text || '').trim().slice(0, 2000);
    if (!/^[a-z]{1,20}$/.test(kind)) return 'Request kind is a word like "creature" or "scene"';
    if (!text) return 'Describe what you want';
    const list = (ctx.state.requests ??= []);
    const n = 1 + Math.max(0, ...list.map(r => Number(r.id.slice(2)) || 0));
    const r: AiRequest = { id: `r-${n}`, kind, text, status: 'open', t: Date.now() };
    jobForRequest(ctx.state, r, r.t); // shows in the DM queue's job list too
    list.push(r);
    if (list.length > REQUESTS_KEEP) list.splice(0, list.length - REQUESTS_KEEP);
    ctx.log('sys', msg('log.aiAsk', { kind, text, id: r.id }), { secret: true });
    return { data: { id: r.id } };
  },

  /** The AI answers a request: done (result = what it made) or failed (reason). */
  aiRequestDone(ctx, a: { id: string; ok?: boolean; result?: string; reason?: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM side answers requests';
    return finishRequest(ctx, a.id, a.ok === false ? 'failed' : 'done', a.result ? String(a.result).slice(0, 80) : undefined, a.reason);
  },
};
