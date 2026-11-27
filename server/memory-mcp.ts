// The AI's memory tools (spread into server/mcp.ts): remember, feel, recall, forget. What characters
// remember lives in server/memory.ts (library NPC copies share their template's memory).
import { z } from 'zod';
import type { Character, GameState, NpcTemplate } from '../shared/types.ts';
import { memTarget, recallText } from './memory.ts';
import { readyNote, witnessHint } from './romance.ts';

type Run = (type: string, args?: Record<string, unknown>) => string;
type Tool = { name: string; description: string; shape: z.ZodRawShape; fn: (a: any) => string };
type Pick = <T>(items: T[], query: string, id: (x: T) => string, name: (x: T) => string, what: string) => T | string;

export const MEMORY_TOOLS = ['remember', 'feel', 'moment', 'stage_check', 'recall', 'forget'];

/** The handler's data from a run() answer: its last JSON line. */
function dataOf(r: string): Record<string, any> {
  for (const line of r.split('\n').reverse()) {
    if (!line.startsWith('{')) continue;
    try {
      return JSON.parse(line);
    } catch {
      return {};
    }
  }
  return {};
}

/** How relationships work, for the feel / moment / stage_check descriptions. */
export const RELATIONSHIP_RULES =
  'Relationships are slow (BG3 style), and the engine enforces it: one change at most +10 or -30, gains toward one character at most +25 per in-game day (per scene when no day is set). ' +
  'Stages follow approval: friend (30+), interested (50+, known 2+ days, then a check), romance (70+, known 5+ days, a private moment (moment tool), then a check). ' +
  "Each NPC's romance setting shifts this: no = never past friend, slow (the default) = +10 approval, twice the days, DC +2; fast = -10, half the days, DC -2. " +
  'Labels friend / interested / romance are not yours to set; other labels (rival, mentor, owes a debt) are free.';

