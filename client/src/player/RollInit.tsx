// Table rule "players roll initiative themselves": a button while the player's PC waits in the order.
import { t } from '../../../shared/i18n/index.ts';
import type { GameState, Id } from '../../../shared/types.ts';
import { send } from '../ui.tsx';

export function RollInit({ state, charId }: { state: GameState; charId?: Id }) {
  const tok = charId && Object.values(state.scenes[state.activeScene]?.tokens || {}).find(x => x.charId === charId);
  if (!tok || !state.combat?.order.some(o => o.tokenId === tok.id && o.waiting)) return null;
  return (
    <div className="roll-init">
      <button className="btn gold" onClick={() => send({ type: 'rollInitiative', char: charId })}>{t('pl.rollInit')}</button>
    </div>
  );
}
