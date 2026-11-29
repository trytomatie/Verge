// The AI's remote MCP endpoint (streamable HTTP + bearer token). The AI (the user's own Claude Code,
// Claude app or Codex) runs the table through these tools; every change goes through table.act as
// { role: 'ai' }, so the engine keeps owning state and dice.
//
// Stateless transport: each POST gets a fresh McpServer + transport (no session map to leak or expire);
// cross-call state (latency metrics) lives in createMcp's closure. Token: `Authorization: Bearer <t>`,
// or in the path (`/mcp/<t>`) for clients that can't send headers (Claude app custom connectors).
import { objectLine, objectProp, type CatalogObject } from '../shared/objects.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import type { GameEvent } from '../shared/protocol.ts';
import type { Hotbar } from '../shared/rules-api.ts';
import { SFX } from '../shared/sfx.ts';
import { isFine } from '../shared/grid.ts';
import { SPELLS, acOf } from '../shared/spells.ts';
import { entrySpell, holderOf, hotbarOf as hotbarFor, humanHolder } from '../shared/hotbar.ts';
import { NOTE_ENTRIES, NOTE_MAX, noteAsk } from '../shared/spells/notes.ts';
import { EMOTES, MAX_AMBIENCE, PROCS, TRACK_IDS, TRACKS } from '../shared/audio.ts';
import type { AiPresence, AiSession, Character, GameState, LogEntry, Token } from '../shared/types.ts';
import { createPresence, isWatcher } from './presence.ts';
import type { Hub, HubEvent } from './events.ts';
import { MAP_MAX_BYTES } from './scenes.ts';
import type { Table } from './table.ts';
import { libraryTools } from './library-mcp.ts';
import { shopTools } from './shop-mcp.ts';
import { handoutTools } from './handouts-mcp.ts';
import { rewardTools } from './reward-mcp.ts';
import { journalTools, openSteps, questLines } from './journal-mcp.ts';
import { LAYOUT_HELP, makePack } from './mappack.ts';
import type { BlockoutData } from './blockout.ts';
import { lobbyTools, type CampaignApi } from './lobby-mcp.ts';
import { partyTools } from './party-mcp.ts';
import { sightWarning } from './sight.ts';
import { unanswered } from './chat.ts';
import { jobTools } from './job-mcp.ts';
import { aiModeOf, jobLine, openJobs } from './jobs.ts';
import { sessionRules, splitRules, type AiRole, type HeavyRole } from '../shared/connect.ts';
import { createSessions, isHeavy, lockRefusal, roleRefusal, routes, sessionOf, waitingJobs, type SessionRole } from './heavy.ts';
import { answerLine, askTools, openAskLine } from './ask-mcp.ts';
import { MEMORY_TOOLS, memoryTools } from './memory-mcp.ts';
import { autoPin, autoTags, createMemoryContext, memoryListLine, memTarget, tail, talkersIn } from './memory.ts';
import { doorLines, mapTools, type MapFile, type ToolOut } from './map-mcp.ts';
import { findTopic, hintLines, paceLine, rulingsLine, talksLike, templateOf, topicLines, voiceLine } from './dmtools.ts';
import { dmTools } from './dmtools-mcp.ts';
import { shapesCells } from '../shared/doors.ts';
import { SURFACE_KINDS, surfaceSummary, type SurfaceKind } from '../shared/surfaces.ts';

/** look_at_table: the surfaces on the active scene, one entry per kind (only while the table rule is on). */
export function surfaceLine(s: GameState): string {
  const sc = s.scenes[s.activeScene];
  if (!s.settings.surfaces || !sc) return '';
  const unit = isFine(sc.grid) ? 'cells' : 'squares';
  const list = surfaceSummary(sc.surfaces);
  const what: Record<SurfaceKind, string> = { fire: 'burns 1d6', acid: 'burns 1d4', ice: 'difficult, DEX save or prone', grease: 'difficult, DEX save or prone, flammable', oil: 'flammable', water: 'cold freezes it, lightning runs through it', steam: 'blocks sight' };
  if (!list.length) return 'Surfaces (table rule on): none on the ground (set_surface places them; spells and flasks leave them)';
  return 'Surfaces on the ground (set_surface): ' + list.map(g => `${g.kind} ${g.cells} ${unit} in (${g.box[0]},${g.box[1]})-(${g.box[2]},${g.box[3]}), up to ${g.rounds} rounds left (${what[g.kind]})`).join('; ');
}
import { areaSpot, areaTools } from './areas-mcp.ts';
import { encounterTools } from './encounter-mcp.ts';
import { sceneWords, whereLines } from './mapwords.ts';
import { restLine } from './rules/hitdice.ts';
import { hdText, hitDice } from '../shared/hitdice.ts';
import { notReady, waitedFor } from './sceneready.ts';
import { streamTools } from './stream-mcp.ts';
import { calendarLine, timeLine } from './time.ts';
import { TIME_OF } from '../shared/time.ts';
import { difficultyHeader, rateTable, ratingLine } from '../shared/difficulty.ts';
import { tacticHint } from './rules/tactic-hint.ts';
import { stuckPlayers } from '../shared/lobby.ts';
import type { Stream } from './stream.ts';
import { aiName, flat, said } from '../shared/safetext.ts';
import { logText, sayLine } from './ailog.ts';
import { musicLine } from './audio.ts';

const AI = { role: 'ai' } as const;
/** The app-run AI DM's session name (server/aidm.ts adds ?name=app-dm): its prompt carries the rules itself. */
export const APP_DM = 'app-dm';
const APP_DM_TEXT = 'Verge app-run AI DM: follow the prompt Verge gave you for this run.';
type Auth = { checkMcp(token: string): boolean };
type ToolFn = (a: any) => ToolOut | Promise<ToolOut>; // text, or text + an image (view_map)
interface ToolDef {
  name: string;
  description: string;
  shape: z.ZodRawShape;
  fn: ToolFn;
}

/** A stand-in word in place of the line (an AI DM once said "placeholder" at the table): refused, never logged. */
const PLACEHOLDER_RE = /^\W*(placeholder|todo|tbd|lorem ipsum\b.*|x{3,}|\.{3}|…)\W*$/i;
const placeholder = (text: string) => (PLACEHOLDER_RE.test(text) ? `Refused: "${text.trim()}" is a placeholder, not a line: nothing was said. Send the real words.` : '');

// Tools each AI role may use ('codm' and 'full' get everything).
const NPC_TOOLS = new Set(['look_at_table', 'wait_for_events', 'say', 'talk', 'talk_end', 'roll_dice', 'reply_dm', 'ask_dm', ...MEMORY_TOOLS]);
const QUIET = new Set(['look_at_table', 'wait_for_events']); // not counted as a reaction

/* Tool profiles: a session whose MCP link has ?tools=<profile> (the app-run DM, server/aidm.ts toolProfile) is
   sent only that profile's tools plus more_tools, which lists and runs every other one. ~90k characters of tool
   definitions go with every model request, so a run that only plays gets the play tools. No ?tools (every
   interactive session) = all tools. */
const PLAY_CORE = [
  'look_at_table', 'say', 'narrate', 'emote', 'talk', 'talk_end', 'roll_dice', 'reply_dm', 'ask_dm', 'rule', 'ruling', 'search_rulings',
  'note', 'read_topic', 'close_topic', 'remember', 'feel', 'recall', 'sfx', 'music',
  'hotbar', 'use_action', 'move_token', 'set_hp', 'place_token', 'remove_token', 'reveal', 'act',
  'start_combat', 'monster_turn', 'set_tactics', 'scale_fight', 'next_turn', 'end_combat',
];
export const TOOL_PROFILES: Record<string, Set<string>> = {
  fight: new Set([...PLAY_CORE, 'death_save', 'start_encounter', 'complete_objective', 'ready_action']), // a step finished in a fight is ticked on the spot
  play: new Set([
    ...PLAY_CORE, 'start_encounter', 'list_encounters', 'encounter', 'scene', 'list_scenes', 'list_npcs', 'rest', 'moment', 'stage_check', 'ambience',
    'give_item', 'give_gold', 'loot_pile', 'list_objects', 'place_object', 'reward', 'approve_player', 'deny_player', 'add_quest', 'update_quest', 'complete_objective', 'journal_entry',
    'handout', 'shop', 'list_shops', 'chat_vote', 'chat_name',
  ]),
  npcs: new Set([...NPC_TOOLS].filter(n => n !== 'wait_for_events')), // the npcs role may use no others
};
/** A profile's tool names (undefined = all tools). */
export const profileTools = (p: string | undefined) => (p && TOOL_PROFILES[p]) || undefined;
/** What the short briefing compares with (server/aidm.ts keeps the last one). */
export type BriefSnap = { scene: string; toks: Record<string, { n: string; x: number; y: number; hp: string; c: string; h: boolean }> };

/* ------------------------------------------------------------------------- helpers */

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 3) + '...' : s);

/** A tool's input schema that refuses unknown argument names (instead of zod silently dropping them),
 *  naming the valid ones: `give_gold gold=60` -> "Unknown argument gold for give_gold. Valid: to, amount, ...". */
const strictCache = new WeakMap<z.ZodRawShape, z.ZodObject>(); // one schema per tool, not per request
export function strictInput(tool: string, shape: z.ZodRawShape) {
  const hit = strictCache.get(shape);
  if (hit) return hit;
  const keys = Object.keys(shape);
  const valid = keys.length ? `Valid arguments: ${keys.map(k => (z.safeParse(shape[k], undefined).success ? k : `${k} (required)`)).join(', ')}` : 'It takes no arguments';
  const schema = z.strictObject(shape, {
    error: iss => (iss.code === 'unrecognized_keys' ? `Unknown argument${iss.keys.length > 1 ? 's' : ''} ${iss.keys.join(', ')} for ${tool}. ${valid}.` : undefined),
  });
  strictCache.set(shape, schema);
  return schema;
}
const tokensOf = (s: GameState): Token[] => Object.values(s.scenes[s.activeScene]?.tokens || {});
const charOf = (s: GameState, t?: Token): Character | undefined => (t?.charId ? s.characters[t.charId] : undefined);
const tokName = (s: GameState, t: Token) => aiName(charOf(s, t)?.sheet.name || t.name || t.id, 100); // one line, no quotes (shared/safetext.ts)
const nameById = (s: GameState, id: string) => {
  const t = s.scenes[s.activeScene]?.tokens[id];
  return t ? tokName(s, t) : aiName(s.characters[id]?.sheet.name || id, 100);
};

// Case, spaces and punctuation don't matter: "spell:fire-bolt", "Fire Bolt" and "firebolt" all match.
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Finds one item by id, exact name or unique name prefix (see norm). Returns it or an error. */
export function pick<T>(items: T[], query: string, id: (x: T) => string, name: (x: T) => string, what: string): T | string {
  const q = norm(String(query ?? ''));
  if (!q) return `No ${what} given`;
  const byId = items.find(x => norm(id(x)) === q);
  if (byId) return byId;
  const exact = items.filter(x => norm(name(x)) === q);
  if (exact.length === 1) return exact[0];
  let pre = exact.length ? exact : items.filter(x => norm(name(x)).startsWith(q));
  if (!pre.length) pre = items.filter(x => norm(name(x)).includes(q)); // "longsword" finds "Rusty longsword"
  if (pre.length === 1) return pre[0];
  if (pre.length > 1) return `"${query}" matches several ${what}s: ${pre.map(name).join(', ')}`;
  return `No ${what} "${query}" (have: ${items.map(name).join(', ') || 'none'})`;
}

/** A log line for the AI: player text on one line and quoted, a player's say labelled (server/ailog.ts). */
const fmtLog = (e: LogEntry, s?: GameState) => {
  const sec = e.secret ? ' [secret]' : '';
  const ai = e.ai ? ' (AI)' : '';
  const who = e.who ? aiName(e.who, 80) : '';
  if (e.kind === 'say') return sayLine(s, e.who, e.text, e.pl, ai);
  if (e.kind === 'narr') return `narration${ai}: ${flat(e.text)}`;
  const text = logText(e);
  if (e.kind === 'roll' && e.key && e.key !== 'log.roll') return `${who ? who + ': ' : ''}${text}${ai}${sec}`; // a rules result: "Ostric: Chill Touch -> Wen: 11 vs AC 14, miss"
  if (e.kind === 'roll') return `${who} rolled ${text}${sec}`;
  return `${who ? who + ' ' : ''}${text}${ai}${sec}`;
};

function fmtEvent(s: GameState, e: GameEvent): string | null {
  switch (e.type) {
    case 'say':
      return sayLine(s, e.who, e.text, e.pl);
    case 'narrate':
      return `narration: ${flat(e.text)}`;
    case 'roll':
      return `${aiName(e.who, 80)} rolled ${aiName(e.label, 80)}: ${e.total} (${e.dice.join(', ')})${e.secret ? ' [secret]' : ''}`;
    case 'damage':
      return e.miss ? `${nameById(s, e.token)}: miss` : `${nameById(s, e.token)} ${e.heal ? 'heals' : 'takes'} ${e.amount}${e.crit ? ' (crit)' : ''}`;
    case 'ping':
      return `${aiName(e.who, 80)} pings (${e.x},${e.y})`;
    case 'turn': {
      const hint = tacticHint(s, e.token); // an NPC's turn: who is worth going for (server/rules/tactic-hint.ts)
      return `Turn: ${e.name}${hint ? ` (${hint})` : ''}`;
    }
    case 'talkEnded':
      return `The conversation with ${aiName(e.npc)} is over (${TALK_ENDED[e.why]}${e.who ? `: ${aiName(e.who)} said goodbye` : ''}); the window is closed. A closing say on the map is fine; don't reopen it.`;
    case 'job':
      return `Job ${e.id} (${e.kind}) ${e.status === 'waiting' ? 'waiting' : e.status}: ${e.brief}${e.text ? ` -> ${e.text}` : ''}`;
    default:
      return null; // walk is summarised separately; anim/fx are visuals only
  }
}

