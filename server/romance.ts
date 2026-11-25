// Relationships (BG3 style) on top of the memory's feelings (server/memory.ts): the rules that keep the AI
// from rushing approval or romance. The human DM is not limited (memory.ts applies these to the AI only).
//
// Speed: one change at most +10 / -30; gains toward one character at most +25 per allowance period. The period
// is the in-game day (state.time.day, "d3"); with no day set it is the scene the gains are made in
// ("s:<sceneId>"): gains in another scene start a fresh allowance (coming back to an earlier scene after gaining
// elsewhere starts one too). Each new period a feeling is touched in also counts as one "day known" when no
// day is set (Feeling.visits); with a day, days known = today - Feeling.since.
//
// Stages (shared/romance.ts stageRule): friend (score only, no check), interested and romance (days known,
// romance also a private moment, then a check through memoryStageCheck). A failed check is a setback (-10)
// and that stage's check is done: when the score climbs back (a gain), the stage advances without one.
// A drop that takes the score STAGE_MARGIN under the stage's threshold loses that stage.
import type { Character, Feeling, GameState, Id, Memory } from '../shared/types.ts';
import { DAY_GAIN_MAX, DEFAULT_ROMANCE, DROP_MAX, GAIN_MAX, SETBACK, STAGE_MARGIN, STAGES, daysKnown, nextStage, stageOfLabel, stageRule, type NpcTraits, type Stage } from '../shared/romance.ts';
import { memKey } from '../shared/memory.ts';

export const periodOf = (s: GameState) => (s.time?.day ? `d${s.time.day}` : `s:${s.activeScene}`);
const periodWord = (s: GameState) => (s.time?.day ? 'today' : 'in this scene');

/** The feeling is touched now: a new period starts the gains over and counts one more day known. */
export function touch(s: GameState, f: Feeling) {
  const per = periodOf(s);
  if (f.per !== per) {
    f.per = per;
    f.gained = 0;
    f.visits = (f.visits ?? 0) + 1;
  }
  const day = s.time?.day;
  if (day && !f.since) f.since = Math.max(1, day - ((f.visits ?? 1) - 1)); // days known so far carry over
}

export const settingOf = (m?: Memory) => m?.traits?.romance ?? DEFAULT_ROMANCE;

/** What the stage still needs ([] = ready), or undefined when the romance setting never allows it. */
export function missingFor(s: GameState, m: Memory, f: Feeling, stage: Stage): string[] | undefined {
  const r = stageRule(stage, settingOf(m));
  if (!r) return undefined;
  const out: string[] = [];
  if (f.score < r.score) out.push(`approval ${f.score} of ${r.score}`);
  const d = daysKnown(s, f);
  if (d < r.days) out.push(`known ${d} of ${r.days} ${s.time?.day ? 'days' : 'days (no day set: scene visits count)'}`);
  if (r.moment && !f.moment) out.push('a private moment between the two first (moment tool)');
  return out;
}

/** Is the next stage waiting for its check? (score, days and moment met, not checked before) */
export function readyStage(s: GameState, m: Memory, f: Feeling): Stage | undefined {
  const next = nextStage(f.stage);
  if (!next || next === 'friend' || f.checked?.includes(next)) return undefined;
  return missingFor(s, m, f, next)?.length === 0 ? next : undefined;
}

export const checkDc = (m: Memory, stage: Stage) => stageRule(stage, settingOf(m))?.dc ?? 0;

export function readyNote(m: Memory, name: string, who: string, stage: Stage) {
  return `Ready for '${stage}': when the moment fits, ask ${who} for a Persuasion (or Performance / Insight, fitting the moment) check DC ${checkDc(m, stage)}: stage_check char=${name} toward=${who} skill=persuasion. A failure is a setback (-${SETBACK}) and that stage's check is then done.`;
}

export interface FeelResult {
  d: number; // the change applied
  notes: string[]; // what was clamped or refused, and why; what the stage needs
  advanced?: Stage;
  lost?: Stage;
  ready?: Stage; // the next stage waits for its check
}

