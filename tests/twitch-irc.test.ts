// Twitch IRC (server/twitch-irc.ts): raw lines as Twitch sends them, chat messages with badges, channel names,
// and the read-only connection against a fake socket (never the real Twitch): login lines, PING/PONG, the
// connected status, chat, RECONNECT and the growing reconnect wait.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { badgesOf, chatFrom, cleanChannel, createTwitchChat, parseIrc, splitLines, type SocketLike, type TwitchStatus } from '../server/twitch-irc.ts';

const MOD_LINE = '@badge-info=;badges=moderator/1,subscriber/12;color=#FF0000;display-name=Kat_92;emotes=;id=abc-1;mod=1;room-id=11;subscriber=1;tmi-sent-ts=1700000000000;turbo=0;user-id=22;user-type=mod :kat_92!kat_92@kat_92.tmi.twitch.tv PRIVMSG #verge_live :!cheer Wen';

test('irc: a tagged PRIVMSG splits into tags, prefix, command and params', () => {
  const l = parseIrc(MOD_LINE)!;
  assert.equal(l.command, 'PRIVMSG');
  assert.equal(l.prefix, 'kat_92!kat_92@kat_92.tmi.twitch.tv');
  assert.deepEqual(l.params, ['#verge_live', '!cheer Wen']);
  assert.equal(l.tags['display-name'], 'Kat_92');
  assert.equal(l.tags.emotes, '');
  assert.deepEqual(badgesOf(l), ['moderator', 'subscriber']);
});

test('irc: PING, numerics, CAP ACK, JOIN and broken lines', () => {
  assert.deepEqual(parseIrc('PING :tmi.twitch.tv'), { tags: {}, command: 'PING', params: ['tmi.twitch.tv'] });
  assert.deepEqual(parseIrc(':tmi.twitch.tv CAP * ACK :twitch.tv/tags\r\n'), { tags: {}, prefix: 'tmi.twitch.tv', command: 'CAP', params: ['*', 'ACK', 'twitch.tv/tags'] });
  assert.deepEqual(parseIrc(':justinfan123.tmi.twitch.tv 366 justinfan123 #verge_live :End of /NAMES list')!.params, ['justinfan123', '#verge_live', 'End of /NAMES list']);
  assert.equal(parseIrc(':justinfan123!justinfan123@justinfan123.tmi.twitch.tv JOIN #verge_live')!.command, 'JOIN');
  assert.equal(parseIrc(''), null);
  assert.equal(parseIrc('   '), null);
  assert.equal(parseIrc('@onlytags'), null);
  assert.equal(parseIrc(':onlyprefix'), null);
  assert.deepEqual(splitLines('PING :a\r\n:x PRIVMSG #c :hi\r\n'), ['PING :a', ':x PRIVMSG #c :hi']);
});

test('irc: escaped tag values and a trailing part with colons', () => {
  const l = parseIrc('@display-name=A\\sB;msg=semi\\:colon\\\\back;flag :a!a@a PRIVMSG #c :look: here :)')!;
  assert.equal(l.tags['display-name'], 'A B');
  assert.equal(l.tags.msg, 'semi;colon\\back');
  assert.equal(l.tags.flag, '');
  assert.deepEqual(l.params, ['#c', 'look: here :)']);
});

test('irc: chat messages know mods and the broadcaster; /me loses its wrapper; other channels are skipped', () => {
  assert.deepEqual(chatFrom(parseIrc(MOD_LINE), 'verge_live'), { login: 'kat_92', name: 'Kat_92', text: '!cheer Wen', mod: true });
  const boss = chatFrom(parseIrc('@badges=broadcaster/1;display-name=VergeLive :verge_live!verge_live@verge_live.tmi.twitch.tv PRIVMSG #verge_live :!hooks off'), 'verge_live');
  assert.deepEqual(boss, { login: 'verge_live', name: 'VergeLive', text: '!hooks off', mod: true, broadcaster: true });
  const plain = chatFrom(parseIrc('@badges=;display-name= :bob!bob@bob.tmi.twitch.tv PRIVMSG #verge_live :2'), 'verge_live');
  assert.deepEqual(plain, { login: 'bob', name: 'bob', text: '2' });
  assert.equal(chatFrom(parseIrc(':bob!bob@bob PRIVMSG #verge_live :\u0001ACTION waves\u0001'))!.text, 'waves');
  assert.equal(chatFrom(parseIrc(':bob!bob@bob PRIVMSG #other :hi'), 'verge_live'), null);
  assert.equal(chatFrom(parseIrc('PING :tmi.twitch.tv')), null);
  assert.equal(chatFrom(parseIrc(':Bad Name!x@x PRIVMSG #c :hi')), null);
});

