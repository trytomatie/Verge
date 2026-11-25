// The lobby (server/lobby.ts): the player's waiting screen, the DM's Approve / Deny buttons (queue card and
// a popup when someone new asks), the DM's notice when a player has no character to pick, and the lobby settings
// with the player list (kick).
import { useEffect, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { stuckPlayers } from '../../../shared/lobby.ts';
import type { GameState, QueueItem } from '../../../shared/types.ts';
import type { Lobby } from '../net.ts';
import { send } from '../ui.tsx';

const logout = () => fetch('/api/logout', { method: 'POST' }).finally(() => location.reload());

/** What a player sees until the DM lets them in (or after being turned away). */
export function LobbyScreen({ status }: { status: Exclude<Lobby, null> }) {
  return (
    <div className="lobby">
      <div className="win col lobby-card">
        <div className="ttl" style={{ fontSize: 18 }}>Verge</div>
        {status === 'waiting' ? (
          <>
            <div className="lobby-torch" aria-hidden />
            <div className="ttl lobby-wait">{t('lobby.waiting')}</div>
            <div className="dim">{t('lobby.waitingHint')}</div>
          </>
        ) : (
          <div className="ttl">{status === 'denied' ? t('lobby.denied') : t('lobby.gone')}</div>
        )}
        <button className="btn" onClick={logout}>{status === 'waiting' ? t('lobby.leave') : t('lobby.again')}</button>
      </div>
    </div>
  );
}

const playerOf = (state: GameState, q: QueueItem) => (q.from ? state.players[q.from] : undefined);

/** Approve / Deny / Always allow for a 'join' queue item. */
export function JoinActions({ state, q }: { state: GameState; q: QueueItem }) {
  const p = playerOf(state, q);
  if (!p) return <button className="chip" onClick={() => send({ type: 'queueDone', id: q.id })}>{t('dm.ok')}</button>;
  return (
    <div className="row wrap" style={{ gap: 4 }}>
      <button className="chip on" onClick={() => send({ type: 'approve', player: p.id })}>{t('lobby.approve')}</button>
      <button className="chip" onClick={() => send({ type: 'approve', player: p.id, always: true })} title={t('lobby.alwaysTip')}>{t('lobby.always')}</button>
      <button className="chip" onClick={() => send({ type: 'deny', player: p.id })}>{t('lobby.deny')}</button>
    </div>
  );
}

/** The DM's popup when a new name asks to join (stays until answered or closed). */
export function JoinToast({ state }: { state: GameState }) {
  const asks = state.queue.filter(q => q.kind === 'join' && playerOf(state, q)?.lobby === 'waiting');
  const [closed, setClosed] = useState<string[]>([]);
  const q = asks.find(x => !closed.includes(x.id));
  useEffect(() => setClosed(c => c.filter(id => asks.some(a => a.id === id))), [asks.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!q) return null;
  return (
    <div className="win col join-toast" role="alert">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="ttl">{playerOf(state, q)?.claims ? t('lobby.asksBack', { name: playerOf(state, q)!.name }) : t('lobby.asks', { name: q.text })}</span>
        <button className="icon-btn" onClick={() => setClosed([...closed, q.id])} aria-label={t('ui.close')}>✕</button>
      </div>
      <JoinActions state={state} q={q} />
    </div>
  );
}

const letCreate = () => send({ type: 'settings', patch: { allowCreate: true } });

/** The DM's popup when a player at the table has nothing to pick and may not create a character (shared/lobby.ts).
 *  Closing it only hides the popup: the DM queue keeps a card per player (StuckCards) until it is solved. */
export function StuckNotice({ state }: { state: GameState }) {
  const names = stuckPlayers(state).map(p => p.name).join(', ');
  const [closed, setClosed] = useState('');
  if (!names || closed === names) return null;
  return (
    <div className="win col join-toast stuck-notice" role="alert">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="ttl">{t('lobby.stuck', { names })}</span>
        <button className="icon-btn" onClick={() => setClosed(names)} aria-label={t('ui.close')} title={t('lobby.stuckClose')}>✕</button>
      </div>
      <span className="dim">{t('lobby.stuckHint')}</span>
      <div className="row">
        <button className="chip on" onClick={letCreate}>{t('lobby.letCreate')}</button>
      </div>
    </div>
  );
}

/** DM queue cards, one per stuck player: derived from the state, so each stays until creating is allowed, the
 *  player gets a PC (or one comes free) or the player leaves. */
export function StuckCards({ state }: { state: GameState }) {
  return stuckPlayers(state).map(p => (
    <div key={p.id} className="card stuck-card">
      <span><b>{p.name}: </b>{t('lobby.stuckCard')}</span>
      <span className="dim">{t('lobby.stuckHint')}</span>
      <div className="row wrap" style={{ gap: 4 }}>
        <button className="chip on" onClick={letCreate}>{t('lobby.letCreate')}</button>
      </div>
    </div>
  ));
}

/** Settings: approval on/off, the AI may approve, always-allowed names, and the players (kick). */
export function LobbySettings({ state }: { state: GameState }) {
  const st = state.settings;
  const set = (patch: Partial<GameState['settings']>) => send({ type: 'settings', patch });
  const [kick, setKick] = useState('');
  const players = Object.values(state.players);
  return (
    <div className="col">
      <span className="ttl">{t('lobby.title')}</span>
      <label className="row"><input type="checkbox" checked={!!st.approval} onChange={e => set({ approval: e.target.checked })} /> {t('lobby.approval')}</label>
      <label className="row"><input type="checkbox" checked={!!st.aiApproves} onChange={e => set({ aiApproves: e.target.checked })} /> {t('lobby.aiApproves')}</label>
      {!!st.allowNames?.length && (
        <div className="row wrap" style={{ gap: 4 }}>
          <span className="dim">{t('lobby.allowed')}</span>
          {st.allowNames.map(n => (
            <button key={n} className="chip" title={t('lobby.unallow')} onClick={() => set({ allowNames: st.allowNames!.filter(x => x !== n) })}>{n} ✕</button>
          ))}
        </div>
      )}
      {players.map(p => (
        <div key={p.id} className="row">
          <span className={`pip ${p.online ? 'on' : ''}`} />
          <span className="grow">{p.name}</span>
          <span className="dim">{p.lobby ? t(`lobby.st.${p.lobby}`) : p.online ? t('lobby.st.online') : t('lobby.st.offline')}</span>
          {p.lobby === 'waiting' ? (
            // only while they ask (their page is open): a closed browser waits with no Let in (server/lobby.ts leaveLobby)
            state.queue.some(q => q.kind === 'join' && q.from === p.id) &&
            <button className="chip on" onClick={() => send({ type: 'approve', player: p.id })}>{t('lobby.approve')}</button>
          ) : !p.lobby && (
            // two clicks: the first arms it
            <button className={`chip ${kick === p.id ? 'on' : ''}`} onClick={() => (kick === p.id ? (send({ type: 'kick', player: p.id }), setKick('')) : setKick(p.id))}>
              {kick === p.id ? t('lobby.kickSure') : t('lobby.kick')}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
