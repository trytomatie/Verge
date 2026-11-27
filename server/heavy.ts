// Heavy AI mode (Settings.aiMode 'heavy'): several AI sessions, each with a fixed role, share the table.
//   dispatch: reads the DM chat and requests, does the easy things itself, passes play to the live DM
//             (pass_to_live) and files big work as jobs.
//   live:     plays (narration, monster turns, rulings, NPC talk); never long work.
//   worker:   takes jobs (NPCs, maps, scenes, shops, quests) and builds them; several allowed.
// A session names its role in the MCP URL: /mcp?role=worker&name=w2 (or the X-Verge-Role / X-Verge-Name
// headers). A session without a role is the single AI of budget/light mode and may use everything.
// Everything here only applies in heavy mode; in budget and light mode every session works as before.
import type { AiSession, GameState, Job } from '../shared/types.ts';
import type { HubEvent } from './events.ts';
import { aiModeOf, requeueStale } from './jobs.ts';
import { humanHolder } from '../shared/hotbar.ts';

export type HeavyRole = 'dispatch' | 'live' | 'worker';
export type SessionRole = HeavyRole | 'main';
export const HEAVY_ROLES: HeavyRole[] = ['dispatch', 'live', 'worker'];

export const isHeavy = (s: GameState) => aiModeOf(s) === 'heavy';

/** The role and name a request asks for (query ?role=&name= or X-Verge-Role / X-Verge-Name). */
export function sessionOf(url: string, headers: Record<string, string | string[] | undefined>): { role: SessionRole; name: string; key: string } {
  const q = new URL(url || '/', 'http://x').searchParams;
  const h = (k: string) => String(headers[k] ?? '');
  const r = (q.get('role') || h('x-verge-role')).toLowerCase().trim();
  const role: SessionRole = (HEAVY_ROLES as string[]).includes(r) ? (r as HeavyRole) : 'main';
  const name = (q.get('name') || h('x-verge-name')).trim().slice(0, 40) || role;
  return { role, name, key: `${role}:${name}` };
}

// Every heavy role may look, listen and ask the human DM a question.
const COMMON = ['look_at_table', 'wait_for_events', 'ask_dm'];
export const ROLE_TOOLS: Record<HeavyRole, Set<string>> = {
  dispatch: new Set([
    ...COMMON, 'reply_dm', 'pass_to_live', 'job_create', 'job_list',
    // easy things: sounds, windows (handouts, shops), items, rewards, a token, a fight's start
    'sfx', 'music', 'ambience', 'emote', 'handout', 'shop', 'list_shops', 'list_items',
    'give_item', 'give_gold', 'grant_item', 'ungrant_item', 'equip', 'attune', 'reward', 'grant_level', 'prepare_spells', 'copy_spell',
    'place_token', 'remove_token', 'reveal', 'start_combat', 'start_encounter', 'scale_fight', 'list_encounters', 'list_npcs', 'list_scenes', 'encounter', 'note',
    'approve_player', 'deny_player', 'list_campaigns', 'remember', 'feel', 'moment', 'stage_check', 'recall', 'forget',
    'read_topic', 'close_topic', 'search_rulings',
  ]),
  live: new Set([
    ...COMMON, 'reply_dm', 'job_create',
    'say', 'narrate', 'set_time', 'set_calendar', 'talk', 'talk_end', 'emote', 'sfx', 'music', 'ambience', 'roll_dice',
    'move_token', 'place_token', 'list_objects', 'place_object', 'remove_token', 'reveal', 'scene', 'set_fog', 'set_light', 'set_surface', 'set_doors', 'view_map',
    'start_combat', 'set_tactics', 'monster_turn', 'next_turn', 'end_combat', 'hotbar', 'use_action',
    'set_hp', 'death_save', 'rest', 'spend_hit_dice', 'rule', 'reward', 'encounter', 'list_npcs', 'list_scenes', 'note', 'read_log', 'act',
    'remember', 'feel', 'moment', 'stage_check', 'recall', 'forget', // what characters remember (server/memory.ts)
    'update_npc', 'read_topic', 'close_topic', 'ruling', 'search_rulings', // NPC voices, note topics, rulings (server/dmtools.ts)
    'set_area', 'start_encounter', 'list_encounters', 'scale_fight', // named areas, prepared fights (server/areas-mcp.ts, encounter-mcp.ts)
    'chat_vote', 'chat_name', // the Twitch chat (server/stream-mcp.ts)
  ]),
  worker: new Set([
    ...COMMON, 'job_take', 'job_done', 'job_fail', 'job_list',
    // creation: creatures, scenes and maps, shops, quests, handouts, items
    'create_npc', 'update_npc', 'ai_request_done', 'list_npcs', 'create_pc', 'map_blockout', 'create_scene', 'set_walls', 'set_doors', 'suggest_walls', 'view_map', 'set_entry', 'list_scenes',
    'shop', 'list_shops', 'list_items', 'reward_draft', 'handout', 'add_quest', 'update_quest', 'complete_objective',
    'journal_entry', 'read_log', 'note', 'read_topic', 'encounter', 'set_calendar',
    'set_area', 'remove_area', 'prepare_encounter', 'edit_encounter', 'list_encounters', 'remove_encounter', 'scale_fight', // a scene's areas and prepared fights
  ]),
};

