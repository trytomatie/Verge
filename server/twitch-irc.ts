// Twitch chat over IRC: parsing raw lines (pure, unit-tested in tests/twitch-irc.test.ts) and the read-only
// connection (anonymous, nick justinfan<digits>, no token). Writing to chat would need an OAuth token: not built.
//
// A raw line: [@tags ][:prefix ]COMMAND[ params][ :trailing], e.g.
//   @badges=moderator/1;display-name=Kat_92;mod=1 :kat_92!kat_92@kat_92.tmi.twitch.tv PRIVMSG #chan :!cheer Wen
import WebSocket from 'ws';

export interface IrcLine {
  tags: Record<string, string>;
  prefix?: string;
  command: string;
  params: string[]; // the trailing part is the last param
}

/** A chat message as the stream hooks see it (server/stream.ts). */
export interface ChatMsg {
  login: string; // lowercase account name (a-z, 0-9, _)
  name: string; // display name
  text: string;
  mod?: boolean;
  broadcaster?: boolean;
}

/** Tag values escape ; space \ CR LF (IRCv3 message-tags). */
function unescapeTag(v: string) {
  return v.replace(/\\(.)?/g, (_, c: string | undefined) => (c === ':' ? ';' : c === 's' ? ' ' : c === 'r' ? '\r' : c === 'n' ? '\n' : c === '\\' ? '\\' : c ?? ''));
}

/** One raw IRC line, or null when it is empty or broken. */
export function parseIrc(raw: string): IrcLine | null {
  let s = raw.replace(/[\r\n]+$/, '');
  if (!s.trim()) return null;
  const tags: Record<string, string> = {};
  if (s.startsWith('@')) {
    const sp = s.indexOf(' ');
    if (sp < 0) return null;
    for (const kv of s.slice(1, sp).split(';')) {
      if (!kv) continue;
      const eq = kv.indexOf('=');
      tags[eq < 0 ? kv : kv.slice(0, eq)] = eq < 0 ? '' : unescapeTag(kv.slice(eq + 1));
    }
    s = s.slice(sp + 1).trimStart();
  }
  let prefix: string | undefined;
  if (s.startsWith(':')) {
    const sp = s.indexOf(' ');
    if (sp < 0) return null;
    prefix = s.slice(1, sp);
    s = s.slice(sp + 1).trimStart();
  }
  const params: string[] = [];
  const colon = s.indexOf(' :');
  let head = s, trailing: string | undefined;
  if (s.startsWith(':')) (head = ''), (trailing = s.slice(1));
  else if (colon >= 0) (head = s.slice(0, colon)), (trailing = s.slice(colon + 2));
  const words = head.split(' ').filter(Boolean);
  const command = (words.shift() || '').toUpperCase();
  if (!command) return null;
  params.push(...words);
  if (trailing !== undefined) params.push(trailing);
  return { tags, ...(prefix !== undefined ? { prefix } : {}), command, params };
}

/** A WebSocket message can hold several lines. */
export const splitLines = (data: string) => data.split(/\r?\n/).filter(l => l.trim());

/** The badge names of a line ("moderator/1,subscriber/12" -> ['moderator', 'subscriber']). */
export const badgesOf = (l: IrcLine) => (l.tags.badges || '').split(',').map(b => b.split('/')[0]).filter(Boolean);

const LOGIN = /^[a-z0-9_]{1,25}$/;

/** A PRIVMSG line as a chat message, or null (other commands, broken prefix). /me messages lose their
 *  ACTION wrapper. `channel` (without #) keeps only that channel's messages. */
export function chatFrom(l: IrcLine | null, channel?: string): ChatMsg | null {
  if (!l || l.command !== 'PRIVMSG' || l.params.length < 2) return null;
  if (channel && l.params[0].toLowerCase() !== `#${channel.toLowerCase()}`) return null;
  const login = (l.prefix || '').split('!')[0].toLowerCase();
  if (!LOGIN.test(login)) return null;
  let text = l.params[l.params.length - 1];
  const me = /^\u0001ACTION (.*)\u0001?$/.exec(text);
  if (me) text = me[1].replace(/\u0001$/, '');
  const badges = badgesOf(l);
  const broadcaster = badges.includes('broadcaster') || login === channel?.toLowerCase();
  const mod = broadcaster || badges.includes('moderator') || l.tags.mod === '1';
  return { login, name: l.tags['display-name']?.trim() || login, text, ...(mod ? { mod } : {}), ...(broadcaster ? { broadcaster } : {}) };
}

/** A channel name as typed ("#Name", "twitch.tv/name", "https://www.twitch.tv/name") -> "name", or '' if it
 *  isn't one (Twitch names: 3-25 of a-z, 0-9, _). */
