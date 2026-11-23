// The journal (BG3-style): quests the DM or the AI adds and updates, the players' own notes (private or shared
// with the party), people & places the DM reveals, and session recaps the AI writes from the log.
// Players get it through playerJournal (view.ts): no hidden quests or entries, no DM notes, no one else's
// private notes. DM-side refusals stay English; the ones players can hit (notes) are keyed.
import { msg } from '../shared/i18n/index.ts';
import type { GameState, Id, Journal, JournalEntry, PartyNote, Quest } from '../shared/types.ts';
import type { Who } from './auth.ts';
import { isDmSide, newId, refuse, type Ctx, type Handler } from './table.ts';
import { requestFinished } from './jobs.ts';

const MAX = { quests: 200, entries: 300, notes: 100, objectives: 20, updates: 60 };
const str = (v: unknown, n: number) => (v === undefined || v === null ? undefined : String(v).trim().slice(0, n));
const STATUS = ['active', 'completed', 'failed'] as const;
const OBJ = ['open', 'done', 'failed'] as const;
const KINDS = ['person', 'place', 'recap'] as const;

export const journalOf = (s: GameState): Journal => (s.journal ??= { quests: [], notes: [], entries: [] });

function questOf(s: GameState, id: unknown): Quest | string {
  return s.journal?.quests.find(q => q.id === id) || 'No such quest';
}

/** A visible quest changed: players get the "Journal updated" toast and a log line (the AI reads it too). */
function announce(ctx: Ctx, q: Quest, key: string) {
  q.changed = Math.max(Date.now(), q.changed + 1);
  if (!q.hidden) ctx.log('sys', msg(key, { title: q.title }));
}

/** An objective by id, 1-based number or (part of) its text. */
function objectiveOf(q: Quest, ref: unknown) {
  const r = String(ref ?? '').trim();
  if (/^\d+$/.test(r) && !q.objectives.some(o => o.id === r)) return q.objectives[Number(r) - 1];
  const low = r.toLowerCase();
  return q.objectives.find(o => o.id === r) || (low ? q.objectives.find(o => o.text.toLowerCase().includes(low)) : undefined);
}

const newObjectives = (list: unknown) =>
  (Array.isArray(list) ? list : []).map(x => str(x, 200)).filter(Boolean).slice(0, MAX.objectives).map(text => ({ id: newId('o'), text: text!, state: 'open' as const }));

