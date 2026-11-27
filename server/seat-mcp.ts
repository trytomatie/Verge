// The player MCP endpoint (/mcp/player): an AI model plays one PC through a seat key (server/seats.ts).
// Every tool acts as that PC's player, `{role:'player', id}`, through table.act, so the engine's rules,
// refusals and view filter all apply; it never gets DM tools or DM-only information (it reads only
// viewFor(state, player), server/seat-look.ts). Key: `Authorization: Bearer <seat key>` or `/mcp/player/<key>`.
//
// Each turn of a seat is a fresh CLI run (tools/ai-players/), so what a seat has been told lives here, per seat:
// a cursor (last log line, turn, dialogue and reaction handed over). wait_for_my_turn hands out what is new and
// moves the cursor; POST /mcp/player/peek is the runner's cheap long-poll: the same check without moving it, so
// no model runs while nothing needs one.
import type http from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import type { Character, GameState, Id, Token } from '../shared/types.ts';
import type { HotbarEntry } from '../shared/rules-api.ts';
import { CLASS_IDS, type ClassId } from '../shared/classes/types.ts';
import { autoLevel } from '../shared/builds.ts';
import { levelClasses } from '../shared/create.ts';
import { actingChar, hotbarOf, turnInfo } from '../shared/hotbar.ts';
import { findPath, footprint, moveFeet } from '../shared/collision.ts';
import { cellFeet } from '../shared/grid.ts';
import { moveSpeed } from '../shared/spells.ts';
import { NOTE_MAX } from '../shared/spells/notes.ts';
import { memKey } from '../shared/memory.ts';
import type { Hub } from './events.ts';
import type { Table } from './table.ts';
import { pick, strictInput } from './mcp.ts';
import { autoPin, recallText, sameNote } from './memory.ts';
import { prepText } from './rules/classui.ts';
import { askLine, logLine, seatLook, seatView } from './seat-look.ts';
import { seatJoin, seatLeave, type Seat, type SeatStatus, type SeatStore } from './seats.ts';
import { cleaned } from './validate.ts';

const OFFLINE_MS = 120_000; // no request for this long (and none open): the seat's player goes offline
const BANTER = 4; // AI seats wake each other by speaking at most this many lines in a row
export const RUNNER_WORDS = ['waiting', 'thinking', 'acted', 'error']; // what a runner may report (the DM's card translates them)
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 3) + '...' : s);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** What a seat has been handed so far. */
interface Cursor {
  log: number; // the last log line number handed over
  turn: number; // the turn stamp handed over (shared/hotbar.ts turnInfo)
  talk: string; // the dialogue line handed over
  ask: string; // the reaction offer handed over
}

/** Why the seat should act now (empty: nothing). Doesn't move the cursor. */
export function wakeReasons(s: GameState, pid: Id, cur: Cursor): string[] {
  const { v, me } = seatView(s, pid);
  if (!me) return [];
  const out: string[] = [];
  const acting = actingChar(s, pid);
  for (const c of [me, ...(acting && acting.id !== me.id ? [acting] : [])])
    if (c.ask && JSON.stringify(c.ask) !== cur.ask) out.push(`A reaction is offered to ${c.sheet.name}: ${askLine(c)}`);
  const ti = turnInfo(s);
  if (s.combat && ti.charId && ti.charId === acting?.id && ti.stamp !== cur.turn) out.push(`It is ${acting.sheet.name}'s turn in the fight.`);
  const tk = v.talk;
  if (tk && tk.to === me.id && tk.options.length && `${tk.id}|${tk.line}` !== cur.talk) out.push(`${tk.npc} talks to you and waits for your answer (choose).`);
  const first = me.sheet.name.split(/\s+/)[0].toLowerCase();
  const named = new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  // AI seats talking to each other: after BANTER lines in a row with no one else speaking, they stop waking each
  // other (a human, an NPC or the DM speaking starts it again), so two models can't chat on forever.
  const seatSpeakers = new Set(Object.values(s.characters).filter(c => c.kind === 'pc' && c.player && s.players[c.player]?.seat).map(c => c.sheet.name.toLowerCase()));
  let run = 0;
  for (const e of v.log) {
    if (e.kind !== 'say' && e.kind !== 'narr') continue;
    const who = String(e.who || '');
    const bySeat = e.kind === 'say' && seatSpeakers.has(who.split('→')[0].trim().toLowerCase());
    run = bySeat ? run + 1 : 0;
    if (e.n <= cur.log) continue;
    if (who.toLowerCase().startsWith(first)) continue; // your own words
    if (bySeat && run > BANTER) continue;
    const toYou = who.includes('→') && named.test(who.split('→')[1]);
    if (toYou || named.test(e.text)) out.push(`${e.kind === 'narr' ? 'The DM' : who.split('→')[0].trim() || 'Someone'} speaks to you or about you.`);
    // a question to the whole group out of a fight (the DM, an NPC or a companion the DM voices; not a player's,
    // not one spoken to someone else, nor a talk line to one PC): every seat may answer, else the table stalls waiting
    else if (!s.combat && /\?\s*$/.test(e.text) && !e.pl && !bySeat && !who.includes('→') && !(tk?.to && who.toLowerCase() === tk.npc.toLowerCase())) out.push(`${e.kind === 'narr' || !who || /^(DM|AI DM)$/.test(who) ? 'The DM' : who} asks the group a question.`);
  }
  return [...new Set(out)];
}

