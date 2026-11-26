// Pure helpers for the dice overlay: which die showed what (from the server's roll event) and whose roll it is.
// The server's numbers are the truth; this only splits them back into dice for the animation.
import type { GameState, Id } from '../../../shared/types.ts';
import { heldBy } from '../../../shared/hotbar.ts';
import { t } from '../../../shared/i18n/index.ts';
import type { GameEvent } from '../../../shared/protocol.ts';

export type Die = { sides: number; value: number; dropped?: boolean };
export type ShownRoll = { dice: Die[]; nat: 20 | 1 | null };

/** An attack roll's outcome under its popup: "Hit · 7 damage", "Critical hit · 14 damage", "Miss". */
export const outcome = (r: Pick<Extract<GameEvent, { type: 'roll' }>, 'res' | 'dmg'>) =>
  r.res === 'miss' ? t('dice.miss') : t(r.res === 'crit' ? 'dice.crit' : 'dice.hit', { dmg: r.dmg ?? 0 });

const TERM = /([+-])?(?:(\d*)d(\d+)|(\d+))/gi;

/** Splits a roll event's dice back onto the expression's terms. Advantage/disadvantage (one extra d20)
 *  marks the d20 that didn't count as dropped (the kept one is total minus everything else); a crit
 *  (twice the dice) doubles each term. nat is 20/1 when exactly one d20 counted and it showed that. */
export function shownRoll(expr: string, dice: number[], total: number): ShownRoll {
  const terms: { sign: number; sides: number; count: number }[] = [];
  let mod = 0;
  for (const m of expr.replace(/\s+/g, '').matchAll(TERM)) {
    const sign = m[1] === '-' ? -1 : 1;
    if (m[4]) mod += sign * Number(m[4]);
    else terms.push({ sign, sides: Number(m[3]), count: m[2] ? Number(m[2]) : 1 });
  }
  const want = terms.reduce((n, t) => n + t.count, 0);
  const adv = dice.length === want + 1 && terms.some(t => t.sides === 20);
  const crit = !adv && want > 0 && dice.length === want * 2;
  const out: (Die & { sign: number })[] = [];
  let i = 0, advDone = false;
  for (const t of terms)
    for (let k = 0; k < t.count * (crit ? 2 : 1) && i < dice.length; k++) {
      if (adv && !advDone && t.sides === 20) {
        advDone = true;
        out.push({ sides: 20, value: dice[i++], sign: t.sign }, { sides: 20, value: dice[i++], sign: t.sign });
        continue;
      }
      out.push({ sides: t.sides, value: dice[i++], sign: t.sign });
    }
  while (i < dice.length) out.push({ sides: 6, value: dice[i++], sign: 1 }); // shortcut: dice the expr doesn't explain show as d6
  if (adv) {
    const a = out.findIndex(d => d.sides === 20);
    const rest = mod + out.reduce((s, d, j) => (j === a || j === a + 1 ? s : s + d.sign * d.value), 0);
    const kept = (total - rest) * out[a].sign;
    out[out[a].value === kept ? a + 1 : a].dropped = true;
  }
  const d20s = out.filter(d => d.sides === 20 && !d.dropped);
  const nat = d20s.length === 1 && (d20s[0].value === 20 || d20s[0].value === 1) ? (d20s[0].value as 20 | 1) : null;
  return { dice: out.map(({ sides, value, dropped }) => (dropped ? { sides, value, dropped } : { sides, value })), nat };
}

/** Is this roll mine? A player: rolled as their character (or their name without one). The DM: any roll
 *  that isn't a player character's. */
export function isMine(state: GameState, me: { role: 'dm' | 'player' | 'stream'; id?: Id }, who: string): boolean {
  if (me.role === 'stream') return true; // the stream page shows every roll big
  if (me.role === 'dm') return !Object.values(state.characters).some(c => c.kind === 'pc' && c.sheet.name === who);
  const pl = me.id ? state.players[me.id] : undefined;
  if (!pl) return false;
  const own = pl.charId ? state.characters[pl.charId] : undefined;
  const names = [own, ...heldBy(state, pl.id)].flatMap(c => (c ? [c.sheet.name] : [])); // their own PC and their battle extras
  return names.length ? names.includes(who) : who === pl.name;
}
