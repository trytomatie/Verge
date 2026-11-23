// MCP tool ask_dm (server/ask.ts): the AI asks the human DM a question with 1-3 suggested answers. Returns at
// once with the id; the answer comes in wait_for_events ("DM answered q-N ..."), and look_at_table lists
// open questions. wait:true waits up to ASK_WAIT_MS for the answer instead. Allowed for every AI role.
import { z } from 'zod';
import type { GameState } from '../shared/types.ts';
import { ASK_LEN, openAsks } from './ask.ts';
import type { Hub } from './events.ts';

export const ASK_WAIT_MS = 60_000;
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 3) + '...' : s);

/** wait_for_events line for the DM's answer (the hub action main.ts pushes). */
export function answerLine(s: GameState, a: Record<string, unknown>): string {
  const q = s.asks?.find(x => x.id === a.id);
  if (!q?.answer) return `DM answered your question ${String(a.id)}`;
  return `DM answered your question ${q.id} ("${cut(q.question, 200)}"): "${cut(q.answer, 2000)}"${q.choice ? ` (option ${q.choice})` : ' (their own answer)'}`;
}

/** look_at_table line: the questions still waiting for the DM, or ''. */
export function openAskLine(s: GameState): string {
  const open = openAsks(s);
  return open.length ? 'Your questions to the DM, not answered yet (the answer comes in wait_for_events): ' + open.map(q => `[${q.id}] "${cut(q.question, 200)}"`).join(' | ') : '';
}

type Deps = { run: (type: string, args?: Record<string, unknown>) => string; st: () => GameState; hub: Hub; mine: (n: number) => void; waitMs?: number };

export function askTools({ run, st, hub, mine, waitMs = ASK_WAIT_MS }: Deps) {
  return [
    {
      name: 'ask_dm',
      description:
        'Ask the human DM a question when their request is unclear or a choice is theirs to make (not for things you can decide yourself). ' +
        'It pops up on the DM screen with your 1-3 suggested answers (concrete choices, not open questions) and a box for their own answer; it also shows in the AI DM chat. ' +
        'Returns at once with the id; the answer arrives in wait_for_events as "DM answered your question q-N (...)", and look_at_table lists questions not answered yet. ' +
        `wait: true waits up to ${waitMs / 1000} s for the answer and returns it (or says it is still open).`,
      shape: {
        question: z.string().describe(`The question, short and plain (max ${ASK_LEN.question} characters)`),
        options: z
          .array(z.strictObject({ label: z.string().describe(`A short answer (max ${ASK_LEN.label} characters)`), description: z.string().optional().describe('One line on what it means') }))
          .min(1)
          .max(3)
          .describe('1-3 suggested answers'),
        context: z.string().optional().describe('Why you ask / what it is about, one or two sentences'),
        wait: z.boolean().optional().describe(`Wait up to ${waitMs / 1000} s for the answer`),
      },
      fn: async (a: { question: string; options: { label: string; description?: string }[]; context?: string; wait?: boolean }) => {
        const h0 = hub.last;
        const r = run('askDm', { question: a.question, options: a.options, context: a.context });
        if (r.startsWith('Refused')) return r;
        const id = st().asks!.at(-1)!.id;
        const later = `the answer comes in wait_for_events as "DM answered your question ${id} ..."`;
        if (!a.wait) return `Asked the DM (${id}); ${later}. Go on with what you can meanwhile.`;
        const deadline = Date.now() + waitMs;
        let h = h0;
        for (;;) {
          const q = st().asks?.find(x => x.id === id);
          if (!q) return `Question ${id} is gone (campaign switched?)`;
          if (q.status === 'answered') {
            // it was answered here: keep the same answer out of the next wait_for_events
            for (const e of hub.since(h0)) if ((e.action as { type?: string; id?: string } | undefined)?.type === 'answerAsk' && (e.action as { id?: string }).id === id) mine(e.n);
            return answerLine(st(), { id });
          }
          const left = deadline - Date.now();
          if (left <= 0) return `No answer to ${id} after ${waitMs / 1000} s; it is still open, ${later}.`;
          const evs = await hub.wait(h, Math.min(left, 1000)); // also re-checks the state every second
          if (evs.length) h = evs[evs.length - 1].n;
        }
      },
    },
  ];
}
