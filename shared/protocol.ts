// WebSocket messages between the server and clients. JSON, one object per message.
import type { Emote } from './audio.ts';
import type { SfxName } from './sfx.ts';
import type { GameState, Id } from './types.ts';

/** An action a client (or the AI through MCP) asks the server to do, as it arrives (unchecked). `type` picks the
 *  handler (server/table.ts + server/rules); the rest are its arguments. Each type's schema and the typed union
 *  the client sends are in shared/actions; act() checks every action against its schema (server/validate.ts). */
export interface Action {
  type: string;
  [k: string]: unknown;
}

/** One-off things that happened, for animations and sounds. State changes come separately as state. */
export type GameEvent =
  | { type: 'walk'; token: Id; path: [number, number][]; run?: true; lift?: true } // run: Shift held (run animation; faster out of a fight); lift: no way there, the DM's hand carries it over
  | { type: 'say'; token?: Id; who: string; text: string; ms: number; pl?: Id } // pl: sent by this player (server/ailog.ts labels it for the AI)
  | { type: 'narrate'; text: string; banner: boolean }
  | { type: 'roll'; who: string; label: string; expr: string; dice: number[]; total: number; secret?: boolean; token?: Id; pl?: Id; res?: 'hit' | 'miss' | 'crit'; dmg?: number } // res, dmg: an attack roll's outcome for its popup, added once known (server/rules/core.ts attackRoll; the same as its log line says)
  | { type: 'anim'; token: Id; anim: string; target?: Id; at?: [number, number] }
  | { type: 'damage'; token: Id; amount: number; heal?: boolean; crit?: boolean; miss?: boolean; noNum?: boolean; kind?: string } // noNum: table rule hides the number; kind: the damage type (fire, slashing...), for the hit sound
  | { type: 'save'; token: Id; ok: boolean } // a saving throw against a known DC (the map tags it "Saved" / "Failed")
  | { type: 'fx'; fx: string; from?: Id; to?: Id; at?: [number, number] }
  | { type: 'ping'; x: number; y: number; who: string }
  | { type: 'measure'; a: [number, number]; b: [number, number]; ft: number; who: string } // a shared measure (squares; not from/to: those name tokens)
  | { type: 'turn'; token: Id; name: string; ended?: Id } // ended: the DM ended this (player's) token's turn before it
  | { type: 'sfx'; name: SfxName }
  | { type: 'emote'; token: Id; emote: Emote }
  | { type: 'talkEnded'; npc: string; why: 'farewell' | 'read' | 'fight' | 'scene' | 'gone' | 'down'; who?: string } // a conversation closed by itself (server/rules/talk.ts)
  | { type: 'job'; id: Id; kind: string; status: string; brief: string; text?: string; secret: true }; // a job changed (server/jobs.ts); DM side only

export type ClientMsg =
  | { t: 'act'; id?: number; a: Action }
  | { t: 'fight'; id: number; fight: Id } // a finished fight's steps, filtered for this viewer (answered with 'res', data = Fight)
  | { t: 'ping' };

export type ServerMsg =
  | { t: 'hello'; you: { role: 'dm' | 'player' | 'stream'; id?: Id; name?: string } } // stream: the read-only spectator page (/stream)
  | { t: 'state'; s: GameState }
  | { t: 'ev'; e: GameEvent }
  | { t: 'pos'; token: Id; x: number; y: number; facing?: string } // a token moved (out of combat: no full state)
  | { t: 'pong' } // the answer to a client's ping (net.ts: a link that stays silent is dropped and dialled again)
  | { t: 'lobby'; status: 'waiting' | 'denied' } // instead of the state while the DM hasn't let this player in (server/lobby.ts)
  | { t: 'saved'; ok: boolean; at: number } // DM only: the save was written (ok) or failed and is retried (server/store.ts makeSaver)
  | { t: 'res'; id: number; ok: boolean; error?: string; errorKey?: string; errorParams?: Record<string, string | number>; data?: unknown };
