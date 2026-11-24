// The AI's tools for keeping the game consistent (spread into server/mcp.ts): note topics (read_topic,
// close_topic; `note topic=` writes them) and rulings (ruling, search_rulings; `rule` saves gambits).
// State and helpers: server/dmtools.ts.
import { z } from 'zod';
import type { GameState, NoteTopic } from '../shared/types.ts';
import { rulingsLine, similarRulings } from './dmtools.ts';

type Run = (type: string, args?: Record<string, unknown>) => string;
type Tool = { name: string; description: string; shape: z.ZodRawShape; fn: (a: any) => string };
type Pick = <T>(items: T[], query: string, id: (x: T) => string, name: (x: T) => string, what: string) => T | string;

export function dmTools({ run, st, pick }: { run: Run; st: () => GameState; pick: Pick }): Tool[] {
  const topic = (q: string) => pick<NoteTopic>(st().topics || [], q, x => x.id, x => x.title, 'topic');
  return [
    {
      name: 'read_topic',
      description: 'A DM note topic in full (title or id; look_at_table lists the open ones with their newest line). Read it before the topic comes up in play.',
      shape: { topic: z.string() },
      fn: a => {
        const x = topic(a.topic);
        if (typeof x === 'string') return x;
        return [`${x.title} (${x.id})${x.closed ? ' [closed]' : ''}, last changed ${new Date(x.t).toISOString().slice(0, 16).replace('T', ' ')}:`, x.text || '(empty)'].join('\n');
      },
    },
    {
      name: 'close_topic',
      description: 'Close a DM note topic once it is resolved (the secret is out, the thread is done): look_at_table then only counts it. open=true reopens it.',
      shape: { topic: z.string(), open: z.boolean().optional() },
      fn: a => {
        const x = topic(a.topic);
        if (typeof x === 'string') return x;
        const r = run('topicEdit', { id: x.id, closed: !a.open });
        return r.startsWith('Refused') ? r : `${x.title} ${a.open ? 'open again' : 'closed'}.`;
      },
    },
    {
      name: 'ruling',
      description: 'Save a call you made so you rule the same way later: one short line, what and how ("climbing the tavern wall: Athletics DC 12", "a thrown torch sets oil alight: 2d6 fire, DEX save DC 13 halves"). Gambits you rule with rule are saved by themselves. Answers with earlier rulings like it.',
      shape: { text: z.string() },
      fn: a => {
        const r = run('ruling', { text: a.text });
        if (r.startsWith('Refused')) return r;
        const saved = st().rulings?.at(-1);
        return [`Saved ruling ${saved?.id}.`, saved ? rulingsLine(st(), saved.text, saved.id, 'Earlier rulings like it') : ''].filter(Boolean).join('\n');
      },
    },
    {
      name: 'search_rulings',
      description: 'Find past rulings (yours and the DM\'s, gambits included) by words ("climb wall", "grapple", "oil fire"); no query = the newest 10.',
      shape: { query: z.string().optional() },
      fn: a => {
        const s = st(), all = s.rulings || [];
        if (!all.length) return 'No rulings saved yet.';
        const q = String(a.query ?? '').trim();
        const list = q ? similarRulings(s, q, 8) : all.slice(-10).reverse();
        if (!list.length) return `No ruling like "${q}" (${all.length} saved).`;
        return list.map(r => `[${r.id}] ${r.text}`).join('\n');
      },
    },
  ];
}