/** The runner's view of a seat's turn: is it this seat's turn, and was it handed over already? */
function turnState(s: GameState, pid: Id, cur: Cursor) {
  const acting = actingChar(s, pid), ti = turnInfo(s);
  const mine = !!s.combat && !!ti.charId && ti.charId === acting?.id;
  return { mine, stamp: ti.stamp, open: mine && ti.stamp === cur.turn };
}

type ToolDef = { name: string; description: string; shape: z.ZodRawShape; fn: (a: any) => string | Promise<string> };

export function createSeatMcp({ table, hub, seats, campaign, touched }: { table: Table; hub: Hub; seats: SeatStore; campaign: () => string; touched?: () => void }) {
  const st = () => table.state;
  const cursors = new Map<string, Cursor>(); // by player id (stable per PC)
  const status = new Map<string, SeatStatus & { open: number }>();
  const cursorOf = (pid: Id): Cursor => {
    let c = cursors.get(pid);
    if (!c) cursors.set(pid, (c = { log: st().logN, turn: -1, talk: '', ask: '' })); // a fresh server: old lines are no news
    return c;
  };
  const statusOf = (pid: Id) => {
    let x = status.get(pid);
    if (!x) status.set(pid, (x = { status: 'idle', open: 0 }));
    return x;
  };

  /** Marks the seat's player online/offline (like a websocket does for a human player). */
  function setOnline(pid: Id, on: boolean) {
    const p = st().players[pid];
    if (!p || !!p.online === on) return;
    p.online = on;
    touched?.();
  }
  const offTimer = setInterval(() => {
    const now = Date.now();
    for (const [pid, x] of status) if (!x.open && x.seenAt && now - x.seenAt > OFFLINE_MS) setOnline(pid, false);
  }, 15_000);
  offTimer.unref?.();

  /** One request of a seat starts: it's here; `end` closes it. */
  function begin(pid: Id, waiting: boolean) {
    const x = statusOf(pid);
    x.open++;
    x.seenAt = Date.now();
    if (waiting) x.status = 'waiting';
    setOnline(pid, true);
    return () => {
      x.open--;
      x.seenAt = Date.now();
      if (waiting && x.status === 'waiting') x.status = 'idle';
    };
  }

  /** The seat behind a request, or why not. */
  function seatFor(key: string): Seat | string {
    const hit = seats.byKey(key);
    if (!hit) return 'Bad or missing seat key';
    if (hit.campaign !== campaign()) return 'This seat belongs to a campaign that is not open right now';
    return hit.seat;
  }
  /** Is the seat at the table (its player bound to its PC)? */
  const seated = (seat: Seat) => st().players[seat.player]?.charId === seat.char;

  /** Hands over everything new: moves the cursor to now. */
  function consume(pid: Id) {
    const s = st(), cur = cursorOf(pid), { v, me } = seatView(s, pid);
    cur.log = s.logN;
    const ti = turnInfo(s), acting = actingChar(s, pid);
    if (s.combat && ti.charId === acting?.id) cur.turn = ti.stamp;
    if (v.talk && v.talk.to === me?.id) cur.talk = `${v.talk.id}|${v.talk.line}`;
    const asking = acting?.ask || me?.ask;
    cur.ask = asking ? JSON.stringify(asking) : '';
  }

  /** Waits until something needs the seat (or the time is up). */
  async function waitFor(pid: Id, timeoutS: number): Promise<string[]> {
    const deadline = Date.now() + Math.max(0, Math.min(50, timeoutS)) * 1000;
    for (;;) {
      const r = wakeReasons(st(), pid, cursorOf(pid));
      if (r.length || Date.now() >= deadline) return r;
      await hub.wait(hub.last, Math.min(1000, deadline - Date.now())); // shortcut: also re-checks every second (some changes only log)
    }
  }

  function toolsFor(seat: Seat): ToolDef[] {
    const pid = seat.player;
    const who = { role: 'player' as const, id: pid };
    const view = () => seatView(st(), pid);
    const me = () => actingChar(st(), pid); // the one whose turn it is (battle extras), else the own PC

    /** A creature this player sees, by name (never a hidden one: only the view's tokens). */
    const seen = (q: string): Token | string => {
      const { v, sc } = view();
      if (!sc) return 'No scene is open';
      const name = (t: Token) => (t.charId && v.characters[t.charId]?.sheet.name) || t.name || t.id;
      return pick(Object.values(sc.tokens), q, t => t.id, name, 'creature you can see');
    };
    const targetIds = (qs: string[] | undefined): string[] | string | undefined => {
      if (!qs?.length) return undefined;
      const ids: string[] = [];
      for (const q of qs) {
        const t = seen(q);
        if (typeof t === 'string') return t;
        ids.push(t.id);
      }
      return ids;
    };
    /** The turn line after an action in a fight. */
    const turnLine = (before: number): string => {
      const s = st(), c = me();
      if (!s.combat || !c) return '';
      const ti = turnInfo(s);
      if (ti.charId !== c.id) return before === ti.stamp ? '' : 'Your turn is over.';
      const eco = s.combat.economy[c.id];
      if (!eco) return '';
      const speed = moveSpeed(c); // as core move counts it
      return `Still your turn: action ${eco.action ? 'ready' : 'used'}${eco.attacks ? ` (${eco.attacks} more attack${eco.attacks > 1 ? 's' : ''})` : ''}, bonus action ${eco.bonus ? 'ready' : 'used'}, ${Math.max(0, Math.floor(speed - eco.moved))} ft movement left. Call end_turn when done.`;
    };
    /** Runs one action as this player; returns what the player sees happen, or the engine's refusal. */
    function run(type: string, args: Record<string, unknown>): string {
      if (!seated(seat)) return 'Refused: your seat is not at the table right now (the DM gave this PC to someone else or took the seat back).';
      const logN = st().logN, stamp = turnInfo(st()).stamp;
      const action = { type, ...args };
      const r = table.act(who, action);
      if (!r.ok) return `Refused: ${r.error}`;
      hub.push('action', { who: st().players[pid]?.name, role: 'player', pid, action: cleaned(action) }); // the AI DM hears it like a browser player's
      const lines = view().v.log.filter(e => e.n > logN).map(e => cut(logLine(e, view().v), 300));
      return [...lines, turnLine(stamp)].filter(Boolean).join('\n') || 'Done.';
    }
    const entries = (): HotbarEntry[] => {
      const c = me();
      return c ? hotbarOf(view().v, c.id).entries : [];
    };
    const useEntry = (e: HotbarEntry, a: { targets?: string[]; at?: [number, number]; item?: string; slot?: number; ritual?: boolean; note?: string }) => {
      const c = me();
      if (!c) return 'You have no character at the table';
      const targets = targetIds(a.targets);
      if (typeof targets === 'string') return targets;
      let item = a.item;
      if (e.options && item) {
        const o = pick(e.options, item, x => x.id, x => x.name, 'thing to throw');
        if (typeof o === 'string') return o;
        item = o.id;
      }
      if (e.target === 'token' && !targets?.length && e.ally && !e.count) return run('use', { char: c.id, action: e.id, targets: [view().tok?.id].filter(Boolean), item, slot: a.slot, ritual: a.ritual, note: a.note });
      return run('use', { char: c.id, action: e.id, targets, at: a.at, item, slot: a.slot, ritual: a.ritual, note: a.note });
    };
    const tgt = z.array(z.string()).optional().describe('Names of creatures you can see (from look)');
    const at = z.tuple([z.number().int(), z.number().int()]).optional().describe('[x, y] square to aim an area at');
    const note = z.string().optional().describe('A short note your character keeps, saved like remember in the same call: only what they would still care about tomorrow (a promise, a debt, a secret, what an NPC told you, who you trust). Never fight moves or what just happened, nor what your notes already say; leave it out almost always. A promise or a debt is pinned by itself');
    /** The `remember` field on say / choose: the action runs first; only when it went through is the note saved (a retry after a refusal doesn't save it twice). */
    const withNote = (text: unknown, act: () => string): string => {
      const out = act();
      const t = typeof text === 'string' ? text.trim().slice(0, 1000) : '', c = view().me; // a note keeps 300 chars anyway
      if (!t || !c || out.startsWith('Refused')) return out;
      if (st().memory?.[memKey(c)]?.facts.some(f => sameNote(f.text, t))) return `${out}\nAlready noted.`; // the same note again, in other words too
      const m = run('memoryRemember', { char: c.id, text: t, pin: autoPin(st(), memKey(c), t) || undefined }); // its own output (the turn line again) is dropped; a promise or debt pins itself
      if (m.startsWith('Refused')) return `${out}\nNot noted: ${m}`;
      const f = st().memory?.[memKey(c)]?.facts.at(-1);
      return `${out}\nNoted${f?.pin ? ' (pinned)' : ''}: ${f?.text ?? t}`; // exactly what was stored (one line, at most 300 chars)
    };

    return [
      {
        name: 'look',
        description: 'What you see right now: your character (HP, AC, conditions, actions, spells and slots), the creatures you can see with distances in feet and cover, the fight (whose turn, what you have left), a conversation waiting for your answer, and the recent log.',
        shape: {},
        fn: () => seatLook(st(), pid, seat.label),
      },
      {
        name: 'wait_for_my_turn',
        description: 'Call this first. Waits until something needs you: your turn in a fight, a reaction offered, a dialogue answer you must choose, someone speaking to you, or the DM asking the table. Returns why, what happened since last time, and then the same as look. If it says nothing needs you, stop.',
        shape: { timeout_s: z.number().optional().describe('Seconds to wait, 0-50, default 30') },
        fn: async a => {
          const before = cursorOf(pid).log;
          const why = await waitFor(pid, a.timeout_s ?? 30);
          const s = st();
          const since = view().v.log.filter(e => e.n > before).slice(-25).map(e => '  ' + cut(logLine(e, view().v), 300));
          if (!why.length) return ['Nothing needs you right now. Stop here; you will be called again when something happens.', ...(since.length ? ['Since last time:', ...since] : [])].join('\n');
          consume(pid);
          statusOf(pid).status = 'playing';
          return [`Why you are called: ${why.join(' ')}`, ...(since.length ? ['Since last time:', ...since] : []), '', seatLook(s, pid, seat.label)].join('\n');
        },
      },
      {
        name: 'move',
        description: 'Walk your character. Either to a square (x, y from look) or toward a creature you can see (toward="Kobold": walks next to it, as far as your movement allows in a fight). Moving away from an enemy next to you can provoke an opportunity attack.',
        shape: { x: z.number().int().optional(), y: z.number().int().optional(), toward: z.string().optional() },
        fn: a => {
          const c = me(), { v, sc, tok } = view();
          const t = c && sc ? Object.values(sc.tokens).find(x => x.charId === c.id) : tok;
          if (!c || !sc || !t) return 'Refused: your character is not on the map';
          if (a.toward) {
            const goal = seen(a.toward);
            if (typeof goal === 'string') return goal;
            const dest = walkToward(v, c, t, goal);
            if (typeof dest === 'string') return dest;
            return run('move', { token: t.id, x: dest.x, y: dest.y });
          }
          if (a.x === undefined || a.y === undefined) return 'Give x and y, or toward';
          return run('move', { token: t.id, x: a.x, y: a.y });
        },
      },
      {
        name: 'attack',
        description: 'Attack a creature with a weapon, or with an attack cantrip such as Fire Bolt (the engine rolls and applies damage; it walks you into reach first if it can). weapon = which one (default: the first ready weapon, else your first ready attack cantrip).',
        shape: { target: z.string().describe('A creature you can see'), weapon: z.string().optional().describe('A weapon or an attack spell from look') },
        fn: a => {
          const all = entries();
          const weapons = all.filter(e => e.kind === 'weapon');
          const cantrips = all.filter(e => e.kind === 'spell' && e.target === 'token' && !e.ally && !e.slot && (e.hit !== undefined || e.save) && e.damage);
          if (!weapons.length && !cantrips.length) return 'Refused: you have no weapon or attack cantrip; look at your actions and use cast or use_action';
          const e = a.weapon
            ? pick([...weapons, ...all.filter(x => x.kind === 'spell')], a.weapon, x => x.id, x => x.name, 'weapon or attack spell')
            : weapons.find(x => !x.disabled) || cantrips.find(x => !x.disabled) || weapons[0] || cantrips[0];
          return typeof e === 'string' ? e : useEntry(e, { targets: [a.target] });
        },
      },
      {
        name: 'cast',
        description: 'Cast a spell from your list (look shows them with slots, range and targets). targets = creatures; at = [x,y] for an area; slot = cast at a higher level; pick = a choice the spell needs (look shows "pick:"); ritual = no slot, out of a fight; note = what the spell makes, does or says, in a few words: needed for spells look marks "note:" (Minor Illusion, Mage Hand, Message, Suggestion...); the DM decides what happens.',
        shape: { spell: z.string(), targets: tgt, at, slot: z.number().int().min(1).max(9).optional(), pick: z.string().optional(), ritual: z.boolean().optional(), note: z.string().optional().describe(`What the spell makes, does or says (up to ${NOTE_MAX} characters)`) },
        fn: a => {
          const list = entries().filter(e => e.kind === 'spell');
          if (!list.length) return 'Refused: you have no spells to cast';
          const e = pick(list, a.spell, x => x.id, x => x.name, 'spell');
          return typeof e === 'string' ? e : useEntry(e, { targets: a.targets, at: a.at, item: a.pick, slot: a.slot, ritual: a.ritual, note: a.note });
        },
      },
      {
        name: 'use_action',
        description: 'Use anything else on your action bar by name: Dash, Disengage, Dodge, Hide, Help, Throw (item = what to throw), Shove, class features (Rage, Second Wind...), and items. targets / at as for cast.',
        shape: { action: z.string(), targets: tgt, at, item: z.string().optional() },
        fn: a => {
          const e = pick(entries(), a.action, x => x.id, x => x.name, 'action');
          return typeof e === 'string' ? e : useEntry(e, { targets: a.targets, at: a.at, item: a.item });
        },
      },
      {
        name: 'use_item',
        description: 'Use an item you carry: drink a potion, read a scroll, use a magic item and its charges (look lists them under your actions). targets = who it is for, if anyone else; at = [x,y] for an area or a square; pick = an option look shows as "pick:" (Ring of the Ram: charges 1-3, Cube of Force: face).',
        shape: { item: z.string(), targets: tgt, at, pick: z.string().optional() },
        fn: a => {
          const list = entries().filter(e => e.id.startsWith('item:'));
          if (!list.length) return 'Refused: you carry nothing you can use like that';
          const e = pick(list, a.item, x => x.id, x => x.name, 'usable item');
          return typeof e === 'string' ? e : useEntry(e, { targets: a.targets, at: a.at, item: a.pick });
        },
      },
      {
        name: 'end_turn',
        description: 'End your turn in a fight.',
        shape: {},
        fn: () => run('nextTurn', {}),
      },
      {
        name: 'say',
        description: 'Speak in character, out loud (one or two sentences). to = the creature you speak to (an NPC or another PC), else the whole party hears it.',
        shape: { text: z.string(), to: z.string().optional(), remember: note },
        fn: a => {
          let to: string | undefined;
          if (a.to) {
            const t = seen(a.to);
            if (typeof t === 'string') return t;
            to = t.id;
          }
          return withNote(a.remember, () => run('say', { text: a.text, to }));
        },
      },
      {
        name: 'choose',
        description: 'Answer in a conversation: option = the number of an answer from look (1, 2, 3...), or text = your own words instead.',
        shape: { option: z.number().int().optional(), text: z.string().optional(), remember: note },
        fn: a => {
          if (a.option !== undefined) return withNote(a.remember, () => run('talkReply', { choice: a.option - 1 }));
          if (a.text) return withNote(a.remember, () => run('talkReply', { text: a.text }));
          return 'Give option or text';
        },
      },
      {
        name: 'react',
        description: 'Answer a reaction offer (Shield, an opportunity attack, Counterspell...): use=true takes it, use=false lets it pass.',
        shape: { use: z.boolean() },
        fn: a => {
          const c = [me(), view().me].find(x => x?.ask);
          if (!c) return 'Refused: no reaction is offered to you right now';
          return run('react', { char: c.id, use: a.use });
        },
      },
      {
        name: 'death_save',
        description: 'Roll a death save (only while you are down at 0 HP, on your turn).',
        shape: {},
        fn: () => {
          const c = me();
          return c ? run('deathSave', { char: c.id }) : 'You have no character at the table';
        },
      },
      {
        name: 'try_something',
        description: 'A gambit: try something creative the action bar has no button for ("I kick the brazier onto the goblins"). The DM rules on it; in a fight it costs one of your gambits.',
        shape: { text: z.string() },
        fn: a => {
          const c = me();
          return c ? run('creative', { char: c.id, text: a.text }) : 'You have no character at the table';
        },
      },
      {
        name: 'remember',
        description: 'Write a short note your character keeps (each run you start fresh). Only what they would still care about tomorrow: a promise, a debt, a secret, what an NPC told you, who you trust. Never fight moves or a diary of what just happened. pin = important, kept for good (a promise or a debt pins itself); tags = a topic word or two to find it by (recall tag=).',
        shape: { text: z.string(), pin: z.boolean().optional(), tags: z.array(z.string()).optional() },
        fn: a => {
          const c = view().me;
          if (!c) return 'You have no character at the table';
          const r = run('memoryRemember', { char: c.id, text: a.text, tags: a.tags, pin: a.pin ?? (autoPin(st(), memKey(c), String(a.text ?? '')) || undefined) });
          return r.startsWith('Refused') ? r : `Noted: ${cut(String(a.text), 200)}`;
        },
      },
      {
        name: 'recall',
        description: 'Read the notes your character keeps: all, or tag = only those with that tag (look lists them: promise, debt...) or about that character (a name).',
        shape: { tag: z.string().optional() },
        fn: a => {
          const c = view().me;
          return c ? recallText(st(), memKey(c), a.tag) : 'You have no character at the table';
        },
      },
      {
        name: 'prepare_spells',
        description: 'Clerics, druids, paladins, wizards and artificers: without spells, shows your prepared spells and what you can prepare (by level, with the most you may prepare). With spells = the whole new list of leveled spells to prepare (names), changes it. Only outside a fight.',
        shape: { spells: z.array(z.string()).optional().describe('The whole new prepared list, e.g. ["Bless", "Cure Wounds", "Spiritual Weapon"]'), cls: z.string().optional().describe('Multiclassed: which of your classes prepares (cleric, wizard...); default the first') },
        fn: a => {
          const c = view().me;
          if (!c) return 'You have no character at the table';
          const cls = a.cls?.trim().toLowerCase() as ClassId | undefined;
          if (!a.spells) return prepText(st().characters[c.id] || c, st(), cls);
          const r = run('prepareSpells', { char: c.id, spells: a.spells, cls });
          return r.startsWith('Refused') ? `${r}\n${prepText(st().characters[c.id] || c, st(), cls)}` : r;
        },
      },
      {
        name: 'level_up',
        description: 'Take a level the DM granted you. Without cls: shows the classes you could take it in. cls = the class that gains the level: one of yours, or a new one (multiclassing: needs 13 in its main abilities and in those of your classes). Picks (subclass, features, ASI, spells) are made from the class\'s suggested build; give subclass to choose it yourself.',
        shape: { cls: z.string().optional().describe('The class that gains the level, e.g. "fighter" or "wizard"'), subclass: z.string().optional(), hp: z.enum(['avg', 'roll']).optional() },
        fn: a => {
          const me = view().me, c = me && st().characters[me.id];
          if (!c) return 'You have no character at the table';
          if (!c.levelUps) return `No level is waiting for ${c.sheet.name} (the DM grants levels).`;
          const opts = levelClasses(c.sheet);
          const list = opts.map(o => `${o.cls}${o.level ? ` ${o.level} -> ${o.level + 1}` : ' (new)'}${o.missing.length ? ` [needs 13 in ${o.missing.map(g => g.join('/')).join(', ')}]` : ''}`).join('; ');
          if (!a.cls) return `${c.sheet.name} (${c.sheet.cls}) has ${c.levelUps} level(s) to take. Classes: ${list}. Call level_up with cls.`;
          const cls = CLASS_IDS.find(x => x === a.cls.trim().toLowerCase());
          if (!cls) return `Unknown class "${a.cls}". Classes: ${list}`;
          const r = run('levelUp', { char: c.id, input: autoLevel(c.sheet, { cls, subclass: a.subclass?.trim().toLowerCase(), hp: a.hp || 'avg' }) });
          return r.startsWith('Refused') ? r : `${r}\n${st().characters[c.id].sheet.name} is now ${st().characters[c.id].sheet.cls}.`;
        },
      },
      {
        name: 'copy_spell',
        description: 'Wizards: copy a spell from a spell scroll in your bag into your spellbook (50 gp and 2 hours per spell level; the scroll is used up). Only outside a fight. prepare_spells lists the scrolls you could copy.',
        shape: { spell: z.string() },
        fn: a => {
          const c = view().me;
          return c ? run('copySpell', { char: c.id, spell: a.spell }) : 'You have no character at the table';
        },
      },
    ];
  }

  /** The persona the endpoint tells the model (MCP instructions). */
  function persona(seat: Seat) {
    const name = st().characters[seat.char]?.sheet.name || 'your character';
    return `You are ${name}, a player character in a Dungeons & Dragons 5e game on Verge, played by ${seat.label}. An AI DM runs the world and the monsters. Play in character: decide and speak as ${name} would, with the party. Keep turns quick: call wait_for_my_turn, act, then stop. Call the tools one at a time and read each result; in a fight call end_turn last, on its own. Each run starts fresh: when something lasting happens (a promise, a debt, a secret, what an NPC told you), add remember="<short note>" to say or choose; never note fight moves. Only these tools exist; the game enforces the rules, and a refusal tells you what is allowed.`;
  }

  async function call(seat: Seat, def: ToolDef, args: any) {
    const pid = seat.player;
    const waiting = def.name === 'wait_for_my_turn';
    const end = begin(pid, waiting);
    try {
      const out = await def.fn(args || {});
      if (!waiting && def.name !== 'look' && def.name !== 'recall') {
        const x = statusOf(pid), what = [args?.target, args?.spell, args?.action, args?.item, args?.text, args?.toward].find(v => typeof v === 'string' && v);
        x.last = { tool: def.name, ...(what ? { what: cut(String(what), 60) } : {}), ...(out.startsWith('Refused') ? { refused: true } : {}) };
        x.lastAt = Date.now();
      }
      return out;
    } catch (e) {
      console.error(`[seat-mcp] ${def.name} failed:`, e);
      return `Error in ${def.name}: ${(e as Error).message}`;
    } finally {
      end();
    }
  }

  function keyOf(req: http.IncomingMessage) {
    const h = String(req.headers.authorization || '');
    if (/^bearer\s+/i.test(h)) return h.replace(/^bearer\s+/i, '').trim();
    const m = /^\/mcp\/player\/([^/?]+)/.exec(req.url || '');
    return m && m[1] !== 'peek' ? decodeURIComponent(m[1]) : '';
  }
  const json = (res: http.ServerResponse, code: number, body: unknown) => res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
  async function readBody(req: http.IncomingMessage): Promise<any> {
    let s = '';
    for await (const chunk of req) {
      s += chunk;
      if (s.length > 10_000) throw new Error('too big');
    }
    try {
      return s ? JSON.parse(s) : {};
    } catch {
      return {};
    }
  }

  /** POST /mcp/player/peek {timeout_s?, status?, note?, skip?}: the runner's long-poll. Answers whether the seat
   *  should run a turn (wake reasons), and whether its fight turn is still open after one; `status`/`note` = the
   *  runner's own state for the DM's card; `skip` hands the waiting reasons over without a model (a run that
   *  didn't take them). */
  async function peek(seat: Seat, req: http.IncomingMessage, res: http.ServerResponse) {
    const b = await readBody(req);
    const pid = seat.player, x = statusOf(pid);
    if (RUNNER_WORDS.includes(b.status)) x.runner = b.status;
    x.runnerNote = typeof b.note === 'string' && b.note ? cut(b.note, 200) : undefined;
    if (b.skip) consume(pid);
    if (!seated(seat)) return json(res, 200, { seated: false, wake: [], turn: { mine: false, open: false, stamp: -1 } });
    const end = begin(pid, true);
    let wake: string[];
    try {
      wake = await waitFor(pid, Number(b.timeout_s) || 0);
    } finally {
      end();
    }
    const s = st();
    json(res, 200, { seated: true, char: seat.char, name: s.characters[seat.char]?.sheet.name, wake, turn: turnState(s, pid, cursorOf(pid)) });
  }

  const handler = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const url = new URL(req.url || '/', 'http://x');
    const seat = seatFor(keyOf(req));
    if (typeof seat === 'string') return json(res, seat.startsWith('Bad') ? 401 : 403, { error: seat });
    if (req.method !== 'POST') return void res.writeHead(405, { allow: 'POST' }).end();
    if (url.pathname === '/mcp/player/peek') return peek(seat, req, res);
    const server = new McpServer({ name: 'verge-player', version: '0.1.0' }, { instructions: persona(seat) });
    for (const def of toolsFor(seat))
      (server.registerTool as any).call(server, def.name, { description: def.description, inputSchema: strictInput(def.name, def.shape) }, async (args: unknown) => ({ content: [{ type: 'text', text: await call(seat, def, args) }] }));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res);
  };

  /** The DM's /api/seats: GET lists the open campaign's seats (with keys and status); POST {op, char, label?}
   *  adds (or relabels), rotates the key, or removes one. */
  function api(method: string, b: any): object | string {
    const camp = campaign(), s = st();
    const assign = (player: Id, char: Id) => {
      const r = table.act({ role: 'dm' }, { type: 'assign', player, char });
      return r.ok ? undefined : r.error;
    };
    if (method === 'POST') {
      const char = String(b?.char || '');
      if (!s.characters[char] || s.characters[char].kind !== 'pc') return 'No such PC';
      if (b.op === 'add' || b.op === 'label') {
        if (b.op === 'label' && !seats.get(camp, char)) return 'No seat for that PC';
        const seat = seats.add(camp, char, b.label);
        const no = seatJoin(s, seat, assign);
        if (no) return no;
      } else if (b.op === 'rotate') {
        if (!seats.rotate(camp, char)) return 'No seat for that PC';
      } else if (b.op === 'remove') {
        const seat = seats.remove(camp, char);
        if (!seat) return 'No seat for that PC';
        seatLeave(s, seat, player => void table.act({ role: 'dm' }, { type: 'assign', player }));
        cursors.delete(seat.player);
        status.delete(seat.player);
      } else return 'Unknown seat operation';
      touched?.();
    }
    return {
      seats: seats.list(camp).map(seat => {
        const x = status.get(seat.player), p = st().players[seat.player];
        return { char: seat.char, name: st().characters[seat.char]?.sheet.name || seat.char, label: seat.label, key: seat.key, online: !!p?.online, seated: seated(seat), status: x?.status || 'idle', runner: x?.runner, runnerNote: x?.runnerNote, last: x?.last, lastAt: x?.lastAt, seenAt: x?.seenAt };
      }),
    };
  }

  return Object.assign(handler, { api, wakeReasons: (pid: Id) => wakeReasons(st(), pid, cursorOf(pid)), stop: () => clearInterval(offTimer) });
}

