// Helpers that keep the AI DM consistent across sessions: how NPCs talk (NpcTemplate.voice), DM notes
// by topic (GameState.topics), past rulings (GameState.rulings), the pacing meter (GameState.pace) and
// player hints (GameState.hints). Everything here is DM-only (view.ts drops it for players).
import type { Actor, GameState, Id, NoteTopic, NpcTemplate, PaceMark, PlayerHints, Ruling } from '../shared/types.ts';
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
 *  character, then a library entry; "Kobold 2" finds "Kobold"). Without a library voice, the character's own
 *  sheet: a "Voice:" line in its notes, else its role (a companion made on the map has no library entry).
 *  undefined when nothing is set. */
export function talksLike(s: GameState, who: { charId?: Id; name?: string }): { name: string; voice: string } | undefined {
  let tpl = templateOf(s, who.charId);
  const n = low(who.name || ''), bare = n.replace(/\s+\d+$/, '');
  const c = (who.charId ? s.characters[who.charId] : undefined) || (n ? Object.values(s.characters).find(x => low(x.sheet.name) === n) : undefined);
  if (!tpl && n) tpl = (c && templateOf(s, c.id)) || Object.values(s.library).find(t => low(t.sheet.name) === n || low(t.sheet.name) === bare);
  const voice = tpl?.voice?.trim();
  if (tpl && voice) return { name: tpl.sheet.name, voice };
  if (!c) return undefined;
  const own = c.sheet.notes?.match(/^\s*voice:\s*(.+)$/im)?.[1].trim() || c.sheet.role?.trim();
  return own ? { name: c.sheet.name, voice: cut(own, 240) } : undefined;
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

/* ---------------------------------------------------------------------- rulings */

export const MAX_RULINGS = 300; // the oldest go first

/** Saves a ruling (one line); returns it. Used by the `ruling` action and by `rule` on a gambit. */
export function addRuling(s: GameState, text: string, gambit?: boolean): Ruling | undefined {
  const line = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!line) return undefined;
  const list = (s.rulings ??= []);
  const n = 1 + Math.max(0, ...list.map(r => Number(r.id.slice(1)) || 0));
  const r: Ruling = { id: `u${n}`, text: line, t: Date.now(), ...(gambit ? { gambit } : {}) };
  list.push(r);
  if (list.length > MAX_RULINGS) list.splice(0, list.length - MAX_RULINGS);
  return r;
}

// Words that say nothing about what a ruling is about.
const STOP = new Set('the and for with from into onto over under that this then than what when where which while who whom will would could should can try tries trying their there they them his her its our your you she him has have had was were are not but all any one two out off just like make makes get gets gamble gambit check dc damage refused allowed'.split(' '));
const stem = (w: string) => (w.length > 5 ? w.replace(/(ing|ed|es|s)$/, '') : w.length > 3 ? w.replace(/s$/, '') : w);
/** The words of a text that carry meaning: lower case, 3+ letters, no filler, crude stems ("climbing" = "climb"). */
export const keywords = (text: string): Set<string> =>
  new Set((text.toLowerCase().match(/[a-z0-9]+/g) || []).filter(w => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w)).map(stem));

/** Past rulings most like a text, by shared words (score = shared / sqrt(sizes)); best first. */
export function similarRulings(s: GameState, text: string, n = 3, except?: Id): Ruling[] {
  const q = keywords(text);
  if (!q.size) return [];
  return (s.rulings || [])
    .filter(r => r.id !== except)
    .map(r => {
      const w = keywords(r.text);
      const shared = [...w].filter(x => q.has(x)).length;
      return { r, score: shared ? shared / Math.sqrt(w.size * q.size) : 0 };
    })
    .filter(x => x.score >= 0.2)
    .sort((a, b) => b.score - a.score || b.r.t - a.r.t)
    .slice(0, n)
    .map(x => x.r);
}

/** "Past rulings like it: [u3] ... | [u7] ..." or ''. */
export function rulingsLine(s: GameState, text: string, except?: Id, label = 'Past rulings like it'): string {
  const rs = similarRulings(s, text, 3, except);
  return rs.length ? `${label}: ${rs.map(r => `[${r.id}] ${cut(r.text, 140)}`).join(' | ')}` : '';
}

/** What `rule` saves for a ruled gambit: the idea (without the "Name: " in front) and the call. */
export function gambitRuling(queueText: string, a: { allow: boolean; check?: { skill?: string; ability?: string; dc: number }; damage?: string | number; text?: string }): string {
  const idea = queueText.replace(/^[^:]{1,40}:\s*/, '');
  const call = !a.allow ? 'refused' : [a.check ? `${a.check.skill || a.check.ability} DC ${a.check.dc}` : 'allowed, no check', a.damage !== undefined && a.damage !== '' ? `${a.damage} damage on success` : ''].filter(Boolean).join(', ');
  const why = String(a.text || '').replace(/\s+/g, ' ').trim();
  return `Gambit "${cut(idea, 160)}": ${call}${why ? ` (${cut(why, 100)})` : ''}`;
}

