// The connection to the server: the latest state, animation events, and act() to send actions.
import { useSyncExternalStore } from 'react';
import type { GameEvent, ServerMsg } from '../../shared/protocol.ts';
import type { ClientAction as Action } from '../../shared/actions/index.ts';
import type { GameState, Id } from '../../shared/types.ts';
import { unpackScene } from '../../shared/grid.ts';

/** Big scenes come with their walls, fog and vision packed (shared/grid.ts packScene). */
const unpackState = (s: GameState): GameState =>
  Object.values(s.scenes).some(sc => sc.packed) ? { ...s, scenes: Object.fromEntries(Object.entries(s.scenes).map(([id, sc]) => [id, unpackScene(sc)])) } : s;

/** stream: the read-only spectator page (/stream, client/src/stream/). */
export type Me = { role: 'dm' | 'player' | 'stream'; id?: Id; name?: string };
/** errorKey/errorParams: the refusal as a translation key (render with errorText from shared/i18n). */
export type Res = { ok: boolean; error?: string; errorKey?: string; errorParams?: Record<string, string | number>; data?: unknown };

let ws: WebSocket | null = null;
let state: GameState | null = null;
let me: Me | null = null;
let connected = false;
/** Not at the table: waiting for the DM, turned away/kicked, or unknown here (log in again). */
export type Lobby = 'waiting' | 'denied' | 'gone' | null;
let lobby: Lobby = null;
/** DM only: the last write of the save (server/app.ts sends { t: 'saved' }); null until the first one. */
export type Saved = { ok: boolean; at: number } | null;
let saved: Saved = null;
let reqN = 0;
const pending = new Map<number, (r: Res) => void>();
const stateSubs = new Set<() => void>();
const eventSubs = new Set<(e: GameEvent) => void>();

const notify = () => stateSubs.forEach(f => f());

let wsPath = '/ws';
let heard = 0; // when the server last sent anything
let beat: ReturnType<typeof setInterval> | undefined;
const BEAT_MS = 20_000, SILENT_MS = 50_000; // a ping every 20 s; nothing back for 50 s = a dead link (tunnel blip, sleep)

/** Opens the connection; `path` = '/ws?as=stream' for the stream page. Reconnects by itself. */
export function connect(path = wsPath) {
  wsPath = path;
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`;
  const sock = (ws = new WebSocket(url));
  heard = Date.now();
  clearInterval(beat);
  // a link that died without a close (the stream page runs for hours): drop it and dial again
  beat = setInterval(() => {
    if (ws !== sock) return clearInterval(beat);
    if (Date.now() - heard > SILENT_MS) {
      sock.onclose = sock.onmessage = null;
      sock.close();
      lost(1006);
    } else if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ t: 'ping' }));
  }, BEAT_MS);
  ws.onopen = () => {
    connected = true;
    notify();
  };
  ws.onmessage = ev => {
    heard = Date.now();
    const m: ServerMsg = JSON.parse(ev.data);
    if (m.t === 'pong') return;
    if (m.t === 'hello') me = m.you;
    else if (m.t === 'state') (state = unpackState(m.s)), (lobby = null);
    else if (m.t === 'lobby') lobby = m.status;
    else if (m.t === 'saved') saved = { ok: m.ok, at: Date.now() }; // this browser's clock (the server's may differ)
    else if (m.t === 'ev') return eventSubs.forEach(f => f(m.e));
    else if (m.t === 'pos') {
      const sc = state?.scenes[state.activeScene], tk = sc?.tokens[m.token];
      if (!state || !sc || !tk) return;
      const facing = (m.facing as typeof tk.facing) ?? tk.facing;
      state = { ...state, scenes: { ...state.scenes, [sc.id]: { ...sc, tokens: { ...sc.tokens, [m.token]: { ...tk, x: m.x, y: m.y, facing } } } } };
    }
    else if (m.t === 'res') {
      pending.get(m.id)?.(m);
      pending.delete(m.id);
      return;
    }
    notify();
  };
  ws.onclose = ev => lost(ev.code);
}

function lost(code: number) {
  connected = false;
  clearInterval(beat);
  for (const f of pending.values()) f({ ok: false, error: 'Disconnected', errorKey: 'err.disconnected' });
  pending.clear();
  // 4003: the DM turned us away or kicked us; 4001: this campaign doesn't know us. No reconnect.
  if (code === 4003 || code === 4001) return (lobby = code === 4003 ? 'denied' : 'gone'), (state = null), notify();
  notify();
  setTimeout(() => connect(), 1500); // the server restarts or the tunnel blips: reconnect
}

/** Sends an action; resolves with the server's answer (ok / error / data). */
export function act(a: Action): Promise<Res> {
  if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.resolve({ ok: false, error: 'Not connected', errorKey: 'err.notConnected' });
  const id = ++reqN;
  ws.send(JSON.stringify({ t: 'act', id, a }));
  return new Promise(res => pending.set(id, res));
}

/** A finished fight's steps for the replay (server/view.ts fightFor): data = Fight. Reading only, not an action. */
export function getFight(fight: Id): Promise<Res> {
  if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.resolve({ ok: false, error: 'Not connected', errorKey: 'err.notConnected' });
  const id = ++reqN;
  ws.send(JSON.stringify({ t: 'fight', id, fight }));
  return new Promise(res => pending.set(id, res));
}

/** Subscribes to animation events; returns the unsubscribe function. */
export function onEvent(f: (e: GameEvent) => void) {
  eventSubs.add(f);
  return () => void eventSubs.delete(f);
}

const subscribe = (f: () => void) => {
  stateSubs.add(f);
  return () => void stateSubs.delete(f);
};
let snap: { state: GameState | null; me: Me | null; connected: boolean; lobby: Lobby; saved: Saved } = { state, me, connected, lobby, saved };
const getSnap = () => {
  if (snap.state !== state || snap.me !== me || snap.connected !== connected || snap.lobby !== lobby || snap.saved !== saved) snap = { state, me, connected, lobby, saved };
  return snap;
};

/** React hook: { state, me, connected, lobby, saved }, re-rendering on every state message. */
export const useGame = () => useSyncExternalStore(subscribe, getSnap);