/** Where to walk to end up next to `goal`: the free square around it with the shortest path, cut to the
 *  movement left in a fight. A square, or why not. */
function walkToward(v: GameState, c: Character, me: Token, goal: Token): { x: number; y: number } | string {
  const sc = v.scenes[v.activeScene], feet = sc.grid.feet || 5;
  const taken = new Set<string>();
  for (const t of Object.values(sc.tokens)) if (t.id !== me.id) for (const [x, y] of footprint(Math.round(t.x), Math.round(t.y), t.size)) taken.add(`${x},${y}`);
  const occupied = (x: number, y: number) => footprint(x, y, me.size).some(([a, b]) => taken.has(`${a},${b}`));
  const gx = Math.round(goal.x), gy = Math.round(goal.y), n = me.size;
  const ring: { x: number; y: number }[] = [];
  for (let y = gy - n; y <= gy + goal.size; y++)
    for (let x = gx - n; x <= gx + goal.size; x++) {
      const inside = x > gx - n && x < gx + goal.size && y > gy - n && y < gy + goal.size;
      if (!inside && x >= 0 && y >= 0 && x + n <= sc.grid.cols && y + n <= sc.grid.rows && !occupied(x, y)) ring.push({ x, y });
    }
  if (ring.some(p => p.x === Math.round(me.x) && p.y === Math.round(me.y))) return 'You are already next to it';
  ring.sort((a, b) => cellFeet(a.x - me.x, a.y - me.y, feet) - cellFeet(b.x - me.x, b.y - me.y, feet));
  let best: [number, number][] | null = null, bestFt = Infinity;
  for (const p of ring.slice(0, 12)) {
    const path = findPath(sc, { x: me.x, y: me.y }, p, me.size, undefined, occupied);
    if (!path) continue;
    const ft = moveFeet(sc, path, feet, me.size);
    if (ft < bestFt) (best = path), (bestFt = ft);
  }
  if (!best) return 'Refused: no free way to get next to it';
  const eco = v.combat?.economy[c.id];
  if (!eco || turnInfo(v).charId !== c.id) return { x: best.at(-1)![0], y: best.at(-1)![1] };
  const left = moveSpeed(c) - eco.moved;
  let end = 0;
  for (let i = 1; i < best.length; i++) {
    if (moveFeet(sc, best.slice(0, i + 1), feet, me.size) > left + 0.01) break;
    end = i;
  }
  if (!end) return 'Refused: no movement left this turn';
  return { x: best[end][0], y: best[end][1] };
}
