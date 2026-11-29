// A player let in with no way to start: no character of their own, none free to pick and no permission to make one
// (a new campaign has no PCs). The player's pick screen says so (player/PlayerView.tsx Claim); the DM gets a notice
// with "Let players create characters" (lobby/Lobby.tsx StuckNotice).
import type { Character, GameState, Player } from './types.ts';

/** PCs the pick screen lets a player take: not played by someone who is online. */
export const pickablePcs = (s: GameState): Character[] =>
  Object.values(s.characters).filter(c => c.kind === 'pc' && !(c.player && (c.kept || s.players[c.player]?.online)));

/** Players at the table (let in, page open, not an AI seat) without a PC, with nothing to pick and no permission to create one. */
export function stuckPlayers(s: GameState): Player[] {
  if (s.settings.allowCreate || pickablePcs(s).length) return [];
  const hasPc = (p: Player) => Object.values(s.characters).some(c => c.kind === 'pc' && c.player === p.id);
  return Object.values(s.players).filter(p => !p.lobby && p.online && !p.seat && !hasPc(p));
}
