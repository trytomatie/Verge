// What characters remember (DM-only): dated facts, feelings toward other characters (BG3-style approval)
// and a short summary, so NPCs and AI-played companions remember a romance, a promise or a betrayal after a
// restart or a compaction of the AI's context.
//
// Where it lives: GameState.memory, keyed by memKey. Every copy of a library NPC shares its template's
// memory ("lib:<libraryId>"), so Snikkle remembers across scenes and copies (and a template without a copy
// on the map can still remember); PCs and NPCs made without a template have their own (their character id).
// shortcut: copies of a generic monster template ("Kobold") share one memory too; give such a creature its
// own template when it should remember alone.
//
// DM-only: viewFor drops GameState.memory for players. Refusals stay English (DM-only, see HANDOFF Languages).
// The AI's changes add a secret log line ("Memory: Snikkle remembers ...") so the human DM sees them.
import type { Character, GameState, Id, Memory, MemoryFact } from '../shared/types.ts';
import { msg } from '../shared/i18n/index.ts';
import { memKey } from '../shared/memory.ts';
import type { HubEvent } from './events.ts';
import { said } from '../shared/safetext.ts';
import type { GameEvent } from '../shared/protocol.ts';
import { isDmSide, type Ctx, type Handler } from './table.ts';
import { isRomance, isStage, SETBACK, STAGES, TRAIT_MAX, nextStage, type NpcTraits, type Stage } from '../shared/romance.ts';
import { aiFeel, checkDc, missingFor, readyStage, stageDetails, touch, traitsLine } from './romance.ts';
import { checkRoll, skillMsg } from './rules/core.ts';
import { skillKey, skillLabel } from '../shared/spells.ts';

export const MAX_FACTS = 40; // more and the oldest unpinned ones fold into `earlier`
export const MAX_PINS = 200; // pins are kept (tags sort them: tagList / recall tag=); this only stops a runaway
export const TAG_MAX = 24; // characters per tag
export const TAGS_PER_FACT = 5;
export const FACT_MAX = 300; // characters per fact
export const SUMMARY_MAX = 600;
export const EARLIER_MAX = 800;
export const LABEL_MAX = 40;

/** Promise / debt / kept, read off a fact's words: tagged by themselves, and a promise or a debt still open pins
 *  itself on the remember= fields (the AIs forgot to pin: Sherry's "first round's on me" went unpinned in the
 *  2026-11-27 session 2). A kept promise isn't one ("keeping the promise about the square"), nor testimony
 *  ("swore to her the wagon left ..."): session 3 pinned both. */