export function cleanChannel(input: unknown): string {
  const s = String(input ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^(www\.|m\.)?twitch\.tv\//, '').replace(/^#/, '').split(/[/?#]/)[0];
  return /^[a-z0-9_]{3,25}$/.test(s) ? s : '';
}

/* ------------------------------------------------------------------ the connection */

export const TWITCH_IRC = 'wss://irc-ws.chat.twitch.tv:443';

export type TwitchStatus =
  | { state: 'off' }
  | { state: 'connecting'; channel: string }
  | { state: 'connected'; channel: string }
  | { state: 'retry'; channel: string; at: number; error?: string }; // waiting to reconnect (ms epoch)

/** The bits of a WebSocket the client uses (tests pass a fake). */
export interface SocketLike {
  send(data: string): void;
  close(): void;
  on(ev: 'open' | 'close', f: () => void): void;
  on(ev: 'message', f: (data: unknown) => void): void;
  on(ev: 'error', f: (e: Error) => void): void;
}

export interface TwitchOpts {
  onChat(m: ChatMsg): void;
  onStatus?(s: TwitchStatus): void;
  socket?: (url: string) => SocketLike; // default: a real WebSocket
  now?: () => number;
  setTimer?: (f: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  idleMs?: number; // nothing heard for this long = a dead link: reconnect (Twitch pings every ~5 min)
}

/** Reads one channel's chat; reconnects with a growing wait (1 s, 2 s, 4 s ... 60 s). */
export function createTwitchChat(o: TwitchOpts) {
  const now = o.now || Date.now;
  const setT = o.setTimer || ((f, ms) => setTimeout(f, ms).unref?.());
  const clearT = o.clearTimer || (t => clearTimeout(t as ReturnType<typeof setTimeout>));
  const open = o.socket || (url => new WebSocket(url) as unknown as SocketLike);
  const idleMs = o.idleMs ?? 6 * 60_000;
  let status: TwitchStatus = { state: 'off' };
  let ws: SocketLike | null = null;
  let channel = '';
  let tries = 0;
  let retryTimer: unknown, idleTimer: unknown;
  let gen = 0; // bumps on every connect/disconnect: events of an old socket are ignored

  const set = (s: TwitchStatus) => ((status = s), o.onStatus?.(s));
  const nick = () => `justinfan${10000 + Math.floor(Math.random() * 89999)}`;

  function drop() {
    clearT(idleTimer);
    const old = ws;
    ws = null;
    try {
      old?.close();
    } catch {}
  }

  function retry(error?: string) {
    drop();
    if (!channel) return;
    const wait = Math.min(60_000, 1000 * 2 ** Math.min(tries, 6));
    tries++;
    set({ state: 'retry', channel, at: now() + wait, ...(error ? { error } : {}) });
    clearT(retryTimer);
    const g = gen;
    retryTimer = setT(() => g === gen && start(), wait);
  }

  function heard() {
    clearT(idleTimer);
    const g = gen;
    idleTimer = setT(() => g === gen && retry('no answer from Twitch'), idleMs);
  }

  function start() {
    drop();
    const g = ++gen;
    set({ state: 'connecting', channel });
    let sock: SocketLike;
    try {
      sock = open(TWITCH_IRC);
    } catch (e) {
      return retry((e as Error).message);
    }
    ws = sock;
    sock.on('open', () => {
      if (g !== gen) return;
      sock.send('CAP REQ :twitch.tv/tags');
      sock.send('PASS SCHMOOPIIE'); // anonymous login: any password, a justinfan nick
      sock.send(`NICK ${nick()}`);
      sock.send(`JOIN #${channel}`);
      heard();
    });
    sock.on('message', data => {
      if (g !== gen) return;
      heard();
      for (const raw of splitLines(String(data))) {
        const l = parseIrc(raw);
        if (!l) continue;
        if (l.command === 'PING') sock.send(`PONG :${l.params[0] ?? 'tmi.twitch.tv'}`);
        else if (l.command === 'RECONNECT') return retry();
        else if (l.command === 'JOIN' || l.command === '366' || l.command === 'ROOMSTATE') {
          if (status.state !== 'connected') {
            tries = 0;
            set({ state: 'connected', channel });
          }
        } else if (l.command === 'NOTICE' && /unsuccessful|suspended|banned|does not exist/i.test(l.params.at(-1) || '')) {
          return retry(l.params.at(-1));
        } else {
          const m = chatFrom(l, channel);
          if (m) o.onChat(m);
        }
      }
    });
    sock.on('error', e => g === gen && retry(e.message));
    sock.on('close', () => g === gen && retry());
  }

  return {
    get status() {
      return status;
    },
    /** Reads this channel (switching from another one). */
    connect(ch: string) {
      channel = cleanChannel(ch);
      if (!channel) return 'Not a Twitch channel name';
      tries = 0;
      clearT(retryTimer);
      start();
    },
    disconnect() {
      channel = '';
      gen++;
      clearT(retryTimer);
      drop();
      set({ state: 'off' });
    },
  };
}
export type TwitchChat = ReturnType<typeof createTwitchChat>;
