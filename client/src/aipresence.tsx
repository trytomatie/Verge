// The AI DM's presence badge: here / resting (a watcher wakes it on the next move) / waking / away, so the
// table knows how fast the AI DM reacts (server/presence.ts). Nothing when the AI is off.
import { t } from '../../shared/i18n/index.ts';
import type { GameState } from '../../shared/types.ts';

/** framed: its own pixel panel (player view); unframed sits inside another panel (the DM's top bar). */
export function AiPresenceBadge({ state, framed }: { state: GameState; framed?: boolean }) {
  const p = state.aiPresence;
  if (!p) return null;
  return (
    <span className={`aipres ${p}${framed ? ' win' : ''}`} role="status" title={t(`aiPres.${p}Tip`)}>
      <i className="aipres-dot" aria-hidden="true" />
      {t(`aiPres.${p}`)}
    </span>
  );
}