/* ---------------------------------------------------------------------- pacing */

type Act = { type: string; [k: string]: unknown };
// Actions that discover something: quests, journal entries, loot, handouts, rewards (reveals: updateToken below).
const FIND = new Set(['questAdd', 'questUpdate', 'questObjective', 'questReveal', 'journalEntry', 'lootPile', 'handoutShow', 'reward', 'rewardDraftGive']);

/** Is this say spoken by or to an NPC? */
function npcSay(s: GameState, a: Act): boolean {
  const sc = s.scenes[s.activeScene];
  const npcTok = (id: unknown) => {
    const t = typeof id === 'string' ? sc?.tokens[id] : undefined;
    return !!(t?.charId && s.characters[t.charId]?.kind === 'npc');
  };
  if (npcTok(a.to) || npcTok(a.token)) return true;
  const as = typeof a.as === 'string' ? low(a.as) : '';
  return !!as && (Object.values(s.characters).some(c => c.kind === 'npc' && low(c.sheet.name) === as) || Object.values(s.library).some(t => low(t.sheet.name) === as));
}

/** After every action (table.act): marks the last fight (any action while one runs, and its end), the last
 *  talk with an NPC and the last discovery, in real time and log numbers. */
export function trackPace(s: GameState, a: Act) {
  const mark = { t: Date.now(), n: s.logN };
  if (s.combat || a.type === 'endCombat') (s.pace ??= {}).fight = mark;
  if (a.type === 'talk' || a.type === 'talkReply' || (a.type === 'say' && npcSay(s, a))) (s.pace ??= {}).talk = mark;
  if ((FIND.has(a.type) && !(a.type === 'journalEntry' && a.kind === 'recap')) || (a.type === 'updateToken' && a.hidden === false)) (s.pace ??= {}).find = mark;
}

/** "42 min", "<1 min", "3 h". */
export const sinceText = (ms: number) => {
  const m = Math.floor(ms / 60000);
  return m < 1 ? '<1 min' : m < 120 ? `${m} min` : `${Math.round(m / 60)} h`;
};

/** look_at_table's pacing line, or '' before anything was marked. */
export function paceLine(s: GameState, now = Date.now()): string {
  const p = s.pace;
  if (!p || (!p.fight && !p.talk && !p.find && !s.combat)) return '';
  const ago = (m?: PaceMark) => (m ? `${sinceText(now - m.t)} (${Math.max(0, s.logN - m.n)} log lines)` : 'never');
  return `Pacing, time since: fight ${s.combat ? 'on now' : ago(p.fight)}; NPC talk ${ago(p.talk)}; discovery ${ago(p.find)}`;
}

/* ---------------------------------------------------------------------- player hints */

