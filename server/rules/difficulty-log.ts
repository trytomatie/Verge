// The secret log line when a fight starts (startCombat, server/rules/combat.ts): how hard the fight is for the
// party against the table's difficulty setting (shared/difficulty.ts), and what to add when it is too easy.
// The AI DM reads it in start_combat's result and in its events; the DM sees it in the log (and the tag on the
// initiative panel). Only shared imports here, so combat.ts can use it without an import cycle.
import { msg } from '../../shared/i18n/msg.ts';
import { fightFoes, partyLevels, rateTable, suggestion } from '../../shared/difficulty.ts';
import type { Ctx } from '../table.ts';

export function logDifficulty(ctx: Ctx) {
  const s = ctx.state, r = rateTable(s);
  if (!r) return;
  const tip = r.verdict === 'below' ? suggestion(partyLevels(s), fightFoes(s), Object.values(s.library), r.target.setting).replace(/^add /, '').replace(/ or /g, ' / ') : '';
  ctx.log('sys', msg('log.difficulty', {
    _rating: `diff.${r.a.rating}`, adjusted: r.a.adjusted, lo: r.target.lo, hi: r.target.hi, _setting: `diff.set.${r.target.setting}`,
    _verdict: r.verdict === 'below' && !tip ? 'diff.belowBare' : `diff.${r.verdict}`, adds: tip,
  }), { secret: true });
}
