// The stream page (/stream, OBS on Twitch): the party view in server/view.ts never carries DM-only state or
// creatures no PC sees, and the stream key (server/auth.ts, server/app.ts) is the only way in, read-only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import WebSocket from 'ws';
import type { Character, GameState } from '../shared/types.ts';
import type { ServerMsg } from '../shared/protocol.ts';
import { startServer } from '../server/app.ts';
import { COOKIE, STREAM_COOKIE } from '../server/auth.ts';
import { eventFor, partyView, viewFor } from '../server/view.ts';
import { followOf, streamOptions, subtitleMs } from '../client/src/stream/streamopts.ts';
import { makeState, sheet } from './fixture.ts';

const STREAM = { role: 'stream' } as const;
const npc = (id: string, name: string, o: Partial<Character> = {}): Character => ({
  id, kind: 'npc', side: 'enemy', libraryId: 'kob', conditions: [],
  sheet: sheet(name, { hp: { cur: 3, max: 5, temp: 0 }, attacks: [{ name: 'SECRETBLADE', bonus: 4, damage: '1d4' }], features: ['FEATURE-secret'] }), ...o,
});

/** Wen (p1) left of a wall at x = 5, Zib (nobody's) right of it. Kobolds: one only Zib sees, one hidden, one
 *  boxed in where no PC sees, one under the fog. Every DM-only thing carries a marker word. */
function table(): GameState {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.players.p2 = { id: 'p2', name: 'LOBBYNAME', lobby: 'waiting' };
  const sc = s.scenes.s1;
  sc.walls = ['5,0', '5,1', '5,2', '5,3', '5,4', '5,5', '5,6', '5,7', '7,5', '8,5', '9,5', '7,6', '7,7'];
  sc.tokens.tz.x = 7;
  sc.tokens.tz.y = 1;
  Object.assign(s.characters, {
    seen: npc('seen', 'Kobold'),
    hid: npc('hid', 'HIDDEN-assassin'),
    boxed: npc('boxed', 'UNSEEN-lurker'),
    fogged: npc('fogged', 'FOGGED-ghoul'),
  });
  Object.assign(sc.tokens, {
    ts: { id: 'ts', charId: 'seen', x: 8, y: 2, size: 1 },
    th: { id: 'th', charId: 'hid', x: 2, y: 2, size: 1, hidden: true },
    tb: { id: 'tb', charId: 'boxed', x: 9, y: 7, size: 1 },
    tf: { id: 'tf', charId: 'fogged', x: 0, y: 7, size: 1 },
  });
  const all: string[] = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 10; x++) if (`${x},${y}` !== '0,7') all.push(`${x},${y}`);
  sc.fog = { revealed: all };
  sc.notes = 'SCENENOTE-secret';
  sc.areas = [{ id: 'a1', name: 'AREA-secret', cells: ['0,0'] }];
  sc.encounters = [{ id: 'e1', name: 'AMBUSH-secret', groups: [{ libraryId: 'kob', count: 2, area: 'a1' }], tactics: 'PREPTACTICS-secret' }];
  sc.drawings = [
    { id: 'd1', owner: 'dm', layer: 'dm', kind: 'text', pts: [1, 1], color: '#ff0000', width: 2, text: 'DMDRAW-secret' },
    { id: 'd2', owner: 'p1', layer: 'players', kind: 'text', pts: [2, 2], color: '#ff0000', width: 2, text: 'party sketch' },
  ];
  sc.lights = [{ x: 9, y: 7, radius: 20 } as never];
  s.notes = 'DMNOTE-secret';
  s.log = [
    { n: 1, t: 1, kind: 'say', who: 'Wen', text: 'Hello there' },
    { n: 2, t: 2, kind: 'roll', text: 'SECRETLOG roll', secret: true },
  ];
  s.logN = 2;
  s.combat = {
    round: 1, turn: 2, tactics: 'TACTICS-secret',
    order: [{ tokenId: 'tw', init: 20 }, { tokenId: 'ts', init: 15 }, { tokenId: 'th', init: 12 }, { tokenId: 'tz', init: 5 }],
    economy: { wen: { action: true, bonus: true, reaction: true, moved: 0 }, hid: { action: true, bonus: true, reaction: true, moved: 0 } } as never,
  };
  Object.assign(s, {
    topics: [{ id: 't1', title: 'TOPIC-secret', text: 'x', t: 1 }],
    rulings: [{ id: 'u1', text: 'RULING-secret', t: 1 }],
    memory: { 'lib:kob': { name: 'Kobold', facts: [{ id: 'f1', t: 1, text: 'MEMORY-secret' }], feelings: {}, n: 1, changed: 1 } },
    chat: [{ n: 1, from: 'dm', text: 'CHAT-secret', t: 1 }],
    requests: [{ id: 'r-1', kind: 'npc', text: 'REQUEST-secret', status: 'open' }],
    jobs: [{ id: 'j-1', kind: 'npc', brief: 'JOB-secret', status: 'waiting' }],
    asks: [{ id: 'q-1', question: 'ASK-secret', options: [], status: 'open', t: 1 }],
    rewardDrafts: [{ id: 'rd1', title: 'DRAFT-secret', lines: [] }],
    handouts: [{ id: 'h1', title: 'HANDOUT-secret', shown: false }],
    shops: { sh: { id: 'sh', name: 'SHOP-secret', stock: [], mult: 1, buyPct: 50, open: false } },
    journal: { quests: [{ id: 'q1', title: 'QUEST-secret', hidden: true, objectives: [] }], notes: [], entries: [] },
    hints: { p1: { styles: {}, tones: {}, npcs: { 'HINT-secret': 3 } } },
  });
  return s;
}

