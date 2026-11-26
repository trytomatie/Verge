// The stream page (/stream?key=..., OBS on Twitch): the game as the audience sees it, made for 1920 x 1080.
// The server sends the party view (server/view.ts partyView: what any PC sees, nothing of the DM's); this page
// only draws it, and never acts. The map fills the screen and the camera follows the turn's creature in a fight,
// else the party; the turn order across the top, the party's portraits and HP at the bottom, the newest spoken
// and narrated lines as subtitles, big dice for every roll. No buttons, menus or cursor.
// URL: ?ui=0 = the map only, ?scale=N = N screen pixels per sprite pixel (whole numbers, 2 if not set).
// The left and right edges and the corners stay free for the separate /overlay page.
import { useEffect, useRef, useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import type { Character, GameState, LogEntry } from '../../../shared/types.ts';
import { followOf, streamOptions, subtitleMs } from './streamopts.ts';
import { DiceOverlay } from '../dice/DiceOverlay.tsx';
import { MapView } from '../map/MapView.tsx';
import { connect, useGame, type Me } from '../net.ts';
import { useAudio } from '../audio/ui.tsx';
import { useSfx } from '../sfx.tsx';
import { condIcon } from '../icons.ts';
import { uiHave } from '../player/bar.tsx';
import { charOfToken, condName, HpBar, isDown, logText, Portrait, tokensOf } from '../ui.tsx';
import { TimeAnnounce, TimePlaque } from '../time.tsx';
import { clockShown, hasTime } from '../../../shared/time.ts';
import { CalendarClock } from '../clock.tsx';
import { Speech } from '../speech.tsx';
import './stream.css';

const noSend = async () => ({ ok: false });

export function StreamApp() {
  useEffect(() => connect('/ws?as=stream'), []);
  const { state, me, connected } = useGame();
  useSfx(); // sounds and music go to OBS too
  useAudio(state);
  if (!state || !me) return <div className="stream stream-wait"><span className="dim">{connected ? t('app.loading') : t('app.connecting')}</span></div>;
  return <StreamView state={state} me={me} />;
}

function StreamView({ state, me }: { state: GameState; me: Me }) {
  const [opts] = useState(() => streamOptions(location.search));
  const scene = state.scenes[state.activeScene];
  return (
    <div className="stream" data-ui={opts.ui ? '1' : '0'}>
      {scene && !state.settings.prep ? (
        <MapView state={state} me={me} send={noSend} watch={{ follow: followOf(state), scale: opts.scale, top: opts.ui ? (state.combat ? 180 : 0) + (hasTime(state.time) && !clockShown(state) ? 56 : 0) : 0, bottom: opts.ui ? 130 : 0 }} />
      ) : (
        <div className="curtain"><span className="win ttl">{t('pl.preparing')}</span></div>
      )}
      {opts.ui && (
        <>
          {(state.combat || (hasTime(state.time) && !clockShown(state))) && (
            <div className="stream-top hud-top">
              {!clockShown(state) && <TimePlaque time={state.time} className="streamtime" />}
              {state.combat && <TurnOrder state={state} />}
            </div>
          )}
          <TimeAnnounce time={state.time} />
          <CalendarClock state={state} where="stream" />
          <Subtitles log={state.log} />
          <PartyRow state={state} />
          <DiceOverlay state={state} me={me} />
        </>
      )}
    </div>
  );
}

/** The fight's order across the top (only creatures the party sees), the round and whose turn it is. */
function TurnOrder({ state }: { state: GameState }) {
  const cb = state.combat!;
  const cur = cb.turn >= 0 ? cb.order[cb.turn]?.tokenId : undefined;
  const now = cur ? charOfToken(state, cur) : undefined;
  return (
    <>
      <div className="win row stream-init" aria-label={t('spage.round', { round: cb.round })}>
        <span className="ttl stream-round">{t('spage.round', { round: cb.round })}</span>
        {cb.order.map(o => {
          const c = charOfToken(state, o.tokenId);
          if (!c || c.conditions.includes('dead')) return null; // the dead have no more turns
          const on = o.tokenId === cur;
          return (
            <div key={o.tokenId} className={`col stream-fighter ${on ? 'on' : ''} side-${c.side}`}>
              <Portrait c={c} on={on} size={on ? 64 : 48} />
              {c.sheet.hp.max > 0 && <HpBar c={c} width={on ? 64 : 48} />}
            </div>
          );
        })}
      </div>
      {now && <div className="win stream-now ttl">{now.sheet.name}</div>}
    </>
  );
}

/** The PCs at the bottom: portrait, name, HP bar and numbers, conditions; the one whose turn it is lit. */
function PartyRow({ state }: { state: GameState }) {
  const onMap = new Set(tokensOf(state).map(tk => tk.charId));
  const pcs = Object.values(state.characters).filter(c => c.kind === 'pc');
  const shown = pcs.some(c => onMap.has(c.id)) ? pcs.filter(c => onMap.has(c.id)) : pcs;
  const cb = state.combat, turnTok = cb && cb.turn >= 0 ? cb.order[cb.turn]?.tokenId : undefined;
  const turnChar = turnTok ? charOfToken(state, turnTok)?.id : undefined;
  return (
    <div className="stream-party">
      {shown.map(c => <PartyCard key={c.id} c={c} on={c.id === turnChar} />)}
    </div>
  );
}

function PartyCard({ c, on }: { c: Character; on: boolean }) {
  const hp = c.sheet.hp;
  return (
    <div className={`win row stream-pc ${on ? 'on' : ''} ${isDown(c) ? 'down' : ''}`}>
      <Portrait c={c} on={on} size={56} />
      <div className="col stream-pc-info">
        <b className="stream-pc-name">{c.sheet.name}</b>
        <HpBar c={c} width={128} />
        <span className="stream-pc-hp">{hp.cur}/{hp.max}{hp.temp > 0 ? ` +${hp.temp}` : ''}</span>
        <div className="row stream-conds">
          {c.conditions.slice(0, 6).map(x => {
            const id = condIcon(x);
            return uiHave.has(id) ? <img key={x} src={`/assets/ui/1x/${id}.png`} alt={condName(x)} /> : <span key={x} className="pip">{condName(x)}</span>;
          })}
        </div>
      </div>
    </div>
  );
}

type Sub = { n: number; who?: string; text: string; until: number };

/** The newest spoken (say) and narrated lines, with who is speaking; the last two at most, each for as long
 *  as it takes to read. Lines from before the page opened stay unsaid. */
function Subtitles({ log }: { log: LogEntry[] }) {
  const [subs, setSubs] = useState<Sub[]>([]);
  const seen = useRef<number | null>(null);
  useEffect(() => {
    const newest = log.at(-1)?.n ?? 0;
    if (seen.current === null || newest < seen.current) return void (seen.current = newest); // first state, or another campaign
    const fresh = log.filter(e => e.n > seen.current! && (e.kind === 'say' || e.kind === 'narr'));
    seen.current = newest;
    if (!fresh.length) return;
    const now = Date.now();
    setSubs(s => [...s.filter(x => x.until > now), ...fresh.map(e => {
      const text = e.kind === 'say' ? e.text : logText(e);
      return { n: e.n, who: e.kind === 'say' ? e.who : undefined, text, until: now + subtitleMs(text) };
    })].slice(-2));
  }, [log]);
  useEffect(() => {
    if (!subs.length) return;
    const next = Math.min(...subs.map(s => s.until)) - Date.now();
    const id = setTimeout(() => setSubs(s => s.filter(x => x.until > Date.now())), Math.max(50, next));
    return () => clearTimeout(id);
  }, [subs]);
  return (
    <div className="stream-subs" aria-live="polite">
      {subs.map(s => (
        <div key={s.n} className={`stream-sub ${s.who ? 'say' : 'narr'}`}>
          {s.who && <b className="stream-sub-who">{s.who}</b>}
          <span>{s.who ? <Speech text={s.text} /> : s.text}</span>
        </div>
      ))}
    </div>
  );
}
