// Background jobs for the AI: big pieces of content (an NPC, a map, a scene, a shop, a quest...) that take more
// than a few tool calls. In light mode the live AI DM hands each one to a background helper and keeps playing;
// in heavy mode separate prep sessions take them (job_take). The DM sees them in the DM queue (waiting,
// working by X, ready, failed) and opens the result through its refs. GameState.jobs is DM-only (view.ts).
// A job turning ready / failed / cancelled emits a secret 'job' event: players never get it, the AI always
// does in wait_for_events (even when its own helper finished it). No undo steps (see table.ts NO_UNDO).
// Refusals here are DM-only and stay English (see HANDOFF, Languages).
import type { GameEvent } from '../shared/protocol.ts';
import type { AiRequest, GameState, Job } from '../shared/types.ts';
import { isDmSide, type Ctx, type Handler } from './table.ts';

export const JOB_KINDS: Job['kind'][] = ['npc', 'map', 'scene', 'shop', 'quest', 'item', 'other'];
export const REF_TYPES = ['library', 'scene', 'shop', 'quest', 'handout', 'item'] as const;
export const JOBS_KEEP = 40; // finished jobs kept (ready, failed, cancelled); open ones are never dropped
export const BRIEF_MAX = 2000;
export const TEXT_MAX = 4000;
export const JOB_ACTIONS = ['jobAdd', 'jobClaim', 'jobDone', 'jobFail', 'jobCancel', 'jobRetry'];

type Ref = { type: (typeof REF_TYPES)[number]; id: string };

/** The AI mode the DM picked; unset = light. */
export const aiModeOf = (s: GameState): NonNullable<GameState['settings']['aiMode']> => s.settings.aiMode ?? 'light';

export const isOpen = (j: Job) => j.status === 'waiting' || j.status === 'working';
export const openJobs = (s: GameState): Job[] => (s.jobs || []).filter(isOpen);
const findJob = (s: GameState, id: unknown) => (s.jobs || []).find(j => j.id === String(id ?? ''));

/** The waiting job to take next: highest priority first (unset = 0), then the oldest. */
export function nextWaiting(s: GameState): Job | undefined {
  let best: Job | undefined;
  for (const j of s.jobs || [])
    if (j.status === 'waiting' && (!best || (j.priority ?? 0) > (best.priority ?? 0) || ((j.priority ?? 0) === (best.priority ?? 0) && j.created < best.created))) best = j;
  return best;
}

/** Drops the oldest finished jobs past JOBS_KEEP. */
export function trimJobs(s: GameState) {
  const list = s.jobs || [];
  let extra = list.filter(j => !isOpen(j)).length - JOBS_KEEP;
  if (extra <= 0) return;
  s.jobs = list.filter(j => (extra > 0 && !isOpen(j) ? (extra--, false) : true));
}

/** Adds a waiting job. A string = refused. */
export function addJob(s: GameState, a: { kind: unknown; brief: unknown; priority?: unknown; from: Job['from'] }, now: number): Job | string {
  const kind = String(a.kind ?? '').toLowerCase() as Job['kind'];
  if (!JOB_KINDS.includes(kind)) return `Job kind is one of ${JOB_KINDS.join(', ')}`;
  const brief = String(a.brief ?? '').trim().slice(0, BRIEF_MAX);
  if (!brief) return 'Describe the job';
  const list = (s.jobs ??= []);
  // shortcut: ids count on from the highest kept one, so a trimmed job's id can come back much later
  const n = 1 + Math.max(0, ...list.map(j => Number(j.id.slice(2)) || 0));
  const job: Job = { id: `j-${n}`, kind, brief, from: a.from, status: 'waiting', created: now, updated: now };
  if (a.priority !== undefined && a.priority !== null) {
    const p = Number(a.priority);
    if (!Number.isFinite(p)) return 'Priority is a number (higher goes first)';
    job.priority = Math.max(-9, Math.min(9, Math.round(p)));
  }
  list.push(job);
  return job;
}

/** Claims the given waiting job, or the next one (nextWaiting). Refuses a job someone already has. */
export function claimJob(s: GameState, id: unknown, worker: unknown, now: number): Job | string {
  const w = String(worker ?? '').trim().slice(0, 40);
  if (!w) return 'Say who takes the job (worker)';
  const job = id === undefined || id === null || id === '' ? nextWaiting(s) : findJob(s, id);
  if (!job) return id ? `No job "${id}"` : 'No waiting job';
  if (job.status === 'working') return `Job ${job.id} is already taken by ${job.worker || 'someone'}`;
  if (job.status !== 'waiting') return `Job ${job.id} is ${job.status}`;
  job.status = 'working';
  job.worker = w;
  job.claimedAt = now;
  job.updated = now;
  return job;
}