test('party view: what any PC sees, never the DM-only state, hidden tokens or what no PC sees', () => {
  const s = table();
  const v = partyView(s);
  const text = JSON.stringify(v);
  for (const secret of ['DMNOTE', 'SCENENOTE', 'AREA-secret', 'AMBUSH', 'PREPTACTICS', 'DMDRAW', 'SECRETLOG', 'TACTICS-secret', 'TOPIC', 'RULING', 'MEMORY', 'CHAT-secret', 'REQUEST', 'JOB-secret', 'ASK-secret', 'DRAFT', 'HANDOUT', 'SHOP', 'QUEST', 'HINT', 'LOBBYNAME', 'HIDDEN-assassin', 'UNSEEN-lurker', 'FOGGED-ghoul', 'SECRETBLADE', 'FEATURE-secret', 'fire-stone'])
    assert.ok(!text.includes(secret), `${secret} reaches the stream`);
  const sc = v.scenes.s1;
  assert.deepEqual(Object.keys(sc.tokens).sort(), ['ts', 'tw', 'tz'], 'both PCs and the kobold only Zib sees; not hidden, boxed in or fogged ones');
  assert.equal(sc.lights, undefined, 'no placed lights');
  assert.deepEqual(sc.drawings?.map(d => d.id), ['d2'], 'the players\' drawings only');
  assert.ok(sc.vis, 'the party\'s sight for the darkness overlay');
  assert.deepEqual(v.library, {});
  assert.deepEqual(v.queue, []);
  assert.deepEqual(Object.keys(v.players), ['p1']);
  // an NPC: name and looks, HP as the table rule shows it, no stats
  assert.deepEqual(v.characters.seen.sheet.hp, { cur: 60, max: 100, temp: 0 });
  assert.deepEqual(v.characters.seen.sheet.attacks, []);
  assert.equal(v.characters.hid, undefined);
  assert.equal(v.characters.wen.sheet.name, 'Wen', 'PCs in full');
  s.settings.enemyHp = 'hidden';
  assert.equal(partyView(s).characters.seen.sheet.hp.max, 0, 'enemyHp hidden: no HP at all');
  s.settings.enemyHp = 'full';
  const real = s.characters.seen.sheet.hp;
  assert.deepEqual(partyView(s).characters.seen.sheet.hp, { cur: real.cur, max: real.max, temp: real.temp || 0 }, 'enemyHp full: the real numbers');
  assert.notEqual(real.max, 100, 'the fixture tells full from percent');
  s.settings.enemyHp = 'hidden';
  // the fight: seen creatures only, the turn of an unseen one is -1, no tactics, no economy of unseen ones
  assert.deepEqual(v.combat!.order.map(o => o.tokenId), ['tw', 'ts', 'tz']);
  assert.equal(v.combat!.turn, -1, 'a hidden creature has its turn');
  assert.deepEqual(Object.keys(v.combat!.economy), ['wen']);
  assert.deepEqual(v.log.map(e => e.n), [1]);
  // the union of the party's sight: Chris (Wen) alone doesn't see the kobold behind the wall
  assert.equal(viewFor(s, { role: 'player', id: 'p1' }).scenes.s1.tokens.ts, undefined);
  assert.deepEqual(viewFor(s, STREAM), partyView(s), 'viewFor hands the stream the party view');
  // while the DM prepares: no map at all
  s.settings.prep = true;
  assert.deepEqual(partyView(s).scenes, {});
});

