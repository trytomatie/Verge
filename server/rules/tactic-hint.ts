// A little sense for enemies: which foe is worth going for (foeScore, used by monsterTurn when the fight's
// tactics don't say otherwise: reachable this turn first, then wounded and concentrating ones over the plain
// nearest), and the AI DM's hint line on an NPC's turn (tacticHint: good targets incl. casters and low AC,
// cover and flanking, retreating when badly hurt unless fanatical).
import type { Character, GameState, Id, Token } from '../../shared/types.ts';
import { humanHolder } from '../../shared/hotbar.ts';
import { speedOf, statsOf, weaponInfo } from '../../shared/spells.ts';
import { weaponsOf } from '../../shared/hotbar.ts';
import { bodies, gap, has, hostile, isOut } from './core.ts';

const caster = (c: Character) => c.sheet.spells.length > 0 || !!statsOf(c).castAb;
/** Fights from afar: a bow (or the like) first, or a spellcaster without weapons (as monsterTurn sees it). */
const ranged = (c: Character) => { const w = weaponsOf(c)[0]; return w ? weaponInfo(w).reach === 0 : caster(c); };
const hpFrac =(c: Character) => (c.sheet.hp.max ? Math.max(0, c.sheet.hp.cur) / c.sheet.hp.max : 1);

/** The tactics a creature plays by: the fight's (set_tactics: meant for the enemies, so never for the party's
 *  side: allied guards don't flee or hold back) plus its own library entry's. */
export function tacticsOf(s: GameState, c: Character): string {
  return [c.side !== 'party' && s.combat?.tactics, c.libraryId && s.library[c.libraryId]?.tactics].filter(Boolean).join('; ');
}

/** The farthest a creature hits from: its longest attack, at least 60 ft for a spellcaster. */
export function reachOf(c: Character): number {
  const ws = weaponsOf(c).map(w => { const wi = weaponInfo(w); return Math.max(wi.reach, wi.range?.[1] || 0); });
  return Math.max(5, ...ws, caster(c) || c.sheet.spellcasting?.innate?.length ? 60 : 0);
}

/** How worth attacking a foe is from `from` (lower = better): out of reach this turn (move + reach) only by
 *  distance; in reach, wounded and concentrating foes come before the nearest (equal ones: the nearest). */
export function foeScore(s: GameState, from: Pick<Token, 'x' | 'y' | 'size'>, f: { t: Token; c: Character }, moveFt: number, reachFt: number): number {
  const d = gap(s, from, f.t);
  if (d > moveFt + reachFt) return 1000 + d;
  const hp = hpFrac(f.c), bloodied = hp <= 0.5 ? 1 + (0.5 - hp) * 4 : 0; // at half HP or less: 1 to 3
  return (d / 5) * 0.3 - bloodied - (has(f.c, 'concentrating') ? 3 : 0);
}

/** The AI DM's tactics hint for an NPC whose turn it is ('' for PCs and creatures a player runs). */
export function tacticHint(s: GameState, tokenId: Id): string {
  const sc = s.scenes[s.activeScene], t = sc?.tokens[tokenId];
  const c = t?.charId ? s.characters[t.charId] : undefined;
  if (!t || !c || c.kind !== 'npc' || humanHolder(s, c) || isOut(c)) return '';
  const foes = bodies(s).filter(b => hostile(c, b.c) && !isOut(b.c) && !has(b.c, 'dead'));
  if (!foes.length) return '';
  const move = speedOf(c), reach = reachOf(c);
  const score = (f: { t: Token; c: Character }) => foeScore(s, t, f, move, reach) - (caster(f.c) ? 1 : 0) - (f.c.sheet.ac <= 12 ? 0.5 : 0);
  const best = foes.map(f => ({ f, v: score(f) })).sort((a, b) => a.v - b.v).slice(0, 2);
  const why = (x: Character) => [
    has(x, 'concentrating') && 'concentrating',
    hpFrac(x) <= 0.5 && `${Math.round(hpFrac(x) * 100)}% HP`,
    caster(x) && 'caster',
    x.sheet.ac <= 12 && `AC ${x.sheet.ac}`,
  ].filter(Boolean).join(', ');
  const bits = [`go for ${best.map(({ f, v }) => `${f.c.sheet.name}${v >= 1000 ? ' (out of reach)' : ''}${why(f.c) ? ` (${why(f.c)})` : ''}`).join(' or ')}`];
  if (hpFrac(c) <= 0.25) bits.push(`${c.sheet.name} is at ${Math.round(hpFrac(c) * 100)}% HP: retreat, flee or beg unless fanatical or mindless`);
  else if (ranged(c)) bits.push('keep distance, shoot from cover');
  else bits.push(s.settings.flanking ? 'flank with an ally (advantage)' : 'gang up with allies, use cover on the way');
  return `hint: ${bits.join('; ')}`;
}
