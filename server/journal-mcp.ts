// The AI's journal tools (spread into server/mcp.ts): quests (add, update, tick objectives), people / places /
// recap entries, and read_log to write a session recap from. questLines feeds look_at_table.
import { z } from 'zod';
import type { GameState, LogEntry, Quest } from '../shared/types.ts';

type Run = (type: string, args?: Record<string, unknown>) => string;
type Tool = { name: string; description: string; shape: z.ZodRawShape; fn: (a: any) => string };
type Pick = <T>(items: T[], query: string, id: (x: T) => string, name: (x: T) => string, what: string) => T | string;

const MARK = { open: ' ', done: 'x', failed: '-' };

/** One line per quest that isn't finished, for look_at_table. */
export function questLines(s: GameState): string[] {
  const j = s.journal;
  if (!j) return [];
  const L = j.quests
    .filter(q => q.status === 'active')
    .map(q => `- [${q.id}] ${q.title}${q.giver ? ` (from ${q.giver})` : ''}${q.hidden ? ' HIDDEN' : ''}: ${q.objectives.map((o, i) => `${i + 1}[${MARK[o.state]}] ${o.text}`).join('; ') || 'no objectives'}`);
  if (L.length) L.unshift('Active quests (update_quest, complete_objective):');
  const shared = j.notes.filter(n => n.shared).length;
  if (shared) L.push(`Party notes shared with you: ${shared} (read_log notes=true)`);
  if (j.suggest?.length) L.push(`People the party met (the DM may add them): ${j.suggest.map(x => x.name).join(', ')}`);
  return L;
}

/** The short briefing's quest line: each active quest's open steps only, numbered as complete_objective takes them. */
export function openSteps(s: GameState): string[] {
  const qs = (s.journal?.quests || []).filter(q => q.status === 'active' && q.objectives.some(o => o.state === 'open'));
  if (!qs.length) return [];
  const steps = (q: Quest) => q.objectives.map((o, i) => (o.state === 'open' ? `${i + 1}. ${o.text}` : '')).filter(Boolean).join('; ');
  return ['Open quest steps (tick one with complete_objective the moment the party finishes it): ' + qs.map(q => `[${q.id}] ${q.title}${q.hidden ? ' HIDDEN' : ''}: ${steps(q)}`).join(' | ')];
}

export function journalTools({ run, st, pick }: { run: Run; st: () => GameState; pick: Pick }): Tool[] {
  const quest = (q: string) => pick<Quest>(st().journal?.quests || [], q, x => x.id, x => x.title, 'quest');
  return [
    {
      name: 'add_quest',
      description:
        'Add a quest to the players\' journal (they get a "Journal updated" toast). objectives: short tasks to tick off; hidden=true keeps it from the players until update_quest reveal=true. dm: notes only the DM sees.',
      shape: {
        title: z.string(),
        giver: z.string().optional().describe('The NPC who gave it'),
        text: z.string().optional().describe('What the party knows about it'),
        objectives: z.array(z.string()).optional(),
        rewards: z.string().optional(),
        hidden: z.boolean().optional(),
        dm: z.string().optional(),
      },
      fn: a => run('questAdd', a),
    },
    {
      name: 'update_quest',
      description:
        'Change a quest (by id or title): update = a line appended to its story ("Mira told us the cellar key is lost"), status active/completed/failed, add_objectives, remove_objective (number or text), reveal=true shows a hidden quest, other fields replace. remove=true deletes it.',
      shape: {
        quest: z.string(),
        update: z.string().optional(),
        status: z.enum(['active', 'completed', 'failed']).optional(),
        add_objectives: z.array(z.string()).optional(),
        remove_objective: z.union([z.string(), z.number()]).optional(),
        reveal: z.boolean().optional(),
        title: z.string().optional(),
        giver: z.string().optional(),
        text: z.string().optional(),
        rewards: z.string().optional(),
        dm: z.string().optional(),
        remove: z.boolean().optional(),
      },
      fn: a => {
        const q = quest(a.quest);
        if (typeof q === 'string') return q;
        if (a.remove) return run('questRemove', { id: q.id });
        const out: string[] = [];
        if (a.reveal !== undefined) out.push(run('questReveal', { id: q.id, hidden: !a.reveal }));
        const { quest: _q, reveal: _r, add_objectives, remove_objective, ...rest } = a;
        if (Object.values(rest).some(v => v !== undefined) || add_objectives || remove_objective !== undefined)
          out.push(run('questUpdate', { id: q.id, ...rest, addObjectives: add_objectives, removeObjective: remove_objective }));
        return out.join('\n') || 'Nothing to change';
      },
    },
    {
      name: 'complete_objective',
      description: 'Tick a quest objective (quest by id or title; objective by number or part of its text). state: done (default), failed, or open to untick.',
      shape: { quest: z.string(), objective: z.union([z.string(), z.number()]), state: z.enum(['done', 'failed', 'open']).optional() },
      fn: a => {
        const q = quest(a.quest);
        if (typeof q === 'string') return q;
        return run('questObjective', { id: q.id, objective: a.objective, state: a.state });
      },
    },
    {
      name: 'journal_entry',
      description:
        'Write a journal entry players can read: kind person (an NPC the party met; library_npc fills name, portrait and description), place (somewhere visited) or recap (a session summary). ' +
        'Pass request=<id> when answering a DM recap request. id=<entry id> edits one; hidden=true keeps it from players until hidden=false; remove=true deletes.',
      shape: {
        kind: z.enum(['person', 'place', 'recap']).optional(),
        title: z.string().optional(),
        text: z.string().optional(),
        library_npc: z.string().optional().describe('A library NPC (id or name) for a person'),
        hidden: z.boolean().optional(),
        id: z.string().optional(),
        remove: z.boolean().optional(),
        request: z.string().optional(),
      },
      fn: a => {
        let libraryId: string | undefined;
        if (a.library_npc) {
          const t = pick(Object.values(st().library), a.library_npc, x => x.id, x => x.sheet.name, 'library NPC');
          if (typeof t === 'string') return t;
          libraryId = t.id;
        }
        return run('journalEntry', { id: a.id, kind: a.kind, title: a.title, text: a.text, libraryId, hidden: a.hidden, remove: a.remove, request: a.request });
      },
    },
    {
      name: 'read_log',
      description: 'Read the table log (for a session recap): entries from log number `from` (default: after the last recap) up to `to`, oldest first, max 300. notes=true lists the party notes players shared instead.',
      shape: { from: z.number().int().optional(), to: z.number().int().optional(), notes: z.boolean().optional() },
      fn: a => {
        const s = st();
        if (a.notes) return (s.journal?.notes || []).filter(n => n.shared).map(n => `- ${s.players[n.owner]?.name || n.owner}: ${n.title ? n.title + ': ' : ''}${n.text}`).join('\n') || 'No shared notes';
        const last = Math.max(0, ...(s.journal?.entries || []).filter(e => e.kind === 'recap').map(e => e.upTo || 0));
        const from = a.from ?? last + 1, to = a.to ?? s.logN;
        // shortcut: the log keeps the last 300 entries, so a very long session loses its start; keep an archive when that bites
        const L = s.log.filter((e: LogEntry) => e.n >= from && e.n <= to).map(e => `#${e.n} ${e.kind}${e.secret ? ' (secret)' : ''}${e.who ? ` ${e.who}:` : ''} ${e.text}`);
        return L.length ? L.join('\n') : `No log entries from #${from} to #${to}`;
      },
    },
  ];
}