/** Refusal for a tool outside the session's role in heavy mode; null = allowed. */
export function roleRefusal(s: GameState, role: SessionRole, tool: string): string | null {
  if (role === 'main' || !isHeavy(s) || ROLE_TOOLS[role].has(tool)) return null;
  const owner = HEAVY_ROLES.filter(r => ROLE_TOOLS[r].has(tool));
  const hint = owner.includes('live') && role === 'dispatch' ? ' Pass it on with pass_to_live.' : owner.includes('worker') && role !== 'worker' ? ' File it as a job with job_create.' : '';
  return `Not your job: you are the ${role} AI and ${tool} belongs to ${owner.length ? owner.join(' / ') : 'nobody in heavy mode'}.${hint} Your tools: ${[...ROLE_TOOLS[role]].join(', ')}`;
}

/* ------------------------------------------------------------------- the board lock */

// Tools that change the map. While the board is locked only the live DM may call them.
export const MAP_TOOLS = new Set(['move_token', 'place_token', 'place_object', 'remove_token', 'reveal', 'scene', 'set_walls', 'set_doors', 'suggest_walls', 'set_fog', 'set_light', 'set_surface', 'set_entry', 'start_combat', 'start_encounter', 'scale_fight', 'loot_pile', 'act']);
// Live tools that run a creature's turn: the board is locked while one is in flight.
export const TURN_TOOLS = new Set(['monster_turn', 'use_action', 'move_token', 'next_turn']);

/** Is the board locked for other roles? During a fight while it's the DM side's turn (an NPC, or a PC no
 *  human plays: the live DM or the human DM is running it), and while a live turn tool is running.
 *  Returns who holds it, or '' when free. */
export function boardHolder(s: GameState, liveTurnCalls: number): string {
  if (liveTurnCalls > 0) return 'the live DM is running a turn';
  const cb = s.combat;
  if (!cb) return '';
  const cur = cb.order[cb.turn];
  const tok = cur && s.scenes[s.activeScene]?.tokens[cur.tokenId];
  const c = tok?.charId ? s.characters[tok.charId] : undefined;
  if (c && c.kind === 'pc' && humanHolder(s, c)) return ''; // a player's turn (battle extras too): the board is free
  return `it is ${c?.sheet.name || tok?.name || 'an NPC'}'s turn (the live DM or the human DM runs it)`;
}

/** Refusal for a map-changing call by a non-live heavy role while the board is locked; null = go ahead. */
export function lockRefusal(s: GameState, role: SessionRole, tool: string, args: { activate?: boolean }, liveTurnCalls: number): string | null {
  if (role === 'live' || role === 'main' || !isHeavy(s)) return null;
  if (!MAP_TOOLS.has(tool) && !(tool === 'create_scene' && args.activate)) return null;
  const who = boardHolder(s, liveTurnCalls);
  return who ? `Busy, try again in a few seconds: ${who}. Map changes wait until that turn is over.` : null;
}

/* --------------------------------------------------------------------------- routing */

/** Lines for the dispatcher: the DM chat, DM requests to the AI, players asking to join. */
export function isDeskLine(h: HubEvent): boolean {
  if (h.kind !== 'action') return false;
  const t = (h.action as { type?: string } | undefined)?.type;
  return t === 'dmChat' || t === 'aiRequest' || t === 'join';
}

/** Does this session's wait_for_events get hub entry h? `dispatcher` = a dispatch session is connected. */
export function routes(s: GameState, role: SessionRole, h: HubEvent, dispatcher: boolean): boolean {
  if (role === 'main' || !isHeavy(s)) return h.kind !== 'pass';
  if (role === 'worker') return false; // workers wait for jobs (see waitingJobs)
  if (role === 'dispatch') return isDeskLine(h);
  // live: play, the dispatcher's passes, and the desk lines when no dispatcher is there
  if (h.kind === 'pass') return true;
  return !isDeskLine(h) || !dispatcher;
}

/** Jobs a worker could take now (the job core keeps them in GameState.jobs). */
export function waitingJobs(s: GameState): Job[] {
  return (s.jobs || []).filter(j => j.status === 'waiting');
}