test('irc: channel names as typed', () => {
  assert.equal(cleanChannel('#Verge_Live'), 'verge_live');
  assert.equal(cleanChannel('https://www.twitch.tv/verge_live?foo=1'), 'verge_live');
  assert.equal(cleanChannel('twitch.tv/verge_live/videos'), 'verge_live');
  assert.equal(cleanChannel('ab'), '');
  assert.equal(cleanChannel('no spaces here'), '');
  assert.equal(cleanChannel('bad-name'), '');
  assert.equal(cleanChannel(undefined), '');
});

/** A fake socket: records what is sent, lets the test play the server. */
function fakeNet() {
  const socks: { sent: string[]; on: Record<string, (x?: any) => void>; closed: boolean }[] = [];
  const timers: { f: () => void; ms: number; done?: boolean }[] = [];
  let t = 1000;
  const socket = (url: string): SocketLike => {
    assert.equal(url, 'wss://irc-ws.chat.twitch.tv:443');
    const s = { sent: [] as string[], on: {} as Record<string, (x?: any) => void>, closed: false };
    socks.push(s);
    return { send: d => void s.sent.push(d), close: () => void (s.closed = true), on: (ev: string, f: (x?: any) => void) => void (s.on[ev] = f) } as SocketLike;
  };
  return {
    socks,
    timers,
    opts: { socket, now: () => t, setTimer: (f: () => void, ms: number) => { const x = { f, ms }; timers.push(x); return x; }, clearTimer: (x: unknown) => { if (x) (x as { done?: boolean }).done = true; } },
    fire: (ms: number) => { const x = timers.find(y => !y.done && y.ms === ms); assert.ok(x, `a ${ms} ms timer`); x.done = true; t += ms; x.f(); },
  };
}

test('irc: the connection logs in anonymously, answers PING, reports chat and reconnects with a growing wait', () => {
  const net = fakeNet();
  const chat: unknown[] = [];
  const st: TwitchStatus[] = [];
  const tw = createTwitchChat({ ...net.opts, onChat: m => chat.push(m), onStatus: s => st.push(s) });
  assert.equal(tw.connect('x!'), 'Not a Twitch channel name');
  tw.connect('#Verge_Live');
  assert.equal(tw.status.state, 'connecting');
  const s1 = net.socks[0];
  s1.on.open();
  assert.equal(s1.sent[0], 'CAP REQ :twitch.tv/tags');
  assert.match(s1.sent.find(l => l.startsWith('NICK'))!, /^NICK justinfan\d+$/);
  assert.equal(s1.sent.at(-1), 'JOIN #verge_live');
  assert.ok(!s1.sent.some(l => /oauth/i.test(l))); // no token anywhere
  s1.on.message(':tmi.twitch.tv CAP * ACK :twitch.tv/tags\r\n:justinfan1!justinfan1@justinfan1.tmi.twitch.tv JOIN #verge_live\r\n');
  assert.deepEqual(tw.status, { state: 'connected', channel: 'verge_live' });
  s1.on.message('PING :tmi.twitch.tv');
  assert.equal(s1.sent.at(-1), 'PONG :tmi.twitch.tv');
  s1.on.message(`${MOD_LINE}\r\n:bob!bob@bob.tmi.twitch.tv PRIVMSG #verge_live :2\r\n`);
  assert.deepEqual(chat, [{ login: 'kat_92', name: 'Kat_92', text: '!cheer Wen', mod: true }, { login: 'bob', name: 'bob', text: '2' }]);
  // the server asks for a reconnect: wait 1 s, then a fresh socket
  s1.on.message(':tmi.twitch.tv RECONNECT');
  assert.equal(s1.closed, true);
  assert.equal(tw.status.state, 'retry');
  net.fire(1000);
  const s2 = net.socks[1];
  s2.on.error(new Error('boom')); // fails at once: the wait grows
  assert.equal(tw.status.state, 'retry');
  assert.equal((tw.status as { error?: string }).error, 'boom');
  net.fire(2000);
  net.socks[2].on.close();
  net.fire(4000);
  // an old socket's late events change nothing
  s1.on.message(':justinfan1!x@x JOIN #verge_live');
  assert.equal(tw.status.state, 'connecting');
  net.socks[3].on.open();
  net.socks[3].on.message(':x 366 justinfan1 #verge_live :End of /NAMES list');
  assert.equal(tw.status.state, 'connected');
  // a silent link is dropped after the idle time
  net.fire(6 * 60_000);
  assert.equal(tw.status.state, 'retry');
  assert.equal(net.socks[3].closed, true);
  tw.disconnect();
  assert.deepEqual(tw.status, { state: 'off' });
  assert.ok(st.length > 5);
});