const TALK_ENDED = { farewell: 'a farewell was picked', read: 'the last line was read', fight: 'a fight started', scene: 'the scene changed', gone: 'the NPC left', down: 'the PC went down' } as const;

// Player actions that already show up as events.
const ACTION_SEEN = new Set(['move', 'say', 'roll', 'ping', 'narrate', 'aiRequest', 'jobAdd', 'jobCancel', 'jobRetry']); // aiRequest: its log line says it
const DM_SAYS = 'DM tells you (an instruction from the human DM: do it, then answer with reply_dm)';
const PASSED = 'Dispatcher passes on (heavy mode; the human DM wants this: do it, reply_dm only if something is unclear or went wrong)';

/** A job turned ready, failed or was cancelled: always news for the AI. */
const jobFinished = (h: HubEvent) => {
  const e = h.event as GameEvent | undefined;
  return e?.type === 'job' && (e.status === 'ready' || e.status === 'failed' || e.status === 'cancelled');
};

/** Hub entries -> short lines; walks collapse to the final square per token. */
function compact(s: GameState, evs: HubEvent[]): string[] {
  const out: string[] = [];
  const lastWalk = new Map<string, number>();
  for (const h of evs) {
    if (h.kind === 'event') {
      const e = h.event as GameEvent;
      if (e.type === 'walk') {
        const [x, y] = e.path[e.path.length - 1];
        const prev = lastWalk.get(e.token);
        if (prev !== undefined) out[prev] = '';
        lastWalk.set(e.token, out.length);
        out.push(`${nameById(s, e.token)} moved to (${x},${y})`);
      } else {
        const l = fmtEvent(s, e);
        if (l) out.push(l);
      }
    } else if (h.kind === 'action') {
      const a = (h.action || {}) as Record<string, unknown>;
      if (ACTION_SEEN.has(String(a.type))) continue;
      if (a.type === 'memoryRemember' && h.role === 'player') continue; // an AI seat's own notes: theirs (recall shows them)
      if (a.type === 'answerAsk') {
        out.push(answerLine(s, a));
        continue;
      }
      if (a.type === 'dmChat') {
        // the only source of a "DM tells you" line: the human DM's own chat (a player's text is always quoted and
        // labelled "player ...", so it can never start a line like this)
        if (h.role !== 'player') out.push(`${DM_SAYS}: ${said(a.text, 2000)}`);
        continue;
      }
      const { type, ...rest } = a;
      const args = Object.keys(rest).length ? ' ' + cut(JSON.stringify(rest), 160) : ''; // JSON: player text stays in its quotes
      out.push(`${h.role === 'player' ? `player ${aiName(h.who || '?', 40)}` : aiName(h.who || '?', 40)}: ${type}${args}`);
    } else if (h.kind === 'pass') out.push(`${PASSED}: ${said(h.text, 2000)}`);
    else if (h.kind === 'stream') continue; // the Twitch chat hooks only wake the wait: their log line says what happened (server/stream.ts)
    else out.push(cut(`${h.kind}: ${JSON.stringify({ ...h, n: undefined, t: undefined, kind: undefined })}`, 200));
  }
  return out.filter(l => l !== '');
}

/* ------------------------------------------------------------------------ the tools */

