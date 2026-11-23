// Fights in the dark, kept fair (playtest 1: monsters shot out of fog and darkness nobody could click):
// the fog lifts by itself where the party sees, a creature that attacks gives its square away, and the AI
// DM hears when enemies see the party while the party sees none of them.
import type { Character, GameState, Token } from '../shared/types.ts';
import { sqKey } from '../shared/collision.ts';
import { sees, visionFor, visionMatters } from '../shared/vision.ts';

const lifted = new WeakMap<Uint8Array, string[]>(); // vision -> the revealed list it was last merged into

/** Fog that follows sight: every square the PCs on the active scene see (shared/vision.ts visionFor) joins
 *  the fog's revealed squares, so explored ground stays open. Only where vision matters (walls or less than
 *  bright light: otherwise the PCs would see everything and the fog is the DM's alone) and unless the DM set
 *  the scene's fog to manual. Runs after every action (server/table.ts act).
 *  shortcut: a long click-walk reveals only what the PC sees where it stops, not along the path. */
export function liftFog(s: GameState) {
  const sc = s.scenes[s.activeScene];
  if (!sc?.fog || sc.fogManual || !visionMatters(sc)) return;
  const vis = visionFor(s, Object.values(s.characters).filter(c => c.kind === 'pc').map(c => c.id));
  if (!vis || lifted.get(vis) === sc.fog.revealed) return; // nothing new since the last merge
  const open = new Set(sc.fog.revealed), n = open.size, cols = sc.grid.cols;
  for (let i = 0; i < vis.length; i++) if (vis[i]) open.add(`${i % cols},${(i / cols) | 0}`);
  if (open.size !== n) sc.fog.revealed = [...open];
  lifted.set(vis, sc.fog.revealed);
}

/** An NPC attacking (or casting at someone) gives its square away: players get its token until it moves
 *  (server/view.ts tokenVisible), so they can see who hit them and strike back (at disadvantage while they
 *  still can't see it). The DM's own hidden flag still wins. */
export function giveAway(c: Character, t: Token) {
  if (c.kind !== 'pc') t.seenAt = sqKey(Math.round(t.x), Math.round(t.y));
}

/** Enemies that see at least one PC while no PC sees them (they attack with advantage, the PCs at
 *  disadvantage): the names, for the AI DM's warning. */
export function unseenFoes(s: GameState): string[] {
  const sc = s.scenes[s.activeScene];
  if (!sc || !visionMatters(sc)) return [];
  const bodies = Object.values(sc.tokens).flatMap(t => {
    const c = t.charId ? s.characters[t.charId] : undefined;
    return c ? [{ t, c }] : [];
  });
  const out = (c: Character) => c.conditions.includes('dead') || c.conditions.includes('down');
  const pcs = bodies.filter(b => b.c.kind === 'pc' && !out(b.c));
  return bodies
    .filter(b => b.c.kind !== 'pc' && b.c.side === 'enemy' && !out(b.c))
    .filter(b => pcs.some(p => sees(s, b.c, b.t, p.t)) && !pcs.some(p => sees(s, p.c, p.t, b.t)))
    .map(b => b.c.sheet.name);
}

/** The warning line for the AI DM, or '' when the party isn't blind to anyone. */
export function sightWarning(s: GameState) {
  const foes = unseenFoes(s);
  if (!foes.length) return '';
  return `Sight warning: ${foes.join(', ')} ${foes.length === 1 ? 'sees' : 'see'} the party but no PC sees ${foes.length === 1 ? 'it' : 'them'} (darkness or out of sight): they attack with advantage, the PCs attack them at disadvantage and players only get a token once it attacks. A deadly fight for a low-level party: add light (set_light), let them come into view, or hold some back.`;
}
