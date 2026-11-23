// AI DM presence, shown to everyone at the table so players know how fast the AI DM will react.
// Worked out from MCP traffic only:
//   here:   the AI itself called a tool (wait_for_events or anything else) in the last minute, or one is open.
//   dozing: only the watcher polls (the AI handed listening to a small script that wakes it on the first event).
//   waking: the watcher's wait returned events; the AI hasn't called anything yet (it takes a few seconds).
//   away:   no MCP call at all for 90 s.
// The watcher marks its requests with the header `X-Verge-Watcher: 1` or the query `?watcher=1`.
// shortcut: all AI sessions count together (heavy-mode workers too); split per role if that misleads.
import type { AiPresence } from '../shared/types.ts';

export const HERE_MS = 60_000; // an AI call this recent = here; a watcher call this recent = dozing
export const AWAY_MS = 90_000; // no call at all for this long = away
export const WAKE_MS = 120_000; // "waking" gives up after this long without an AI call

/** Does this MCP request come from the watcher script? */
export function isWatcher(url: string, headers: Record<string, string | string[] | undefined>): boolean {
  const q = new URL(url || '/', 'http://x').searchParams.get('watcher');
  const raw = headers['x-verge-watcher'];
  const h = Array.isArray(raw) ? raw[0] : raw;
  return [q, h].some(v => v != null && /^(1|true|yes)$/i.test(v.trim()));
}

/** Tracks AI presence; `onChange` gets the new state only when it changes (timers cover the quiet drop-offs). */
export function createPresence({ onChange, now = () => Date.now() }: { onChange?: (p: AiPresence) => void; now?: () => number } = {}) {
  let lastAi = 0; // last AI (non-watcher) call started or ended
  let lastWatch = 0; // last watcher call started or ended
  let openAi = 0;
  let openWatch = 0;
  let wokeAt = 0; // the watcher returned events at; 0 = not waking
  let sent: AiPresence | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function state(): AiPresence {
    const t = now();
    if (wokeAt && t - wokeAt < WAKE_MS) return 'waking';
    if (openAi || t - lastAi < HERE_MS) return 'here';
    if (openWatch || t - lastWatch < HERE_MS) return 'dozing';
    if (t - Math.max(lastAi, lastWatch) >= AWAY_MS) return 'away';
    return lastAi >= lastWatch ? 'here' : 'dozing'; // 60-90 s quiet: keep what it was
  }
  function emit() {
    const p = state();
    if (p !== sent) (sent = p), onChange?.(p);
    // re-check when the next time window runs out
    clearTimeout(timer);
    const t = now();
    const ends = [lastAi + HERE_MS, lastWatch + HERE_MS, Math.max(lastAi, lastWatch) + AWAY_MS, wokeAt && wokeAt + WAKE_MS].filter(x => x > t);
    if (ends.length && (lastAi || lastWatch)) (timer = setTimeout(emit, Math.min(...ends) - t + 50)), timer.unref?.();
  }
  return {
    state,
    emit,
    /** An MCP tool call starts; returns `end`, told whether a wait_for_events handed over events. */
    begin(watcher: boolean): (gotEvents?: boolean) => void {
      if (watcher) {
        openWatch++;
        lastWatch = now();
      } else {
        openAi++;
        lastAi = now();
        wokeAt = 0; // the AI is back
      }
      emit();
      return (gotEvents = false) => {
        if (watcher) {
          openWatch--;
          lastWatch = now();
          if (gotEvents && !openAi) wokeAt = lastWatch;
        } else {
          openAi--;
          lastAi = now();
        }
        emit();
      };
    },
  };
}
export type Presence = ReturnType<typeof createPresence>;
