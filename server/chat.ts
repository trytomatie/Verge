// The DM <-> AI DM chat: the human DM tells the AI what to do ("spawn three goblins by the door"), the AI
// answers with reply_dm. Kept in GameState.chat (saved with the campaign, DM-only in viewFor). The AI sees
// a DM line in wait_for_events (main.ts pushes every websocket action to the hub) and, while unanswered,
// in look_at_table. Refusals here are DM-only and stay English (see HANDOFF, Languages).
import type { ChatLine, GameState } from '../shared/types.ts';
import type { Ctx, Handler } from './table.ts';

export const CHAT_KEEP = 200;
export const CHAT_MAX = 2000; // characters per line

/** The DM's lines since the AI's last reply (what it still has to answer); answers to ask_dm questions
 *  (ChatLine.ask) come to the AI as their own event and owe no reply. */
export const unanswered = (s: GameState): ChatLine[] => {
  const list = s.chat || [];
  let i = list.length;
  while (i > 0 && list[i - 1].from === 'dm') i--;
  return list.slice(i).filter(l => !l.ask);
};

function add(ctx: Ctx, from: ChatLine['from'], text: unknown): string | { data: { n: number } } {
  const t = String(text ?? '').trim().slice(0, CHAT_MAX);
  if (!t) return 'Write something first';
  const list = (ctx.state.chat ??= []);
  const n = 1 + (list.at(-1)?.n || 0);
  list.push({ n, from, text: t, t: Date.now() });
  if (list.length > CHAT_KEEP) list.splice(0, list.length - CHAT_KEEP);
  return { data: { n } };
}

export const chatHandlers: Record<string, Handler> = {
  /** The human DM tells the AI DM something. */
  dmChat(ctx, a: { text: string }) {
    if (ctx.actor.role !== 'dm') return 'Only the DM talks to the AI DM';
    return add(ctx, 'dm', a.text);
  },
  /** The AI DM answers the human DM (MCP reply_dm). */
  aiReply(ctx, a: { text: string }) {
    if (ctx.actor.role !== 'ai') return 'Only the AI DM replies here';
    return add(ctx, 'ai', a.text);
  },
};
