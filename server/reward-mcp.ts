// The AI's reward tool (spread into server/mcp.ts): a reward popup for loot and quest rewards, granted through
// the engine (server/rewards.ts); `take` makes the pick of a choice reward for a PC the AI plays.
// reward_draft prepares rewards in advance (DM-only drafts) and gives them later.
import { z } from 'zod';
import { parseLine } from '../shared/items.ts';
import type { Character, GameState, RewardLine } from '../shared/types.ts';

type Run = (type: string, args?: Record<string, unknown>) => string;
type Tool = { name: string; description: string; shape: z.ZodRawShape; fn: (a: any) => string };
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** "Flame Tongue", "spell Misty Step", "50 gp", "2" -> the line's index in the reward, or -1. */
function lineIndex(lines: RewardLine[], q: string): number {
  const n = Number(q);
  if (Number.isInteger(n) && n >= 1 && n <= lines.length) return n - 1;
  const k = norm(q);
  return lines.findIndex(l => l.kind !== 'text' && (norm(l.name || '') === k || norm(`${l.n} ${l.kind}`) === k || (l.kind === 'gold' && norm(`${l.n} gp`) === k)));
}

export function rewardTools({ run, st, findChar }: { run: Run; st: () => GameState; findChar: (q: string) => Character | string }): Tool[] {
  const lineText = (l: RewardLine) => (l.kind === 'item' ? `${l.name}${(l.n || 1) > 1 ? ` x${l.n}` : ''}` : l.kind === 'gold' ? `${l.n} gp` : l.kind === 'xp' ? `${l.n} XP` : l.kind === 'level' ? `${l.n} level(s)` : l.kind === 'spell' ? `spell ${l.name}` : `"${l.name}"`);
  return [
    {
      name: 'reward',
      description:
        'Show a reward popup (BG3-style: title, flavour text, icons) and grant it at once: use it for loot found and quest rewards instead of give_item/give_gold. ' +
        'Every PC in `to` gets every reward (default the whole party; one unique item: give it to the PC who takes it). ' +
        'items: item names, "x2" or "(2)" for counts; spells: PHB spell names the PC learns (cast with slots); gold: gp each; xp: shown and logged (Verge levels by milestone); levels: level-ups granted; lines: free text lines shown. ' +
        'choose=n: each PC picks n of the rewards in the popup and gets them on Take (for an unclaimed PC you play, answer with take=<id>, pc, pick). remove=<id> deletes an old popup.',
      shape: {
        title: z.string().optional().describe('"You found", "Quest complete: The Elder\'s Plea"'),
        text: z.string().optional().describe('Flavour text, a sentence or two'),
        to: z.array(z.string()).optional().describe('PC names, or ["party"] (default)'),
        items: z.array(z.string()).optional(),
        spells: z.array(z.string()).optional(),
        gold: z.number().optional(),
        xp: z.number().optional(),
        levels: z.number().optional(),
        lines: z.array(z.string()).optional().describe('Free text lines ("The Elder\'s gratitude")'),
        choose: z.number().optional().describe('Each PC picks this many of the rewards'),
        take: z.string().optional().describe('A choice reward id: make the pick for `pc`'),
        pc: z.string().optional(),
        pick: z.array(z.string()).optional().describe('With take: the rewards picked (names or numbers 1..n)'),
        remove: z.string().optional().describe('A reward id to delete instead'),
      },
      fn: a => {
        if (a.remove) return run('rewardRemove', { id: a.remove });
        if (a.take) {
          const rw = st().rewards?.find(r => r.id === a.take);
          if (!rw) return `Refused: no reward ${a.take}`;
          const c = findChar(String(a.pc || ''));
          if (typeof c === 'string') return `Refused: ${c}`;
          const picks: number[] = [];
          for (const q of (a.pick || []) as string[]) {
            const i = lineIndex(rw.lines, q);
            if (i < 0) return `Refused: "${q}" is not one of: ${rw.lines.map((l, j) => `${j + 1}. ${lineText(l)}`).join(', ')}`;
            picks.push(i);
          }
          return run('rewardTake', { id: rw.id, char: c.id, picks });
        }
        const to = resolveTo(a.to);
        if (typeof to === 'string' && to !== 'party') return to;
        const out = run('reward', { title: a.title, text: a.text, lines: buildLines(a), to: to === 'party' ? undefined : to, choose: a.choose });
        return out.startsWith('Refused') ? out : out + choiceNote();
      },
    },
    {
      name: 'reward_draft',
      description:
        'Prepare rewards before the session and give them when the party earns them; drafts are DM-only (players never see them) and show in the DM\'s Rewards tab. ' +
        'action=create: title, text, items, spells, gold, xp, levels, lines, choose as for `reward`; to = PC names or ["party"], leave it out to decide when giving. ' +
        'action=list: the prepared rewards with their ids. action=give id=<id> (to=... if the draft leaves it open, or to change it): pops it up and grants it like `reward`, then the draft is gone. action=delete id=<id>.',
      shape: {
        action: z.enum(['create', 'list', 'give', 'delete']),
        id: z.string().optional().describe('The draft id (give, delete)'),
        title: z.string().optional(),
        text: z.string().optional(),
        to: z.array(z.string()).optional().describe('PC names or ["party"]; create: leave out to decide when giving'),
        items: z.array(z.string()).optional(),
        spells: z.array(z.string()).optional(),
        gold: z.number().optional(),
        xp: z.number().optional(),
        levels: z.number().optional(),
        lines: z.array(z.string()).optional(),
        choose: z.number().optional(),
      },
      fn: a => {
        const to = resolveTo(a.to);
        if (typeof to === 'string' && to !== 'party') return to;
        if (a.action === 'list') {
          const list = st().rewardDrafts || [];
          if (!list.length) return 'No prepared rewards.';
          return list.map(d => {
            const who = d.to === 'party' ? 'the party' : d.to ? d.to.map(id => st().characters[id]?.sheet.name || id).join(', ') : 'decide when giving';
            return `${d.id} "${d.title}" for ${who}${d.choose ? `, choose ${d.choose}` : ''}: ${d.lines.map(lineText).join(', ') || '(empty)'}`;
          }).join('\n');
        }
        if (a.action === 'create') {
          const out = run('rewardDraft', { title: a.title, text: a.text, lines: buildLines(a), to, choose: a.choose });
          return out.startsWith('Refused') ? out : `${out}\nPrepared reward ${st().rewardDrafts!.at(-1)!.id}. Give it with reward_draft action=give id=...`;
        }
        if (!a.id) return `Refused: action=${a.action} needs id (reward_draft action=list shows them)`;
        if (a.action === 'delete') return run('rewardDraftRemove', { id: a.id });
        const out = run('rewardDraftGive', { id: a.id, to });
        return out.startsWith('Refused') ? out : out + choiceNote();
      },
    },
  ];

  /** to: PC names or ["party"] -> PC ids, 'party' or undefined (left out); a "Refused: ..." string on a bad name. */
  function resolveTo(names: string[] | undefined): string[] | 'party' | undefined | string {
    if (!names?.length) return undefined;
    const pcs = names.filter(q => norm(q) !== 'party' && norm(q) !== 'all');
    if (!pcs.length) return 'party';
    const ids: string[] = [];
    for (const q of pcs) {
      const c = findChar(q);
      if (typeof c === 'string') return `Refused: ${c}`;
      if (c.kind !== 'pc') return `Refused: ${c.sheet.name} is not a PC`;
      ids.push(c.id);
    }
    return ids;
  }
  /** After a choice reward was given: its id and lines, for `take`. */
  function choiceNote(): string {
    const rw = st().rewards?.at(-1);
    if (!rw?.choose) return '';
    return `\nChoice reward ${rw.id}: ${rw.lines.map((l, j) => `${j + 1}. ${lineText(l)}`).join(', ')}. Players pick in the popup; for a PC you play: reward take=${rw.id} pc=<name> pick=[...]`;
  }
}

/** The tool arguments as reward lines. */
function buildLines(a: { items?: string[]; spells?: string[]; gold?: number; xp?: number; levels?: number; lines?: string[] }): RewardLine[] {
  return [
    ...(a.items || []).map(s => ({ kind: 'item' as const, ...parseLine(s) })),
    ...(a.spells || []).map(name => ({ kind: 'spell' as const, name })),
    ...(a.gold ? [{ kind: 'gold' as const, n: a.gold }] : []),
    ...(a.xp ? [{ kind: 'xp' as const, n: a.xp }] : []),
    ...(a.levels ? [{ kind: 'level' as const, n: a.levels }] : []),
    ...(a.lines || []).map(name => ({ kind: 'text' as const, name })),
  ];
}
