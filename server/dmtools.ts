// Helpers that keep the AI DM consistent across sessions: how NPCs talk (NpcTemplate.voice) and DM notes
// by topic (GameState.topics). Everything here is DM-only (view.ts drops it for players).
import type { GameState, Id, NoteTopic, NpcTemplate } from '../shared/types.ts';
import { isDmSide, type Handler } from './table.ts';

const low = (x: string) => x.trim().toLowerCase();
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 3) + '...' : s);

/* ---------------------------------------------------------------------- NPC voices */

/** The library entry behind a character (its template), if any. */
export const templateOf = (s: GameState, charId?: Id): NpcTemplate | undefined => {
  const c = charId ? s.characters[charId] : undefined;
  return c?.kind === 'npc' && c.libraryId ? s.library[c.libraryId] : undefined;
};

/** How an NPC talks: from a character (a placed copy shares its template's line) or a speaker name (a
 *  character, then a library entry; "Kobold 2" finds "Kobold"). undefined when nothing is set. */
export function talksLike(s: GameState, who: { charId?: Id; name?: string }): { name: string; voice: string } | undefined {
  let tpl = templateOf(s, who.charId);
  if (!tpl && who.name) {
    const n = low(who.name), bare = n.replace(/\s+\d+$/, '');
    const c = Object.values(s.characters).find(x => x.kind === 'npc' && low(x.sheet.name) === n);
    tpl = (c && templateOf(s, c.id)) || Object.values(s.library).find(t => low(t.sheet.name) === n || low(t.sheet.name) === bare);
  }
  const voice = tpl?.voice?.trim();
  return tpl && voice ? { name: tpl.sheet.name, voice } : undefined;
}

/** "How Old Mags talks: ..." for a tool result, or ''. */
export function voiceLine(s: GameState, who: { charId?: Id; name?: string }): string {
  const v = talksLike(s, who);
  return v ? `How ${v.name} talks: ${v.voice}` : '';
}

/* ---------------------------------------------------------------------- note topics */

export const MAX_TOPICS = 100;
const TOPIC_CHARS = 20000; // per topic; the oldest lines go first

/** A topic by id or title (case and spaces don't matter). */
export const findTopic = (s: GameState, q: string): NoteTopic | undefined => {
  const n = low(String(q || '')).replace(/\s+/g, ' ');
  return (s.topics || []).find(x => x.id === q || low(x.title).replace(/\s+/g, ' ') === n);
};

/** The topic's newest line, cut: what look_at_table shows. */
export const gist = (x: NoteTopic, n = 80) => cut(x.text.trim().split('\n').filter(l => l.trim()).at(-1)?.trim() || '(empty)', n);

/** look_at_table's lines for the topics: each open one with its gist, closed ones only counted. */
export function topicLines(s: GameState): string[] {
  const all = s.topics || [], open = all.filter(x => !x.closed), closed = all.length - open.length;
  if (!all.length) return [];
  return [`Note topics (read_topic for the full text)${closed ? `, ${closed} closed` : ''}:`, ...open.map(x => `  - ${x.title} (${x.id}): ${gist(x)}`)];
}

const keepTail = (text: string) => (text.length > TOPIC_CHARS ? text.slice(text.length - TOPIC_CHARS).replace(/^[^\n]*\n/, '') : text);

export const dmToolHandlers: Record<string, Handler> = {
  /** Adds a line to a note topic (by id or title), making the topic when it's new. */
  topicNote(ctx, a: { topic: string; text?: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM writes notes';
    const s = ctx.state, text = String(a.text ?? '').trim();
    let x = findTopic(s, a.topic);
    if (!x) {
      const title = String(a.topic || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      if (!title) return 'Give the topic a title';
      const list = (s.topics ??= []);
      if (list.length >= MAX_TOPICS) return `At most ${MAX_TOPICS} topics: delete old ones first`;
      const n = 1 + Math.max(0, ...list.map(t => Number(t.id.slice(1)) || 0));
      x = { id: `t${n}`, title, text: '', t: Date.now() };
      list.push(x);
    } else if (!text) return 'Nothing to add';
    if (text) x.text = keepTail(x.text ? `${x.text}\n${text}` : text);
    x.t = Date.now();
    return { data: { id: x.id, title: x.title } };
  },

  /** Changes a topic: title, its whole text, closed (resolved) or open again. */
  topicEdit(ctx, a: { id: Id; title?: string; text?: string; closed?: boolean }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM edits notes';
    const x = (ctx.state.topics || []).find(t => t.id === a.id);
    if (!x) return 'No such topic';
    if (a.title !== undefined) {
      const title = String(a.title).replace(/\s+/g, ' ').trim().slice(0, 80);
      if (!title) return 'Give the topic a title';
      const same = findTopic(ctx.state, title);
      if (same && same !== x) return `There is already a topic "${same.title}"`;
      x.title = title;
    }
    if (a.text !== undefined) x.text = keepTail(String(a.text).trim());
    if (a.closed !== undefined) x.closed = !!a.closed || undefined;
    x.t = Date.now();
  },

  topicRemove(ctx, a: { id: Id }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM edits notes';
    const list = ctx.state.topics || [];
    if (!list.some(t => t.id === a.id)) return 'No such topic';
    ctx.state.topics = list.filter(t => t.id !== a.id);
  },
};