test('party view: events of seen creatures only, no secret rolls', () => {
  const s = table();
  assert.equal(eventFor(s, { type: 'roll', who: 'DM', label: 'Stealth', expr: '1d20', dice: [5], total: 5, secret: true }, STREAM), null);
  assert.equal(eventFor(s, { type: 'damage', token: 'tb', amount: 3 }, STREAM), null, 'nobody sees the boxed-in one');
  assert.equal(eventFor(s, { type: 'damage', token: 'th', amount: 3 }, STREAM), null, 'hidden');
  assert.ok(eventFor(s, { type: 'damage', token: 'ts', amount: 3 }, STREAM), 'Zib sees this one');
  const say = eventFor(s, { type: 'say', token: 'th', who: 'Voice', text: 'Psst', ms: 900 }, STREAM);
  assert.deepEqual(say, { type: 'say', token: undefined, who: 'Voice', text: 'Psst', ms: 900 }, 'words without the hidden speaker');
});

test('stream page: URL options, whom the camera follows, how long a subtitle stays', () => {
  assert.deepEqual(streamOptions(''), { ui: true, scale: 2 });
  assert.deepEqual(streamOptions('?key=k&ui=0&scale=3'), { ui: false, scale: 3 });
  for (const bad of ['0', '9', '2.5', 'x']) assert.equal(streamOptions(`?scale=${bad}`).scale, 2, `scale=${bad}`);
  const s = table();
  const v = partyView(s);
  assert.deepEqual(followOf(v).sort(), ['tw', 'tz'], 'an unseen creature\'s turn: the party');
  s.combat!.turn = 1;
  assert.deepEqual(followOf(partyView(s)), ['ts'], 'the turn\'s creature');
  s.combat = null;
  assert.deepEqual(followOf(partyView(s)).sort(), ['tw', 'tz'], 'out of a fight: the party');
  assert.equal(subtitleMs('Hi'), 3500);
  assert.equal(subtitleMs('x'.repeat(1000)), 12_000);
});

/* ------------------------------------------------------------------ the server */

const root = path.resolve(import.meta.dirname, '..');
function server() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-stream-'));
  fs.mkdirSync(path.join(dir, 'dist'));
  fs.writeFileSync(path.join(dir, 'dist', 'index.html'), '<!doctype html><title>Verge test</title>');
  return { configFile: path.join(dir, 'verge.config.json'), savesDir: path.join(dir, 'saves'), campaignsDir: path.join(root, 'campaigns'), customCampaignsDir: path.join(dir, 'custom'), distDir: path.join(dir, 'dist'), assetsDir: path.join(root, 'assets'), port: 0 };
}
const cookieOf = (r: Response) => (r.headers.get('set-cookie') || '').split(';')[0];
/** Opens a websocket; resolves with the messages of the first second, or the error / close code. */
function listen(url: string, cookie: string, send?: object) {
  return new Promise<{ msgs: ServerMsg[]; closed?: number; error?: boolean }>(ok => {
    const ws = new WebSocket(url, { headers: { cookie } });
    const msgs: ServerMsg[] = [];
    ws.on('message', d => {
      const m = JSON.parse(String(d));
      msgs.push(m);
      if (m.t === 'state' && send) ws.send(JSON.stringify(send));
    });
    ws.on('error', () => ok({ msgs, error: true }));
    ws.on('close', code => ok({ msgs, closed: code }));
    setTimeout(() => (ws.close(), ok({ msgs })), 1000);
  });
}

