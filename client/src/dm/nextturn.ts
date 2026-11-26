// The DM's Next turn (initiative panel, tools bar): ending the turn of an online player who hasn't done anything
// yet asks once (a toast); a second press within a few seconds ends it. The AI DM's next_turn never asks.
import { idlePlayerTurn, turnInfo } from '../../../shared/hotbar.ts';
import type { GameState } from '../../../shared/types.ts';

const ARMED_MS = 5000;
let armed: { stamp: number; until: number } | undefined;

/** Should this press only warn? Returns the player's character name to warn about, or undefined: end the turn. */
export function holdTurn(state: GameState, now = Date.now()): string | undefined {
  const c = idlePlayerTurn(state), stamp = turnInfo(state).stamp;
  if (!c || (armed?.stamp === stamp && now < armed.until)) return void (armed = undefined);
  armed = { stamp, until: now + ARMED_MS };
  return c.sheet.name;
}