type StoreMap = (bytes: Buffer, name: string) => { url: string; w: number; h: number } | string;
export function createMcp({ table, hub, auth, storeMap, mapFile, campaigns, onLink, onPresence, stream, objectCatalog = () => [], packDir }: { table: Table; hub: Hub; auth: Auth; storeMap?: StoreMap; mapFile?: MapFile; packDir?: () => string; campaigns?: CampaignApi; onLink?: (l: AiSession[]) => void; onPresence?: (p: AiPresence) => void; stream?: Stream; objectCatalog?: () => CatalogObject[] }) {
  // Which AI sessions are connected (role, name), listening (a wait_for_events open), busy or gone, and what
  // each does (server/heavy.ts). Told to onLink when it changes.
  const sessions = createSessions({ onChange: onLink, state: () => table.state });
  // Is the AI DM here, dozing (a watcher script polls for it), waking or away (server/presence.ts); for everyone.
  const presence = createPresence({ onChange: onPresence });
  // What characters remember (server/memory.ts): shown once per conversation when one speaks or is spoken to.
  const memCtx = createMemoryContext();
  // The session of the call running now (one MCP request = one session; see sessionOf). watcher: the request
  // comes from the watcher script; got: this wait_for_events handed over events.
  type Sess = { role: SessionRole; name: string; key: string; watcher?: boolean; got?: boolean; tools?: string }; // tools: a profile (TOOL_PROFILES)
  const MAIN: Sess = { role: 'main', name: 'main', key: 'main:main' };
  const current = new AsyncLocalStorage<Sess>();
  const me = () => current.getStore() || MAIN;
  const ownBy = new Map<number, string>(); // hub number -> the session key that caused it (heavy routing)
  // Latency metrics: server time per tool, and "react" = time from wait_for_events handing over
  // events to the AI's next action (that's the model thinking).
  const metrics = new Map<string, { n: number; ms: number }>();
  const own = new Set<number>(); // hub numbers the AI caused itself
  let eventsAt = 0;
  const record = (k: string, ms: number) => {
    const m = metrics.get(k) || { n: 0, ms: 0 };
    m.n++;
    m.ms += ms;
    metrics.set(k, m);
  };

  const st = () => table.state;
  const findToken = (q: string) => pick(tokensOf(st()), q, t => t.id, t => tokName(st(), t), 'token');
  /** A character by id, name, or one of its tokens. */
  const findChar = (q: string): Character | string => {
    const s = st();
    const r = pick(Object.values(s.characters), q, c => c.id, c => c.sheet.name, 'character');
    if (typeof r !== 'string') return r;
    const t = findToken(q);
    return typeof t !== 'string' && t.charId && s.characters[t.charId] ? s.characters[t.charId] : r;
  };
  const err = (r: unknown): r is string => typeof r === 'string';
  /** The `remember` field on say / talk: a fact for the speaker's memory in the same call (no extra remember call). */
  /** A talk line or option with promise words and no remember=: the AI DM left talk notes out (1 of 9 lines in
   *  session 3), so the result reminds it once per line. */
  const promiseHint = (a: { line?: string; options?: { text?: string }[]; remember?: string }) =>
    !a.remember && [a.line, ...(a.options || []).map(o => o.text)].some(t => t && autoTags(String(t)).some(x => x !== 'kept'))
      ? 'This line has a promise or a debt in it: when it is made, record it (talk or say remember=, pinned by itself).'
      : '';
  /** A speaker named without a token (say as=): the one character, else library NPC, called that (id, name or a
   *  unique name prefix); none when it's no one or ambiguous. */
  const speakerByName = (name: string): string | undefined => {
    const q = name.trim().toLowerCase(), s = st();
    if (!q) return undefined;
    const find = (xs: { id: string; sheet: { name: string } }[]) => {
      const exact = xs.filter(x => x.id.toLowerCase() === q || x.sheet.name.toLowerCase() === q);
      const pre = exact.length ? exact : xs.filter(x => x.sheet.name.toLowerCase().startsWith(q));
      return pre.length === 1 ? pre[0].id : undefined;
    };
    return find(Object.values(s.characters)) ?? find(Object.values(s.library));
  };
  const noteFor = (speaker: string | undefined, name: string | undefined, text: unknown, about?: string, aboutNames?: string[], tags?: string[]): string => {
    const t = typeof text === 'string' ? text.trim().slice(0, 1000) : ''; // a fact keeps 300 chars anyway; a huge text would be refused
    if (!t) return '';
    // the speaker's token character, else the name: a character, then a library NPC. Strict on purpose (exact name
    // or id, else one name starting with it, never a word inside a name): "Guard" said by an extra must not land
    // in "Kobold guard"'s memory
    let charId = speaker;
    if (!charId && name) {
      charId = speakerByName(name);
      if (!charId) return `Not remembered: no one character or library NPC is called "${name}" (use remember char=...).`;
    }
    if (!charId) return 'Not remembered: the speaker has no character (use remember char=...).';
    let ids = about && about !== charId ? [about] : undefined;
    if (aboutNames?.length) { // given: wins over the one spoken to (a fact about Haruhiro said to Yume)
      ids = [];
      for (const q of aboutNames) {
        const c = findChar(q);
        if (err(c)) return `Not remembered: about ${c}`;
        if (c.id !== charId && !ids.includes(c.id)) ids.push(c.id); // the speaker itself is no about
      }
    }
    const pin = autoPin(st(), memTarget(st(), charId)?.key, t);
    const r = run('memoryRemember', { char: charId, text: t, about: ids, pin: pin || undefined, tags });
    if (r.startsWith('Refused')) return `Not remembered: ${r}`;
    const s = st(), tg = memTarget(s, charId), f = tg && s.memory?.[tg.key]?.facts.at(-1);
    if (tg) memCtx.seen(s, tg.key);
    return tg && f ? `${tg.name} remembers [${f.id}]${f.pin ? ' (pinned)' : ''} ${f.text}${f.tags?.length ? ` #${f.tags.join(' #')}` : ''}` : '';
  };
  const SHOW = new Set(['walk', 'damage', 'turn']); // events worth listing in an action's result

  /** A scene switch that now waits for the players (server/sceneready.ts) says so. */
  function withWait(out: string): string {
    const s = st(), names = notReady(s).map(p => p.name);
    if (out.startsWith('Refused') || !s.sceneChange || !names.length) return out;
    return `${out}\nWaiting for the players to be ready: ${names.join(', ')}. The scene changes by itself when they are (or call it again with now:true to go at once).`;
  }

  /** Runs one table action as the AI; returns what happened (new log lines, moves, data). */
  function run(type: string, args: Record<string, unknown> = {}): string {
    const logN = st().logN;
    const hubN = hub.last;
    const r = table.act(AI, { type, ...args });
    if (!r.ok) {
      if (r.error?.startsWith('Unknown action')) return `Refused: "${type}" is not available (rules engine not built yet?)`;
      return `Refused: ${r.error}`;
    }
    const caused = hub.since(hubN);
    for (const h of caused) own.add(h.n), ownBy.set(h.n, me().key);
    if (own.size > 2000) for (const n of [...own].slice(0, 1000)) own.delete(n), ownBy.delete(n);
    const lines = st().log.filter(e => e.n > logN).map(e => fmtLog(e, st()));
    lines.push(...compact(st(), caused.filter(h => SHOW.has((h.event as GameEvent | undefined)?.type || ''))));
    const data = r.data === undefined ? '' : cut(JSON.stringify(r.data), 600);
    return [...lines, data, sightNote(type === 'startCombat')].filter(Boolean).join('\n') || 'ok';
  }

  /** The sight warning (server/sight.ts) when it's news: always at a fight's start (`always`), then during a
   *  fight whenever the list of enemies the party can't see changes; '' otherwise. */
  let warned = '';
  function sightNote(always = false): string {
    const s = st();
    if (!s.combat && !always) return '';
    const w = sightWarning(s);
    if (w === warned && !always) return '';
    warned = w;
    return w;
  }

  /** Does this session handle the DM chat and requests? Everyone outside heavy mode; in heavy mode the
   *  dispatcher, or the live DM while no dispatcher is connected. */
  const deskIsMine = () => {
    const r = me().role;
    return r === 'main' || !isHeavy(st()) || r === 'dispatch' || (r === 'live' && !sessions.has('dispatch'));
  };
  /** Heavy mode: who you are and who else is connected. */
  function heavyLine(s: GameState): string {
    const { role, name } = me();
    const others = sessions.list().filter(x => x.status !== 'gone' && x.key !== me().key).map(x => (x.role === 'worker' ? `worker ${x.name}` : x.role));
    const you = role === 'main' ? 'no role (add ?role=dispatch|live|worker to the MCP link): all tools' : `${role}${role === 'worker' ? ` "${name}"` : ''}`;
    const waiting = waitingJobs(s).length;
    return `Heavy mode: you are ${you}. Connected: ${others.join(', ') || 'nobody else'}.${waiting && !sessions.has('worker') ? ` ${waiting} job(s) waiting, no worker connected.` : ''}`;
  }

  /* look_at_table's parts, shared with the app-run DM's short briefing (brief) */
  const headerLine = (s: GameState) => `AI role: ${s.settings.aiRole} | AI mode: ${aiModeOf(s)}${s.settings.dmCalcs ? ' | DM-based calcs on' : ''} | gambits (creative actions)/fight: ${s.settings.creativeCharges} | ${difficultyHeader(s)}`;
  /** A scene switch waiting for the players, a rest going on. */
  function waitingLines(s: GameState): string[] {
    const L: string[] = [];
    if (s.sceneChange) { // a scene switch waiting for the players (server/sceneready.ts)
      const ready = waitedFor(s).filter(p => s.sceneChange!.ready.includes(p.id)), wait = notReady(s);
      L.push(`Scene change waiting: to ${s.sceneChange.name} (${s.sceneChange.to}); ready: ${ready.map(p => p.name).join(', ') || 'nobody yet'}; waiting for: ${wait.map(p => p.name).join(', ') || 'nobody'} (it changes by itself when all are ready; scene now=true goes at once)`);
    }
    const resting = restLine(s);
    if (resting) L.push(resting);
    return L;
  }
  /** One token: cell, side, HP, AC, conditions, who it obeys, hidden; `voiced` = library NPCs whose voice was given already. */
  function tokenLine(s: GameState, t: Token, voiced?: Set<string>): string {
    const fine = isFine(s.scenes[s.activeScene]!.grid);
    const c = charOf(s, t);
    const tpl = templateOf(s, c?.id), voice = voiced && tpl?.voice?.trim() && !voiced.has(tpl.id) ? ` talks: ${cut(tpl.voice!.trim(), 70)}` : '';
    if (voice) voiced!.add(tpl!.id);
    const pool = c && (c.kind === 'pc' || c.side === 'party') ? hitDice(s, c) : undefined; // hit dice: the party's only
    const hp = c ? ` ${c.sheet.hp.cur}/${c.sheet.hp.max}${c.sheet.hp.temp ? `+${c.sheet.hp.temp}` : ''}hp AC${acOf(c)}${pool ? ` HD ${hdText(pool)}` : ''}` : '';
    const side = c ? ` ${c.kind === 'pc' ? 'PC' : c.side}` : ' marker';
    const cond = c?.conditions.length ? ` [${c.conditions.join(', ')}]` : '';
    // a summon or dominated creature: whose orders it follows, and who plays its turns
    const boss = c?.owner && s.characters[c.owner], hp2 = c && holderOf(s, c), pl = hp2 ? s.players[hp2] : undefined;
    const owned = boss ? ` obeys ${boss.sheet.name} (${pl?.online ? `${pl.name} plays it` : 'you play it: monster_turn or use_action'})` : '';
    return `- ${tokName(s, t)} (${t.id}) at (${t.x},${t.y})${fine ? ` ${t.size}x${t.size}` : ''}${side}${hp}${cond}${owned}${t.hidden ? ' HIDDEN' : ''}${voice}`;
  }
  /** The fight: round, turn, order, tactics, its rating. */
  function combatLines(s: GameState): string[] {
    const L: string[] = [];
    if (s.combat) {
      const cb = s.combat;
      const cur = cb.order[cb.turn];
      // a PC still to roll shows "?" (not its placeholder 0); the dead keep their place but take no turns
      const dead = (id: string) => { const c = charOf(s, s.scenes[s.activeScene]?.tokens[id]); return !!c && c.conditions.includes('dead'); };
      L.push(`Combat round ${cb.round}, turn: ${cur ? nameById(s, cur.tokenId) : '?'} | order: ${cb.order.map(o => `${nameById(s, o.tokenId)} ${o.waiting ? '?' : o.init}${dead(o.tokenId) ? ' (dead)' : ''}`).join(', ')}`);
      if (cb.tactics) L.push(`Tactics: ${cut(cb.tactics, 200)}`);
      const rated = rateTable(s);
      if (rated) L.push(ratingLine(s, rated));
    }
    return L;
  }
  /** Who plays which PC, players without one. */
  function partyLines(s: GameState): string[] {
    const L: string[] = [];
    const pcs = Object.values(s.characters).filter(c => c.kind === 'pc');
    if (pcs.length)
      L.push(
        'Party: ' +
          pcs
            .map(c => {
              const h = holderOf(s, c), p = h ? s.players[h] : undefined;
              // a battle extra (this fight only): while its player is offline, it falls back to you
              const pn = p ? `player ${aiName(p.name, 40)}` : ''; // players are always labelled as players (shared/safetext.ts)
              const who = !p ? 'unclaimed -> you play it' : s.combat?.extra?.[c.id] ? `${pn} (this fight${p.online ? '' : ', offline -> you play it'})` : `${pn}${p.seat ? ' (an AI player: it plays its own turns and answers your talk; never act for it)' : ''}${p.online ? '' : s.combat ? ' (offline -> you play its turns in this fight)' : ' (offline)'}`;
              return `${aiName(c.sheet.name, 100)} (${c.id}, ${aiName(c.sheet.cls || 'lvl ' + c.sheet.level)}) - ${who}`;
            })
            .join('; '),
      );
    const idle = Object.values(s.players).filter(p => !p.charId);
    if (idle.length) L.push(`Players without a PC: ${idle.map(p => aiName(p.name, 40)).join(', ')}`);
    const stuck = stuckPlayers(s);
    if (stuck.length) L.push(`Waiting with no character to pick (no free PC, creating is off; the DM allows creating or gives them a PC): ${stuck.map(p => aiName(p.name, 40)).join(', ')}`);
    return L;
  }
  /** What waits on the DM: the queue (with past rulings), jobs, DM requests, ask_dm, the DM chat, heavy mode, the talk. */
  function pendingLines(s: GameState): string[] {
    const L: string[] = [];
    // cast = a spell the player said what it makes or does (Minor Illusion, Message): rule on it like a gambit
    // player text (a gambit, a cast note, a join name) quoted and labelled; the AI's own grants wait for the human DM
    if (s.queue.length) L.push('Queue: ' + s.queue.map(q => q.kind === 'aiGrant' ? `[${q.id}] your grant, waiting for ${s.settings.aiRole === 'full' ? 'a player\'s' : 'the human DM\'s'} OK (not yours to decide): ${flat(q.text)}` : `[${q.id}] ${q.kind === 'cast' ? 'spell to rule on' : q.kind}${q.from ? ` from player ${aiName(s.players[q.from]?.name || q.from, 40)}` : ''}: ${said(q.text, q.kind === 'cast' ? 300 : 120)}`).join(' | '));
    for (const q of s.queue.filter(x => x.kind === 'creative' || x.kind === 'cast')) {
      const like = rulingsLine(s, q.text, undefined, `  Past rulings like ${q.id}`); // rule consistently (server/dmtools.ts)
      if (like) L.push(like);
    }
    const jobs = openJobs(s).filter(j => !s.requests?.some(r => r.job === j.id && r.status === 'open')); // DM requests list theirs below
    if (jobs.length) L.push(`Open jobs (job_list, job_take):`, ...jobs.map(j => '  ' + jobLine(s, j)));
    const asks = (s.requests || []).filter(r => r.status === 'open');
    if (asks.length) L.push('DM requests (make each, then answer): ' + asks.map(r => `[${r.id}] make a ${r.kind}: ${cut(r.text, 300)} -> ${r.kind === 'creature' ? `create_npc request=${r.id}` : r.kind === 'scene' ? `map_blockout (the DM paints it in ChatGPT), then ai_request_done request=${r.id}; or, with a finished picture, create_scene request=${r.id} (then suggest_walls, view_map, set_walls / set_doors, view_map)` : r.kind === 'recap' ? `read_log, then journal_entry kind=recap request=${r.id}` : `ai_request_done request=${r.id}`}`).join(' | '));
    const asked = openAskLine(s); // ask_dm
    if (asked) L.push(asked);
    const told = deskIsMine() ? unanswered(s) : []; // heavy mode: the dispatcher answers the DM chat
    if (told.length) L.push(`${DM_SAYS}, unanswered: ` + told.map(c => said(c.text, 500)).join(' | '));
    if (isHeavy(s)) L.push(heavyLine(s));
    if (s.talk) {
      const v = talksLike(s, { charId: s.talk.tokenId && s.scenes[s.activeScene]?.tokens[s.talk.tokenId]?.charId, name: s.talk.npc });
      L.push(`Talk: ${aiName(s.talk.npc)} said ${said(s.talk.line, 120)}${s.talk.to ? ` to ${nameById(s, s.talk.to)}` : ''}, ${s.talk.end ? 'its last line (the window closes by itself)' : `${s.talk.options.length} options open`}${v ? `; talks: ${cut(v.voice, 100)}` : ''}`);
    }
    return L;
  }

  /** look_at_table: everything the AI needs at a glance, kept small. */
  function look(): string {
    const s = st();
    const sc = s.scenes[s.activeScene];
    const L: string[] = [];
    L.push(headerLine(s));
    L.push(...waitingLines(s));
    if (!sc) L.push('No scene open.');
    else {
      const fine = isFine(sc.grid), unit = fine ? 'cells' : 'squares';
      L.push(fine
        ? `Scene: ${sc.name} (${sc.id}) ${sc.grid.cols}x${sc.grid.rows} cells of 1 ft (fine grid: a medium creature covers 5x5 cells, large 10x10; a token's x,y is its top-left cell; distances are straight-line feet edge to edge, within 5 ft = next to); x right, y down, 0-based`
        : `Scene: ${sc.name} (${sc.id}) ${sc.grid.cols}x${sc.grid.rows} squares, ${sc.grid.feet} ft each; x right, y down, 0-based`);
      L.push(sc.walls?.length ? `Walls: ${sc.walls.length} blocked ${unit}${sc.low?.length ? `, ${sc.low.length} of them low furniture (no sight block)` : ''} (set_walls edits them, view_map shows them)` : `Walls: none yet (suggest_walls, view_map, then set_walls marks blocked ${unit})`);
      if (sc.doors?.length) L.push(`${doorLines(sc)} (set_doors edits them)`);
      L.push(sc.entry ? `Entry (where the party arrives): ${sc.entry}` : 'Entry: none (the party arrives in the middle; set_entry marks one)');
      L.push(sc.fog ? `Fog: ${sc.grid.cols * sc.grid.rows - sc.fog.revealed.length} ${unit} hidden from players (${sc.fogManual ? 'manual: set_fog reveals' : 'auto: lifts where the PCs see on walled or dark maps; set_fog reveals more'})` : 'Fog: none (set_fog all=hide covers the map)');
      const warn = sightNote(true);
      if (warn) L.push(warn);
      const voiced = new Set<string>(); // each library NPC's voice once, on its first copy
      for (const t of tokensOf(s)) L.push(tokenLine(s, t, voiced));
      if (sc.zones?.length) L.push('Spell areas: ' + sc.zones.map(z => `${z.spell} by ${s.characters[z.by]?.sheet.name || '?'} (${z.cells.length} ${unit}${SPELLS[z.spell]?.difficult ? ', difficult terrain' : ''}${SPELLS[z.spell]?.obscure === 'dark' || SPELLS[z.spell]?.obscure === 'fog' ? ', blocks sight' : ''})`).join('; '));
      const ground = surfaceLine(s);
      if (ground) L.push(ground);
      L.push(...sceneWords(s)); // named areas, where each creature stands (from the engine), prepared fights (server/mapwords.ts)
      if (sc.notes) L.push(`Scene notes${sc.notes.length > 500 ? ' (newest part)' : ''}: ${tail(sc.notes, 500)}`);
    }
    L.push(timeLine(s.time)); // the time of day banner (server/time.ts)
    L.push(musicLine(s)); // what plays (server/audio.ts)
    if (s.time?.cal) L.push(calendarLine(s.time)); // the campaign's calendar
    L.push(...combatLines(s));
    L.push(...partyLines(s));
    L.push(...pendingLines(s));
    L.push(...questLines(s));
    if (s.handouts?.length) // prepared ones too, so the DM notes' "show handout h-x" works (handout id=...)
      L.push('Handouts (handout id=<id> shows one): ' + s.handouts.map(h => `${h.id} "${h.title}" (${h.shown ? 'shown' : 'not shown yet'})`).join('; '));
    L.push(...(stream?.lookLines() || [])); // Twitch chat: hooks, the running vote, chaos, viewer suggestions, name pool (server/stream.ts)
    const pace = paceLine(s); // time since the last fight, NPC talk, discovery (server/dmtools.ts)
    if (pace) L.push(pace);
    L.push(...hintLines(s)); // what each player enjoys (server/dmtools.ts; off with settings.playerHints)
    L.push(...topicLines(s)); // note topics: title + newest line each (server/dmtools.ts)
    if (s.notes) L.push(`DM notes${s.notes.length > 600 ? ' (newest part)' : ''}: ${tail(s.notes, 600)}`);
    const mem = memoryListLine(s);
    if (mem) L.push(mem);
    const recent = s.log.slice(s.combat ? -20 : -8); // a fight needs more of the story
    if (recent.length) L.push('Recent log:', ...recent.map(e => '  ' + fmtLog(e, s)));
    const react = metrics.get('react');
    const slow = [...metrics].filter(([k]) => k !== 'react').map(([k, m]) => [k, Math.round(m.ms / m.n)] as const).sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (react || slow.length)
      L.push(`AI speed: ${react ? `reacts in avg ${Math.round(react.ms / react.n)} ms (n=${react.n})` : 'no reactions yet'}${slow.length ? `; slowest tools: ${slow.map(([k, ms]) => `${k} ${ms}ms`).join(', ')}` : ''}`);
    L.push(`since (for wait_for_events): ${hub.last}:${s.logN}`);
    return L.join('\n');
  }

  /** What the short briefing compares with: the active scene and each token's cell, HP and conditions. */
  function snap(): BriefSnap {
    const s = st(), toks: BriefSnap['toks'] = {};
    for (const t of tokensOf(s)) {
      const c = charOf(s, t);
      toks[t.id] = { n: tokName(s, t), x: t.x, y: t.y, hp: c ? `${c.sheet.hp.cur}/${c.sheet.hp.max}${c.sheet.hp.temp ? `+${c.sheet.hp.temp}` : ''}` : '', c: c?.conditions.join(', ') || '', h: !!t.hidden };
    }
    return { scene: s.activeScene, toks };
  }
  /** The app-run DM's short briefing (server/aidm.ts, between full ones): what a run needs in common cases (the
   *  roster with cells and HP, what changed since `prev`, the fight and the acting creature's "Where" line, who
   *  plays whom, what waits on the DM, the talk, the newest log) and a pointer to look_at_table for the rest. */
  function brief(prev?: BriefSnap): string {
    const s = st(), sc = s.scenes[s.activeScene];
    const L: string[] = [headerLine(s), ...waitingLines(s)];
    if (!sc) L.push('No scene open.');
    else {
      L.push(isFine(sc.grid) ? `Scene: ${sc.name} (${sc.id}) ${sc.grid.cols}x${sc.grid.rows} cells of 1 ft (fine grid; x,y = top-left cell)` : `Scene: ${sc.name} (${sc.id}) ${sc.grid.cols}x${sc.grid.rows} squares of ${sc.grid.feet} ft`);
      const now = snap();
      L.push('Creatures: ' + (Object.entries(now.toks).map(([id, t]) => {
        const c = charOf(s, sc.tokens[id]);
        return `${t.n} (${id}) (${t.x},${t.y}) ${c ? (c.kind === 'pc' ? 'PC' : c.side) : 'marker'}${t.hp ? ` ${t.hp}hp` : ''}${t.c ? ` [${t.c}]` : ''}${t.h ? ' HIDDEN' : ''}`;
      }).join('; ') || 'none'));
      const changes: string[] = [];
      if (prev && prev.scene === now.scene) {
        for (const [id, t] of Object.entries(now.toks)) {
          const was = prev.toks[id];
          if (!was) {
            changes.push(`${t.n} (${id}) appeared at (${t.x},${t.y})`);
            continue;
          }
          const bits = [was.x !== t.x || was.y !== t.y ? `moved (${was.x},${was.y}) -> (${t.x},${t.y})` : '', was.hp !== t.hp ? `HP ${was.hp} -> ${t.hp}` : '', was.c !== t.c ? `conditions [${was.c || 'none'}] -> [${t.c || 'none'}]` : '', was.h !== t.h ? (t.h ? 'hidden' : 'revealed') : ''].filter(Boolean);
          if (bits.length) changes.push(`${t.n}: ${bits.join(', ')}`);
        }
        for (const [id, t] of Object.entries(prev.toks)) if (!now.toks[id]) changes.push(`${t.n} (${id}) is gone`);
      }
      if (changes.length) L.push('Changed since your last run: ' + changes.join('; '));
    }
    L.push(...combatLines(s));
    const cur = s.combat?.order[s.combat.turn]?.tokenId, tok = cur ? sc?.tokens[cur] : undefined;
    if (tok) L.push(`Acting now: ${tokenLine(s, tok).slice(2)}`, ...whereLines(s, tok.id));
    L.push(...partyLines(s), ...pendingLines(s));
    L.push(...openSteps(s)); // the open quest steps, so a finished one gets ticked (look_at_table has them in questLines)
    const recent = s.log.slice(s.combat ? -10 : -6);
    if (recent.length) L.push('Recent log:', ...recent.map(e => '  ' + fmtLog(e, s)));
    L.push('(A short briefing: look_at_table gives the whole table: walls, doors, every creature\'s "Where" line, areas, prepared fights, quests, notes, pacing.)');
    return L.join('\n');
  }

  async function waitEvents(a: { since?: string | number; timeout_s?: number; include_own?: boolean }): Promise<string> {
    const s0 = st();
    if (a.since === undefined || a.since === '') {
      const recent = s0.log.slice(-8).map(e => '  ' + fmtLog(e, s0));
      return [`since: ${hub.last}:${s0.logN}`, 'First call: nothing waited for. Recent log:', ...recent].join('\n');
    }
    const [hs, ls] = String(a.since).split(':');
    let h = Number(hs) || 0;
    const l0 = ls === undefined ? s0.logN : Number(ls) || 0;
    const deadline = Date.now() + Math.max(1, Math.min(50, a.timeout_s ?? 25)) * 1000;
    const got: HubEvent[] = [];
    let logs: LogEntry[] = [];
    const { role } = me();
    const heavy = isHeavy(s0) && role !== 'main';
    const jobsFirst = () => (heavy && role === 'worker' && waitingJobs(st()).length ? [`Waiting jobs (take one with job_take):`, ...waitingJobs(st()).map(j => '  ' + jobLine(st(), j))] : []);
    // Wait until something not caused by the AI itself arrives (or the time is up).
    for (;;) {
      if (jobsFirst().length) break; // a worker with jobs waiting goes straight to work
      // shortcut: workers re-check every 2 s (a job filed over MCP wakes the hub only through its event)
      const evs = await hub.wait(h, Math.max(0, Math.min(heavy && role === 'worker' ? 2000 : Infinity, deadline - Date.now())));
      if (evs.length) h = evs[evs.length - 1].n;
      got.push(...evs.filter(e => hears(e, !!a.include_own)));
      logs = logsAfter(l0);
      if (got.length || logs.length || Date.now() >= deadline) break;
    }
    const lines = [...jobsFirst(), ...newsLines(got, logs)];
    if (lines.length) {
      eventsAt = Date.now();
      me().got = true;
    }
    lines.push(...newsContext(got, logs));
    const changed = settingsLine();
    if (changed) lines.unshift(changed);
    return [`since: ${h}:${st().logN}`, ...(lines.length ? lines : ['(nothing happened)'])].join('\n');
  }

  /** Is this hub entry news for the session calling (wait_for_events' filter)? Not the AI's own doing (heavy
   *  mode: another session's actions are news), and each heavy role hears its own part (heavy.ts routes). */
  function hears(e: HubEvent, includeOwn = false): boolean {
    const { role, key } = me();
    const heavy = isHeavy(st()) && role !== 'main';
    const mine = own.has(e.n) && (!heavy || (ownBy.get(e.n) ?? key) === key);
    return (includeOwn || !mine || jobFinished(e)) && routes(st(), role, e, sessions.has('dispatch')); // a helper's finished job counts even on the same connection
  }
  /** Rules results that only went to the log after log line `l0` (not the AI's own; say/narr/roll come as events).
   *  Heavy: workers get none, the dispatcher only system lines (DM requests). Rules results logged as 'roll'
   *  (attack hits/misses, spell saves) count too: only plain dice rolls come as events. */
  function logsAfter(l0: number): LogEntry[] {
    const { role } = me();
    const heavy = isHeavy(st()) && role !== 'main';
    if (heavy && role === 'worker') return [];
    return st().log.filter(e => e.n > l0 && !e.ai && (heavy && role === 'dispatch' ? e.kind === 'sys' : e.kind === 'act' || e.kind === 'sys' || (e.kind === 'roll' && e.key !== 'log.roll')));
  }
  /** News -> lines. A damage/miss event whose log line already says it ("X takes 7 fire damage") would read as a second hit. */
  function newsLines(got: HubEvent[], logs: LogEntry[]): string[] {
    const logText = logs.map(e => e.text).join(' | ');
    const evs = got.filter(e => {
      const ev = e.kind === 'event' ? (e.event as GameEvent) : undefined;
      return ev?.type !== 'damage' || !logText.includes(nameById(st(), ev.token));
    });
    return [...compact(st(), evs), ...logs.map(e => fmtLog(e, st()))];
  }
  /** What goes with the news: the memory of the ones talking, past rulings like a new gambit, the sight warning. */
  function newsContext(got: HubEvent[], logs: LogEntry[]): string[] {
    const lines = memCtx.lines(st(), talkersIn(st(), got)); // what the ones talking remember
    for (const e of logs) { // a new gambit ("Wen tries ..."): the past rulings most like it (server/dmtools.ts)
      const like = e.key === 'log.tries' ? rulingsLine(st(), String(e.params?.text ?? '')) : '';
      if (like) lines.push(like);
    }
    const warn = sightNote(got.some(e => (e.action as { type?: string } | undefined)?.type === 'startCombat')); // a fight the DM started
    if (warn) lines.push(warn);
    return lines;
  }

  /** For the app-run AI DM (server/aidm.ts): what wait_for_events would hand over after the cursor, right now
   *  (no waiting), as the main session hears it. */
  function newsAfter(c: { hub: number; log: number }) {
    return { got: hub.since(c.hub).filter(e => hears(e)), logs: logsAfter(c.log), cursor: { hub: hub.last, log: st().logN } };
  }

  // a static import: the desktop app runs one bundled file (desktop/build.ts) with no shared/hotbar.ts next to
  // it; the old import by URL failed there every time, so the AI DM got no hotbar and use_action took no names
  const hotbarOf = (charId: string): Hotbar => hotbarFor(st(), charId);

  const tokArg = z.string().describe('Token id or name (unique prefix ok)');
  const charArg = z.string().describe('Character id or name, or its token');
  const REMEMBER_ARG = z.string().optional().describe("One short fact the speaker will remember, saved like remember in the same call: only what changes how they treat the party (a promise, a debt, a gift, an insult, a secret told), not what was said. A promise or a debt (\"promised\", \"owes\") is pinned by itself. Leave it out when nothing changed or their memory already has it");
  const ABOUT_ARG = z.array(z.string()).optional().describe('Who the remembered fact is about (PC names), when not the one spoken to');
  const USE_ARG = z.string().optional().describe('What players can do with it, "|" between choices ("Inspect the falling leaves|Touch the bark"): shown in their right-click menu, a pick comes to you as a try-something');
  const TAGS_ARG = z.array(z.string()).optional().describe('Topic words for the remembered fact ("wagon", "mines"), to find it by later; promise / debt / kept are added by themselves');
  /** Resolves a list of token names/ids; the first unknown one is the error. */
  const tokenIds = (qs: string[] | undefined): string[] | string | undefined => {
    if (!qs?.length) return undefined;
    const ids: string[] = [];
    for (const q of qs) {
      const t = findToken(q);
      if (err(t)) return t;
      ids.push(t.id);
    }
    return ids;
  };

  const tools: ToolDef[] = [
    ...libraryTools({ run, st, pick, findChar }), // create_npc, update_npc, ai_request_done
    ...shopTools({ run, st, findChar, pick }), // shop, list_shops, list_items, give_item, give_gold, loot_pile, equip
    ...handoutTools({ run, st, storeMap }), // handout
    ...mapTools({ run, st, pick, mapFile }), // view_map, suggest_walls, set_walls, set_doors
    ...areaTools({ run, st, pick }), // set_area, remove_area
    ...encounterTools({ run, st, pick }), // prepare_encounter, edit_encounter, list_encounters, remove_encounter, start_encounter
    ...rewardTools({ run, st, findChar }), // reward, reward_draft
    ...journalTools({ run, st, pick }), // add_quest, update_quest, complete_objective, journal_entry, read_log
    ...lobbyTools({ run, st, campaigns }), // approve_player, deny_player, list/switch/create_campaign
    ...partyTools({ run, st, findChar, pick }), // create_pc, grant_level, encounter, assign_battle
    ...jobTools({ run, st }), // job_create, job_list, job_take, job_done, job_fail
    ...askTools({ run, st, hub, mine: n => own.add(n) }), // ask_dm (every AI role: NPC_TOOLS)
    ...memoryTools({ run, st, findChar, pick, seen: key => memCtx.seen(st(), key) }), // remember, feel, recall, forget (NPC_TOOLS too)
    ...dmTools({ run, st, pick }), // read_topic, close_topic, ruling, search_rulings
    ...streamTools({ stream, st, findChar }), // chat_vote, chat_name (Twitch chat, server/stream.ts)
    {
      name: 'look_at_table',
      description: 'Compact table summary: scene + grid, tokens (cell, side, HP, conditions; a fine-grid scene says so: 1 ft cells), named areas, a "Where" line per creature from the engine (area, next to, nearest foes with feet, whether they see it, its cover from them, light: use it for distance, sight and cover), prepared fights with triggers, combat turn/order, party with who plays each PC (unclaimed = you play it), queue, talk, note topics (title + newest line) and DM notes (newest part), who has a memory (recall), recent log, AI role. Start here: the first call also brings the rest of your rules, and the new ones after the DM changes the AI role or mode.',
      shape: {},
      fn: () => [look(), rulesNote()].filter(Boolean).join('\n\n'), // the table first (its first line is the header), then any rules
    },
    {
      name: 'wait_for_events',
      description: 'Long-poll what players and the DM do (speech, moves, rolls, hotbar uses, gambits (creative actions), talk replies, turns, damage, rules results, and "DM tells you" instructions from the human DM: do those first, then reply_dm; "DM answered your question" for ask_dm; "Twitch chat ..." lines when streaming: vote results, cheers, a complication to weave in). Pass the `since` from the previous answer; returns as soon as something happens or after timeout_s. Your own actions are left out. Loop on it between your actions.',
      shape: {
        since: z.union([z.string(), z.number()]).optional().describe('Cursor "hub:log" from the last answer or look_at_table; omit on the first call'),
        timeout_s: z.number().optional().describe('1-50, default 25'),
        include_own: z.boolean().optional().describe('Also list events your own actions caused'),
      },
      fn: waitEvents,
    },
    {
      name: 'say',
      description: 'Speech bubble: an NPC/monster (or a PC you play) talks. token = who speaks; as = a speaker name without a token. A hidden token that speaks is revealed on the map (players see who talks): keep a character hidden by not letting it speak yet, or narrate a voice from the dark instead. Keep it short (one or two sentences). An action goes between asterisks, a few words ("*nods* Fine."): shown apart from the speech. No quote marks around the words: the bubble shows them as speech.',
      shape: { token: tokArg.optional(), as: z.string().optional(), text: z.string(), to: tokArg.optional().describe('Who it is said to (a PC\'s token or name): their player is woken to answer, and remember= is about them. Leave it out for the whole group'), remember: REMEMBER_ARG, about: ABOUT_ARG, tags: TAGS_ARG },
      fn: a => {
        if (placeholder(a.text)) return placeholder(a.text);
        let token: string | undefined, to: string | undefined;
        if (a.token) {
          const t = findToken(a.token);
          if (err(t)) return t;
          token = t.id;
        }
        if (a.to) {
          const t = findToken(a.to);
          if (err(t)) return t;
          to = t.id;
        }
        const r = run('say', { token, as: a.as, text: a.text, to });
        if (r.startsWith('Refused')) return r;
        const s = st(), toks = s.scenes[s.activeScene]?.tokens || {};
        // as= another name than the token's character (an orc speaking from Sherry's token): the voice and the note
        // follow the name, never the token's character (session 3 put Sherry's voice on an orc)
        const tokChar = token ? toks[token]?.charId : undefined;
        const asOther = !!a.as && !!tokChar && s.characters[tokChar]?.sheet.name.toLowerCase() !== a.as.trim().toLowerCase();
        const charId = asOther ? speakerByName(a.as!) : tokChar || (a.as ? speakerByName(a.as) : undefined);
        // the one spoken to: given, else the PC of the open conversation this speaker is having
        const toChar = (to && toks[to]?.charId) || (s.talk && !s.talk.end && charId && s.characters[charId]?.sheet.name.toLowerCase() === s.talk.npc.toLowerCase() ? s.talk.to : undefined);
        const voice = voiceLine(s, { charId, name: a.as }); // NPC voices (server/dmtools.ts)
        // what the speaker (and the one spoken to) remember, the first time they speak in a while, as talk shows it
        const keys = [charId, toChar].map(id => id && memTarget(s, id)?.key).filter((k): k is string => !!k);
        const mem = memCtx.lines(s, [...new Set(keys)]); // before the note marks the speaker's memory seen
        return [r, voice, ...mem, noteFor(charId, a.as, a.remember, toChar, a.about, a.tags)].filter(Boolean).join('\n');
      },
    },
    {
      name: 'narrate',
      description: 'Narration for the whole table (banner + log). Big moments only: scene openings, reveals, a boss falling. 1-3 sentences. banner:false = log only.',
      shape: { text: z.string(), banner: z.boolean().optional() },
      fn: a => placeholder(a.text) || run('narrate', { text: a.text, banner: a.banner }),
    },
    {
      name: 'set_time',
      description: 'The time of day everyone sees at the top of the screen ("Day 3 · Evening"); a change is announced on every screen and logged. Use it when time passes in the story: travel, rests, the next day. of = a preset; text = your own words instead (max 40 characters, e.g. "Late at night"); day = the day number (1+), add_days = move it on (1 = the next day); step = move the time of day on that many slots (dawn, morning, noon, afternoon, evening, night, midnight; past midnight it rolls over to the next day); date = set the day by its date on the campaign calendar (set_calendar; month = name or number). Fields left out stay; text "" drops your words, day 0 drops the day; clear = no banner. The calendar clock in the corner of every screen shows it with a flourish.',
      shape: {
        of: z.enum(TIME_OF).optional(),
        text: z.string().optional(),
        day: z.number().int().optional(),
        add_days: z.number().int().optional(),
        step: z.number().int().optional(),
        date: z.object({ month: z.union([z.string(), z.number().int()]), date: z.number().int(), year: z.number().int().optional() }).optional(),
        clear: z.boolean().optional(),
      },
      fn: a => {
        const r = run('setTime', { of: a.of, text: a.text, day: a.day, addDays: a.add_days, step: a.step, date: a.date, clear: a.clear });
        return r.startsWith('Refused') ? r : `${r === 'ok' ? 'No change.' : r}\n${timeLine(st().time)}`;
      },
    },
    {
      name: 'set_calendar',
      description: 'The campaign calendar the clock shows (replaces the whole calendar; clear = back to a plain "Day N"). weekdays = names in order (day 1 is the first); months = [{name, days}] in order (the year counts up after the last); year = the year of day 1; era = a label after the year ("DR"). Then set_time date moves to a date. Not announced.',
      shape: {
        weekdays: z.array(z.string()).optional(),
        months: z.array(z.object({ name: z.string(), days: z.number().int() })).optional(),
        year: z.number().int().optional(),
        era: z.string().optional(),
        clear: z.boolean().optional(),
      },
      fn: a => {
        const r = run('setCalendar', { weekdays: a.weekdays, months: a.months, year: a.year, era: a.era, clear: a.clear });
        return r.startsWith('Refused') ? r : `${calendarLine(st().time) || 'Calendar: none (plain day numbers)'}\n${timeLine(st().time)}`;
      },
    },
    {
      name: 'move_token',
      description: 'Move a token to x,y (its top-left square; on a fine-grid scene the 1 ft cell, a medium token covers 5x5) (players see it walk), or into a named area (area="the bar": a free spot in it, nearest its middle). NPCs, monsters and PCs you play; human PCs only when the story forces it. In a fight a creature in the order moves like a player: only on its own turn and within its movement left (speed, difficult ground costs double, Dash doubles it); only when the story truly needs more (a creature thrown, swept away, a scripted entrance) give force=true with a short reason (shown to the human DM only).',
      shape: { token: tokArg, x: z.number().int().optional(), y: z.number().int().optional(), area: z.string().optional(), force: z.boolean().optional().describe('in a fight: move past the movement limit or off its turn (needs reason)'), reason: z.string().optional().describe('why force is needed, a few words') },
      fn: a => {
        const t = findToken(a.token);
        if (err(t)) return t;
        if (a.force && !a.reason?.trim()) return 'Refused: force needs a reason (a few words why it must move past its movement)';
        const to = a.area ? areaSpot(st(), t, a.area) : a.x !== undefined && a.y !== undefined ? { x: a.x, y: a.y } : 'Give x and y, or area';
        return err(to) ? to : run('move', { token: t.id, x: to.x, y: to.y, ...(a.force ? { force: true, reason: a.reason } : {}) });
      },
    },
    {
      name: 'roll_dice',
      description: 'Roll dice on the server ("1d20+5", "2d6+3"). Shown to everyone unless secret. as = who rolls (shown name). Never invent rolls.',
      shape: { expr: z.string(), label: z.string().optional(), secret: z.boolean().optional(), as: z.string().optional(), adv: z.number().int().optional().describe('1 advantage, -1 disadvantage') },
      fn: a => run('roll', a),
    },
    {
      name: 'set_hp',
      description: 'Set HP (hp) or change it (delta: -5 damage, +4 healing; potions, traps, effects you resolved). Hotbar and monster_turn already apply their own damage.',
      shape: { token: tokArg.optional(), char: charArg.optional(), hp: z.number().int().optional(), delta: z.number().int().optional(), temp: z.number().int().optional() },
      fn: a => {
        const c = findChar(a.char || a.token);
        if (err(c)) return c;
        if (a.hp === undefined && a.delta === undefined && a.temp === undefined) return 'Give hp, delta or temp';
        const r = run('setHp', { char: c.id, hp: a.hp, delta: a.delta, temp: a.temp });
        const hp = st().characters[c.id]?.sheet.hp;
        return r.startsWith('Refused') || !hp ? r : `${r === 'ok' ? '' : r + '\n'}${c.sheet.name}: ${hp.cur}/${hp.max} hp`;
      },
    },
    {
      name: 'place_token',
      description: 'Put an NPC library entry (copies are numbered, each with own HP) or an existing character (PC) on the map at x,y. hidden = only the DM sees it. name_from_chat = name the new copy after a Twitch viewer from the !join pool (background NPCs only). See list_npcs.',
      shape: { libraryId: z.string().optional().describe('Library id or name'), charId: z.string().optional().describe('Character id or name'), x: z.number().int(), y: z.number().int(), hidden: z.boolean().optional(), name_from_chat: z.boolean().optional() },
      fn: a => {
        const s = st();
        if (a.libraryId) {
          const tpl = pick(Object.values(s.library), a.libraryId, t => t.id, t => t.sheet.name, 'NPC');
          if (err(tpl)) return tpl;
          const r = run('placeToken', { libraryId: tpl.id, x: a.x, y: a.y, hidden: a.hidden });
          if (!a.name_from_chat || r.startsWith('Refused')) return r;
          const made = Object.values(st().characters).filter(c => c.libraryId === tpl.id).at(-1);
          const named = stream && made ? stream.takeName(made.id, 'ai') : 'Twitch chat is not set up on this server';
          return `${r}\n${typeof named === 'string' ? `No name from chat: ${named}` : `Named ${named.name} (a viewer's name from the pool)`}`;
        }
        if (!a.charId) return 'Give libraryId or charId';
        const c = findChar(a.charId);
        return err(c) ? c : run('placeToken', { charId: c.id, x: a.x, y: a.y, hidden: a.hidden });
      },
    },
    {
      name: 'list_objects',
      description: 'The object catalog: map objects you can put on the map with place_object (beds, crates, barrels, tables, doors, stalls, wells, carts, bushes, lanterns...). Each takes one square; block full = blocks movement and sight, low = blocks movement and gives half cover; movable = players can push it; hp = it can be broken. query filters by id, name, kind or set (keep, town).',
      shape: { query: z.string().optional() },
      fn: a => {
        const q = (a.query || '').toLowerCase();
        const list = objectCatalog().filter(o => !q || [o.id, o.name, o.kind, o.set || ''].some(v => v.toLowerCase().includes(q)));
        return list.length ? list.map(objectLine).join('\n') : q ? `No catalog object matches "${a.query}"` : 'The object catalog is empty';
      },
    },
    {
      name: 'place_object',
      description: 'Put a catalog object (see list_objects; id or name) on the map at x,y: furniture, clutter, a door in a doorway (then set_doors that square so it opens and closes). One square each; remove_token takes it away.',
      shape: { object: z.string().describe('Catalog id or name'), x: z.number().int(), y: z.number().int(), hidden: z.boolean().optional(), use: USE_ARG },
      fn: a => {
        const o = pick(objectCatalog(), a.object, x => x.id, x => x.name, 'object');
        if (err(o)) return o;
        const before = new Set(Object.keys(st().scenes[st().activeScene]?.tokens || {}));
        const r = run('placeToken', { name: o.name, x: a.x, y: a.y, hidden: a.hidden, prop: objectProp(o) });
        const id = Object.keys(st().scenes[st().activeScene]?.tokens || {}).find(k => !before.has(k));
        if (a.use && id && !r.startsWith('Refused')) run('updateToken', { token: id, use: a.use });
        return r;
      },
    },
    {
      name: 'object_use',
      description: 'What players can do with a map object (a tree to inspect, a lever, a well): each choice shows in their right-click menu on it, and picking one comes to you as a try-something to rule. Set it on anything the story wants them to interact with. Every object also offers Examine by itself.',
      shape: { token: tokArg.describe('The object\'s token id or name'), use: z.string().describe('Choices, "|" between them: "Inspect the falling leaves|Touch the bark". Empty clears them') },
      fn: a => {
        const t = findToken(a.token);
        if (err(t)) return t;
        if (!t.prop) return `${t.name || t.id} is not a map object`;
        const r = run('updateToken', { token: t.id, use: a.use });
        return r.startsWith('Refused') ? r : a.use.trim() ? `${t.name || t.id} (${t.id}) offers: ${String(a.use).split('|').map((x: string) => x.trim()).filter(Boolean).join(' / ')}` : `${t.name || t.id}: choices cleared`;
      },
    },
    {
      name: 'remove_token',
      description: 'Take a token off the map (and out of the initiative order).',
      shape: { token: tokArg },
      fn: a => {
        const t = findToken(a.token);
        return err(t) ? t : run('removeToken', { token: t.id });
      },
    },
    {
      name: 'reveal',
      description: 'Show a hidden token to the players (hidden:true hides it again).',
      shape: { token: tokArg, hidden: z.boolean().optional() },
      fn: a => {
        const t = findToken(a.token);
        return err(t) ? t : run('updateToken', { token: t.id, hidden: !!a.hidden });
      },
    },
    {
      name: 'scene',
      description: 'Switch everyone to another scene (id or name; see list_scenes). Not during a fight. bring_party (default true) moves the PCs on the current scene along, placed together at the new scene\'s entry (set_entry) or else near its middle; false leaves them behind. With players online (and the DM\'s "Players confirm scene changes" setting on) it waits until they all press Ready, then changes by itself; now=true goes at once.',
      shape: { id: z.string(), bring_party: z.boolean().optional(), now: z.boolean().optional() },
      fn: a => {
        const sc = pick(Object.values(st().scenes), a.id, x => x.id, x => x.name, 'scene');
        return err(sc) ? sc : withWait(run('scene', { id: sc.id, party: a.bring_party !== false, now: !!a.now }));
      },
    },
    {
      name: 'set_entry',
      description: 'Mark where the party arrives on a scene (default: the active one) when you switch to it with bring_party: entry="x,y"; entry="" clears it (then they arrive near the middle).',
      shape: { scene: z.string().optional(), entry: z.string() },
      fn: a => {
        const sc = a.scene ? pick(Object.values(st().scenes), a.scene, x => x.id, x => x.name, 'scene') : st().scenes[st().activeScene];
        if (!sc) return 'Refused: no scene';
        return err(sc) ? sc : run('sceneUpdate', { id: sc.id, entry: a.entry });
      },
    },
    {
      name: 'list_npcs',
      description: 'NPC library (id, name, side, AC/HP, attacks, voice, secrets) and PCs not on the map.',
      shape: {},
      fn: () => {
        const s = st();
        const L = Object.values(s.library).map(t => {
          const sh = t.sheet;
          const atk = sh.attacks.map(x => `${x.name} +${x.bonus} ${x.damage}`).join(', ');
          return `- ${sh.name} (${t.id}) ${t.side} AC${sh.ac} HP${sh.hp.max}${atk ? ` | ${atk}` : ''}${t.voice ? ` | voice: ${cut(t.voice, 80)}` : ''}${t.secrets ? ` | secret: ${cut(t.secrets, 120)}` : ''}`;
        });
        const on = new Set(tokensOf(s).map(t => t.charId));
        const off = Object.values(s.characters).filter(c => c.kind === 'pc' && !on.has(c.id));
        return [`Library (${L.length}):`, ...L, off.length ? `PCs not on the map: ${off.map(c => `${c.sheet.name} (${c.id})`).join(', ')}` : 'All PCs are on the map.'].join('\n');
      },
    },
    {
      name: 'list_scenes',
      description: 'Scenes of the campaign (id, name, size, tokens) and which is active.',
      shape: {},
      fn: () => {
        const s = st();
        return Object.values(s.scenes).map(sc => `- ${sc.name} (${sc.id}) ${sc.grid.cols}x${sc.grid.rows}, ${Object.keys(sc.tokens).length} tokens${sc.id === s.activeScene ? ' ACTIVE' : ''}${sc.notes ? ` | ${cut(sc.notes, 100)}` : ''}`).join('\n') || 'No scenes';
      },
    },
    {
      name: 'note',
      description: 'Append a line to the DM notes: general (campaign), a scene\'s (scene=id/name), or a topic (topic="The mayor\'s secret": made when new). Topics keep secrets and plot threads apart so they never scroll away: look_at_table lists every open topic with its newest line, read_topic shows one in full, close_topic when resolved. DM-only.',
      shape: { text: z.string(), scene: z.string().optional(), topic: z.string().optional().describe('Topic title or id; a new title makes a topic') },
      fn: a => {
        const s = st();
        if (a.topic) {
          if (a.scene) return 'Give topic or scene, not both';
          const r = run('topicNote', { topic: a.topic, text: a.text });
          if (r.startsWith('Refused')) return r;
          const x = findTopic(st(), a.topic);
          return x ? `Noted in ${x.title} (${x.id})${x.closed ? ' (closed: close_topic open=true reopens it)' : ''}` : r;
        }
        if (a.scene) {
          const sc = pick(Object.values(s.scenes), a.scene, x => x.id, x => x.name, 'scene');
          if (err(sc)) return sc;
          return run('notes', { scene: sc.id, text: [sc.notes, a.text].filter(Boolean).join('\n') });
        }
        return run('notes', { text: [s.notes, a.text].filter(Boolean).join('\n') });
      },
    },
    {
      name: 'set_fog',
      description: 'Fog of war on the active scene: players see the map and their PCs but no NPC tokens under the fog. all="hide" covers the map, all="reveal" lifts the fog; then reveal / hide squares (1 ft cells on a fine-grid scene; "x,y" or rectangles {x,y,w,h}). On maps with walls or darkness the fog lifts by itself where the PCs see and explored squares stay open; auto=false makes it manual (only you reveal), auto=true turns that back on.',
      shape: (() => {
        const sq = z.array(z.union([z.string(), z.object({ x: z.number().int(), y: z.number().int(), w: z.number().int().optional(), h: z.number().int().optional() })]));
        return { all: z.enum(['hide', 'reveal']).optional(), reveal: sq.optional(), hide: sq.optional(), auto: z.boolean().optional() };
      })(),
      fn: a => {
        type Sq = string | { x: number; y: number; w?: number; h?: number };
        const expand = (l?: Sq[]) => l?.flatMap(q => {
          if (typeof q === 'string') return [q];
          const out: string[] = [];
          for (let j = 0; j < Math.min(1000, q.h ?? 1); j++) for (let i = 0; i < Math.min(1000, q.w ?? 1); i++) out.push(`${q.x + i},${q.y + j}`);
          return out;
        });
        return run('fog', { all: a.all, reveal: expand(a.reveal), hide: expand(a.hide), auto: a.auto });
      },
    },
    {
      name: 'set_light',
      description: 'Light on the active scene: level bright (default), dim or dark. In the dark, players see only what their PCs light (torch/lantern in the inventory, a "light" condition) or see with darkvision; walls block sight. add={x,y,bright?,dim?} places a light (feet, default 20/20), remove="x,y" or a light id takes one away, clear=true removes all.',
      shape: { level: z.enum(['bright', 'dim', 'dark']).optional(), add: z.object({ x: z.number().int(), y: z.number().int(), bright: z.number().optional(), dim: z.number().optional() }).optional(), remove: z.string().optional(), clear: z.boolean().optional() },
      fn: a => run('light', a),
    },
    {
      name: 'set_surface',
      description:
        'Surfaces on the ground of the active scene (only while the DM has the table rule "Fire, water, ice, grease, oil and acid on the ground" on; spells and thrown flasks also leave them by themselves). ' +
        'kind = fire | water | ice | grease | oil | acid | steam puts it on the cells (it reacts with what is there: fire on grease or oil lights the whole patch, fire on water or ice makes steam, water on fire puts it out). ' +
        'element = fire | cold | lightning sets off the ground there without leaving anything: fire lights grease/oil (a torch dropped in oil), cold freezes the whole pool (creatures in it: DEX save or restrained), lightning hits everyone standing in the pool (CON save, 2d6). ' +
        'Cells: "x,y", "x1,y1-x2,y2" (a line), {x,y,w,h} (a rectangle) and/or around={x,y,radius_ft}. rounds = how long it lasts (default: fire 3, steam 2, acid 3, the rest 10); dc = the save DC (default 10). remove = cells to clear, clear=true clears the scene. ' +
        'Effects: fire 1d6 and acid 1d4 damage to anyone entering or starting a turn in it; ice and grease: difficult terrain, DEX save or prone; steam blocks sight. look_at_table lists them.',
      shape: (() => {
        const cells = z.array(z.union([z.string(), z.object({ x: z.number().int(), y: z.number().int(), w: z.number().int().optional(), h: z.number().int().optional() })]));
        return {
          kind: z.enum(SURFACE_KINDS as [SurfaceKind, ...SurfaceKind[]]).optional(), element: z.enum(['fire', 'cold', 'lightning']).optional(),
          cells: cells.optional(), around: z.object({ x: z.number().int(), y: z.number().int(), radius_ft: z.number() }).optional(),
          rounds: z.number().int().optional(), dc: z.number().int().optional(), remove: cells.optional(), clear: z.boolean().optional(),
        };
      })(),
      fn: a => {
        const sc = st().scenes[st().activeScene];
        if (!sc) return 'No scene open';
        const flat = (l?: (string | { x: number; y: number; w?: number; h?: number })[]) => {
          const r = shapesCells(l, sc.grid.cols, sc.grid.rows);
          return typeof r === 'string' ? r : r.flat();
        };
        const cells = flat(a.cells), remove = flat(a.remove);
        if (typeof cells === 'string') return `Refused: ${cells}`;
        if (typeof remove === 'string') return `Refused: ${remove}`;
        if (a.around) {
          const { x, y, radius_ft } = a.around, f = sc.grid.feet || 5, n = Math.ceil(radius_ft / f);
          for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) if (Math.hypot(i, j) * f <= radius_ft + 0.01 && x + i >= 0 && y + j >= 0 && x + i < sc.grid.cols && y + j < sc.grid.rows) cells.push(`${x + i},${y + j}`);
        }
        const out = run('surface', { kind: a.kind, element: a.element, cells: cells.length ? [...new Set(cells)] : undefined, rounds: a.rounds, dc: a.dc, remove: remove.length ? remove : undefined, clear: a.clear });
        if (out.startsWith('Refused')) return out;
        return `${out}\n${surfaceLine(st()) || 'Surfaces: none'}`;
      },
    },
    {
      name: 'map_blockout',
      description:
        'Prepare a new battle map for the human DM to paint in ChatGPT (docs/map-workflow.md). Write the layout as text, one character per 5 ft square, 24 columns x 16 rows (ChatGPT\'s 1536x1024 picture): ' + LAYOUT_HELP + '. ' +
        'The picture is painted EMPTY (walls, houses, floor, ground); every object character becomes a catalog map object placed on it afterwards (one square each, with collision). Keep objects out of the square right north of a house: its roof hides it. ' +
        'The server draws the blockout and keeps it with a style sample (a crop of style_scene\'s map, default the active scene) and the ChatGPT prompt as a paint pack. The DM copies them into ChatGPT from Scenes > Paint packs and pastes the painting back; then the scene is built by itself (walls, doors, wall overlay, objects), not activated. ' +
        'look = one sentence on what the place looks like (materials, mood, era) for the prompt; outside = what lies past the edge (x for interiors and caves, default grass); sets = catalog looks for the objects, first wins (list_objects shows them). Then tell the DM with reply_dm.',
      shape: {
        name: z.string(),
        layout: z.union([z.string(), z.array(z.string())]).describe('Rows top to bottom (a string with line breaks, or one string per row)'),
        look: z.string().optional(),
        outside: z.string().optional(),
        style_scene: z.string().optional().describe('Scene id or name whose map gives the style sample'),
        sets: z.array(z.string()).optional(),
      },
      fn: async a => {
        if (!packDir) return 'Refused: paint packs are not set up on this server';
        const s = st(), q = a.style_scene ? pick(Object.values(s.scenes), a.style_scene, x => x.id, x => x.name, 'scene') : s.scenes[s.activeScene];
        if (typeof q === 'string') return q;
        const file = q?.map?.url && mapFile?.(q.map.url);
        const meta = await makePack(packDir(), { name: a.name, layout: Array.isArray(a.layout) ? a.layout.join('\n') : a.layout, look: a.look, outside: a.outside, sets: a.sets, style: file ? fs.readFileSync(file) : undefined });
        if (typeof meta === 'string') return `Refused: ${meta}`;
        const objects = (JSON.parse(fs.readFileSync(path.join(packDir(), meta.id, 'blockout.json'), 'utf8')) as BlockoutData).objects.length;
        return `Paint pack ${meta.id} ready: ${meta.cols}x${meta.rows} squares, ${objects} objects, ${meta.style ? `style from ${q?.name}` : 'no style sample (no map picture to crop)'}. The DM paints it from Scenes > Paint packs; the scene builds itself when the painting comes back. Tell the DM with reply_dm.`;
      },
    },
    {
      name: 'create_scene',
      description: 'Add a battle map scene from a picture you made or have: image_path (a PNG/JPEG/WEBP file on this machine) or image_base64, up to 25 MB. Grid: cols/rows = the squares the picture shows (the square size follows from the picture width), or grid_size in px with offset_x/offset_y; default 20 squares across. fine=true makes a fine grid (1 ft cells, free movement): cols/rows count feet, grid_size is px per foot (default 100 ft across). fog=true starts fully fogged, entry="x,y" is where the party arrives, activate=true switches to it (not during a fight; brings the party unless bring_party=false; with players online it waits for them to be ready like the scene tool, now=true goes at once); request=<id> answers a DM scene request. Then place the collision: view_map scene=<id> (check the grid fits the picture), suggest_walls scene=<id>, view_map again, fix with set_walls (lines, rectangles, remove), put doors on the gaps in walls with set_doors, view_map to verify. The DM can fine-tune the grid in Scenes > Edit grid.',
      shape: {
        name: z.string(), image_path: z.string().optional(), image_base64: z.string().optional(),
        cols: z.number().int().optional(), rows: z.number().int().optional(), grid_size: z.number().optional(),
        offset_x: z.number().optional(), offset_y: z.number().optional(), feet: z.number().optional(),
        fog: z.boolean().optional(), activate: z.boolean().optional(), request: z.string().optional(),
        entry: z.string().optional(), bring_party: z.boolean().optional(), fine: z.boolean().optional(), now: z.boolean().optional(),
      },
      fn: a => {
        if (!storeMap) return 'Refused: map uploads are not set up on this server';
        if (a.request && !st().requests?.some(r => r.id === a.request && r.status === 'open')) return `Refused: no open request "${a.request}"`;
        let bytes: Buffer;
        if (a.image_path) {
          const f = String(a.image_path);
          if (!fs.existsSync(f) || !fs.statSync(f).isFile()) return `Refused: no file at ${f}`;
          if (fs.statSync(f).size > MAP_MAX_BYTES) return 'Refused: map pictures are limited to 25 MB';
          bytes = fs.readFileSync(f);
        } else if (a.image_base64) bytes = Buffer.from(String(a.image_base64).replace(/^data:[^,]*,/, ''), 'base64');
        else return 'Refused: give image_path or image_base64';
        const map = storeMap(bytes, a.name);
        if (err(map)) return `Refused: ${map}`;
        const cols = a.cols ?? (a.grid_size ? undefined : a.fine ? 100 : 20);
        const size = a.grid_size ?? Math.floor(Math.min(map.w / cols!, a.rows ? map.h / a.rows : Infinity));
        const grid = { size, offsetX: a.offset_x, offsetY: a.offset_y, feet: a.fine ? 1 : a.feet, cols: a.cols, rows: a.rows };
        return withWait(run('sceneAdd', { name: a.name, map, grid, fog: a.fog, entry: a.entry, activate: a.activate, party: a.bring_party !== false, now: !!a.now, request: a.request }));
      },
    },
    {
      name: 'sfx',
      description: `Play a short sound effect for everyone at the table: ${SFX.join(', ')}. Use sparingly, at dramatic moments (a door, thunder, a clash of blades).`,
      shape: { name: z.enum(SFX) },
      fn: a => run('sfx', { name: a.name }),
    },
    {
      name: 'music',
      description: `Background music on every client, looping, crossfaded. Prefer track: real recorded-instrument songs: ${TRACKS.map(x => `${x.id} = ${x.use}`).join('; ')}. Or mood: one of ${PROCS.join(', ')} (simple synthesized loops; tavern = folk tune, dungeon = drone and drips, forest, battle = drums and bass), or src: an uploaded track ("/c/audio/<file>", the DM uploads them). stop: true ends the music. volume 0-1 (default 0.6). Change it when the scene's mood changes: a fight starts -> a battle track that fits it (vary them between fights; a boss gets cathedral-boss); it ends -> back to the place's music.`,
      shape: { track: z.enum(TRACK_IDS).optional(), mood: z.enum(PROCS).optional(), src: z.string().optional(), volume: z.number().min(0).max(1).optional(), stop: z.boolean().optional() },
      fn: a => run('music', a.stop ? { stop: true } : { src: a.src || (a.track ? `track:${a.track}` : a.mood ? `proc:${a.mood}` : ''), volume: a.volume }),
    },
    {
      name: 'ambience',
      description: `Ambience layers under the music (up to ${MAX_AMBIENCE} at once): mood one of ${PROCS.join(', ')} (rain, fire = crackling hearth, night = crickets, forest = birds and wind, dungeon = drips) or src an uploaded track. on: false turns that layer off; stop: true turns all off. volume 0-1 (default 0.5).`,
      shape: { mood: z.enum(PROCS).optional(), src: z.string().optional(), on: z.boolean().optional(), volume: z.number().min(0).max(1).optional(), stop: z.boolean().optional() },
      fn: a => run('ambience', a.stop ? { stop: true } : { src: a.src || (a.mood ? `proc:${a.mood}` : ''), on: a.on, volume: a.volume }),
    },
    {
      name: 'emote',
      description: `A creature emotes on the map (animation or an icon over its head, with a little sound): ${EMOTES.join(', ')}. Good for NPC reactions without words.`,
      shape: { token: tokArg, emote: z.enum(EMOTES) },
      fn: a => {
        const tk = findToken(a.token);
        return err(tk) ? tk : run('emote', { token: tk.id, emote: a.emote });
      },
    },
    // ---- combat (server/rules, see shared/rules-api.ts)
    {
      name: 'start_combat',
      description: "Start a fight: the engine rolls initiative for the listed tokens (default: every visible one) and starts round 1. Monsters only fight creatures on another side: set_side enemy for whoever fights the party first (a fight of the party against only neutral creatures turns them hostile by itself). Two NPC groups fighting each other: act setSide {char, side, team} with a different team per group (creatures that both have a team fight when the teams differ). In a creature's lair: act sceneUpdate {id, lair: true} (its lair actions then go off on initiative 20). Legendary actions, recharge rolls and loot piles of the dead happen by themselves. Then set_tactics once. Check the enemies with encounter before (the table's difficulty setting is the target); the result rates the fight, and when it says easier than the setting (below the target) call scale_fight (no arguments) right away, before the first enemy turn. Also switch the music to a battle track (music track=...). surprised = the tokens caught unaware (an ambush): no move or action on their first turn, no reaction until it ends; [] = nobody. Without it, creatures whose every foe is hidden (hidden tokens, Hide) are surprised when their passive Perception is below the hidden foes' Stealth (the engine rolls it).",
      shape: { tokens: z.array(tokArg).optional(), surprised: z.array(tokArg).optional() },
      fn: a => {
        const ids = tokenIds(a.tokens);
        if (err(ids)) return ids;
        const surprised = a.surprised ? (a.surprised.length ? tokenIds(a.surprised) : []) : undefined;
        return surprised && err(surprised) ? surprised : run('startCombat', { tokens: ids, ...(surprised ? { surprised } : {}) });
      },
    },
    { name: 'next_turn', description: 'End the current turn and move to the next combatant.', shape: {}, fn: () => run('nextTurn') },
    { name: 'end_combat', description: "End the fight (clears initiative and turns). Then put the place's music back (music).", shape: {}, fn: () => run('endCombat') },
    {
      name: 'hotbar',
      description: "A character's action bar: entries (id, cost, target, range, damage, why disabled), slots, economy. Use before use_action.",
      shape: { char: charArg },
      fn: async a => {
        const c = findChar(a.char);
        if (err(c)) return c;
        const hb = hotbarOf(c.id);
        const e = hb.entries.map(x => `${x.id}: ${x.name} [${x.cost}, ${x.target}${x.count ? ' x' + x.count : ''}${x.rangeFt ? ` ${x.rangeFt}ft` : ''}${x.hit !== undefined ? ` +${x.hit}` : ''}${x.save ? ` ${x.save.ability} DC${x.save.dc}` : ''}${x.damage ? ` ${x.damage}` : ''}${x.uses ? ` ${x.uses.left}/${x.uses.max}` : ''}]${x.disabled ? ` (no: ${x.disabled})` : ''}${x.options ? ` item: ${x.options.map(o => `${o.id}=${o.name} ${o.rangeFt}/${o.longFt}ft +${o.hit} ${o.dmg}`).join('; ')}` : ''}${x.picks ? ` pick: ${x.picks.map(p => p.id).join('/')}` : ''}${(x.kind === 'spell' ? noteAsk(entrySpell(x.id)) : NOTE_ENTRIES[x.id]) ? ' note: say what it makes or does' : ''}`);
        const sl = hb.slots.map(x => `L${x.level} ${x.left}/${x.max}`).join(' ');
        const eco = hb.economy ? `action ${hb.economy.action ? 'yes' : 'no'}, bonus ${hb.economy.bonus ? 'yes' : 'no'}, moved ${hb.economy.moved}ft, creative ${hb.economy.creative}` : '';
        return [`${c.sheet.name}${hb.myTurn ? ' (their turn)' : ''}${hb.down ? ` DOWN saves ${hb.down.ok}/${hb.down.fail}` : ''}`, eco, sl && `Slots: ${sl}`, ...e].filter(Boolean).join('\n');
      },
    },
    {
      name: 'use_action',
      description: 'Play a PC you control (unclaimed) or an NPC through its hotbar, like a player: slots, uses and economy count, the engine rolls and applies the result. action = hotbar entry id or name; targets = tokens; at = [x,y] for areas; item = what to throw for Throw (an option id or name from hotbar: "spear", "oil", "nearby"), or the pick of a spell, feature or item (hotbar "pick:": the Chromatic Orb type, Enlarge or Reduce, the condition Lesser Restoration ends, Ring of the Ram charges); slot = spell slot level to upcast with (default the lowest); ritual = cast a ritual spell without a slot (out of a fight); note = for a spell marked "note:" in hotbar (Minor Illusion, Message, Suggestion...), what it makes, does or says, in a few words (logged). Rays/darts: list a target once per ray. A target out of range: it walks into range by itself (the shortest way), so do not move_token first; a target in range: it acts from where the PC stands (casters and archers stay back). Returns what happened.',
      shape: { char: charArg, action: z.string(), targets: z.array(tokArg).optional(), at: z.tuple([z.number().int(), z.number().int()]).optional(), item: z.string().optional(), slot: z.number().int().min(1).max(9).optional(), ritual: z.boolean().optional(), note: z.string().optional().describe(`What the spell makes, does or says (spells marked "note:"; up to ${NOTE_MAX} characters)`) },
      fn: async a => {
        const c = findChar(a.char);
        if (err(c)) return c;
        const s = st();
        const human = humanHolder(s, c); // battle extras too (offline, they fall back to you)
        if (human) return `${c.sheet.name} is played by ${human.name}: never act for them`;
        let action = a.action, item = a.item;
        const e = pick(hotbarOf(c.id).entries, a.action, x => x.id, x => x.name, 'hotbar entry');
        if (err(e)) return e;
        // like a player: in a fight only on its own turn (reactions any time) and within its economy; the engine
        // leaves the DM side unlimited, so the bar's own check (shared/hotbar.ts hotbarOf) is the AI's limit
        if (s.combat && e.disabled && !(a.ritual && e.ritual)) return `Refused: ${e.disabled}`;
        action = e.id;
        if (e.options && item) {
          const o = pick(e.options, item, x => x.id, x => x.name, 'thing to throw');
          if (err(o)) return o;
          item = o.id;
        }
        const targets = tokenIds(a.targets);
        if (err(targets)) return targets;
        return run('use', { char: c.id, action, targets, at: a.at, item, slot: a.slot, ritual: a.ritual, note: a.note });
      },
    },
    {
      name: 'ready_action',
      description: 'Ready (the action) for a creature you play: action = a hotbar entry (a weapon attack, a spell cast with an action, or Dash, Disengage, Dodge, Hide, Help, Grapple, Shove, Throw); trigger = reach (a foe moves within its reach), range (a foe comes within the entry\'s range), attacks (a foe, or creature, attacks), acts (creature acts on its turn), other (text: what it waits for; you fire it). It goes off with the reaction at the triggering creature before the creature\'s next turn (the engine stops a walk there); a readied spell spends its slot now and needs concentration. fire=true (DM side): the readied action of char goes off now at target (an "other" trigger came).',
      shape: { char: charArg, action: z.string().optional(), trigger: z.enum(['reach', 'range', 'attacks', 'acts', 'other']).optional(), creature: tokArg.optional(), text: z.string().optional(), item: z.string().optional(), slot: z.number().int().min(1).max(9).optional(), fire: z.boolean().optional(), target: tokArg.optional() },
      fn: a => {
        const c = findChar(a.char);
        if (err(c)) return c;
        if (a.fire) {
          const t = a.target ? findToken(a.target) : undefined;
          if (typeof t === 'string') return t;
          return run('readyFire', { char: c.id, ...(t ? { target: t.id } : {}) });
        }
        const human = humanHolder(st(), c);
        if (human) return `${c.sheet.name} is played by ${human.name}: never act for them`;
        if (!a.action || !a.trigger) return 'Give action and trigger';
        const e = pick(hotbarOf(c.id).entries, a.action, x => x.id, x => x.name, 'hotbar entry');
        if (err(e)) return e;
        const who = a.creature ? findToken(a.creature) : undefined;
        if (who !== undefined && err(who)) return who;
        return run('ready', { char: c.id, action: e.id, trigger: a.trigger, ...(who ? { who: who.id } : {}), ...(a.text ? { text: a.text } : {}), ...(a.item ? { item: a.item } : {}), ...(a.slot ? { slot: a.slot } : {}) });
      },
    },
    {
      name: 'set_exhaustion',
      description: 'A creature\'s exhaustion level 0-6 (level), or delta levels more or fewer (a forced march, no rest, a Frenzy): 1 disadvantage on ability checks, 2 half speed, 3 disadvantage on attacks and saves, 4 HP maximum halved, 5 speed 0, 6 death. A long rest takes one level off by itself.',
      shape: { char: charArg.optional(), token: tokArg.optional(), level: z.number().int().min(0).max(6).optional(), delta: z.number().int().optional() },
      fn: a => {
        const c = findChar(a.char || a.token);
        if (err(c)) return c;
        if (a.level === undefined && a.delta === undefined) return 'Give level or delta';
        return run('setExhaustion', { char: c.id, level: a.level, delta: a.delta });
      },
    },
    {
      name: 'monster_turn',
      description: "The engine plays the current NPC's whole turn from the fight's tactics (a given token must be the one whose turn it is; out of a fight any NPC): moves, attacks, applies damage, then ends the turn (next=false keeps it open, e.g. to add a say). Returns what happened and whose turn it is now; waiting: reaction means a player is deciding on a reaction (Shield): wait_for_events, then next_turn; noFoes means nobody hostile is left: end_combat. An engine-played PC at 0 HP rolls its death save.",
      shape: { token: tokArg.optional(), next: z.boolean().optional() },
      fn: a => {
        const next = a.next !== false; // one round trip per monster turn
        if (!a.token) return run('monsterTurn', { next });
        const t = findToken(a.token);
        return err(t) ? t : run('monsterTurn', { token: t.id, next });
      },
    },
    {
      name: 'set_tactics',
      description: 'Monster tactics for this fight (the enemies only: creatures on the party side ignore it), once at the start ("kobolds swarm the weakest, flee at half HP; the shaman stays back and casts"). The engine plays monster turns from it; without "weakest" or "casters" it already goes for a foe it reaches that is bloodied or concentrating before the nearest. Keywords: casters first, weakest, flee at half / below 30%, keep distance, hold, finish the downed, aggressive, skirmisher, support, boss, grapple (melee monsters grab their target first; a stat block feature naming grapple does the same).',
      shape: { text: z.string() },
      fn: a => run('tactics', { text: a.text }),
    },
    {
      name: 'rule',
      description: 'Rule on a queued gambit (a creative action) or a spell to rule on (what a player says their Minor Illusion, Message, Suggestion... makes or does; the spell is already cast) (queue id from look_at_table/events). allow:false refuses (say why in text). check = {skill or ability, dc} the engine rolls; damage = dice on success; conditions = what a success puts on targets (a tackle: prone, grappled), self_conditions = on the one who tried ("you both go down": prone); cost = what a gambit in a fight uses up, win or lose: action (default; a tackle, a shove, a trick), bonus, reaction or free. Apply the outcome you announce through these, not only in text. Decide fast; lock the DC before any roll. Past rulings like it come with the gambit (events, look_at_table): rule the same way unless the situation differs. The ruling is saved (search_rulings finds it later).',
      shape: {
        queue: z.string(),
        allow: z.boolean(),
        check: z.object({ skill: z.string().optional(), ability: z.string().optional(), dc: z.number().int() }).optional(),
        damage: z.string().optional(),
        targets: z.array(z.string()).optional().describe('tokens the damage and conditions hit (names or ids)'),
        conditions: z.array(z.string()).optional().describe('conditions a success puts on the targets: prone, grappled, restrained, blinded, frightened...'),
        self_conditions: z.array(z.string()).optional().describe('conditions a success puts on the one who tried'),
        cost: z.enum(['action', 'bonus', 'reaction', 'free']).optional().describe('what a gambit in a fight uses up (default action)'),
        text: z.string().optional(),
      },
      fn: a => {
        const targets: string[] = [];
        for (const q of a.targets || []) {
          const t = findToken(q);
          if (err(t)) return t;
          targets.push(t.id);
        }
        const q = st().queue.find(x => x.id === a.queue);
        const { conditions, self_conditions, ...rest } = a;
        const r = run('rule', { ...rest, conds: conditions, selfConds: self_conditions, targets: targets.length ? targets : undefined });
        if (r.startsWith('Refused') || (q?.kind !== 'creative' && q?.kind !== 'cast')) return r;
        const saved = st().rulings?.at(-1);
        return [r, saved ? `Saved as ruling ${saved.id}.` : '', rulingsLine(st(), q.text, saved?.id, 'Earlier rulings like it')].filter(Boolean).join('\n');
      },
    },
    {
      name: 'death_save',
      description: 'Roll a death save for a downed PC you play.',
      shape: { char: charArg },
      fn: a => {
        const c = findChar(a.char);
        if (err(c)) return c;
        const human = humanHolder(st(), c); // a human rolls their own (as use_action: never for them)
        return human ? `${c.sheet.name} is played by ${human.name}: never act for them` : run('deathSave', { char: c.id });
      },
    },
    {
      name: 'rest',
      description: 'Short or long rest: slots, feature uses come back; long: full HP and half the hit dice back. Short: creatures no human plays spend hit dice at once (until about full; listed in the result), online players get a card to spend theirs; the rest stays open until they are done (kind=end closes it). chars default: the whole party.',
      shape: { kind: z.enum(['short', 'long', 'end']), chars: z.array(charArg).optional() },
      fn: a => {
        if (a.kind === 'end') return run('restEnd');
        let chars: string[] | undefined;
        if (a.chars?.length) {
          chars = [];
          for (const q of a.chars) {
            const c = findChar(q);
            if (err(c)) return c;
            chars.push(c.id);
          }
        }
        const r = run('rest', { kind: a.kind, chars });
        if (r.startsWith('Refused')) return r;
        if (a.kind === 'long') return `${r}\n${timeLine(st().time)} (set_time if the rest moved it on)`;
        return `${r}\n${restLine(st()) || 'Hit dice: the short rest is done (nobody left to spend).'}`;
      },
    },
    {
      name: 'spend_hit_dice',
      description: 'Spend hit dice for a creature out of a fight (any time; during a short rest also gets Song of Rest): each die heals die + CON. Players spend their own on the rest card.',
      shape: { char: charArg, n: z.number().int().min(1).max(20).optional().describe('dice to spend (default 1)') },
      fn: a => {
        const c = findChar(a.char);
        return err(c) ? c : run('spendHitDice', { char: c.id, n: a.n ?? 1 });
      },
    },
    // ---- dialogue
    {
      name: 'talk',
      description: 'BG3-style conversation line: the NPC says `line`, the answering PC (`to`, default nearest player) gets 2-4 options (short, different tones; a skill + dc where the outcome is uncertain, DC locked now; end:true on a farewell option such as "Goodbye" or "See you": picking it ends the talk). The reply comes in wait_for_events; answer with the next talk. When the talk reaches its natural end, send the last line with end:true (no options: the window shows it, then closes by itself); talk_end closes it at once. Never leave the window open after a goodbye. When the line makes a promise, a debt, a gift, an insult or a secret told, add remember="<fact>" in the same call (about = the answering PC).',
      shape: {
        npc: z.string().describe('Speaker name'),
        token: tokArg.optional(),
        line: z.string(),
        to: charArg.optional(),
        options: z.array(z.object({ text: z.string(), skill: z.string().optional(), dc: z.number().int().optional(), end: z.boolean().optional().describe('A farewell: picking it ends the talk') })).max(5).optional(),
        end: z.boolean().optional().describe('The last line: no options, the window closes by itself after it is read'),
        remember: REMEMBER_ARG,
        about: ABOUT_ARG,
        tags: TAGS_ARG,
      },
      fn: a => {
        let token: string | undefined;
        let to: string | undefined;
        if (a.token) {
          const t = findToken(a.token);
          if (err(t)) return t;
          token = t.id;
        }
        if (a.to) {
          const c = findChar(a.to);
          if (err(c)) return c;
          // the one answering is a PC: a line "to" the speaker itself left a window nobody could answer
          if (c.kind !== 'pc') return `Refused: to = the PC who answers, not ${c.sheet.name} (PCs: ${Object.values(st().characters).filter(x => x.kind === 'pc').map(x => `${x.sheet.name} (${x.id})`).join(', ')})`;
          to = c.id;
        }
        const r = run('talk', { npc: a.npc, token, line: a.line, to, options: a.options, end: a.end });
        if (r.startsWith('Refused')) return r;
        // what the speaker and the one answering remember, once per conversation (server/memory.ts)
        const s = st(), npcId = (token && s.scenes[s.activeScene]?.tokens[token]?.charId) || Object.values(s.characters).find(c => c.sheet.name.toLowerCase() === String(a.npc).trim().toLowerCase())?.id;
        const keys = [npcId, s.talk?.to].map(id => id && memTarget(s, id)?.key).filter((k): k is string => !!k);
        const mem = memCtx.lines(s, [...new Set(keys)]); // before the note marks the speaker's memory seen
        return [r, voiceLine(s, { charId: npcId, name: a.npc }), ...mem, noteFor(npcId, a.npc, a.remember, to || s.talk?.to, a.about, a.tags), promiseHint(a)].filter(Boolean).join('\n');
      },
    },
    { name: 'talk_end', description: 'Close the conversation panel.', shape: {}, fn: () => run('talkEnd') },
    {
      name: 'reply_dm',
      description: 'Answer the human DM in your private DM chat (players never see it): confirm what you did for their instruction, or ask back when it is unclear. Short, plain words.',
      shape: { text: z.string() },
      fn: a => {
        const r = run('aiReply', { text: a.text });
        return r.startsWith('Refused') ? r : 'Sent to the DM.';
      },
    },
    {
      name: 'pass_to_live',
      description: 'Heavy mode, dispatcher: hand a play request to the live DM as one clear instruction ("Goblin boss taunts Wen, then attacks her next turn"; who, what, where). It wakes the live DM. Then tell the human DM with reply_dm ("passed to the DM").',
      shape: { text: z.string() },
      fn: a => {
        const text = String(a.text ?? '').trim().slice(0, 2000);
        if (!text) return 'Refused: say what the live DM should do';
        hub.push('pass', { text, from: me().name });
        return sessions.has('live') ? 'Passed to the live DM.' : 'Passed on, but no live DM is connected: it waits until one listens. Tell the human DM.';
      },
    },
    {
      name: 'act',
      description: 'Escape hatch: run any table action by type with its args (see shared/rules-api.ts), e.g. {type:"setConditions", args:{char, conditions}}. Ids, not names.',
      shape: { type: z.string(), args: z.record(z.string(), z.unknown()).optional() },
      fn: a => {
        const names = table.handlerNames();
        if (!names.includes(a.type)) return `Unknown action "${a.type}". Available: ${names.join(', ')}`;
        return run(a.type, a.args || {});
      },
    },
  ];

  /** Wraps a tool with the AI-role gate, metrics and error handling. */
  async function call(def: ToolDef, args: any, sess: Sess = MAIN): Promise<ToolOut> {
    const s = st();
    const role = s.settings.aiRole;
    const heavyRole = isHeavy(s) && sess.role !== 'main';
    if (def.name !== 'look_at_table') {
      if (role === 'off') return 'AI is switched off by the DM';
      if (role === 'npcs' && !heavyRole && !NPC_TOOLS.has(def.name)) return `AI role is "npcs": only ${[...NPC_TOOLS].join(', ')}`;
    }
    // heavy mode: each role has its tools, and the board lock (server/heavy.ts)
    const refused = roleRefusal(s, sess.role, def.name) || lockRefusal(s, sess.role, def.name, args || {}, sessions.liveTurnCalls());
    if (refused) {
      sessions.begin(sess.key, sess.role, sess.name, 'look_at_table', undefined)(); // still counts as being there
      presence.begin(!!sess.watcher)();
      return refused;
    }
    if (!QUIET.has(def.name) && eventsAt && !sess.watcher) {
      record('react', Date.now() - eventsAt);
      eventsAt = 0;
    }
    const t0 = Date.now();
    const listens = def.name === 'wait_for_events';
    const a = args || {};
    const what = [a.text, a.brief, a.line, a.npc, a.token, a.char, a.name, a.id].find(v => typeof v === 'string' && v);
    const end = sessions.begin(sess.key, sess.role, sess.name, def.name, `${def.name}${what ? `: ${cut(String(what), 60)}` : ''}`);
    const here = presence.begin(!!sess.watcher);
    const ctx: Sess = { ...sess, got: false };
    try {
      return await current.run(ctx, () => def.fn(a));
    } catch (e) {
      console.error(`[mcp] ${def.name} failed:`, e);
      return `Error in ${def.name}: ${(e as Error).message}`;
    } finally {
      if (!listens) record(def.name, Date.now() - t0);
      end();
      here(ctx.got);
    }
  }

  /* ---- the rules: sent as the server's instructions when a session connects (shared/connect.ts sessionRules);
     the part that doesn't fit, and the new rules after the DM changes the AI role or mode, come with look_at_table */
  const connectedWith = new Map<string, string>(); // session key -> the settings it got its instructions under
  const briefed = new Map<string, string>(); // session key -> the settings of the rules look_at_table last gave it
  const noted = new Map<string, string>(); // session key -> the settings change wait_for_events last told it about
  const settingsStamp = () => `${st().settings.aiRole}|${aiModeOf(st())}`;
  const settingsText = () => `AI role: ${st().settings.aiRole}, mode: ${aiModeOf(st())}`;
  const rulesFor = (sess: Sess) => sessionRules({ aiRole: st().settings.aiRole as AiRole | 'off', mode: aiModeOf(st()), heavyRole: sess.role === 'main' ? undefined : (sess.role as HeavyRole), name: sess.name });
  /** look_at_table's rules part for the calling session: the rest of its instructions on its first look, all of
   *  them for a session whose connect we didn't see (it may ignore instructions), the new ones after a change. */
  function rulesNote(): string {
    const sess = me();
    if (sess.name === APP_DM || sess.watcher) return ''; // the app-run DM's prompt has its own rules
    const now = settingsStamp(), told = briefed.get(sess.key), got = connectedWith.get(sess.key);
    if (told === now) return '';
    briefed.set(sess.key, now);
    noted.set(sess.key, now);
    const rules = rulesFor(sess);
    if (told === undefined && got === now) {
      const rest = splitRules(rules).rest;
      return rest ? `More of your rules (the rest of the server instructions):\n${rest}` : '';
    }
    const before = told ?? got;
    return before !== undefined && before !== now
      ? `The DM changed the AI settings (${settingsText()}). Your rules now (they replace the ones you had):\n${rules}`
      : `Your rules (from the Verge server):\n${rules}`;
  }
  /** wait_for_events: one line when the DM changed the AI role or mode since this session got its rules. */
  function settingsLine(): string {
    const sess = me();
    if (sess.name === APP_DM || sess.watcher) return '';
    const now = settingsStamp(), had = briefed.get(sess.key) ?? connectedWith.get(sess.key);
    if (had === undefined || had === now || noted.get(sess.key) === now) return '';
    noted.set(sess.key, now);
    return `The DM changed the AI settings (${settingsText()}): call look_at_table now for your new rules.`;
  }

  /** A profile's way to every other tool: no name = the list (name: first sentence), name + args = run it. */
  function moreTools(only: Set<string>): ToolDef {
    const first = (d: string) => cut(d.split(/(?<=\.)\s/)[0], 140);
    return {
      name: 'more_tools',
      description: 'This run has only the tools for the situation. more_tools without name lists every other Verge tool (building NPCs, scenes, maps, walls, prepared fights, levels, items, time, jobs...); with name and args it runs one: name="create_npc" args={...}. Wrong args return its argument list.',
      shape: { name: z.string().optional().describe('The tool to run'), args: z.record(z.string(), z.unknown()).optional().describe('Its arguments') },
      fn: async a => {
        const rest = tools.filter(t => !only.has(t.name) && t.name !== 'wait_for_events');
        if (!a.name) return 'Other tools (more_tools name=<tool> args={...}; a wrong argument returns the argument list):\n' + rest.map(t => `${t.name}: ${first(t.description)}`).join('\n');
        const def = tools.find(t => t.name === String(a.name).replace(/^mcp__\w+__/, ''));
        if (!def || def.name === 'wait_for_events') return `No tool "${a.name}". Call more_tools without name for the list.`;
        const parsed = strictInput(def.name, def.shape).safeParse(a.args || {});
        if (!parsed.success) return `Refused: ${parsed.error.issues.map(i => `${i.path.join('.') || 'args'}: ${i.message}`).join('; ')}\n${def.name}: ${def.description}\nArguments: ${JSON.stringify(z.toJSONSchema(z.object(def.shape)).properties)}`;
        return call(def, parsed.data, me());
      },
    };
  }

  function makeServer(sess: Sess = MAIN) {
    const server = new McpServer(
      { name: 'verge', version: '0.1.0' },
      { instructions: sess.name === APP_DM ? APP_DM_TEXT : splitRules(rulesFor(sess)).connect }, // the whole prompt (Claude Code keeps 4096 characters: the rest comes with look_at_table)
    );
    const only = profileTools(sess.tools);
    for (const def of only ? [...tools.filter(t => only.has(t.name)), ...(sess.tools === 'npcs' ? [] : [moreTools(only)])] : tools) {
      // shortcut: loose typing; the SDK's generic tool types are heavy for 30 tools and zod validates anyway.
      (server.registerTool as any).call(server, def.name, { description: def.description, inputSchema: strictInput(def.name, def.shape) }, async (args: unknown) => {
        const out = await call(def, args, sess);
        return typeof out === 'string' ? { content: [{ type: 'text', text: out }] } : { content: [{ type: 'image', ...out.image }, { type: 'text', text: out.text }] };
      });
    }
    return server;
  }

  function tokenOf(req: http.IncomingMessage) {
    const h = String(req.headers.authorization || '');
    if (/^bearer\s+/i.test(h)) return h.replace(/^bearer\s+/i, '').trim();
    const m = /^\/mcp\/([^/?]+)/.exec(req.url || '');
    return m ? decodeURIComponent(m[1]) : '';
  }

  const handler = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    if (!auth.checkMcp(tokenOf(req))) {
      res.writeHead(401, { 'content-type': 'application/json', 'www-authenticate': 'Bearer' }).end(JSON.stringify({ error: 'Bad or missing token' }));
      return;
    }
    if (req.method !== 'POST') {
      // Stateless: no standalone SSE stream and no sessions to delete.
      res.writeHead(405, { allow: 'POST' }).end();
      return;
    }
    // the body is read here to see a connect (initialize): that session got the rules of the settings now
    let parsed: any;
    try {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > MAP_MAX_BYTES * 2) throw new Error('too big');
      }
      parsed = JSON.parse(raw);
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null }));
      return;
    }
    const tools = new URL(req.url || '/', 'http://x').searchParams.get('tools') || undefined;
    const sess: Sess = { ...sessionOf(req.url || '', req.headers), watcher: isWatcher(req.url || '', req.headers), tools }; // ?role=dispatch|live|worker&name=, ?watcher=1, ?tools=<profile>
    if ((Array.isArray(parsed) ? parsed : [parsed]).some(m => m?.method === 'initialize') && !sess.watcher) {
      connectedWith.set(sess.key, settingsStamp());
      briefed.delete(sess.key); // a new connection: its first look_at_table brings the rest of the rules
    }
    const server = makeServer(sess);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, parsed);
  };
  /** The app-run AI DM's view of the table (server/aidm.ts): the same briefing and news as the tools give. */
  const appDm = {
    look,
    newsAfter,
    /** The news as lines, with the memories / rulings / sight warning that go with it (marks memories as shown). */
    lines: (got: HubEvent[], logs: LogEntry[]) => [...newsLines(got, logs), ...newsContext(got, logs)],
    cursor: () => ({ hub: hub.last, log: st().logN }),
    brief,
    snap,
  };
  return Object.assign(handler, { metrics, tools: tools.map(t => t.name), sessions, presence, appDm });
}
