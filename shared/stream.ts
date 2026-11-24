// Streaming on Twitch: the chat hooks' settings, what the DM's Stream tab and the OBS overlay get, and the
// pure helpers for untrusted chat text (cleaning, the word filter, names). The engine is server/stream.ts.

/** The hooks' switches and limits (the DM's Stream tab). Times in seconds. */
export interface StreamCfg {
  votes: boolean;
  cheers: boolean;
  cheerMin: number; // cheers a PC needs at least
  cheerPct: number; // ... or this % of the viewers who chatted lately, whichever is more
  chaos: boolean;
  chaosMin: number;
  chaosPct: number;
  chaosCooldownS: number; // after a complication the meter rests this long
  chaosApproval: boolean; // the DM approves a complication before the AI DM gets it
  suggest: boolean;
  suggestCooldownS: number; // per viewer
  suggestShow: number; // how many the AI DM sees
  names: boolean;
  bets: boolean;
  betPoints: number;
  cmdCooldownS: number; // per viewer, between commands (votes don't count)
  aiPerMin: number; // chat events the AI DM gets per minute at most (more wait their turn)
  activeMin: number; // "viewers who chatted lately" = in the last this many minutes
}

export const DEFAULT_CFG: StreamCfg = {
  votes: true,
  cheers: true, cheerMin: 3, cheerPct: 20,
  chaos: true, chaosMin: 5, chaosPct: 30, chaosCooldownS: 300, chaosApproval: true,
  suggest: true, suggestCooldownS: 180, suggestShow: 5,
  names: true,
  bets: true, betPoints: 10,
  cmdCooldownS: 3, aiPerMin: 6, activeMin: 5,
};

/** Allowed range of each number setting. */
export const CFG_RANGE: Partial<Record<keyof StreamCfg, [number, number]>> = {
  cheerMin: [1, 500], cheerPct: [0, 100], chaosMin: [1, 500], chaosPct: [0, 100], chaosCooldownS: [0, 3600],
  suggestCooldownS: [0, 3600], suggestShow: [1, 10], betPoints: [1, 1000], cmdCooldownS: [0, 60], aiPerMin: [1, 30], activeMin: [1, 30],
};

/** A first list of complications; the DM edits it in the Stream tab. */
export const SEED_COMPLICATIONS = [
  'A sudden downpour soaks everything',
  'A rival adventuring party shows up',
  'A goblin merchant wanders by with odd wares',
  'A stray dog decides to follow the party',
  'The ground gives way into an old cellar',
  'A messenger arrives with an urgent letter for one of the party',
  'Thick fog rolls in',
  'A bell rings in the distance: something is being announced',
  "Someone's coin purse goes missing",
  "A familiar face from someone's past appears",
  'A swarm of bats bursts out nearby',
  'A wagon loses a wheel and blocks the way',
  'A wandering bard starts singing about the party, badly',
  'A guard patrol wants to ask some questions',
  'A strange glowing stone falls from the sky nearby',
  'A wild animal charges through',
];

export const LIMITS = { suggestion: 120, question: 150, option: 60, complication: 160, filterWords: 200, complications: 60, ignored: 500, pool: 300, keepSuggestions: 10 };

export interface StreamSuggestion {
  id: string;
  login: string;
  name: string;
  text: string;
  t: number;
}

/** What the stream keeps per campaign (saves/<campaign>/stream.json; never in the game state). */
export interface StreamSaved {
  cfg: StreamCfg;
  paused?: boolean; // all hooks paused (the DM's switch, or a mod's !hooks off)
  want?: boolean; // the DM had it connected: reconnect on the next start
  filter: string[]; // words that drop a message
  complications: string[];
  ignored: string[]; // logins
  pool: { login: string; name: string }[]; // !join names waiting for an NPC
  used: string[]; // logins whose name was given out (each name once)
  pending: { id: string; text: string; t: number }[]; // complications waiting for the DM's OK
  latest?: { text: string; t: number }; // the last complication the AI DM got
  suggestions: StreamSuggestion[];
  board: Record<string, { name: string; points: number; wins: number }>; // prediction points by login
  n: number; // id counter
}

export type StreamStatus =
  | { state: 'off' }
  | { state: 'connecting'; channel: string }
  | { state: 'connected'; channel: string }
  | { state: 'retry'; channel: string; at: number; error?: string };

export interface StreamVote {
  id: string;
  question: string;
  options: { text: string; n: number }[];
  endsAt: number;
  by: 'dm' | 'ai';
  done?: boolean; // ended: shown a little longer with its result
  won?: number[]; // 0-based winning options (several = a tie)
}

