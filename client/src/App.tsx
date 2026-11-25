import { useEffect, useState } from 'react';
import { errorText, t } from '../../shared/i18n/index.ts';
import { DiceOverlay } from './dice/DiceOverlay.tsx';
import { DmView } from './dm/DmView.tsx';
import { connect, useGame } from './net.ts';
import { PlayerView } from './player/PlayerView.tsx';
import { LobbyScreen } from './lobby/Lobby.tsx';
import { useSfx } from './sfx.tsx';
import { useJuiceRoot } from './uifx/fx.tsx';
import { useAudio } from './audio/ui.tsx';
import { useLang } from './ui.tsx';
import { useUnits } from './units.tsx';
import './conn.css';

type Session = { role?: 'dm' | 'player'; campaign: string } | null;

export function App() {
  const [session, setSession] = useState<Session>(null);
  const [loaded, setLoaded] = useState(false);
  useLang(); // the whole tree re-renders in the new language
  useUnits(); // and in the chosen units (feet / metres)

  useEffect(() => {
    fetch('/api/session')
      .then(r => r.json().then(j => (r.ok ? j : { campaign: j.campaign })))
      .then(j => {
        setSession(j);
        setLoaded(true);
        if (j.role) connect();
      })
      .catch(() => setLoaded(true));
  }, []);

  if (!loaded) return null;
  if (!session?.role) return <Login campaign={session?.campaign} />;
  return <Table />;
}

function Table() {
  const { state, me, connected, lobby } = useGame();
  useSfx();
  useAudio(state);
  useJuiceRoot();
  if (lobby) return <LobbyScreen status={lobby} />;
  if (!state || !me)
    return (
      <div className="row" style={{ height: '100%', justifyContent: 'center' }}>
        <div className="win ttl">{connected ? t('app.loading') : t('app.connecting')}</div>
      </div>
    );
  // connection lost: a banner on top, and the table under a dim layer and inert (no clicks, no keys) until it is back
  return (
    <>
      <div className={`table-root ${connected ? '' : 'offline'}`} inert={!connected}>
        {me.role === 'dm' ? <DmView state={state} me={me} /> : <PlayerView state={state} me={me} />}
        <DiceOverlay state={state} me={me} />
      </div>
      {!connected && (
        <div className="conn-lost-back">
          <div className="win col conn-lost" role="alert">
            <span className="ttl">{t('flow.lost')}</span>
            <span className="dim">{t('flow.lostHint')}</span>
          </div>
        </div>
      )}
    </>
  );
}

function Login({ campaign }: { campaign?: string }) {
  const [name, setName] = useState(() => localStorage.getItem('verge.name') || '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, password }) });
    if (!r.ok) return setError(errorText(await r.json().catch(() => ({}))) || t('login.failed'));
    try {
      localStorage.setItem('verge.name', name);
    } catch {}
    location.reload();
  }

  return (
    <div className="row" style={{ height: '100%', justifyContent: 'center', padding: 16 }}>
      <form className="win col" style={{ width: 340, gap: 10, padding: 18 }} onSubmit={submit}>
        <div className="ttl" style={{ fontSize: 16 }}>Verge</div>
        {campaign && <div className="dim">{campaign}</div>}
        <label className="col" style={{ gap: 3 }}>
          <span className="ttl">{t('login.name')}</span>
          <input className="field" value={name} onChange={e => setName(e.target.value)} autoFocus required maxLength={30} />
        </label>
        <label className="col" style={{ gap: 3 }}>
          <span className="ttl">{t('login.password')}</span>
          <input className="field" type="password" value={password} onChange={e => setPassword(e.target.value)} required />
        </label>
        {error && <div style={{ color: '#ff9a8a' }}>{error}</div>}
        <button className="btn gold cursor">{t('login.join')}</button>
      </form>
    </div>
  );
}
