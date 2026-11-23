// Handouts: the DM (or the AI) makes a picture and/or a text (letter, note, wanted poster) and shows it to
// every player or chosen ones; it pops up on their screens and stays in their Handouts list. Pictures are
// uploaded like map pictures (POST /api/maps, MCP `handout`), so they live under /c/.
// Refusals are DM-only and stay English (see HANDOFF, Languages).
import type { GameState, Handout } from '../shared/types.ts';
import type { Who } from './auth.ts';
import { isDmSide, newId, type Handler } from './table.ts';

const MAX = 100;
const TEXT_MAX = 4000;
// campaign files and uploads only (players' browsers load it): /c/maps/x.png, /c/handouts/a-b.jpg
const IMAGE = /^\/c\/(?!.*\.\.)[\w./-]+\.(png|jpe?g|webp)$/i;

/** Player ids from a list; undefined (everyone) when empty; a string when one is unknown. */
function recipients(s: GameState, to: unknown): string[] | undefined | string {
  if (to === undefined || to === null || (Array.isArray(to) && !to.length)) return undefined;
  if (!Array.isArray(to)) return 'to is a list of player ids';
  const bad = to.find(id => !s.players[String(id)]);
  return bad === undefined ? [...new Set(to.map(String))] : `No such player: ${bad}`;
}

export const handoutHandlers: Record<string, Handler> = {
  /** A new handout: {title, text?, image?}; show: true (with `to`) shows it at once. */
  handoutCreate(ctx, a: { title?: string; text?: string; image?: string; show?: boolean; to?: unknown }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM makes handouts';
    const s = ctx.state;
    const text = a.text === undefined ? undefined : String(a.text).trim().slice(0, TEXT_MAX) || undefined;
    const image = a.image ? String(a.image) : undefined;
    if (image && !IMAGE.test(image)) return 'The picture must be an uploaded file (/c/...png, jpg or webp)';
    if (!text && !image) return 'A handout needs a text or a picture';
    if ((s.handouts?.length || 0) >= MAX) return `At most ${MAX} handouts: remove old ones first`;
    const h: Handout = { id: newId('h'), title: String(a.title || '').trim().slice(0, 80) || 'Handout', t: Date.now() };
    if (text) h.text = text;
    if (image) h.image = image;
    (s.handouts ??= []).push(h);
    if (a.show) {
      const r = handoutHandlers.handoutShow(ctx, { id: h.id, to: a.to });
      if (typeof r === 'string') return r;
    }
    return { data: { id: h.id } };
  },

  /** Shows a handout (again) to everyone or to the players in `to`: it pops up on their screens. */
  handoutShow(ctx, a: { id: string; to?: unknown }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM shows handouts';
    const s = ctx.state, h = s.handouts?.find(x => x.id === a.id);
    if (!h) return 'No such handout';
    const to = recipients(s, a.to);
    if (typeof to === 'string') return to;
    h.to = to;
    h.shown = Math.max(Date.now(), (h.shown || 0) + 1); // always newer, so it pops up again
    if (!to) delete h.to;
  },

  handoutRemove(ctx, a: { id: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM removes handouts';
    const s = ctx.state;
    if (!s.handouts?.some(x => x.id === a.id)) return 'No such handout';
    s.handouts = s.handouts.filter(x => x.id !== a.id);
  },
};

/** The handouts a player has been shown, without who else got them. */
export function playerHandouts(s: GameState, who: Who): Handout[] | undefined {
  if (!s.handouts || who.role !== 'player') return undefined;
  return s.handouts.filter(h => h.shown && (!h.to || h.to.includes(who.id))).map(({ to: _to, ...h }) => h);
}