/** The DM's view of the stream (GameState.stream, runtime only, added for the DM by server/app.ts). */
export interface StreamView extends StreamSaved {
  channel: string;
  status: StreamStatus;
  vote?: StreamVote;
  chaos: { fill: number; need: number; coolUntil?: number };
  active: number; // viewers who chatted lately
  cheers: { char: string; name: string; n: number; need: number; given: boolean }[];
  bets: { name: string; n: number }[]; // per PC
  betsOpen: boolean;
  recent: { t: number; name: string; text: string; note: string }[]; // note: a message key (tm)
  now: number;
}

/** What the OBS overlay may show (GET /api/overlay, no login): public things only. */
export interface OverlayView {
  now: number;
  paused?: boolean;
  on: { vote: boolean; chaos: boolean; cheers: boolean; complication: boolean; board: boolean };
  vote?: StreamVote;
  chaos?: { fill: number; need: number; coolUntil?: number };
  pops: { id: number; name: string; t: number }[];
  complication?: { text: string; t: number };
  board?: { rows: { name: string; points: number }[]; winner?: string; until: number };
}

export const OVERLAY_WIDGETS = ['vote', 'chaos', 'cheers', 'complication', 'board'] as const;

/* --------------------------------------------------------------- untrusted chat text */

// control characters, zero-width and direction marks (they can hide or reorder text)
// (by char code, so this file stays plain ASCII)
const INVISIBLE: [number, number][] = [[0x00, 0x1f], [0x7f, 0x9f], [0xad, 0xad], [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f], [0xfeff, 0xfeff], [0xfff9, 0xfffb]];
const invisible = (ch: string) => { const c = ch.charCodeAt(0); return INVISIBLE.some(([a, b]) => c >= a && c <= b); };

/** Chat text made safe to show and to quote: no control or invisible characters, one space between words,
 *  at most `max` characters. */
export function cleanChat(s: unknown, max = LIMITS.suggestion): string {
  const t = [...String(s ?? '')].map(ch => (invisible(ch) ? ' ' : ch)).join('').replace(/\s+/g, ' ').trim();
  return [...t].slice(0, max).join('').trim();
}

const QUOTES = new Set(['"', String.fromCharCode(0x201c), String.fromCharCode(0x201d)]);
/** Text to put inside "..." for the AI: no double quotes or backslashes to break out of the quote. */
export const quoted = (s: string) => `"${[...s].map(ch => (QUOTES.has(ch) ? "'" : ch === '\\' ? '/' : ch)).join('')}"`;

/** A viewer's name as shown and given to NPCs: the display name when it is plain letters, digits and _, else
 *  the login (always plain). */
export function cleanName(display: unknown, login: string): string {
  const d = String(display ?? '').trim();
  return /^[A-Za-z0-9_]{1,25}$/.test(d) ? d : login.replace(/[^a-z0-9_]/g, '').slice(0, 25);
}

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };
const fold = (s: string) => [...s.normalize('NFKD')].filter(ch => { const c = ch.charCodeAt(0); return c < 0x300 || c > 0x36f; }).join('').toLowerCase().replace(/[013457@$!]/g, c => LEET[c]); // accents off, leet letters back

/** Does the text hit the DM's word filter? A word that is (or, for entries of 4+ letters, starts with) an
 *  entry, or an entry of 5+ letters anywhere once spaces and dots are squeezed out ("b a d w o r d").
 *  Letters are folded: case, accents, 0/1/3/4/5/7/@/$. */
export function filterHit(text: string, words: string[]): boolean {
  if (!words.length) return false;
  const f = fold(text);
  const tokens = f.split(/[^a-z0-9]+/).filter(Boolean);
  const squeezed = tokens.join('');
  for (const raw of words) {
    const w = fold(raw).replace(/[^a-z0-9]/g, '');
    if (!w) continue;
    if (tokens.some(x => x === w || (w.length >= 4 && x.startsWith(w)))) return true;
    if (w.length >= 5 && squeezed.includes(w)) return true;
  }
  return false;
}

/** Loose name match for !cheer / !bet: case, spaces and punctuation don't matter; exact, then prefix, then
 *  a part ("wen" finds "Wen", "zi" finds "Zib"). One match or none. */
export function matchName<T>(items: T[], query: string, name: (x: T) => string): T | undefined {
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const q = n(query);
  if (!q) return undefined;
  for (const test of [(x: string) => x === q, (x: string) => x.startsWith(q), (x: string) => x.includes(q)]) {
    const hit = items.filter(i => test(n(name(i))));
    if (hit.length === 1) return hit[0];
    if (hit.length > 1) return undefined;
  }
  return undefined;
}