/** Checks the result's refs: known types, and the thing exists (so the DM's Open finds it). */
function cleanRefs(s: GameState, refs: unknown): Ref[] | string | undefined {
  if (refs === undefined || refs === null) return undefined;
  if (!Array.isArray(refs)) return 'refs is a list of {type, id}';
  const out: Ref[] = [];
  for (const r of refs.slice(0, 10)) {
    const type = String((r as Ref)?.type ?? '') as Ref['type'];
    const id = String((r as Ref)?.id ?? '').trim().slice(0, 80);
    if (!REF_TYPES.includes(type)) return `Ref type is one of ${REF_TYPES.join(', ')}`;
    if (!id) return 'A ref needs an id';
    const exists =
      type === 'library' ? !!s.library[id] :
      type === 'scene' ? !!s.scenes[id] :
      type === 'shop' ? !!s.shops?.[id] :
      type === 'quest' ? !!s.journal?.quests.some(q => q.id === id) :
      type === 'handout' ? !!s.handouts?.some(h => h.id === id) :
      true; // an item is a name
    if (!exists) return `No ${type} "${id}"`;
    out.push({ type, id });
  }
  return out.length ? out : undefined;
}

/** Finishes an open job: ready (text + refs) or failed (reason). A string = refused. */
export function finishJob(s: GameState, id: unknown, ok: boolean, text: unknown, refs: unknown, now: number): Job | string {
  const job = findJob(s, id);
  if (!job) return `No job "${id}"`;
  if (!isOpen(job)) return `Job ${job.id} is already ${job.status}`;
  const t = String(text ?? '').trim().slice(0, TEXT_MAX);
  if (!t) return ok ? 'Say what was made (text)' : 'Say why it failed (reason)';
  if (ok) {
    const r = cleanRefs(s, refs);
    if (typeof r === 'string') return r;
    job.status = 'ready';
    job.result = r ? { text: t, refs: r } : { text: t };
    job.error = undefined;
  } else {
    job.status = 'failed';
    job.error = t;
  }
  job.updated = now;
  return job;
}

/** Working jobs claimed more than `ms` ago go back to waiting (their worker is gone or stuck). Returns them. */
export function requeueStale(state: GameState, now: number, ms: number): Job[] {
  const back: Job[] = [];
  for (const j of state.jobs || [])
    if (j.status === 'working' && now - (j.claimedAt ?? j.updated) > ms) {
      j.status = 'waiting';
      j.worker = undefined;
      j.claimedAt = undefined;
      j.updated = now;
      back.push(j);
    }
  return back;
}

/** The secret event telling the DM side (and the AI in wait_for_events) that a job changed. */
export const jobEvent = (j: Job): GameEvent => ({
  type: 'job',
  id: j.id,
  kind: j.kind,
  status: j.status,
  brief: j.brief.slice(0, 200),
  ...(j.status === 'ready' ? { text: j.result?.text.slice(0, 400) } : j.status === 'failed' ? { text: j.error } : {}),
  secret: true,
});

/** One line per job for the AI (look_at_table, job_list). */
export function jobLine(s: GameState, j: Job, now = Date.now()): string {
  const age = Math.max(0, Math.round((now - j.created) / 60000));
  const who = j.status === 'working' ? ` by ${j.worker}` : '';
  const req = s.requests?.find(r => r.job === j.id && r.status === 'open');
  const hint = req ? ` (DM request ${req.id}: ${req.kind === 'creature' ? `create_npc request=${req.id}` : req.kind === 'scene' ? `create_scene request=${req.id}` : `ai_request_done request=${req.id}`} finishes it too)` : '';
  const res = j.status === 'ready' ? ` -> ${j.result?.text}${j.result?.refs?.length ? ` [${j.result.refs.map(r => `${r.type} ${r.id}`).join(', ')}]` : ''}` : j.status === 'failed' ? ` -> ${j.error}` : '';
  const pri = j.priority ? ` priority ${j.priority}` : '';
  return `[${j.id}] ${j.kind} ${j.status}${who}${pri}, ${age} min, from ${j.from}: ${j.brief.length > 300 ? j.brief.slice(0, 297) + '...' : j.brief}${hint}${res}`;
}

/** A finished job's linked DM request (creature / map creator's "ask the AI") gets the same outcome. */
function syncRequest(s: GameState, j: Job) {
  const r = s.requests?.find(x => x.job === j.id && x.status === 'open');
  if (!r) return;
  if (j.status === 'ready') {
    r.status = 'done';
    const ref = j.result?.refs?.find(x => (r.kind === 'scene' ? x.type === 'scene' : r.kind === 'creature' ? x.type === 'library' : true));
    if (ref) r.result = ref.id;
  } else {
    r.status = 'failed';
    r.reason = (j.error || 'cancelled').slice(0, 500);
  }
}

