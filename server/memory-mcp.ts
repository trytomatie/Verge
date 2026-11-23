// The AI's memory tools (spread into server/mcp.ts): remember, feel, recall, forget. What characters
// remember lives in server/memory.ts (library NPC copies share their template's memory).
import { z } from 'zod';
import type { Character, GameState, NpcTemplate } from '../shared/types.ts';
import { memTarget, recallText } from './memory.ts';

type Run = (type: string, args?: Record<string, unknown>) => string;
type Tool = { name: string; description: string; shape: z.ZodRawShape; fn: (a: any) => string };
type Pick = <T>(items: T[], query: string, id: (x: T) => string, name: (x: T) => string, what: string) => T | string;

export const MEMORY_TOOLS = ['remember', 'feel', 'recall', 'forget'];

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
        'Record something a character will remember, as it happens (BG3-style): romance, promises, betrayals, gifts, secrets told, favours, insults, approval changes. One short dated fact ("Shared a kiss with Wen at the harvest fire"); about = the PCs it concerns; pin = important, never folded away. summary = who this character is to the party now (replaces the old one). DM-only; it comes back in wait_for_events and talk when they speak.',
      shape: {
        char: z.string().describe(charDesc),
        text: z.string().optional().describe('The fact, one short sentence'),
        about: z.array(z.string()).optional().describe('Characters it concerns (names or ids)'),
        pin: z.boolean().optional(),
        summary: z.string().optional().describe('Who this character is to the party, in short ("" clears)'),
      },
      fn: a => {
        const tg = target(a.char);
        if (typeof tg === 'string') return tg;
        const about = charIds(a.about);
        if (typeof about === 'string') return about;
        const r = run('memoryRemember', { char: tg.id, text: a.text, about: about.length ? about : undefined, pin: a.pin, summary: a.summary });
        if (r.startsWith('Refused')) return r;
        seen(tg.key);
        const m = st().memory?.[tg.key];
        const f = m?.facts.at(-1);
        return [a.text && f ? `${tg.name} remembers [${f.id}]${f.pin ? '*' : ''} ${f.text}` : '', a.summary !== undefined ? `Summary of ${tg.name}: ${m?.summary || '(cleared)'}` : ''].filter(Boolean).join('\n');
      },
    },
    {
      name: 'feel',
      description:
        'Change how a character feels about another (mostly a PC), BG3-style approval from -100 (hates) to 100 (devoted): delta = change it (+5 small, +15 big, -30 betrayal), or score = set it; label = free text such as friend, rival, romance, distrust ("" clears). Record it whenever a choice or gift wins or loses their approval.',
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
        const f = st().memory?.[tg.key]?.feelings[o.id];
        return `${tg.name} toward ${o.sheet.name}: ${f?.score ?? 0}${f?.label ? ` (${f.label})` : ''}`;
      },
    },
    {
      name: 'recall',
      description: 'Everything a character remembers: summary, feelings, every fact with its id and date. Read it before a big conversation with a companion or a returning NPC.',
      shape: { char: z.string().describe(charDesc) },
      fn: a => {
        const tg = target(a.char);
        if (typeof tg === 'string') return tg;
        seen(tg.key);
        return recallText(st(), tg.key);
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
