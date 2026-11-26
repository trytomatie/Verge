// Log lines and speech for an AI (the AI DM: wait_for_events, look_at_table, the app-run DM's briefing; AI player
// seats). Player text is rendered by shared/safetext.ts: one line, free text in quotes it can't close, names
// without quotes; a line a player caused says "player <name>", so nothing a player types can pass for the human
// DM's chat ("DM tells you", only from the real dmChat channel: server/mcp.ts), a rules line or the log itself.
import type { GameState, Id, LogEntry } from '../shared/types.ts';
import { english, msg, type Params } from '../shared/i18n/index.ts';
import { aiName, flat, said } from '../shared/safetext.ts';

/** A log line's text for the AI: re-rendered from its key with every string param on one line and the free text
 *  ({text}: a gambit, a cast note, a memory) quoted; plain text on one line. */
export function logText(e: Pick<LogEntry, 'text' | 'key' | 'params'>): string {
  const params = Object.entries(e.params || {});
  // only lines with free text or a param that isn't one clean line are rendered again; the rest read as logged
  if (!e.key || !params.some(([k, v]) => typeof v === 'string' && (k === 'text' || flat(v, ' ') !== v))) return flat(e.text);
  const p: Params = {};
  for (const [k, v] of params) p[k] = typeof v !== 'string' ? v : k === 'text' ? said(v, 600) : k.startsWith('_') ? v : flat(v, ' ');
  return flat(english(msg(e.key, p)));
}

/** Who speaks: "player Bob (as Ostric)" for a line a player sent (`pl` = their id; tokenless: "player Bob"), else
 *  the speaker's name (an NPC, the DM, the AI). */
export function speakerOf(s: Pick<GameState, 'players'> | undefined, who: string | undefined, pl: Id | undefined): string {
  const name = aiName(who || '?', 80);
  if (!pl) return name;
  const p = aiName(s?.players[pl]?.name || 'unknown', 40);
  return p === name ? `player ${p}` : `player ${p} (as ${name})`;
}

/** What someone said, as one line: `player Bob (as Ostric) says: "..."` or `Snikkle (AI): "..."`. */
export function sayLine(s: Pick<GameState, 'players'> | undefined, who: string | undefined, text: string, pl?: Id, tag = ''): string {
  return pl ? `${speakerOf(s, who, pl)}${tag} says: ${said(text, 600)}` : `${speakerOf(s, who, undefined)}${tag}: ${said(text, 600)}`;
}