test('stream key: a wrong key is refused, the right one lets in read-only, a new key ends the old link', async () => {
  const v = await startServer(server());
  try {
    const key = v.cfg.streamKey;
    assert.match(key, /^[0-9a-f]{32}$/);
    assert.notEqual(key, v.cfg.dmKey);
    assert.notEqual(key, v.cfg.password);
    assert.ok(JSON.parse(fs.readFileSync(v.cfgFile, 'utf8')).streamKey === key, 'kept in the config');

    assert.equal((await fetch(`${v.url}/stream?key=wrong`)).status, 403, 'a wrong key');
    assert.equal((await fetch(`${v.url}/stream?key=${v.cfg.dmKey}`)).status, 403, 'the DM key is not a stream key');
    assert.equal((await fetch(`${v.url}/stream`)).status, 403, 'no key, no cookie');
    const ok = await fetch(`${v.url}/stream?key=${key}`);
    assert.equal(ok.status, 200);
    assert.match(await ok.text(), /Verge test/, 'the app');
    const cookie = cookieOf(ok);
    assert.ok(cookie.startsWith(`${STREAM_COOKIE}=`));
    assert.equal((await fetch(`${v.url}/stream`, { headers: { cookie } })).status, 200, 'the cookie opens it again');
    assert.equal((await fetch(`${v.url}/api/session`, { headers: { cookie } })).status, 401, 'not a DM or player login');
    assert.equal((await fetch(`${v.url}/api/stream`, { headers: { cookie } })).status, 403, 'the stream can\'t read its key');
    assert.notEqual((await fetch(`${v.url}/c/maps/none.png`, { headers: { cookie } })).status, 401, 'map pictures');
    assert.equal((await fetch(`${v.url}/c/maps/none.png`)).status, 401);

    // the websocket: the party view, and actions are refused
    const ws = `${v.url.replace('http', 'ws')}/ws?as=stream`;
    const before = JSON.stringify(v.campaigns.active());
    const r = await listen(ws, cookie, { t: 'act', id: 1, a: { type: 'narrate', text: 'hacked' } });
    assert.deepEqual(r.msgs[0], { t: 'hello', you: { role: 'stream' } });
    const st = r.msgs.find(m => m.t === 'state') as Extract<ServerMsg, { t: 'state' }>;
    assert.ok(st, 'gets the table');
    assert.equal(st.s.notes, undefined);
    assert.deepEqual(st.s.library, {});
    const res = r.msgs.find(m => m.t === 'res') as Extract<ServerMsg, { t: 'res' }>;
    assert.equal(res.ok, false, 'read-only');
    assert.equal(JSON.stringify(v.campaigns.active()), before);
    assert.equal((await listen(ws, '')).error, true, 'no cookie, no socket');
    assert.equal((await listen(ws, `${COOKIE}=${v.dmCookie()}`)).error, true, 'the DM cookie is not a stream cookie');

    // the DM reads the key and makes a new one: the old link and cookie stop working, the config keeps the new key
    const dm = { cookie: `${COOKIE}=${v.dmCookie()}` };
    assert.equal((await (await fetch(`${v.url}/api/stream`, { headers: dm })).json()).key, key);
    const fresh = (await (await fetch(`${v.url}/api/stream`, { method: 'POST', headers: dm, body: JSON.stringify({ op: 'rotate' }) })).json()).key;
    assert.notEqual(fresh, key);
    assert.equal(JSON.parse(fs.readFileSync(v.cfgFile, 'utf8')).streamKey, fresh);
    assert.equal((await fetch(`${v.url}/stream?key=${key}`)).status, 403, 'the old link');
    assert.equal((await fetch(`${v.url}/stream`, { headers: { cookie } })).status, 403, 'the old cookie');
    assert.equal((await listen(ws, cookie)).error, true);
    assert.equal((await fetch(`${v.url}/stream?key=${fresh}`)).status, 200, 'the new link');
  } finally {
    await v.stop();
  }
});