export const journalHandlers: Record<string, Handler> = {
  /** A new quest: {title, giver?, text?, objectives?: string[], rewards?, hidden?, dm?}. */
  questAdd(ctx, a: { title?: string; giver?: string; text?: string; objectives?: unknown; rewards?: string; hidden?: boolean; dm?: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM adds quests';
    const j = journalOf(ctx.state);
    const title = str(a.title, 120);
    if (!title) return 'A quest needs a title';
    if (j.quests.length >= MAX.quests) return `At most ${MAX.quests} quests: remove old ones first`;
    const now = Date.now();
    const q: Quest = { id: newId('q'), title, status: 'active', objectives: newObjectives(a.objectives), updates: [], t: now, changed: now };
    for (const k of ['giver', 'text', 'rewards', 'dm'] as const) {
      const v = str(a[k], k === 'giver' ? 80 : 4000);
      if (v) q[k] = v;
    }
    if (a.hidden) q.hidden = true;
    j.quests.push(q);
    if (!q.hidden) ctx.log('sys', msg('log.questNew', { title }));
    return { data: { id: q.id } };
  },

  /** Changes a quest: fields, status, `update` (a line appended to its story), add/remove objectives. */
  questUpdate(ctx, a: { id: Id; title?: string; giver?: string; text?: string; rewards?: string; dm?: string; status?: string; update?: string; addObjectives?: unknown; removeObjective?: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM edits quests';
    const q = questOf(ctx.state, a.id);
    if (typeof q === 'string') return q;
    if (a.status !== undefined && !(STATUS as readonly string[]).includes(a.status)) return `Status is ${STATUS.join(', ')}`;
    if (a.title !== undefined) {
      const title = str(a.title, 120);
      if (!title) return 'A quest needs a title';
      q.title = title;
    }
    const seen = `${q.text}|${q.rewards}`; // what players notice (a DM note or a giver typo makes no noise)
    for (const k of ['giver', 'text', 'rewards', 'dm'] as const) {
      if (a[k] === undefined) continue;
      const v = str(a[k], k === 'giver' ? 80 : 4000);
      if (v) q[k] = v;
      else delete q[k];
    }
    const add = newObjectives(a.addObjectives);
    if (q.objectives.length + add.length > MAX.objectives) return `At most ${MAX.objectives} objectives`;
    q.objectives.push(...add);
    if (a.removeObjective !== undefined) {
      const o = objectiveOf(q, a.removeObjective);
      if (!o) return 'No such objective';
      q.objectives = q.objectives.filter(x => x !== o);
    }
    const line = str(a.update, 1000);
    if (line) {
      q.updates.push({ t: Date.now(), text: line });
      if (q.updates.length > MAX.updates) q.updates.splice(0, q.updates.length - MAX.updates);
    }
    const was = q.status;
    if (a.status) q.status = a.status as Quest['status'];
    const loud = q.status !== was || line || add.length || seen !== `${q.text}|${q.rewards}` || a.removeObjective !== undefined;
    if (loud) announce(ctx, q, q.status !== was && q.status !== 'active' ? (q.status === 'completed' ? 'log.questDone' : 'log.questFailed') : 'log.questUpdated');
  },

  /** Ticks an objective: {id, objective (id, number or text), state: done (default) | open | failed}. */
  questObjective(ctx, a: { id: Id; objective: unknown; state?: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM ticks objectives';
    const q = questOf(ctx.state, a.id);
    if (typeof q === 'string') return q;
    const state = a.state ?? 'done';
    if (!(OBJ as readonly string[]).includes(state)) return `Objective state is ${OBJ.join(', ')}`;
    const o = objectiveOf(q, a.objective);
    if (!o) return `No such objective (${q.objectives.map((x, i) => `${i + 1}. ${x.text}`).join('; ') || 'none'})`;
    if (o.state === state) return;
    o.state = state as Quest['objectives'][number]['state'];
    announce(ctx, q, 'log.questUpdated');
    return { data: { open: q.objectives.filter(x => x.state === 'open').length } };
  },

  /** Shows a hidden quest to the players (hidden: true hides it again). */
  questReveal(ctx, a: { id: Id; hidden?: boolean }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM reveals quests';
    const q = questOf(ctx.state, a.id);
    if (typeof q === 'string') return q;
    const hide = !!a.hidden;
    if (!!q.hidden === hide) return;
    if (hide) q.hidden = true;
    else {
      delete q.hidden;
      announce(ctx, q, 'log.questNew');
    }
  },

  questRemove(ctx, a: { id: Id }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM removes quests';
    const q = questOf(ctx.state, a.id);
    if (typeof q === 'string') return q;
    ctx.state.journal!.quests = ctx.state.journal!.quests.filter(x => x !== q);
  },

  /** A player's own note: {title?, text, shared?}. */
  noteAdd(ctx, a: { title?: string; text?: string; shared?: boolean }) {
    if (ctx.actor.role !== 'player') return 'Notes are the players\' (the DM has DM notes)';
    const j = journalOf(ctx.state), owner = ctx.actor.id;
    const text = str(a.text, 4000) || '';
    const title = str(a.title, 120) || '';
    if (!text && !title) return refuse('err.noteEmpty');
    if (j.notes.filter(n => n.owner === owner).length >= MAX.notes) return refuse('err.notesFull', { n: MAX.notes });
    const n: PartyNote = { id: newId('n'), owner, title, text, t: Date.now() };
    if (a.shared) n.shared = true;
    j.notes.push(n);
    return { data: { id: n.id } };
  },

  /** Edits or removes (remove: true) one of your notes; shared switches who sees it. */
  noteUpdate(ctx, a: { id: Id; title?: string; text?: string; shared?: boolean; remove?: boolean }) {
    const j = ctx.state.journal;
    const n = j?.notes.find(x => x.id === a.id);
    if (!n) return refuse('err.noNote');
    if (ctx.actor.role !== 'player' || n.owner !== ctx.actor.id) return refuse('err.notYourNote');
    if (a.remove) {
      j!.notes = j!.notes.filter(x => x !== n);
      return;
    }
    if (a.title !== undefined) n.title = str(a.title, 120) || '';
    if (a.text !== undefined) n.text = str(a.text, 4000) || '';
    if (!n.title && !n.text) return refuse('err.noteEmpty');
    if (a.shared !== undefined) {
      if (a.shared) n.shared = true;
      else delete n.shared;
    }
  },

  /** A person, place or recap entry: new without `id`, else edited; remove: true deletes it. A person with a
   *  libraryId takes its name, portrait and description from the library. `request` answers an AI request. */
  journalEntry(ctx, a: { id?: Id; kind?: string; title?: string; text?: string; libraryId?: Id; hidden?: boolean; remove?: boolean; request?: Id }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM writes the journal';
    const s = ctx.state, j = journalOf(s);
    if (a.id) {
      const e = j.entries.find(x => x.id === a.id);
      if (!e) return 'No such entry';
      if (a.remove) {
        j.entries = j.entries.filter(x => x !== e);
        return;
      }
      if (a.title !== undefined) e.title = str(a.title, 120) || e.title;
      if (a.text !== undefined) e.text = str(a.text, 8000) || '';
      if (a.hidden !== undefined) {
        if (a.hidden) e.hidden = true;
        else delete e.hidden;
      }
      return { data: { id: e.id } };
    }
    const kind = a.kind as JournalEntry['kind'];
    if (!(KINDS as readonly string[]).includes(kind)) return `Kind is ${KINDS.join(', ')}`;
    const tpl = a.libraryId ? s.library[a.libraryId] : undefined;
    if (a.libraryId && !tpl) return 'No such NPC in the library';
    const title = str(a.title, 120) || tpl?.sheet.name || (kind === 'recap' ? `Session ${j.entries.filter(x => x.kind === 'recap').length + 1}` : '');
    const text = str(a.text, 8000) ?? tpl?.description ?? '';
    if (!title) return 'An entry needs a title';
    if (kind === 'recap' && !text) return 'A recap needs a text';
    if (j.entries.length >= MAX.entries) return `At most ${MAX.entries} entries: remove old ones first`;
    const e: JournalEntry = { id: newId('j'), kind, title, text, t: Date.now() };
    if (tpl) {
      e.libraryId = tpl.id;
      if (tpl.sheet.portrait) e.portrait = tpl.sheet.portrait;
    }
    if (a.hidden) e.hidden = true;
    if (kind === 'recap') e.upTo = s.logN;
    j.entries.push(e);
    if (tpl) j.suggest = j.suggest?.filter(x => x.libraryId !== tpl.id);
    if (a.request) {
      const r = s.requests?.find(x => x.id === a.request);
      if (!r || r.status !== 'open') return `No open request "${a.request}"`;
      r.status = 'done';
      r.result = e.id;
      requestFinished(ctx, r);
    }
    return { data: { id: e.id } };
  },

  /** Drops a "met this NPC" suggestion without making an entry. */
  journalDismiss(ctx, a: { libraryId: Id }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM writes the journal';
    const j = ctx.state.journal;
    if (!j?.suggest?.some(x => x.libraryId === a.libraryId)) return 'No such suggestion';
    j.suggest = j.suggest.filter(x => x.libraryId !== a.libraryId);
  },
};

/** Called when a creature speaks (say, talk): a library NPC talking to the party the first time is suggested
 *  for People, once (the DM approves with one click). */
export function metNpc(ctx: Ctx, tokenId: Id | undefined) {
  const s = ctx.state;
  const t = tokenId ? s.scenes[s.activeScene]?.tokens[tokenId] : undefined;
  const c = t?.charId ? s.characters[t.charId] : undefined;
  const lib = c?.kind === 'npc' && c.libraryId ? s.library[c.libraryId] : undefined;
  if (!lib || t!.hidden || !isDmSide(ctx.actor)) return;
  const j = journalOf(s);
  if (j.met?.includes(lib.id) || j.entries.some(e => e.libraryId === lib.id)) return;
  (j.met ??= []).push(lib.id);
  (j.suggest ??= []).push({ libraryId: lib.id, name: lib.sheet.name });
}

/** The journal as this viewer may see it: players without hidden things, DM notes or others' private
 *  notes; the DM without the players' private notes. */
export function journalFor(s: GameState, who: Who): Journal | undefined {
  const j = s.journal;
  if (!j) return undefined;
  const mine = (n: PartyNote) => n.shared || (who.role === 'player' && n.owner === who.id);
  if (who.role === 'dm') return j.notes.every(mine) ? j : { ...j, notes: j.notes.filter(mine) };
  return {
    quests: j.quests.filter(q => !q.hidden).map(({ dm: _dm, ...q }) => q),
    notes: j.notes.filter(mine),
    entries: j.entries.filter(e => !e.hidden),
  };
}
