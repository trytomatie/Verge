// The AI DM asks the human DM a question (MCP ask_dm): a popup on the DM screen with 1-3 suggested answers
// and a box for their own answer, like Claude Code's question dialog. Kept in GameState.asks (saved with the
// campaign, DM-only in viewFor); the question and the answer also go into the DM <-> AI chat (ChatLine.ask).
// The answer reaches the AI as the hub action main.ts pushes (`answerAsk`, worded by mcp.ts compact).
// "Later" is the DM screen's own business: the question stays open in the queue. Refusals stay English.
import type { DmAsk, GameState } from '../shared/types.ts';
import type { Ctx, Handler } from './table.ts';
import { CHAT_KEEP } from './chat.ts';

export const ASK_OPEN_MAX = 10; // open questions at once
export const ASK_KEEP = 50; // answered ones kept
export const ASK_LEN = { question: 500, context: 1000, label: 80, description: 160, answer: 2000 };

export const openAsks = (s: GameState): DmAsk[] => (s.asks || []).filter(q => q.status === 'open');

function chat(ctx: Ctx, from: 'dm' | 'ai', text: string, ask: string) {
  const list = (ctx.state.chat ??= []);
  list.push({ n: 1 + (list.at(-1)?.n || 0), from, text, t: Date.now(), ask });
  if (list.length > CHAT_KEEP) list.splice(0, list.length - CHAT_KEEP);
}

const str = (v: unknown) => String(v ?? '').trim();

export const askHandlers: Record<string, Handler> = {
  /** The AI asks the DM: question, 1-3 options {label, description?}, optional context. */
  askDm(ctx, a: { question: string; options: { label: string; description?: string }[]; context?: string }) {
    if (ctx.actor.role !== 'ai') return 'Only the AI DM asks the DM';
    const question = str(a.question);
    if (!question) return 'Give a question';
    if (question.length > ASK_LEN.question) return `The question is too long (max ${ASK_LEN.question} characters)`;
    const context = str(a.context);
    if (context.length > ASK_LEN.context) return `The context is too long (max ${ASK_LEN.context} characters)`;
    if (!Array.isArray(a.options) || a.options.length < 1 || a.options.length > 3) return 'Give 1-3 options';
    const options: DmAsk['options'] = [];
    for (const o of a.options) {
      const label = str(o?.label), description = str(o?.description);
      if (!label) return 'Every option needs a label';
      if (label.length > ASK_LEN.label) return `Option labels are short (max ${ASK_LEN.label} characters): "${label.slice(0, 30)}..."`;
      if (description.length > ASK_LEN.description) return `Option descriptions are one line (max ${ASK_LEN.description} characters)`;
      options.push(description ? { label, description } : { label });
    }
    const list = (ctx.state.asks ??= []);
    if (openAsks(ctx.state).length >= ASK_OPEN_MAX) return `${ASK_OPEN_MAX} questions are already waiting for the DM; wait for answers first`;
    const id = `q-${1 + Math.max(0, ...list.map(q => Number(q.id.slice(2)) || 0))}`;
    list.push({ id, question, ...(context ? { context } : {}), options, status: 'open', t: Date.now() });
    // keep every open one, drop the oldest answered past ASK_KEEP
    let extra = list.length - ASK_KEEP;
    for (let i = 0; extra > 0 && i < list.length; ) if (list[i].status !== 'open') list.splice(i, 1), extra--; else i++;
    chat(ctx, 'ai', `${question}\n${options.map((o, i) => `${i + 1}. ${o.label}`).join('\n')}`, id);
    return { data: { id } };
  },
  /** The DM answers: choice = 1-based option number, or text = their own answer. */
  answerAsk(ctx, a: { id: string; choice?: number; text?: string }) {
    if (ctx.actor.role !== 'dm') return 'Only the DM answers the AI DM';
    const q = ctx.state.asks?.find(x => x.id === a.id);
    if (!q) return `No question "${a.id}"`;
    if (q.status !== 'open') return 'That question is already answered';
    const text = str(a.text).slice(0, ASK_LEN.answer);
    const opt = a.choice === undefined ? undefined : q.options[Number(a.choice) - 1];
    if (a.choice !== undefined && !opt) return `Pick an option from 1 to ${q.options.length}`;
    if (!opt && !text) return 'Pick an option or write an answer';
    q.status = 'answered';
    q.answer = text || opt!.label;
    if (!text) q.choice = Number(a.choice);
    q.at = Date.now();
    chat(ctx, 'dm', q.answer, q.id);
    return { data: { id: q.id, answer: q.answer } };
  },
};