type Style = keyof PlayerHints['styles'];
const TONES: [string, RegExp][] = [
  ['flirt', /\b(flirt\w*|wink\w*|kiss\w*|beautiful|gorgeous|handsome|pretty|darling|sweetheart|cutie|cute|charming|lovely|date with|blush\w*)\b/i],
  ['joke', /\b(jok\w+|haha\w*|lol|funny|pun|kidding)\b/i],
  ['threaten', /\b(threat\w*|kill you|hurt you|or else|break your|gut you|cut you|you'?ll regret)\b/i],
  ['kind', /\b(thank\w*|please|sorry|help you|don'?t worry|are you (ok|okay|alright))\b/i],
];
const SKILL_TONE: Record<string, string> = { persuasion: 'persuade', deception: 'lie', intimidation: 'threaten', insight: 'insight', performance: 'joke' };
const TONE_WORD: Record<string, string> = { flirt: 'flirting', joke: 'jokes', threaten: 'threats', kind: 'kindness', ask: 'asking questions', persuade: 'persuading', lie: 'lying', insight: 'reading people' };
const STYLE_WORD: Record<Style, [string, string]> = { talk: ['talking', 'talks'], fight: ['fighting', 'fights'], sneak: ['sneaking', 'sneaks'], search: ['searching', 'searches'], tricks: ['gambits', 'tries gambits'] };

/** The tones a line of dialogue has: from its words, a question mark, and the skill of the option picked. */
export function tonesOf(text: string, skill?: string): string[] {
  const out = TONES.filter(([, re]) => re.test(text)).map(([k]) => k);
  const sk = SKILL_TONE[low(skill || '').split(/\s/)[0]];
  if (sk && !out.includes(sk)) out.push(sk);
  if (/\?\s*$/.test(text.trim()) && !out.length) out.push('ask');
  return out;
}

/** What a dice roll's label says about the play: Stealth = sneaking, Perception = searching, Persuasion = talking. */
function rollStyle(label: string): Style | undefined {
  const l = low(label);
  if (/stealth|sleight/.test(l)) return 'sneak';
  if (/percep|investig|search|survival/.test(l)) return 'search';
  if (/persua|decep|intimid|insight|perform/.test(l)) return 'talk';
  return undefined;
}

/** After every action (table.act): what a player's action says about how they like to play. Off (and the
 *  counts dropped) while settings.playerHints is false. `data` = the handler's result (a talk reply's pick). */
export function trackHints(s: GameState, a: Act, actor: Actor, data?: unknown) {
  if (s.settings.playerHints === false) return void (s.hints && delete s.hints);
  if (actor.role !== 'player') return;
  const sc = s.scenes[s.activeScene];
  const charAt = (id: unknown) => {
    const t = typeof id === 'string' ? sc?.tokens[id] : undefined;
    return t?.charId ? s.characters[t.charId] : undefined;
  };
  const h = () => ((s.hints ??= {})[actor.id] ??= { styles: {}, tones: {}, npcs: {} });
  const style = (k: Style) => void (h().styles[k] = (h().styles[k] || 0) + 1);
  const tone = (text: string, skill?: string) => tonesOf(text, skill).forEach(k => (h().tones[k] = (h().tones[k] || 0) + 1));
  const npc = (name: string) => name && (h().npcs[name] = (h().npcs[name] || 0) + 1);
  const d = (data || {}) as { npc?: string; text?: string; skill?: string };
  switch (a.type) {
    case 'talkReply':
      style('talk');
      npc(String(d.npc || ''));
      tone(String(d.text || ''), d.skill);
      break;
    case 'say': {
      const c = charAt(a.to);
      if (c?.kind !== 'npc') break; // only words spoken to an NPC
      style('talk');
      npc(templateOf(s, c.id)?.sheet.name || c.sheet.name);
      tone(String(a.text || ''));
      break;
    }
    case 'roll': {
      const k = rollStyle(String(a.label || ''));
      if (k) style(k);
      break;
    }
    case 'creative':
      style('tricks');
      break;
    case 'takeItem':
      style('search'); // looting
      break;
    case 'use': {
      const id = String(a.action || '');
      if (id === 'act:hide') style('sneak');
      else if (id !== 'act:talk' && (((a.targets as unknown[]) || []).some(t => charAt(t)?.kind === 'npc' && charAt(t)?.side === 'enemy') || (s.combat && a.at))) style('fight');
      break;
    }
  }
}

/** One player's hint: "likes talking, flirting; talks most to Seraphine; rarely fights", or '' with too little to go on. */
export function hintText(x: PlayerHints): string {
  const st = Object.entries(x.styles) as [Style, number][];
  const total = st.reduce((n, [, v]) => n + v, 0);
  if (total < 3) return '';
  const likes = st.filter(([, v]) => v / total >= 0.3).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => STYLE_WORD[k][0]);
  const tones = Object.entries(x.tones), toneSum = tones.reduce((n, [, v]) => n + v, 0);
  const top = tones.filter(([, v]) => v >= 2 && v / toneSum >= 0.3).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => TONE_WORD[k] || k);
  const npc = Object.entries(x.npcs).filter(([, v]) => v >= 2).sort((a, b) => b[1] - a[1])[0]?.[0];
  const rarely = total >= 8 ? (['talk', 'fight', 'sneak', 'search'] as Style[]).filter(k => (x.styles[k] || 0) / total < 0.1).map(k => STYLE_WORD[k][1]) : [];
  return [[...likes, ...top].length ? `likes ${[...likes, ...top].join(', ')}` : '', npc ? `talks most to ${npc}` : '', rarely.length ? `rarely ${rarely.join(', ')}` : ''].filter(Boolean).join('; ');
}

/** look_at_table's player hints: one line per player with enough to go on; [] when off or empty. */
export function hintLines(s: GameState): string[] {
  if (s.settings.playerHints === false) return [];
  const rows = Object.entries(s.hints || {}).flatMap(([id, x]) => {
    const p = s.players[id], text = hintText(x);
    if (!p || !text) return [];
    const pc = p.charId && s.characters[p.charId]?.sheet.name;
    return [`  ${p.name}${pc ? ` (${pc})` : ''}: ${text}`];
  });
  return rows.length ? ['Player hints (play to what they enjoy):', ...rows] : [];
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

  /** Saves a call the DM made ("climbing the tavern wall: Athletics DC 12"). */
  ruling(ctx, a: { text: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM rules';
    const r = addRuling(ctx.state, a.text);
    if (!r) return 'Say what the ruling is';
    return { data: { id: r.id } };
  },

  rulingRemove(ctx, a: { id: Id }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM edits rulings';
    const list = ctx.state.rulings || [];
    if (!list.some(r => r.id === a.id)) return 'No such ruling';
    ctx.state.rulings = list.filter(r => r.id !== a.id);
  },
};
