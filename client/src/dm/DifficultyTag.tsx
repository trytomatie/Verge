// The fight's difficulty for the DM (shared/difficulty.ts): a small coloured tag (Trivial / Easy / Medium / Hard /
// Deadly, the numbers in its tooltip) and, when the fight is below the table's setting, a "Scale to <setting>"
// button (scaleFight, server/difficulty.ts). On the initiative panel for the running fight, in the Fights tab for
// each prepared fight.
import { t } from '../../../shared/i18n/index.ts';
import { difficultyOf, partyLevels, rate, rateTable, type Rating } from '../../../shared/difficulty.ts';
import type { GameState, PreparedFight } from '../../../shared/types.ts';
import { send } from '../ui.tsx';

const COLOR: Record<string, string> = { trivial: 'var(--ink-dim)', easy: 'var(--ok)', medium: 'var(--gold)', hard: 'var(--warn)', deadly: 'var(--hp-a)' };

function Tag({ state, r, scale }: { state: GameState; r: Rating; scale: Record<string, unknown> }) {
  const setting = `diff.set.${difficultyOf(state)}`, rating = r.a.rating, c = COLOR[rating];
  if (!r.a.xp && r.a.unknown.length) return null; // no creature with a CR: nothing to rate
  return (
    <span className="row diff" style={{ gap: 4, flexWrap: 'wrap' }}>
      <span className="diff-tag" data-rating={rating} data-verdict={r.verdict} title={t('diff.tagTip', { adjusted: r.a.adjusted, n: r.party, lo: r.target.lo, hi: r.target.hi, _setting: setting })}
        style={{ color: c, border: `1px solid ${c}`, borderRadius: 3, padding: '0 5px', fontSize: 12, lineHeight: '18px', whiteSpace: 'nowrap' }}>
        {t(`diff.${rating}`)}
      </span>
      {r.verdict === 'below' && (
        <button className="chip" title={t('diff.scaleTip', { _setting: setting })} onClick={() => send({ type: 'scaleFight', ...scale })}>{t('diff.scale', { _setting: setting })}</button>
      )}
    </span>
  );
}

/** The running fight's rating (initiative panel); nothing out of a fight or without enemies. */
export function FightDifficulty({ state }: { state: GameState }) {
  const r = state.combat ? rateTable(state) : undefined;
  return r ? <Tag state={state} r={r} scale={{}} /> : null;
}

/** A prepared fight's rating (Fights tab). */
export function PreparedDifficulty({ state, e }: { state: GameState; e: PreparedFight }) {
  const levels = partyLevels(state);
  const foes = e.groups.flatMap(g => Array.from({ length: g.count }, () => ({ name: state.library[g.libraryId]?.sheet.name || '?', cr: state.library[g.libraryId]?.cr, libraryId: g.libraryId })));
  if (!levels.length || !foes.length) return null;
  return <Tag state={state} r={rate(levels, foes, difficultyOf(state))} scale={{ fight: e.id }} />;
}