/** Heavy mode: working jobs whose worker went quiet (no MCP call for WORKER_SILENT_MS, counted from the
 *  later of the claim and its last call) or never connected since the server started. Uses the job core's
 *  requeueStale on a copy, so the jobs themselves go back through the jobRetry action (events, save). */
export function staleJobIds(s: GameState, lastOfWorker: (name: string) => number | undefined, now: number): string[] {
  if (!isHeavy(s)) return [];
  const copy = { jobs: (s.jobs || []).map(j => ({ ...j, claimedAt: Math.max(j.claimedAt ?? j.updated, (j.worker && lastOfWorker(j.worker)) || 0) })) } as GameState;
  return requeueStale(copy, now, WORKER_SILENT_MS).map(j => j.id);
}

/* -------------------------------------------------------------------------- sessions */

export const LINK_IDLE_MS = 90_000; // no call for this long = gone
export const GONE_KEEP_MS = 10 * 60_000; // a gone session stays listed this long
export const WORKER_SILENT_MS = 5 * 60_000; // a worker this quiet loses its job back to the queue

interface Live {
  role: SessionRole;
  name: string;
  last: number; // last call started or ended
  waiting: number; // open wait_for_events
  calls: Map<string, number>; // tools in flight
  doing?: string;
}

/** Who is connected over MCP, in which role, and what each is doing. `onChange` gets the list whenever a
 *  status changes (main.ts puts it on the DM's view as aiLink). */
export function createSessions({ onChange, state, now = () => Date.now() }: { onChange?: (list: AiSession[]) => void; state?: () => GameState; now?: () => number } = {}) {
  const map = new Map<string, Live>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastSent = '';
  const statusOf = (x: Live, t: number): AiSession['status'] => (x.waiting > 0 ? 'listening' : x.calls.size || t - x.last < LINK_IDLE_MS ? 'busy' : 'gone');
  function list(): AiSession[] {
    const t = now();
    for (const [k, x] of map) if (statusOf(x, t) === 'gone' && t - x.last > LINK_IDLE_MS + GONE_KEEP_MS) map.delete(k);
    const jobs = state?.().jobs || [];
    return [...map].map(([key, x]) => {
      const status = statusOf(x, t);
      const job = x.role === 'worker' ? jobs.find(j => j.status === 'working' && j.worker === x.name) : undefined;
      const doing = status === 'gone' ? undefined : job ? `${job.kind}: ${job.brief.slice(0, 80)}` : status === 'listening' ? undefined : x.doing;
      return { key, role: x.role, name: x.name, status, ...(doing ? { doing } : {}), last: x.last };
    });
  }
  function emit() {
    const l = list();
    const sig = JSON.stringify(l.map(x => [x.key, x.status, x.doing]));
    if (sig !== lastSent) (lastSent = sig), onChange?.(l);
    // re-check when the next session would turn gone or drop off the list
    clearTimeout(timer);
    const t = now();
    const next = Math.min(...[...map.values()].map(x => (statusOf(x, t) === 'gone' ? x.last + LINK_IDLE_MS + GONE_KEEP_MS : x.last + LINK_IDLE_MS) - t + 50));
    if (Number.isFinite(next)) (timer = setTimeout(emit, Math.max(50, next))), timer.unref?.();
  }
  return {
    list,
    emit,
    /** A call starts; returns `end` for when it's over. */
    begin(key: string, role: SessionRole, name: string, tool: string, doing: string | undefined) {
      const x: Live = map.get(key) || { role, name, last: 0, waiting: 0, calls: new Map() };
      map.set(key, x);
      x.last = now();
      if (tool === 'wait_for_events') x.waiting++;
      else {
        x.calls.set(tool, (x.calls.get(tool) || 0) + 1);
        if (tool !== 'look_at_table') x.doing = doing;
      }
      emit();
      return () => {
        x.last = now();
        if (tool === 'wait_for_events') x.waiting--;
        else {
          const n = (x.calls.get(tool) || 1) - 1;
          if (n) x.calls.set(tool, n);
          else x.calls.delete(tool);
        }
        emit();
      };
    },
    /** A connected (not gone) session of this role? */
    has(role: SessionRole) {
      const t = now();
      return [...map.values()].some(x => x.role === role && statusOf(x, t) !== 'gone');
    },
    /** Live turn tools in flight (the board lock). */
    liveTurnCalls() {
      let n = 0;
      for (const x of map.values()) if (x.role === 'live') for (const [k, c] of x.calls) if (TURN_TOOLS.has(k)) n += c;
      return n;
    },
    /** When did this worker last call anything? undefined = not connected since the server started. */
    lastOfWorker(name: string) {
      return map.get(`worker:${name}`)?.last;
    },
  };
}
export type Sessions = ReturnType<typeof createSessions>;
