// The secret log line when a fight starts (startCombat, server/rules/combat.ts): how hard the fight is for the
// party against the table's difficulty setting (shared/difficulty.ts), and what to add when it is too easy.
// The DM reads a plain line in the log (the XP numbers on hover: "log.difficulty.tip", and the tag on the
// initiative panel); the AI DM reads the English text with the numbers, in start_combat's result and in its
// events. Only shared imports here, so combat.ts can use it without an import cycle.
import { english, msg } from '../../shared/i18n/index.ts';
import { fightFoes, partyLevels, rateTable, suggestion } from '../../shared/difficulty.ts';
import type { Ctx } from '../table.ts';

export function logDifficulty(ctx: Ctx) {
  const s = ctx.state, r = rateTable(s);
  if (!r) return;
  const tip = r.verdict === 'below' ? suggestion(partyLevels(s), fightFoes(s), Object.values(s.library), r.target.setting).replace(/^add /, '').replace(/ or /g, ' / ') : '';
  const params = {
    _rating: `diff.word.${r.a.rating}`, adjusted: r.a.adjusted, lo: r.target.lo, hi: r.target.hi, _setting: `diff.set.${r.target.setting}`,
    _verdict: r.verdict === 'below' && !tip ? 'diff.belowBare' : `diff.${r.verdict}`, adds: tip,
  };
  const e = ctx.log('sys', msg('log.difficulty', params), { secret: true });
  e.text += ` [${english(msg('log.difficulty.tip', params))}]`;
}