/** The AI's change of a feeling (f is changed in place; touch() first): speed limits, the stage labels kept
 *  for the stages, the stage following the score. `want` = the change asked for. */
export function aiFeel(s: GameState, m: Memory, f: Feeling, want: number, label: string | undefined, name: string, who: string): FeelResult & { label: string | undefined } {
  const notes: string[] = [];
  let d = Math.round(want);
  if (d > GAIN_MAX) {
    notes.push(`+${GAIN_MAX} at most per change (asked ${'+' + d})`);
    d = GAIN_MAX;
  }
  if (d < -DROP_MAX) {
    notes.push(`-${DROP_MAX} at most per change (asked ${d})`);
    d = -DROP_MAX;
  }
  if (d > 0) {
    const left = Math.max(0, DAY_GAIN_MAX - (f.gained ?? 0));
    if (d > left) {
      notes.push(left ? `+${DAY_GAIN_MAX} per ${s.time?.day ? 'day' : 'scene (no day set)'} toward ${who}: only ${left} left ${periodWord(s)}` : `no more approval toward ${who} ${periodWord(s)} (+${DAY_GAIN_MAX} per ${s.time?.day ? 'day' : 'scene, no day set'}); let it grow later`);
      d = left;
    }
  }
  const before = f.score;
  f.score = Math.max(-100, Math.min(100, before + d));
  d = f.score - before;
  if (d > 0) {
    f.gained = (f.gained ?? 0) + d;
    notes.push(`${DAY_GAIN_MAX - f.gained} left ${periodWord(s)} toward ${who}`);
  }
  const asStage = stageOfLabel(label);
  if (asStage) {
    notes.push(`label "${label}" not set: the stages (friend, interested, romance) follow approval, time, a private moment and a check, not a label`);
    label = f.label;
  }
  return { d, label, notes, ...stageStep(s, m, f, before, d, notes, name, who) };
}

/** The stage after a change of score by the AI: lost on a deep drop, friend at its threshold, a checked stage
 *  again on a gain, else what the next stage still needs (or the check to call for). */
export function stageStep(s: GameState, m: Memory, f: Feeling, before: number, d: number, notes: string[], name: string, who: string): { advanced?: Stage; lost?: Stage; ready?: Stage } {
  const out: { advanced?: Stage; lost?: Stage; ready?: Stage } = {};
  if (d < 0) {
    while (f.stage) {
      const r = stageRule(f.stage, settingOf(m)) || stageRule(f.stage, 'open')!;
      const floor = r.score - STAGE_MARGIN;
      if (!(f.score < floor && before >= floor)) break; // only a drop that crosses the line
      out.lost = f.stage;
      const i = STAGES.indexOf(f.stage);
      f.stage = i > 0 ? STAGES[i - 1] : undefined;
      if (!f.stage) delete f.stage;
      notes.push(`${name} is no longer '${out.lost}' toward ${who}${f.stage ? ` (now '${f.stage}')` : ''}`);
    }
    return out;
  }
  for (let i = 0; i < STAGES.length; i++) {
    const next = nextStage(f.stage);
    if (!next) break;
    const miss = missingFor(s, m, f, next);
    if (!miss) {
      if (f.score >= (stageRule(next, 'open')?.score ?? 100)) notes.push(`${name}'s romance setting is 'no': never more than friend; turn advances down in character`);
      break;
    }
    if (miss.length) {
      if (!miss[0].startsWith('approval')) notes.push(`not ready for '${next}' yet: needs ${miss.join(', ')}`);
      break;
    }
    if (next === 'friend' || (f.checked?.includes(next) && d > 0)) {
      f.stage = next;
      out.advanced = next;
      notes.push(`${name} is now '${next}' toward ${who}`);
      continue;
    }
    if (!f.checked?.includes(next)) out.ready = next; // the caller says how (readyNote)
    break;
  }
  return out;
}

