// Relationships (BG3 style, server/romance.ts): speed limits on approval, stages that need time, a private
// moment and a check, and each NPC's romance setting, likes, dislikes and boundaries (Memory.traits).
// Shared so the DM card can show the same numbers the engine uses.
import type { Feeling, GameState, Memory } from './types.ts';

export const ROMANCE = ['no', 'slow', 'open', 'fast'] as const;
export type RomanceSetting = (typeof ROMANCE)[number];
export const DEFAULT_ROMANCE: RomanceSetting = 'slow'; // NPCs without a setting
export const STAGES = ['friend', 'interested', 'romance'] as const;
export type Stage = (typeof STAGES)[number];

/** An NPC's personality for relationships (on its memory, so every copy of a library NPC shares it). */
export interface NpcTraits {
  romance?: RomanceSetting;
  likes?: string; // short list: "honesty, music"
  dislikes?: string;
  boundaries?: string; // "won't court a thief"
}
export const TRAIT_MAX = { likes: 200, dislikes: 200, boundaries: 300 } as const;

export const GAIN_MAX = 10; // the AI's single change: at most +10 ...
export const DROP_MAX = 30; // ... and at most -30 (a betrayal)
export const DAY_GAIN_MAX = 25; // gains toward one character per in-game day (or scene visit without a day)
export const SETBACK = 10; // a failed stage check
export const STAGE_MARGIN = 10; // a stage is lost when a drop takes the score this far under its threshold

export interface StageRule {
  score: number;
  days: number; // days known (Feeling.since) before it can be reached
  moment: boolean; // a private moment needed
  dc?: number; // the check to reach it (none for friend)
}

const BASE: Record<Stage, StageRule> = {
  friend: { score: 30, days: 0, moment: false },
  interested: { score: 50, days: 2, moment: false, dc: 12 },
  romance: { score: 70, days: 5, moment: true, dc: 15 },
};

/** What a stage needs under a romance setting; undefined = never (romance 'no' stops at friend). */
export function stageRule(stage: Stage, setting: RomanceSetting = DEFAULT_ROMANCE): StageRule | undefined {
  const b = BASE[stage];
  if (setting === 'no') return stage === 'friend' ? b : undefined;
  if (setting === 'open') return b;
  const slow = setting === 'slow';
  return {
    score: b.score + (slow ? 10 : -10),
    days: slow ? b.days * 2 : Math.ceil(b.days / 2),
    moment: b.moment,
    ...(b.dc ? { dc: b.dc + (slow ? 2 : -2) } : {}),
  };
}

export const isRomance = (v: unknown): v is RomanceSetting => typeof v === 'string' && (ROMANCE as readonly string[]).includes(v);
export const isStage = (v: unknown): v is Stage => typeof v === 'string' && (STAGES as readonly string[]).includes(v);
export const nextStage = (st?: Stage): Stage | undefined => STAGES[st ? STAGES.indexOf(st) + 1 : 0];

/** Labels that name a stage (English and German): the AI can't set these freely. */
const STAGE_WORDS: [RegExp, Stage][] = [
  [/\b(romance|romantic|lovers?|love|in love|beloved|sweetheart|partner|romanze|romantisch|liebe|verliebt|geliebte?r?|liebste?r?)\b/i, 'romance'],
  [/\b(interested|attracted|crush|courting|interessiert|angetan|schwarm)\b/i, 'interested'],
  [/\b(friends?|freund(in)?|befreundet)\b/i, 'friend'],
];
export const stageOfLabel = (label: string | undefined): Stage | undefined => (label ? STAGE_WORDS.find(([re]) => re.test(label))?.[1] : undefined);

export const settingOf = (m?: Pick<Memory, 'traits'>) => m?.traits?.romance ?? DEFAULT_ROMANCE;

/** What the stage still needs ([] = ready), or undefined when the romance setting never allows it. */
export function missingFor(s: Pick<GameState, 'time'>, m: Pick<Memory, 'traits'>, f: Feeling, stage: Stage): string[] | undefined {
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
export function readyStage(s: Pick<GameState, 'time'>, m: Pick<Memory, 'traits'>, f: Feeling): Stage | undefined {
  const next = nextStage(f.stage);
  if (!next || next === 'friend' || f.checked?.includes(next)) return undefined;
  return missingFor(s, m, f, next)?.length === 0 ? next : undefined;
}

/** Days known: the in-game day count when both are set, else the allowance periods (scene visits) seen. */
export function daysKnown(s: Pick<GameState, 'time'>, f: Feeling): number {
  const day = s.time?.day;
  if (day && f.since) return Math.max(0, day - f.since);
  return Math.max(0, (f.visits ?? 1) - 1);
}