const KEPT_RE = /\b(kept|keeping|keeps|paid|repaid|fulfil\w*|honou?red|delivered|made good)\b/i;
const DEBT_RE = /\b(owes?|owed|owing|debts?|in (his|her|their) debt)\b/i;
const VOW_RE = /\b(promis\w*|vow\w*|pledge\w*|swore|sworn|gave (his|her|their|my) word)\b/i;
const TESTIMONY_RE = /\b([Ss]wore|[Ss]worn)( to (him|her|them|me|us|you|[A-Z]\w*))? (that|the|it|on)\b/g; // "swore to bring" stays a vow
// "nobody can promise what's down there" is no promise (session 4's talk reminder fired on it)
const NO_VOW_RE = /\b(can(no|')t|can not|could(n't| not)|won't|will not|nobody can|no one can|none can|never) (promise|swear|vow|pledge)\w*/gi;
export function autoTags(text: string): string[] {
  const t = text.replace(TESTIMONY_RE, ' ').replace(NO_VOW_RE, ' ');
  if (KEPT_RE.test(t) && (VOW_RE.test(t) || DEBT_RE.test(t))) return ['kept'];
  return [...(VOW_RE.test(t) ? ['promise'] : []), ...(DEBT_RE.test(t) ? ['debt'] : [])];
}
/** Should a remember= fact pin itself: an open promise or debt (while pins are left). */
export const autoPin = (s: GameState, key: string | undefined, text: string): boolean => {
  const tags = autoTags(text);
  return (tags.includes('promise') || tags.includes('debt')) && (s.memory?.[key ?? '']?.facts.filter(f => f.pin).length ?? 0) < MAX_PINS;
};
/** Tags as given (a list or "a, b"): lower case, letters / digits / spaces / dashes, short, a few. */
export function cleanTags(v: unknown): string[] {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  const out: string[] = [];
  for (const x of list) {
    const t = String(x ?? '').toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').replace(/\s+/g, ' ').trim().slice(0, TAG_MAX);
    if (t && !out.includes(t) && out.length < TAGS_PER_FACT) out.push(t);
  }
  return out;
}
/** A fact's tags; one from before tags (older saves) gets promise / debt / kept from its words. */
const tagsOf = (f: MemoryFact): string[] => (f.tags?.length ? f.tags : autoTags(f.text));
/** The tags of these facts with counts, most used first ("promise 5, wagon 2, other 1"; other = no tag). */
export function tagList(facts: MemoryFact[]): string {
  const n = new Map<string, number>();
  for (const f of facts) for (const t of tagsOf(f).length ? tagsOf(f) : ['other']) n.set(t, (n.get(t) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t, c]) => `${t} ${c}`).join(', ');
}
/** Does a fact match recall's tag=: one of its tags, or a character it is about (name or its start). */
export function factHasTag(s: GameState, f: MemoryFact, tag: string): boolean {
  const q = tag.trim().toLowerCase();
  if (!q) return true;
  return tagsOf(f).includes(q) || (q === 'other' && !tagsOf(f).length) || !!f.about?.some(id => id.toLowerCase() === q || (s.characters[id]?.sheet.name.toLowerCase() || '').startsWith(q));
}
/** Is this note the same as one kept, in other words too: most of the shorter one's words (3+ letters) are in the
 *  other (Haruhiro noted "the reward is owed through Britney's book" twice, worded apart). */
export function sameNote(a: string, b: string): boolean {
  const words = (x: string) => new Set(x.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []);
  const A = words(a), B = words(b), [small, big] = A.size <= B.size ? [A, B] : [B, A];
  if (!small.size) return a.trim().toLowerCase() === b.trim().toLowerCase();
  let hit = 0;
  for (const w of small) if (big.has(w)) hit++;
  return small.size >= 3 ? hit / small.size >= 0.8 : hit === small.size && big.size === small.size;
}
/** A cut text without half an emoji: drops a lone surrogate left at either end by slice(). */
export const whole = (s: string) => s.replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, '');

/** The newest part of a long text: '...' + its last n characters, starting at a line break when one is
 *  near (DM notes grow at the end, so the end is what matters). */
export function tail(s: string, n: number): string {
  if (s.length <= n) return s;
  let x = whole(s.slice(-(n - 3)));
  const nl = x.indexOf('\n');
  if (nl >= 0 && nl < x.length / 2) x = x.slice(nl + 1);
  return '...' + x;
}

export { memKey }; // whose memory a character uses: its library template's, else its own

/** The memory key and name for a character id, a library template id or a key ("lib:<id>"). */
export function memTarget(s: GameState, id: unknown): { key: string; name: string } | undefined {
  const q = String(id ?? '');
  if (!q) return undefined;
  const c = s.characters[q];
  if (c) return { key: memKey(c), name: s.memory?.[memKey(c)]?.name || (c.libraryId && s.library[c.libraryId]?.sheet.name) || c.sheet.name };
  const libId = q.startsWith('lib:') ? q.slice(4) : q;
  const lib = s.library[libId];
  if (lib) return { key: `lib:${libId}`, name: lib.sheet.name };
  if (s.memory?.[q]) return { key: q, name: s.memory[q].name }; // a memory whose character is gone
  return undefined;
}

/** A character's memory, if it has any. */
export const memoryOf = (s: GameState, c: Character): Memory | undefined => s.memory?.[memKey(c)];