export function memoryTools({ run, st, findChar, pick, seen }: { run: Run; st: () => GameState; findChar: (q: string) => Character | string; pick: Pick; seen: (key: string) => void }): Tool[] {
  /** A character (id, name, token) or, failing that, a library NPC by name: its memory target. */
  const target = (q: string): { id: string; key: string; name: string } | string => {
    const c = findChar(q);
    if (typeof c !== 'string') {
      const tg = memTarget(st(), c.id)!;
      return { id: c.id, ...tg };
    }
    const lib = pick<NpcTemplate>(Object.values(st().library), q, x => x.id, x => x.sheet.name, 'library NPC');
    if (typeof lib !== 'string') return { id: lib.id, ...memTarget(st(), lib.id)! };
    return c;
  };
  const charIds = (qs: string[] | undefined): string[] | string => {
    const ids: string[] = [];
    for (const q of qs || []) {
      const c = findChar(q);
      if (typeof c === 'string') return c;
      ids.push(c.id);
    }
    return ids;
  };
  const charDesc = 'Who remembers: character id or name, its token, or a library NPC (every copy of a library NPC shares one memory)';
  return [
    {
      name: 'remember',
      description:
        'Record something a character will remember, as it happens (BG3-style): romance, promises, betrayals, gifts, secrets told, favours, insults, approval changes. One short dated fact ("Shared a kiss with Wen at the harvest fire"); about = the PCs it concerns; tags = a topic word or two ("wagon", "red moon") so it can be found again (promise / debt / kept are added by themselves); pin = important, never folded away (an open promise or debt pins itself on say / talk remember=; pins are kept, the memory block lists them by tag). summary = who this character is to the party now (replaces the old one). DM-only; it comes back in wait_for_events and talk when they speak.',
      shape: {
        char: z.string().describe(charDesc),
        text: z.string().optional().describe('The fact, one short sentence'),
        about: z.array(z.string()).optional().describe('Characters it concerns (names or ids)'),
        pin: z.boolean().optional(),
        tags: z.array(z.string()).optional().describe('Topic words to find it by later ("wagon", "mines")'),
        summary: z.string().optional().describe('Who this character is to the party, in short ("" clears)'),
      },
      fn: a => {
        const tg = target(a.char);
        if (typeof tg === 'string') return tg;
        const about = charIds(a.about);
        if (typeof about === 'string') return about;
        const r = run('memoryRemember', { char: tg.id, text: a.text, about: about.length ? about : undefined, pin: a.pin, summary: a.summary, tags: a.tags });
        if (r.startsWith('Refused')) return r;
        seen(tg.key);
        const m = st().memory?.[tg.key];
        const f = m?.facts.at(-1);
        return [a.text && f ? `${tg.name} remembers [${f.id}]${f.pin ? '*' : ''} ${f.text}${f.tags?.length ? ` #${f.tags.join(' #')}` : ''}` : '', a.summary !== undefined ? `Summary of ${tg.name}: ${m?.summary || '(cleared)'}` : ''].filter(Boolean).join('\n');
      },
    },
    {
      name: 'feel',
      description:
        'Change how a character feels about another (mostly a PC), BG3-style approval from -100 (hates) to 100 (devoted): delta = change it (+3 small, +5 clear, +10 big; -30 a betrayal), or score = set it; label = free text such as rival, mentor, distrust ("" clears). ' +
        "Record it whenever a choice or gift wins or loses their approval, following the NPC's likes, dislikes and boundaries (shown in their memory block). " +
        RELATIONSHIP_RULES +
        ' The answer says what was clamped and why, what the next stage still needs, and when a check is due; after a stage or a big change it names who of the party could witness it.',
      shape: {
        char: z.string().describe(charDesc),
        toward: z.string().describe('The character they feel about (name or id)'),
        delta: z.number().optional(),
        score: z.number().optional(),
        label: z.string().optional(),
      },
      fn: a => {
        const tg = target(a.char);
        if (typeof tg === 'string') return tg;
        const o = findChar(a.toward);
        if (typeof o === 'string') return o;
        const r = run('memoryFeel', { char: tg.id, toward: o.id, delta: a.delta, score: a.score, label: a.label });
        if (r.startsWith('Refused')) return r;
        seen(tg.key);
        const d = dataOf(r);
        const f = st().memory?.[tg.key]?.feelings[o.id];
        const head = `${tg.name} toward ${o.sheet.name}: ${f?.score ?? 0}${f?.label ? ` (${f.label})` : ''}${f?.stage ? ` [${f.stage}]` : ''}`;
        const big = d.advanced || Math.abs(Number(d.d) || 0) >= 10;
        const m = st().memory?.[tg.key];
        return [head, d.notes ? `Note: ${d.notes}.` : '', d.ready && m ? readyNote(m, tg.name, o.sheet.name, d.ready) : '', big ? witnessHint(st(), tg.id, o.id) : ''].filter(Boolean).join('\n');
      },
    },
    {
      name: 'moment',
      description:
        'Record a private moment between two characters: they had a scene alone (a talk at the long rest fire, a walk, a confidence shared). Romance needs one. Call it only when it really happened in play; text = what happened, one short sentence.',
      shape: {
        char: z.string().describe(charDesc),
        toward: z.string().describe('The other character (name or id), mostly a PC'),
        text: z.string().describe('What happened, one short sentence'),
      },
      fn: a => {
        const tg = target(a.char);
        if (typeof tg === 'string') return tg;
        const o = findChar(a.toward);
        if (typeof o === 'string') return o;
        const r = run('memoryMoment', { char: tg.id, toward: o.id, text: a.text });
        if (r.startsWith('Refused')) return r;
        seen(tg.key);
        const d = dataOf(r);
        const m = st().memory?.[tg.key];
        return [`${tg.name} and ${o.sheet.name} shared a private moment.`, d.ready && m ? readyNote(m, tg.name, o.sheet.name, d.ready) : ''].filter(Boolean).join('\n');
      },
    },
    {
      name: 'stage_check',
      description:
        "Roll the check to reach the next relationship stage (interested DC 12, romance DC 15; slow +2, fast -2), for the PC (toward) when feel said it is ready and the moment fits: skill = persuasion, or performance / insight / another that fits what they do. " +
        'Success: the stage advances. Failure: a setback (-10); play it in character as a "not yet", and the check for that stage is done: the stage comes without another check once approval climbs back.',
      shape: {
        char: z.string().describe(charDesc),
        toward: z.string().describe('The PC who tries (name or id)'),
        skill: z.string().optional().describe('persuasion (default), performance, insight, ...'),
      },
      fn: a => {
        const tg = target(a.char);
        if (typeof tg === 'string') return tg;
        const o = findChar(a.toward);
        if (typeof o === 'string') return o;
        const r = run('memoryStageCheck', { char: tg.id, toward: o.id, skill: a.skill });
        if (r.startsWith('Refused')) return r;
        seen(tg.key);
        const d = dataOf(r);
        const res = d.ok
          ? `Success (${d.total} vs DC ${d.dc}): ${tg.name} is now '${d.stage}' toward ${o.sheet.name}. Play it warmly, at the pace of the moment.`
          : `Failure (${d.total} vs DC ${d.dc}): a setback, ${tg.name} toward ${o.sheet.name} is now ${d.score}. Play it in character as a "not yet" (not a cruel no). The '${d.stage}' check is done: the stage comes when approval climbs back.`;
        return [res, d.ok ? witnessHint(st(), tg.id, o.id) : ''].filter(Boolean).join('\n');
      },
    },
    {
      name: 'recall',
      description: 'Everything a character remembers: summary, feelings, every fact with its id, date and tags. Read it before a big conversation with a companion or a returning NPC. tag = only the facts with that tag (the memory block lists them: promise, debt, wagon...) or about that PC (a name): use it when there are many pins.',
      shape: { char: z.string().describe(charDesc), tag: z.string().optional().describe('A tag, or a PC name') },
      fn: a => {
        const tg = target(a.char);
        if (typeof tg === 'string') return tg;
        seen(tg.key);
        return recallText(st(), tg.key, a.tag);
      },
    },
    {
      name: 'forget',
      description: 'Drop a fact a character remembers (wrong, or no longer true), by its id from recall (fact=f3).',
      shape: { char: z.string().describe(charDesc), fact: z.string().describe('Fact id, e.g. f3') },
      fn: a => {
        const tg = target(a.char);
        if (typeof tg === 'string') return tg;
        const r = run('memoryForget', { char: tg.id, fact: String(a.fact).trim() });
        if (r.startsWith('Refused')) return r;
        seen(tg.key);
        return `${tg.name} forgot ${a.fact}.`;
      },
    },
  ];
}
