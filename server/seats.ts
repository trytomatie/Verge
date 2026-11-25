// AI player seats: the DM gives a PC to an AI model (Codex, Claude Code...) that plays it over the player MCP
// endpoint (server/seat-mcp.ts). A seat = one PC + a random key + a label (the model's name, shown to the DM and
// in the persona). The seat plays as an ordinary player (`{role:'player', id}`): its Player record lives in the
// game state like any other (`Player.seat`), bound to the PC; everything it does goes through table.act.
//
// Keys never enter the game state (no view, undo step, save or campaign export carries them): they live in
// `<savesDir>/ai-seats.json`, per campaign id, and only the DM's /api/seats reads them (server/app.ts).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { GameState, Id, Player } from '../shared/types.ts';
import { writeAtomic } from './store.ts';

export interface Seat {
  char: Id; // the PC it plays
  key: string;
  label: string; // the model, e.g. "Codex (gpt-5.5)"
  player: Id; // its Player id in the game state
  made: number; // ms epoch
}

/** What a seat runner and the server know about a seat right now (not saved). */
export interface SeatStatus {
  status: 'waiting' | 'playing' | 'idle'; // a wait/peek open; a turn handed over (the model plays); nothing open
  runner?: string; // the runner's own word: waiting / thinking / acted / error ...
  runnerNote?: string; // e.g. the error text
  last?: { tool: string; what?: string; refused?: boolean }; // the last game tool it used, on what
  lastAt?: number;
  seenAt?: number; // the last request of any kind
}

export const SEAT_LABEL_MAX = 40;
const newKey = () => 'seat_' + crypto.randomBytes(24).toString('base64url');
/** The Player id a seat uses: stable per PC, so a removed and re-made seat finds its old record. */
export const seatPlayerId = (char: Id) => `ai-${char}`;
const cleanLabel = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, SEAT_LABEL_MAX) || 'AI';

/** Same length and bytes, in constant time. */
function same(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** The seats of every campaign, in one file next to the saves (never inside a campaign's folder). */
export function createSeatStore(file: string) {
  let all: Record<string, Seat[]> = {};
  // a file that can't be read stops the start (it is never overwritten with no seats: their keys would be lost)
  if (fs.existsSync(file)) {
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!j || typeof j !== 'object' || !j.campaigns || typeof j.campaigns !== 'object') throw new Error('no "campaigns" in it');
      all = j.campaigns;
    } catch (e) {
      throw new Error(`The AI seats file ${file} could not be read (${(e as Error).message}). Fix it, or move it away to start without AI seats.`);
    }
  }
  const save = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeAtomic(file, JSON.stringify({ campaigns: all }, null, 2) + '\n');
  };
  const list = (campaign: string) => (all[campaign] ||= []);
  return {
    list: (campaign: string): Seat[] => [...list(campaign)],
    get: (campaign: string, char: Id) => list(campaign).find(x => x.char === char),
    /** Makes a seat for this PC (or relabels the one there, keeping its key). */
    add(campaign: string, char: Id, label?: string): Seat {
      const l = list(campaign);
      let seat = l.find(x => x.char === char);
      if (seat) seat.label = label === undefined ? seat.label : cleanLabel(label);
      else l.push((seat = { char, key: newKey(), label: cleanLabel(label), player: seatPlayerId(char), made: Date.now() }));
      save();
      return seat;
    },
    /** A new key; the old one stops working at once. */
    rotate(campaign: string, char: Id): Seat | undefined {
      const seat = list(campaign).find(x => x.char === char);
      if (!seat) return undefined;
      seat.key = newKey();
      save();
      return seat;
    },
    remove(campaign: string, char: Id): Seat | undefined {
      const l = list(campaign), i = l.findIndex(x => x.char === char);
      if (i < 0) return undefined;
      const [seat] = l.splice(i, 1);
      save();
      return seat;
    },
    /** The seat this key opens, in any campaign. */
    byKey(key: string): { campaign: string; seat: Seat } | undefined {
      if (!key) return undefined;
      for (const [campaign, l] of Object.entries(all)) for (const seat of l) if (same(seat.key, key)) return { campaign, seat };
      return undefined;
    },
  };
}
export type SeatStore = ReturnType<typeof createSeatStore>;

/** Seats the seat's Player in the game state and binds it to the PC (outside act(), like a login; the bind
 *  itself goes through the DM's `assign`). Returns an error text or undefined. */
export function seatJoin(s: GameState, seat: Seat, assign: (player: Id, char: Id) => string | undefined): string | undefined {
  const c = s.characters[seat.char];
  if (!c || c.kind !== 'pc') return 'No such PC';
  const p: Player = (s.players[seat.player] ||= { id: seat.player, name: seat.label });
  p.name = seat.label;
  p.seat = true;
  delete p.lobby;
  return c.player === p.id ? undefined : assign(p.id, c.id);
}

/** Takes the seat's Player away from the table: its PC is let go (unclaimed: the AI DM plays it). */
export function seatLeave(s: GameState, seat: Seat, unassign: (player: Id) => void) {
  const p = s.players[seat.player];
  if (!p) return;
  if (p.charId) unassign(p.id);
  delete s.players[seat.player];
}