/** The job for a DM request from the creature / map creator's "ask the AI" (or a recap): npc, map or other. */
export function jobForRequest(s: GameState, r: AiRequest, now: number) {
  const j = addJob(s, { kind: r.kind === 'creature' ? 'npc' : r.kind === 'scene' ? 'map' : 'other', brief: r.text, from: 'dm' }, now);
  if (typeof j !== 'string') r.job = j.id; // no event: the request's own log line tells the AI
}

/** A DM request was answered (create_npc / create_scene / journal_entry / ai_request_done with request=): its
 *  job becomes ready (with a ref to what was made) or failed. */
export function requestFinished(ctx: Ctx, r: AiRequest) {
  const j = r.job ? findJob(ctx.state, r.job) : undefined;
  if (!j || !isOpen(j)) return;
  const s = ctx.state;
  if (r.status === 'done') {
    const ref: Ref | undefined = !r.result ? undefined : r.kind === 'creature' && s.library[r.result] ? { type: 'library', id: r.result } : r.kind === 'scene' && s.scenes[r.result] ? { type: 'scene', id: r.result } : undefined;
    const name = ref?.type === 'library' ? s.library[ref.id].sheet.name : ref?.type === 'scene' ? s.scenes[ref.id].name : r.result;
    j.status = 'ready';
    j.result = { text: name ? `Made ${name}` : 'Done', ...(ref ? { refs: [ref] } : {}) };
  } else {
    j.status = 'failed';
    j.error = r.reason || 'Failed';
  }
  j.updated = Date.now();
  trimJobs(s);
  ctx.emit(jobEvent(j));
}

const fromOf = (role: string): Job['from'] => (role === 'dm' ? 'dm' : role === 'ai' ? 'ai' : 'player');

export const jobHandlers: Record<string, Handler> = {
  /** A new job (the DM by hand, or the AI handing work off). */
  jobAdd(ctx, a: { kind: string; brief: string; priority?: number }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM side adds jobs';
    const j = addJob(ctx.state, { ...a, from: fromOf(ctx.actor.role) }, Date.now());
    if (typeof j === 'string') return j;
    ctx.emit(jobEvent(j));
    return { data: { id: j.id } };
  },
  /** A worker takes the given job, or the next waiting one. */
  jobClaim(ctx, a: { id?: string; worker: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM side takes jobs';
    const j = claimJob(ctx.state, a.id, a.worker, Date.now());
    if (typeof j === 'string') return j;
    return { data: { id: j.id, kind: j.kind, brief: j.brief } };
  },
  jobDone(ctx, a: { id: string; text: string; refs?: unknown }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM side finishes jobs';
    const j = finishJob(ctx.state, a.id, true, a.text, a.refs, Date.now());
    if (typeof j === 'string') return j;
    syncRequest(ctx.state, j);
    trimJobs(ctx.state);
    ctx.emit(jobEvent(j));
  },
  jobFail(ctx, a: { id: string; reason: string }) {
    if (!isDmSide(ctx.actor)) return 'Only the DM side finishes jobs';
    const j = finishJob(ctx.state, a.id, false, a.reason, undefined, Date.now());
    if (typeof j === 'string') return j;
    syncRequest(ctx.state, j);
    trimJobs(ctx.state);
    ctx.emit(jobEvent(j));
  },
  /** The human DM drops a job (waiting or working). */
  jobCancel(ctx, a: { id: string }) {
    if (ctx.actor.role !== 'dm') return 'Only the DM cancels jobs';
    const j = findJob(ctx.state, a.id);
    if (!j) return `No job "${a.id}"`;
    if (!isOpen(j)) return `Job ${j.id} is already ${j.status}`;
    j.status = 'cancelled';
    j.updated = Date.now();
    syncRequest(ctx.state, j);
    trimJobs(ctx.state);
    ctx.emit(jobEvent(j));
  },
  /** The human DM puts a job back to waiting (failed, cancelled, a stuck working one, or a ready one to redo). */
  jobRetry(ctx, a: { id: string }) {
    if (ctx.actor.role !== 'dm') return 'Only the DM retries jobs';
    const j = findJob(ctx.state, a.id);
    if (!j) return `No job "${a.id}"`;
    if (j.status === 'waiting') return `Job ${j.id} is already waiting`;
    Object.assign(j, { status: 'waiting', worker: undefined, claimedAt: undefined, result: undefined, error: undefined, updated: Date.now() });
    const r = ctx.state.requests?.find(x => x.job === j.id);
    if (r) Object.assign(r, { status: 'open', result: undefined, reason: undefined });
    ctx.emit(jobEvent(j));
  },
};
