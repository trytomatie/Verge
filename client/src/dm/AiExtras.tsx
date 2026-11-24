// The AI tab's helpers (server/dmtools.ts): the table's pace (time since the last fight, talk with an NPC
// and discovery, the same readout the AI DM gets in look_at_table) and the player hints switch. DM-only.
import { useEffect, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import type { GameState, PaceMark } from '../../../shared/types.ts';
import { act } from '../net.ts';
import { Toggle } from '../toggle.tsx';

/** "42 min" / "<1 min" / "3 h" ago, "never", or "now" for a running fight. */
function ago(m: PaceMark | undefined, now: number): string {
  if (!m) return t('dmt.never');
  const min = Math.floor((now - m.t) / 60000);
  return min < 1 ? t('dmt.justNow') : min < 120 ? t('dmt.minAgo', { n: min }) : t('dmt.hAgo', { n: Math.round(min / 60) });
}

/** Player hints on or off (default on). Off: nothing is tracked and what was noted is dropped. */
export function HintsToggle({ state }: { state: GameState }) {
  const on = state.settings.playerHints !== false;
  return (
    <div className="col" data-testid="player-hints" style={{ gap: 2 }}>
      <Toggle on={on} label={t('dmt.hints')} onChange={v => void act({ type: 'settings', patch: { playerHints: v } })} />
      <span className="dim" style={{ fontSize: 13 }}>{t('dmt.hintsHint')}</span>
    </div>
  );
}

export function PaceReadout({ state }: { state: GameState }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000); // the minutes move on without a state change
    return () => clearInterval(id);
  }, []);
  const p = state.pace || {};
  const rows: [string, string][] = [
    [t('dmt.paceFight'), state.combat ? t('dmt.fightNow') : ago(p.fight, now)],
    [t('dmt.paceTalk'), ago(p.talk, now)],
    [t('dmt.paceFind'), ago(p.find, now)],
  ];
  return (
    <div className="col" data-testid="pace" style={{ gap: 2 }}>
      <span className="ttl">{t('dmt.pace')}</span>
      {rows.map(([k, v]) => (
        <div key={k} className="row" style={{ fontSize: 13 }}><span className="grow dim">{k}</span><span>{v}</span></div>
      ))}
    </div>
  );
}
