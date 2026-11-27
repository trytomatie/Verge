// The AI's job tools (spread into server/mcp.ts): background jobs for big content (server/jobs.ts).
// Light mode: the live AI DM calls job_create, hands the brief to a background helper (a Claude Code
// subagent on the same MCP connection) and keeps playing; the helper calls job_take, builds the thing with
// the normal tools and finishes with job_done (or job_fail). Heavy mode: prep sessions loop on job_take.
import { z } from 'zod';
import type { GameState, Job } from '../shared/types.ts';
import { aiModeOf, JOB_KINDS, jobLine, REF_TYPES } from './jobs.ts';

type Run = (type: string, args?: Record<string, unknown>) => string;
type Tool = { name: string; description: string; shape: z.ZodRawShape; fn: (a: any) => string };

/** What to build a job of each kind with, and which ref to hand back. */
export const JOB_HOW: Record<Job['kind'], string> = {
  npc: 'create_npc (a stat block or fields; a portrait/sprite if you can), then job_done with refs [{type:"library", id}]',
  map: 'map_blockout (write the layout; the DM paints it in ChatGPT and the scene builds itself when the painting comes back), then job_done with the pack id in the text; only with a finished picture of your own: create_scene (image_path, grid, entry), then the collision: suggest_walls, view_map, fix with set_walls and set_doors, view_map to verify; then job_done with refs [{type:"scene", id}]',
  scene: 'set up the scene (create_scene or scene; walls and doors: suggest_walls, view_map, set_walls, set_doors; place_token with hidden:true, set_light, notes), then job_done with refs [{type:"scene", id}]',
  shop: 'shop (keeper, stock, prices; closed until the DM opens it), then job_done with refs [{type:"shop", id}]',
  quest: 'add_quest (objectives, hidden until revealed), plus any NPCs it needs, then job_done with refs [{type:"quest", id}]',
  item: 'list_items to find it, or describe a new one; then job_done with refs [{type:"item", id:<item name>}]',
  other: 'the normal tools, then job_done with a short text of what you made',
};

export function jobTools({ run, st }: { run: Run; st: () => GameState }): Tool[] {
  const kind = z.enum(JOB_KINDS as [Job['kind'], ...Job['kind'][]]);
  const ref = z.object({ type: z.enum(REF_TYPES), id: z.string() }).strict();
  const idOf = (r: string) => /"id":"(j-\d+)"/.exec(r)?.[1];
  return [
    {
      name: 'job_create',
      description:
        'Queue a big piece of content (a new NPC, map, scene, shop, quest, item; anything more than a few tool calls) as a background job. ' +
        'It shows in the DM queue. In light mode hand the brief to a background helper right away, tell the DM "On it: <what>" and keep playing.',
      shape: { kind, brief: z.string().describe('Everything the helper needs: what to make, for which scene/story, constraints'), priority: z.number().int().optional().describe('-9..9, higher goes first') },
      fn: a => {
        const r = run('jobAdd', { kind: a.kind, brief: a.brief, priority: a.priority });
        const id = idOf(r);
        if (!id) return r;
        const mode = aiModeOf(st());
        const next =
          mode === 'light'
            ? `Hand it to a background helper now (brief template: Modes in the DM skill), the helper starts with job_take id=${id}. If you can't run background helpers, do it yourself now: job_take id=${id} worker=live, build it, job_done.`
            : mode === 'heavy'
              ? 'A prep worker will take it (job_take).'
              : `Budget mode: do it yourself now (job_take id=${id} worker=live, build it, job_done).`;
        return `Job ${id} waiting (${a.kind}). ${next}`;
      },
    },
    {
      name: 'job_list',
      description: 'The jobs in the DM queue: id, kind, status (waiting, working by X, ready, failed, cancelled), age, brief and result. status filters.',
      shape: { status: z.enum(['waiting', 'working', 'ready', 'failed', 'cancelled', 'open']).optional().describe('open = waiting or working') },
      fn: a => {
        const s = st();
        const list = (s.jobs || []).filter(j => !a.status || j.status === a.status || (a.status === 'open' && (j.status === 'waiting' || j.status === 'working')));
        return list.length ? list.map(j => jobLine(s, j)).join('\n') : 'No jobs' + (a.status ? ` (${a.status})` : '');
      },
    },
    {
      name: 'job_take',
      description: 'Claim a job to build it: the given id, or the next waiting one (highest priority, then oldest). worker = your name ("helper-1", "prep", "live"). Refused when someone already has it.',
      shape: { id: z.string().optional(), worker: z.string() },
      fn: a => {
        const r = run('jobClaim', { id: a.id, worker: a.worker });
        const id = idOf(r);
        const j = id ? st().jobs?.find(x => x.id === id) : undefined;
        if (!j) return r;
        const req = st().requests?.find(x => x.job === j.id && x.status === 'open');
        return [
          `You have job ${j.id} (${j.kind}). Brief: ${j.brief}`,
          `Build it with ${JOB_HOW[j.kind]}.`,
          ...(req ? [`It is the DM's request ${req.id}: passing request=${req.id} to create_npc / create_scene finishes the job too.`] : []),
          'Keep to the brief, build it hidden or closed (the DM looks it over in the queue first), and never act for the players. If it cannot be done: job_fail with the reason.',
        ].join('\n');
      },
    },
    {
      name: 'job_done',
      description: 'Finish a job: text = one or two sentences of what you made (the DM reads it in the queue), refs = what to open ({type: library|scene|shop|quest|handout|item, id}).',
      shape: { id: z.string(), text: z.string(), refs: z.array(ref).optional() },
      fn: a => {
        const r = run('jobDone', { id: a.id, text: a.text, refs: a.refs });
        return r.startsWith('Refused') ? r : `Job ${a.id} ready; the DM sees it in the queue.`;
      },
    },
    {
      name: 'job_fail',
      description: 'Give up on a job with the reason (the DM sees it in the queue and can retry).',
      shape: { id: z.string(), reason: z.string() },
      fn: a => {
        const r = run('jobFail', { id: a.id, reason: a.reason });
        return r.startsWith('Refused') ? r : `Job ${a.id} failed.`;
      },
    },
  ];
}