/** Does this memory hold anything? */
export const hasMemory = (m: Memory | undefined): m is Memory => !!m && (m.facts.length > 0 || Object.keys(m.feelings).length > 0 || !!m.summary || !!m.earlier || !!m.traits);

function ensure(s: GameState, key: string, name: string): Memory {
  const all = (s.memory ??= {});
  return (all[key] ??= { name, facts: [], feelings: {}, n: 0, changed: 0 });
}

/** Too many facts: the oldest unpinned ones fold into `earlier` (one running line, its newest part kept). */
export function fold(m: Memory) {
  while (m.facts.length > MAX_FACTS) {
    const i = m.facts.findIndex(f => !f.pin);
    if (i < 0) break;
    const [f] = m.facts.splice(i, 1);
    m.earlier = tail([m.earlier, f.text].filter(Boolean).join('; '), EARLIER_MAX);
  }
}

const clean = (v: unknown, max: number) => whole(String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max));
const clamp = (n: number) => Math.max(-100, Math.min(100, Math.round(n)));

function aboutIds(s: GameState, about: unknown): Id[] | string {
  if (about === undefined || about === null) return [];
  const list = Array.isArray(about) ? about : [about];
  const out: Id[] = [];
  for (const id of list.map(String)) {
    if (!s.characters[id]) return `No character ${id}`;
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

function findFact(m: Memory | undefined, fact: unknown): MemoryFact | undefined {
  return m?.facts.find(f => f.id === String(fact ?? ''));
}

/** The secret log line the human DM sees for the AI's changes (none for the DM's own edits). */
function tell(ctx: Ctx, key: string, params: Record<string, string | number>) {
  if (ctx.actor.role === 'ai') ctx.log('sys', msg(key, params), { secret: true });
}

const gate = (ctx: Ctx) => (isDmSide(ctx.actor) ? null : 'Only the DM edits what characters remember');
/** The DM side, or a player writing their own PC's memory (an AI player seat's notes, server/seat-mcp.ts):
 *  their own character id only, never a library NPC's or another PC's. */
const ownGate = (ctx: Ctx, char: unknown) => {
  const a = ctx.actor, s = ctx.state;
  if (a.role === 'player' && s.players[a.id]?.charId === String(char ?? '') && s.characters[String(char)]?.kind === 'pc') return null;
  return gate(ctx);
};

export const memoryHandlers: Record<string, Handler> = {
  /** Adds a fact (and/or sets the summary). char = character id, library id or memory key. */
  memoryRemember(ctx, a: { char: Id; text?: string; about?: Id[]; pin?: boolean; summary?: string; tags?: string[] }) {
    const no = ownGate(ctx, a.char);
    if (no) return no;
    const s = ctx.state, tg = memTarget(s, a.char);
    if (!tg) return 'No such character';
    const text = clean(a.text, FACT_MAX);
    if (!text && a.summary === undefined) return 'Say what they remember';
    const about = aboutIds(s, a.about);
    if (typeof about === 'string') return about;
    const m = ensure(s, tg.key, tg.name);
    if (a.summary !== undefined) m.summary = clean(a.summary, SUMMARY_MAX) || undefined;
    let fact: MemoryFact | undefined;
    if (text) {
      if (a.pin && m.facts.filter(f => f.pin).length >= MAX_PINS) return `${tg.name} has ${MAX_PINS} pinned facts already; unpin one first`;
      const tags = cleanTags([...cleanTags(a.tags), ...autoTags(text)]); // promise / debt / kept added by themselves
      fact = { id: `f${++m.n}`, t: Date.now(), text, ...(about.length ? { about } : {}), ...(tags.length ? { tags } : {}), ...(a.pin ? { pin: true } : {}), ...(ctx.actor.role === 'player' ? { by: 'player' as const } : {}) };
      m.facts.push(fact);
      fold(m);
      tell(ctx, 'log.memory', { name: tg.name, text });
    }
    // an AI player seat's own notes (server/seat-mcp.ts) are the player's: they don't bring the PC's block back
    // into the DM's context (memoryBlock leaves them out too); the DM reads them with recall
    if (ctx.actor.role !== 'player' || a.summary !== undefined) m.changed++;
    return { data: { key: tg.key, fact: fact?.id } };
  },

  /** Feelings toward another character: delta (added) or score (set), -100..100; label free text ('' clears
   *  it); clear drops the feeling. The AI is held to server/romance.ts (speed limits, stage labels, stages);
   *  the human DM is not and may also set `stage` ('' clears) and `moment` ('' clears) directly. */
  memoryFeel(ctx, a: { char: Id; toward: Id; delta?: number; score?: number; label?: string; clear?: boolean; stage?: string; moment?: string }) {
    const no = gate(ctx);
    if (no) return no;
    const s = ctx.state, tg = memTarget(s, a.char), other = s.characters[String(a.toward ?? '')];
    if (!tg) return 'No such character';
    if (!other) return 'No such character to feel about';
    const ai = ctx.actor.role === 'ai';
    const m = ensure(s, tg.key, tg.name);
    if (a.clear) {
      delete m.feelings[other.id];
      m.changed++;
      return { data: { key: tg.key } };
    }
    if (ai && (a.stage !== undefined || a.moment !== undefined)) return 'The stage follows approval, time and a check (stage_check); a private moment goes through the moment tool';
    if (a.stage !== undefined && a.stage !== '' && !isStage(a.stage)) return `stage: ${STAGES.join(', ')} or ''`;
    const hasDelta = typeof a.delta === 'number' && Number.isFinite(a.delta), hasScore = typeof a.score === 'number' && Number.isFinite(a.score);
    if (hasDelta && hasScore) return 'Give delta or score, not both';
    if (!hasDelta && !hasScore && a.label === undefined && a.stage === undefined && a.moment === undefined) return 'Give a delta, a score or a label';
    const old = m.feelings[other.id];
    const f = (m.feelings[other.id] = { ...(old || { score: 0 }) });
    touch(s, f);
    const before = f.score;
    let label = a.label === undefined ? old?.label : clean(a.label, LABEL_MAX) || undefined;
    let notes: string[] = [], advanced: Stage | undefined, lost: Stage | undefined, ready: Stage | undefined;
    if (ai) {
      const want = hasScore ? clamp(Number(a.score)) - before : hasDelta ? Number(a.delta) : 0;
      const r = aiFeel(s, m, f, want, label, tg.name, other.sheet.name);
      ({ label, notes, advanced, lost, ready } = r);
    } else {
      f.score = clamp(hasScore ? Number(a.score) : before + (hasDelta ? Number(a.delta) : 0));
      if (a.stage !== undefined) {
        if (a.stage) f.stage = a.stage as Stage;
        else delete f.stage;
      }
      if (a.moment !== undefined) {
        const mo = clean(a.moment, FACT_MAX);
        if (mo) f.moment = mo;
        else delete f.moment;
      }
    }
    if (label) f.label = label;
    else delete f.label;
    m.changed++;
    const d = f.score - before;
    if (d || label !== old?.label) tell(ctx, label ? 'log.memoryFeelL' : 'log.memoryFeel', { name: tg.name, who: other.sheet.name, score: f.score, delta: d >= 0 ? `+${d}` : String(d), ...(label ? { label } : {}) });
    if (advanced) tell(ctx, 'log.memoryStage', { name: tg.name, who: other.sheet.name, _stage: `rom.stage.${advanced}` });
    return { data: { key: tg.key, d, score: f.score, label, stage: f.stage, ...(advanced ? { advanced } : {}), ...(lost ? { lost } : {}), ...(ready ? { ready } : {}), notes: notes.join('; ') } };
  },

  /** A private moment between the two (a long rest talk, a walk alone): needed for romance. Kept on the feeling
   *  and as a fact. */
  memoryMoment(ctx, a: { char: Id; toward: Id; text: string }) {
    const no = gate(ctx);
    if (no) return no;
    const s = ctx.state, tg = memTarget(s, a.char), other = s.characters[String(a.toward ?? '')];
    if (!tg) return 'No such character';
    if (!other) return 'No such character to share it with';
    const text = clean(a.text, 200);
    if (!text) return 'Say what happened between them';
    const m = ensure(s, tg.key, tg.name);
    const f = (m.feelings[other.id] ??= { score: 0 });
    touch(s, f);
    f.moment = text;
    m.facts.push({ id: `f${++m.n}`, t: Date.now(), text: `Private moment with ${other.sheet.name}: ${text}`, about: [other.id] });
    fold(m);
    m.changed++;
    tell(ctx, 'log.memoryMoment', { name: tg.name, who: other.sheet.name, text });
    return { data: { key: tg.key, ready: readyStage(s, m, f) } };
  },

  /** The check to reach the next stage (interested, romance), rolled for the character felt about (a PC):
   *  success = the stage; failure = a setback (-10). Either way that stage's check is done. */
  memoryStageCheck(ctx, a: { char: Id; toward: Id; skill?: string }) {
    const no = gate(ctx);
    if (no) return no;
    const s = ctx.state, tg = memTarget(s, a.char), other = s.characters[String(a.toward ?? '')];
    if (!tg) return 'No such character';
    if (!other) return 'No such character to roll for';
    const m = s.memory?.[tg.key], f = m?.feelings[other.id];
    if (!m || !f) return `${tg.name} has no feeling toward ${other.sheet.name} yet`;
    const next = nextStage(f.stage);
    if (!next) return `${tg.name} is at the last stage ('${f.stage}') toward ${other.sheet.name}`;
    if (next === 'friend') return "'friend' needs no check: it comes with approval (feel)";
    if (f.checked?.includes(next)) return `The check for '${next}' was made already: the stage comes when approval climbs back (feel)`;
    const miss = missingFor(s, m, f, next);
    if (!miss) return `${tg.name}'s romance setting is 'no': never more than friend`;
    if (miss.length) return `Not ready for '${next}': needs ${miss.join(', ')}`;
    const key = skillKey(a.skill || 'persuasion');
    if (!key) return `Unknown skill "${a.skill}"`;
    const dc = checkDc(m, next);
    const total = checkRoll(ctx, other, key, `${skillLabel(key)} (DC ${dc})`).total;
    const ok = total >= dc;
    ctx.log('roll', msg('log.checkDc', { total, dc, _skill: skillMsg(key), _res: ok ? 'frag.success' : 'frag.failure' }), { who: other.sheet.name });
    f.checked = [...(f.checked || []), next];
    if (ok) {
      f.stage = next;
      tell(ctx, 'log.memoryStage', { name: tg.name, who: other.sheet.name, _stage: `rom.stage.${next}` });
    } else {
      f.score = clamp(f.score - SETBACK);
      m.facts.push({ id: `f${++m.n}`, t: Date.now(), text: `${other.sheet.name} pressed for more too soon; ${tg.name} pulled back (not yet)`, about: [other.id] });
      fold(m);
      tell(ctx, 'log.memorySetback', { name: tg.name, who: other.sheet.name, score: f.score });
    }
    m.changed++;
    return { data: { key: tg.key, ok, total, dc, stage: next, score: f.score } };
  },

  /** The NPC's personality for relationships: romance setting (no, slow, open, fast; '' = not set = slow),
   *  likes, dislikes, boundaries ('' clears). On the memory, so every copy of a library NPC shares it. */
  memoryTraits(ctx, a: { char: Id; romance?: string; likes?: string; dislikes?: string; boundaries?: string }) {
    const no = gate(ctx);
    if (no) return no;
    const s = ctx.state, tg = memTarget(s, a.char);
    if (!tg) return 'No such character';
    if (a.romance !== undefined && a.romance !== '' && !isRomance(a.romance)) return "romance: no, slow, open, fast or ''";
    const m = ensure(s, tg.key, tg.name);
    const t: NpcTraits = { ...m.traits };
    if (a.romance !== undefined) {
      if (a.romance) t.romance = a.romance as NpcTraits['romance'];
      else delete t.romance;
    }
    for (const k of ['likes', 'dislikes', 'boundaries'] as const) {
      if (a[k] === undefined) continue;
      const v = clean(a[k], TRAIT_MAX[k]);
      if (v) t[k] = v;
      else delete t[k];
    }
    if (Object.keys(t).length) m.traits = t;
    else delete m.traits;
    m.changed++;
    return { data: { key: tg.key, traits: m.traits || {} } };
  },

  /** Drops a fact by id. */
  memoryForget(ctx, a: { char: Id; fact: string }) {
    const no = ownGate(ctx, a.char);
    if (no) return no;
    const s = ctx.state, tg = memTarget(s, a.char);
    if (!tg) return 'No such character';
    const m = s.memory?.[tg.key], f = findFact(m, a.fact);
    if (!m || !f) return `${tg.name} has no fact ${a.fact}`;
    m.facts = m.facts.filter(x => x !== f);
    m.changed++;
    return { data: { key: tg.key, fact: f.id } };
  },

  /** Edits a fact: text, pin, about. */
  memoryEdit(ctx, a: { char: Id; fact: string; text?: string; pin?: boolean; about?: Id[]; tags?: string[] }) {
    const no = gate(ctx);
    if (no) return no;
    const s = ctx.state, tg = memTarget(s, a.char);
    if (!tg) return 'No such character';
    const m = s.memory?.[tg.key], f = findFact(m, a.fact);
    if (!m || !f) return `${tg.name} has no fact ${a.fact}`;
    if (a.text !== undefined) {
      const text = clean(a.text, FACT_MAX);
      if (!text) return 'A fact needs words (forget it instead)';
      f.text = text;
    }
    if (a.pin !== undefined) {
      if (a.pin && !f.pin && m.facts.filter(x => x.pin).length >= MAX_PINS) return `${tg.name} has ${MAX_PINS} pinned facts already; unpin one first`;
      if (a.pin) f.pin = true;
      else delete f.pin;
    }
    if (a.about !== undefined) {
      const about = aboutIds(s, a.about);
      if (typeof about === 'string') return about;
      if (about.length) f.about = about;
      else delete f.about;
    }
    if (a.tags !== undefined) { // replaces them; [] clears
      const tags = cleanTags(a.tags);
      if (tags.length) f.tags = tags;
      else delete f.tags;
    }
    fold(m);
    m.changed++;
    return { data: { key: tg.key, fact: f.id } };
  },

  /** Sets (or with '' clears) the summary and/or the folded `earlier` line. */
  memorySummary(ctx, a: { char: Id; summary?: string; earlier?: string }) {
    const no = gate(ctx);
    if (no) return no;
    const s = ctx.state, tg = memTarget(s, a.char);
    if (!tg) return 'No such character';
    const m = ensure(s, tg.key, tg.name);
    if (a.summary !== undefined) m.summary = clean(a.summary, SUMMARY_MAX) || undefined;
    if (a.earlier !== undefined) m.earlier = clean(a.earlier, EARLIER_MAX) || undefined;
    m.changed++;
    return { data: { key: tg.key } };
  },
};

/* ------------------------------------------------------------------ for the AI (mcp.ts) */

const short = (s: string, n: number) => (s.length > n ? whole(s.slice(0, n - 3)) + '...' : s);
/** A fact for the AI: quoted, one line; one its player wrote says so (shared/safetext.ts). */
const factText = (f: MemoryFact, n: number) => `${said(f.text, n)}${f.by === 'player' ? ' (written by the player)' : ''}`;
const nameOfId = (s: GameState, id: Id) => s.characters[id]?.sheet.name || id;
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

/** The feelings as "Wen +60 romance, Zib -20". */
export const feelingsLine = (s: GameState, m: Memory) =>
  Object.entries(m.feelings)
    .sort((a, b) => Math.abs(b[1].score) - Math.abs(a[1].score))
    .map(([id, f]) => `${nameOfId(s, id)} ${signed(f.score)}${f.stage ? ` [${f.stage}]` : ''}${f.label ? ` ${f.label}` : ''}`)
    .join(', ');

/** Is this memory an NPC's (a library NPC, or a character that isn't a PC)? */
const isNpcKey = (s: GameState, key: string) => key.startsWith('lib:') || s.characters[key]?.kind === 'npc';

const PIN_SHOW = 2; // pinned facts shown in a memory block; the rest by tag
/** One fact for recall: id, pin, date, text, about, tags. */
const factLine = (s: GameState, f: MemoryFact) =>
  `  [${f.id}]${f.pin ? '*' : ''} ${day(f.t)} ${factText(f, 400)}${f.about?.length ? ` (about ${f.about.map(id => nameOfId(s, id)).join(', ')})` : ''}${f.tags?.length ? ` #${f.tags.join(' #')}` : ''}`;
/** A compact block for the AI's context (wait_for_events, talk): summary, feelings, pinned and newest facts. */
export function memoryBlock(s: GameState, key: string, facts = 4): string {
  const m = s.memory?.[key];
  if (!hasMemory(m)) return '';
  const parts = [`Memory of ${m.name} (recall for all):`];
  if (m.summary) parts.push(`to the party: ${said(m.summary, 160)}`);
  const feel = feelingsLine(s, m);
  if (feel) parts.push(`feels: ${short(feel, 160)}`);
  const dm = m.facts.filter(f => f.by !== 'player'); // a seat's own notes stay out (recall shows them)
  // pins are never dropped, so there can be many: the newest PIN_SHOW, then the tags of all of them, to read by topic
  const pins = dm.filter(f => f.pin), pinned = pins.slice(-PIN_SHOW);
  const recent = dm.filter(f => !f.pin).slice(-Math.max(0, facts - pinned.length));
  const list = [...pinned, ...recent].sort((a, b) => a.t - b.t || Number(a.id.slice(1)) - Number(b.id.slice(1)));
  if (list.length) parts.push(`remembers: ${list.map(f => `[${f.id}]${f.pin ? '*' : ''} ${factText(f, 90)}`).join('; ')}`);
  if (pins.length > pinned.length) parts.push(`(${pins.length} pinned; by tag: ${tagList(pins)}; recall tag=<tag or PC> reads them)`);
  const more = dm.length - list.length - (pins.length - pinned.length); // unpinned ones not shown
  if (more > 0) parts.push(`(${more} more)`);
  const traits = traitsLine(m.traits, isNpcKey(s, key));
  if (traits) parts.push(traits);
  if (!m.summary && !feel && !list.length && !traits) return ''; // only the player's own notes: nothing for the DM
  return parts.join(' ');
}

/** Everything a character remembers (MCP recall); tag = only the facts with that tag or about that PC. */
export function recallText(s: GameState, key: string, tag?: string): string {
  const m: Memory | undefined = s.memory?.[key];
  const shared = key.startsWith('lib:') ? ` (library NPC: every copy shares it)` : '';
  const who = m?.name || s.library[key.slice(4)]?.sheet.name || s.characters[key]?.sheet.name || key;
  if (!hasMemory(m)) return `${who} remembers nothing yet${shared}.`;
  if (tag?.trim()) {
    const hits = m.facts.filter(f => factHasTag(s, f, tag));
    return [`Memory of ${m.name}, tag "${tag.trim().toLowerCase()}" (${hits.length} of ${m.facts.length} facts; * = pinned):`, ...hits.map(f => factLine(s, f)), ...(hits.length ? [] : [`Tags: ${tagList(m.facts) || 'none'}`])].join('\n');
  }
  const L = [`Memory of ${m.name}${shared}:`];
  if (m.summary) L.push(`Summary: ${said(m.summary, 2000)}`);
  const feel = feelingsLine(s, m);
  L.push(`Feelings: ${feel || 'none'}`);
  for (const [id, f] of Object.entries(m.feelings)) {
    const ready = readyStage(s, m, f);
    L.push(`  ${nameOfId(s, id)}: ${stageDetails(s, f)}${ready ? `; ready for the '${ready}' check (stage_check)` : ''}`);
  }
  const traits = traitsLine(m.traits, isNpcKey(s, key));
  if (traits) L.push(traits);
  if (m.earlier) L.push(`Earlier (folded): ${m.earlier}`);
  L.push(m.facts.length ? `Facts (oldest first; * = pinned; tags: ${tagList(m.facts)}):` : 'Facts: none');
  for (const f of m.facts) L.push(factLine(s, f));
  return L.join('\n');
}

/** look_at_table: who remembers something, in one line. */
export function memoryListLine(s: GameState): string {
  const list = Object.values(s.memory || {}).filter(hasMemory);
  if (!list.length) return '';
  return short(`Memory (recall <name> to read): ${list.map(m => `${m.name} (${m.facts.length} facts${Object.keys(m.feelings).length ? `, feels ${Object.keys(m.feelings).length}` : ''})`).join(', ')}`, 400);
}

/** The memory keys of characters who speak or are spoken to in these hub entries: a say event's speaker
 *  token (or speaker name), the target of "Wen → Snikkle" (the Talk action), the NPC of the open
 *  conversation for a talkReply, and the NPC and PC of a talk the human DM sent. Only those with memory. */
export function talkersIn(s: GameState, evs: HubEvent[]): string[] {
  const keys: string[] = [];
  const toks = s.scenes[s.activeScene]?.tokens || {};
  const add = (c: Character | undefined) => {
    if (c && hasMemory(memoryOf(s, c)) && !keys.includes(memKey(c))) keys.push(memKey(c));
  };
  const byToken = (id: unknown) => (typeof id === 'string' && toks[id]?.charId ? s.characters[toks[id].charId!] : undefined);
  const byName = (name: string) => {
    const n = name.trim().toLowerCase();
    if (!n) return undefined;
    const onMap = Object.values(toks).map(t => (t.charId ? s.characters[t.charId] : undefined)).find(c => c?.sheet.name.toLowerCase() === n);
    return onMap || Object.values(s.characters).find(c => c.sheet.name.toLowerCase() === n);
  };
  for (const h of evs) {
    if (h.kind === 'event') {
      const e = h.event as GameEvent;
      if (e?.type !== 'say') continue;
      const [from, to] = e.who.split(' → ');
      add(byToken(e.token) || byName(from));
      if (to) add(byName(to));
    } else if (h.kind === 'action') {
      const a = (h.action || {}) as Record<string, unknown>;
      if (a.type === 'talkReply' && s.talk) add(byToken(s.talk.tokenId) || byName(s.talk.npc));
      if (a.type === 'talk') {
        add(byToken(a.token) || byName(String(a.npc ?? '')));
        if (typeof a.to === 'string') add(s.characters[a.to]);
      }
    }
  }
  return keys;
}

/** Shows each memory block once per conversation, or again when it changed (or after a long while). */
export function createMemoryContext(now = () => Date.now(), againMs = 30 * 60_000) {
  const shown = new Map<string, { sig: number; at: number; talk?: string }>();
  return {
    /** The blocks for these keys that are news; marks them shown. */
    lines(s: GameState, keys: string[]): string[] {
      const out: string[] = [];
      for (const key of keys) {
        const m = s.memory?.[key];
        if (!hasMemory(m)) continue;
        const prev = shown.get(key), talk = s.talk?.conv ?? s.talk?.id; // once per conversation, not per line
        const fresh = !prev || prev.sig !== m.changed || (talk && prev.talk !== talk) || now() - prev.at > againMs;
        if (!fresh) continue;
        shown.set(key, { sig: m.changed, at: now(), talk });
        const block = memoryBlock(s, key);
        if (block) out.push(block);
      }
      return out;
    },
    /** The AI just wrote or read this memory: no need to show it again until it changes. */
    seen(s: GameState, key: string) {
      const m = s.memory?.[key];
      if (m) shown.set(key, { sig: m.changed, at: now(), talk: s.talk?.conv ?? s.talk?.id ?? shown.get(key)?.talk });
    },
  };
}
