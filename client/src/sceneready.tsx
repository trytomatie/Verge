// The scene change the players confirm (server/sceneready.ts): the player's card with Ready, and the DM's card
// with who is ready, Go now and Cancel. Both sit at the top of the map.
import { t } from '../../shared/i18n/index.ts';
import type { GameState, Id, Player } from '../../shared/types.ts';
import { send } from './ui.tsx';

/** The players the change waits for (same rule as the server's waitedFor). */
const waitedFor = (s: GameState): Player[] =>
  Object.values(s.players).filter(p => p.online && !p.lobby && !p.seat && p.charId && s.characters[p.charId]);

/** Player: "The DM wants to move to X" with Ready (pressing again takes it back). */
export function SceneReadyCard({ state, me }: { state: GameState; me: Id }) {
  const sc = state.sceneChange;
  if (!sc) return null;
  const ready = sc.ready.includes(me);
  const others = waitedFor(state).filter(p => p.id !== me && !sc.ready.includes(p.id)).map(p => p.name);
  return (
    <div className="win col scene-ready" role="status" aria-label={t('sr.wants', { scene: sc.name })}>
      <span className="ttl">{t('sr.wants', { scene: sc.name })}</span>
      <div className="row" style={{ justifyContent: 'center' }}>
        <button className={`btn ${ready ? '' : 'gold'}`} aria-pressed={ready} title={t('sr.readyTip')} onClick={() => send({ type: 'sceneReady', ready: !ready })}>
          {ready ? '✓ ' : ''}{t('sr.ready')}
        </button>
        {ready && others.length > 0 && <span className="dim">{t('sr.waiting', { names: others.join(', ') })}</span>}
      </div>
    </div>
  );
}

/** DM: the waiting change, each online player ✓ or …, Go now and Cancel. */
export function SceneReadyDm({ state }: { state: GameState }) {
  const sc = state.sceneChange;
  if (!sc) return null;
  return (
    <div className="win col scene-ready scene-ready-dm" role="status" title={t('sr.dmTip')}>
      <span className="ttl">{t('sr.dmTitle', { scene: sc.name })}</span>
      <div className="row wrap" style={{ justifyContent: 'center', gap: 10 }}>
        {waitedFor(state).map(p => {
          const ok = sc.ready.includes(p.id);
          return <span key={p.id} className={ok ? 'sr-ok' : 'dim'} title={t(ok ? 'sr.isReady' : 'sr.notReady')}>{ok ? '✓' : '…'} {p.name}</span>;
        })}
      </div>
      <div className="row" style={{ justifyContent: 'center' }}>
        <button className="btn gold" onClick={() => send({ type: 'sceneGo' })}>{t('sr.go')}</button>
        <button className="btn" onClick={() => send({ type: 'sceneCancel' })}>{t('sr.cancel')}</button>
      </div>
    </div>
  );
}
