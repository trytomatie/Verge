// Pure helpers of the stream page (StreamView.tsx), tested in tests/stream.test.ts.
import type { GameState, Id } from '../../../shared/types.ts';

/** The page's options from its URL: ?ui=0 hides everything but the map, ?scale=N (1-8) sets the pixel scale. */
export function streamOptions(search: string) {
  const q = new URLSearchParams(search);
  const n = Number(q.get('scale'));
  return { ui: q.get('ui') !== '0', scale: Number.isInteger(n) && n >= 1 && n <= 8 ? n : 2 };
}

/** Whom the camera follows: the creature whose turn it is in a fight (if the party sees it), else the PCs on the map. */
export function followOf(s: GameState): Id[] {
  const cb = s.combat, tokens = s.scenes[s.activeScene]?.tokens || {};
  const turn = cb && cb.turn >= 0 ? cb.order[cb.turn]?.tokenId : undefined;
  if (turn && tokens[turn]) return [turn];
  return Object.values(tokens).filter(tk => tk.charId && s.characters[tk.charId]?.kind === 'pc').map(tk => tk.id);
}

/** How long a subtitle stays: long enough to read it out loud. */
export const subtitleMs = (text: string) => Math.min(12_000, Math.max(3500, 2500 + 55 * text.length));