/** A feeling from a save made before the stages (no `visits` yet): a stage label ("romance", "friend") is
 *  grandfathered as the stage with its checks counted as done, the label kept; an unlabelled feeling at
 *  approval 40+ (slow's friend line) becomes 'friend'. Known since today (or one visit). Broken fields go. */
export function migrateFeeling(f: Feeling, day?: number) {
  if (typeof f.score !== 'number' || !Number.isFinite(f.score)) f.score = 0;
  if (f.stage !== undefined && !STAGES.includes(f.stage)) delete f.stage;
  if (f.checked !== undefined) f.checked = Array.isArray(f.checked) ? f.checked.filter(x => STAGES.includes(x)) : undefined;
  if (f.visits !== undefined) return;
  f.visits = 1;
  if (day) f.since ??= day;
  if (f.stage) return;
  const st = stageOfLabel(f.label) || (f.score >= 40 ? 'friend' : undefined);
  if (!st) return;
  f.stage = st;
  const upTo = STAGES.slice(1, STAGES.indexOf(st) + 1);
  if (upTo.length) f.checked = upTo;
}

/* ------------------------------------------------------------------ for the AI's context */

const nameOf = (s: GameState, id: Id) => s.characters[id]?.sheet.name || id;

/** "Romance: slow. Likes: ... Dislikes: ... Boundaries: ..." plus the rule; '' for a PC without traits. */
export function traitsLine(t: NpcTraits | undefined, npc: boolean): string {
  if (!t && !npc) return '';
  const p = [`Romance: ${t?.romance ?? `${DEFAULT_ROMANCE} (not set)`}.`];
  if (t?.likes) p.push(`Likes: ${t.likes}.`);
  if (t?.dislikes) p.push(`Dislikes: ${t.dislikes}.`);
  if (t?.boundaries) p.push(`Boundaries: ${t.boundaries}.`);
  p.push('Approval changes must follow these (flattery to someone who dislikes it loses approval; romance only as the setting allows).');
  return p.join(' ');
}

/** One feeling's stage details for recall: "[interested] known 3 days, moment no, checked interested". */
export function stageDetails(s: GameState, f: Feeling): string {
  return `${f.stage ? `[${f.stage}] ` : ''}known ${daysKnown(s, f)} day${daysKnown(s, f) === 1 ? '' : 's'}, moment ${f.moment ? 'yes' : 'no'}${f.checked?.length ? `, checked ${f.checked.join(', ')}` : ''}`;
}

/** Who else of the party is on the active scene and could witness a change between `char` and `toward`,
 *  with how they feel about the two: a hint for the AI, never a change by itself. */
export function witnessHint(s: GameState, charId: Id, towardId: Id): string {
  const sc = s.scenes[s.activeScene];
  const self = s.characters[charId];
  const seen = new Set<Id>();
  const list: string[] = [];
  for (const t of Object.values(sc?.tokens || {})) {
    const c: Character | undefined = t.charId ? s.characters[t.charId] : undefined;
    if (!c || seen.has(c.id) || c.id === charId || c.id === towardId || (self?.libraryId && c.libraryId === self.libraryId)) continue;
    const mem = s.memory?.[memKey(c)];
    if (c.kind !== 'pc' && !(c.side === 'party' && mem)) continue;
    seen.add(c.id);
    const fe = (id: Id) => {
      const f = mem?.feelings[id];
      return `toward ${nameOf(s, id)} ${f ? `${f.score > 0 ? '+' : ''}${f.score}${f.stage ? ` ${f.stage}` : ''}` : 'none'}`;
    };
    list.push(`${c.sheet.name} (${[s.characters[charId] ? fe(charId) : '', fe(towardId)].filter(Boolean).join(', ')})`);
  }
  const rule = 'They react only if they are there to witness it or can reasonably find out: you decide (jealous, happy, teasing, nothing) and use feel within the normal limits. Nothing changes on its own.';
  return list.length ? `Party on this scene who could witness it: ${list.join('; ')}. ${rule}` : `No other party member is on this scene. ${rule}`;
}
