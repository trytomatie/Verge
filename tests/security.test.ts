// The untrusted edge: login cookies and their signature, the Origin check, the login rate limit, the HTTP
// router (path tricks, /c/ media only, DM-only routes), a player editing their sheet, someone logging in under
// a known name, and what a player's view leaves out.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import WebSocket from 'ws';
import type { IncomingMessage } from 'node:http';
import type { GameState } from '../shared/types.ts';
import { startServer } from '../server/app.ts';
import { clientIp, COOKIE, failureCount, ipKey, loginBlocked, makeAuth, originOk, recordFailure, resetFailures, type Config } from '../server/auth.ts';
import { admitted, joinPlayer, loginPlayer } from '../server/lobby.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { portraitOf, sameSiteImage } from '../shared/portrait.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/* ------------------------------------------------------------------- auth */

const cfg = (o: Partial<Config> = {}): Config => ({ port: 0, password: 'pw-1', dmKey: 'k', mcpToken: 't', streamKey: 's', secret: 'sec', campaign: 'c', tunnel: false, cloudflared: '', ...o });
const req = (headers: Record<string, string>) => ({ headers, socket: { remoteAddress: '127.0.0.1' } }) as unknown as IncomingMessage;

test('auth: cookies are signed; a tampered, expired or foreign-signed cookie logs nobody in', () => {
  const auth = makeAuth(cfg());
  const tok = auth.token({ role: 'player', id: 'p1' });
  assert.deepEqual(auth.who(req({ cookie: `${COOKIE}=${tok}` })), { role: 'player', id: 'p1' });
  assert.deepEqual(auth.who(req({ cookie: `other=1; ${COOKIE}=${auth.token({ role: 'dm' })}` })), { role: 'dm' });
  const [exp, , mac] = tok.split('.');
  assert.equal(auth.who(req({ cookie: `${COOKIE}=${exp}.dm.${mac}` })), null, 'player signature on a DM cookie');
  assert.equal(auth.who(req({ cookie: `${COOKIE}=${exp}.p:p2.${mac}` })), null, 'another player id');
  assert.equal(auth.who(req({ cookie: `${COOKIE}=${Number(exp) + 1}.p:p1.${mac}` })), null, 'a longer life');
  assert.equal(auth.who(req({ cookie: `${COOKIE}=${exp}.p:p1.${mac.slice(0, -2)}xx` })), null, 'a changed signature');
  assert.equal(auth.who(req({ cookie: `${COOKIE}=${exp}.p:p1.` })), null, 'no signature');
  assert.equal(auth.who(req({ cookie: `${COOKIE}=garbage` })), null);
  assert.equal(auth.who(req({})), null);
  assert.equal(makeAuth(cfg({ secret: 'other' })).who(req({ cookie: `${COOKIE}=${tok}` })), null, 'another secret');
  assert.equal(makeAuth(cfg({ password: 'new' })).who(req({ cookie: `${COOKIE}=${tok}` })), null, 'a new table password ends old logins');
  // an expired one, signed properly
  const old = makeAuth(cfg());
  const realNow = Date.now;
  try {
    Date.now = () => realNow() - 40 * 864e5;
    const stale = old.token({ role: 'dm' });
    Date.now = realNow;
    assert.equal(old.who(req({ cookie: `${COOKIE}=${stale}` })), null, 'expired');
  } finally {
    Date.now = realNow;
  }
  assert.ok(auth.checkPassword('pw-1') && !auth.checkPassword('pw-2') && !auth.checkPassword(''));
});

test('auth: originOk allows no Origin and this host, refuses other sites and junk', () => {
  assert.equal(originOk(req({ host: 'localhost:8090' })), true, 'no Origin (curl, same-origin GET)');
  assert.equal(originOk(req({ host: 'localhost:8090', origin: 'http://localhost:8090' })), true);
  assert.equal(originOk(req({ host: 'localhost:8090', origin: 'http://evil.example' })), false);
  assert.equal(originOk(req({ host: 'localhost:8090', origin: 'http://localhost:8091' })), false, 'another port');
  assert.equal(originOk(req({ host: 'localhost:8090', origin: 'null' })), false);
  assert.equal(originOk(req({ host: '127.0.0.1:8090', 'x-forwarded-host': 'table.example.com', origin: 'https://table.example.com' })), true, 'behind the tunnel');
});

test('auth: 5 failed logins per IP in 10 minutes block it; the failures map is pruned', () => {
  resetFailures();
  for (let i = 0; i < 4; i++) recordFailure('1.2.3.4');
  assert.equal(loginBlocked('1.2.3.4'), false);
  recordFailure('1.2.3.4');
  assert.equal(loginBlocked('1.2.3.4'), true);
  assert.equal(loginBlocked('5.6.7.8'), false, 'other IPs are fine');
  assert.equal(failureCount(), 1, 'a check of a clean IP stores nothing');
  // old failures expire and their IPs are forgotten
  resetFailures();
  const realNow = Date.now;
  try {
    Date.now = () => realNow() - 11 * 60_000;
    for (let i = 0; i < 1100; i++) recordFailure(`10.0.${i >> 8}.${i & 255}`);
    Date.now = realNow;
    assert.equal(loginBlocked('10.0.0.1'), false, 'the window passed');
    recordFailure('9.9.9.9');
    assert.ok(failureCount() < 10, `pruned (${failureCount()} left)`);
  } finally {
    Date.now = realNow;
    resetFailures();
  }
});

test('auth: a flood of failures from many IPs blocks only IPs that failed; IPv6 counts per /64; forwarded headers only from this machine', () => {
  resetFailures();
  for (let i = 0; i < 60; i++) recordFailure(`5.0.${i >> 8}.${i & 255}`);
  assert.equal(loginBlocked('9.9.9.9'), false, 'a clean IP still gets its try (with the right secret it gets in)');
  assert.equal(loginBlocked('5.0.0.1'), true, 'an IP with a failure of its own is blocked during the flood');
  resetFailures();
  assert.equal(ipKey('2001:db8:1:2:aaaa::1'), ipKey('2001:db8:1:2:ffff:1:2:3'), 'one /64');
  assert.notEqual(ipKey('2001:db8:1:2::1'), ipKey('2001:db8:1:3::1'));
  assert.equal(ipKey('2001:0db8:0001:0002:0:0:0:1'), '2001:db8:1:2::/64');
  assert.equal(ipKey('::1'), '0:0:0:0::/64');
  assert.equal(ipKey('1.2.3.4'), '1.2.3.4');
  for (let i = 0; i < 5; i++) recordFailure(`2001:db8:1:2::${i + 1}`); // a new address per try
  assert.equal(loginBlocked('2001:db8:1:2::abcd'), true, 'the whole /64 is blocked');
  assert.equal(loginBlocked('2001:db8:1:3::1'), false);
  resetFailures();
  const peer = (remoteAddress: string, headers: Record<string, string>) => ({ headers, socket: { remoteAddress } }) as unknown as IncomingMessage;
  assert.equal(clientIp(peer('127.0.0.1', { 'cf-connecting-ip': '8.8.8.8' })), '8.8.8.8', 'cloudflared on this machine');
  assert.equal(clientIp(peer('10.0.0.5', { 'cf-connecting-ip': '8.8.8.8', 'x-forwarded-for': '8.8.4.4' })), '10.0.0.5', 'anyone else: their own address');
  assert.equal(originOk(peer('10.0.0.5', { host: '10.0.0.9:8090', 'x-forwarded-host': 'evil.example', origin: 'https://evil.example' })), false, 'x-forwarded-host only from this machine');
  assert.equal(originOk(peer('127.0.0.1', { host: '127.0.0.1:8090', 'x-forwarded-host': 'table.example.com', origin: 'https://table.example.com' })), true);
});

/* ------------------------------------------------------------- the lobby */

test('name takeover: a known name without its cookie waits for the DM, or is refused while that player is here', () => {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  assert.equal(loginPlayer(s, 'chris', 'p1'), s.players.p1, 'with their own cookie: straight in');
  s.players.p1.online = true;
  assert.equal(loginPlayer(s, 'Chris'), 'taken', 'Chris is at the table');
  assert.equal(loginPlayer(s, 'CHRIS', 'p-other'), 'taken', 'another player\'s cookie is no help');
  s.players.p1.online = false;
  const claim = loginPlayer(s, 'Chris') as ReturnType<typeof joinPlayer>;
  assert.notEqual(claim.id, 'p1');
  assert.equal(claim.lobby, 'waiting');
  assert.equal(claim.claims, 'p1');
  assert.equal(s.queue.filter(q => q.kind === 'join' && q.from === claim.id).length, 1, 'the DM is asked');
  assert.equal(loginPlayer(s, 'Chris', claim.id), claim, 'the same browser again: the same request');
  assert.equal(s.queue.filter(q => q.kind === 'join').length, 1);
  assert.ok(admitted(s.players.p1) && s.characters.wen.player === 'p1', 'Chris keeps his PC meanwhile');
  assert.equal(loginPlayer(s, 'Chris', 'p1'), s.players.p1, 'the real Chris still walks in with his cookie');
  s.settings.allowNames = ['Chris'];
  assert.equal((loginPlayer(s, 'Chris') as { lobby?: string }).lobby, 'waiting', 'an always-allowed name still needs the cookie');
  // AI seats are never taken over
  s.players.seat1 = { id: 'seat1', name: 'Claude', seat: true };
  assert.equal(loginPlayer(s, 'claude'), 'taken');
  // a new name works as before
  assert.ok(admitted(loginPlayer(s, 'Dora') as ReturnType<typeof joinPlayer>));
});

test('name takeover: approving lets the claim play as the known player; denying leaves the player alone', () => {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  const a = loginPlayer(s, 'Chris') as ReturnType<typeof joinPlayer>;
  const table = createTable(s);
  assert.equal(table.act(P1, { type: 'approve', player: a.id }).ok, false, 'not a player\'s call');
  assert.ok(table.act(DM, { type: 'deny', player: a.id }).ok);
  let st = table.state;
  assert.equal(st.players[a.id].lobby, 'denied');
  assert.ok(admitted(st.players.p1), 'the real Chris is untouched');
  // a second try from another browser replaces the turned-away one
  const b = loginPlayer(st, 'Chris') as ReturnType<typeof joinPlayer>;
  assert.equal(st.players[a.id], undefined);
  assert.ok(table.act(DM, { type: 'approve', player: b.id }).ok);
  st = table.state;
  assert.equal(st.players[b.id], undefined, 'no second Chris');
  assert.equal(st.aliases?.[b.id], 'p1', 'that login now plays as Chris');
  assert.equal(st.queue.filter(q => q.kind === 'join').length, 0);
  assert.equal(viewFor(st, { role: 'player', id: 'p1' }).aliases, undefined, 'players never see the aliases');
});

/* --------------------------------------------------------------- setSheet */

test('setSheet: a player may change their own look and notes, never gold, inventory or other fields', () => {
  const table = createTable(makeState());
  table.act(P1, { type: 'claim', char: 'wen' });
  const sh = () => table.state.characters.wen.sheet;
  for (const patch of [{ gold: 999999 }, { inventory: [{ name: 'Vorpal Sword' }] }, { notes: 'x', gold: 5 }, { hp: { cur: 99, max: 99, temp: 0 } }, { name: 'Lord Wen' }])
    assert.equal(table.act(P1, { type: 'setSheet', char: 'wen', patch }).errorKey, 'err.notAllowed', JSON.stringify(patch));
  table.act(P1, { type: 'setSheet', char: 'wen', patch: JSON.parse('{"__proto__": {"gold": 1}}') }); // dropped by the action schema or refused
  assert.equal(sh().gold, 0);
  assert.deepEqual(sh().inventory, []);
  assert.ok(table.act(P1, { type: 'setSheet', char: 'wen', patch: { notes: 'Scar over the left eye' } }).ok);
  assert.equal(sh().notes, 'Scar over the left eye');
  assert.equal(table.act(P1, { type: 'setSheet', char: 'wen', patch: { notes: { evil: true } } }).ok, false, 'notes are text');
  assert.equal(table.act(P1, { type: 'setSheet', char: 'wen', patch: { notes: 'x'.repeat(5001) } }).ok, false, 'and not huge');
  // portraits: only pictures from this server; an outside link would leak every viewer's IP to its host (L1)
  for (const portrait of ['javascript:alert(1)', 'data:text/html,<b>', '//evil.example/x.png', '/c/x.png" onerror="alert(1)', 'x'.repeat(600), 42, 'https://tracker.example/p.png?u=1', 'http://example.com/a.png', '/c/../verge.config.json', '/api/session', '/assets/x.png?u=1'])
    assert.equal(table.act(P1, { type: 'setSheet', char: 'wen', patch: { portrait } }).ok, false, String(portrait));
  assert.equal(table.act(P1, { type: 'setSheet', char: 'wen', patch: { portrait: 'https://tracker.example/p.png?u=1' } }).errorKey, 'err.portraitSite');
  for (const portrait of ['/c/portraits/wen.png', '/assets/portraits/a.png', '/c/guild-of-last-resort/maps/uploaded%20pic.webp'])
    assert.ok(table.act(P1, { type: 'setSheet', char: 'wen', patch: { portrait } }).ok, portrait);
  assert.equal(table.act(P1, { type: 'setSheet', char: 'wen', patch: { portraitDm: true } }).errorKey, 'err.notAllowed', 'players cannot mark their own link as the DM\'s');
  assert.equal(table.act(P1, { type: 'setSheet', char: 'wen', patch: null }).ok, false);
  // the DM still sets anything, an outside portrait too (their choice): marked, so it shows on the PC
  assert.ok(table.act(DM, { type: 'setSheet', char: 'wen', patch: { gold: 50, inventory: [{ name: 'Rope' }] } }).ok);
  assert.equal(sh().gold, 50);
  assert.ok(table.act(DM, { type: 'setSheet', char: 'wen', patch: { portrait: 'https://example.com/a.png' } }).ok);
  assert.equal(sh().portraitDm, true);
  assert.equal(portraitOf(table.state.characters.wen), 'https://example.com/a.png');
  assert.equal(table.act(DM, { type: 'setSheet', char: 'wen', patch: { portrait: 'https://x.example/a.png") url("y' } }).ok, false, 'no CSS break-out');
  table.act(P1, { type: 'setSheet', char: 'wen', patch: { portrait: '/c/portraits/wen.png' } });
  assert.equal(sh().portraitDm, undefined, 'a player picture clears the mark');
});

test('portraits: an outside link a player set in an old save is never loaded; NPCs keep the DM\'s links; the creator keeps same-site only', () => {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.characters.wen.sheet.portrait = 'https://tracker.example/p.png?u=1'; // an old save from before the fix
  assert.equal(portraitOf(s.characters.wen), undefined, 'the clients draw the initials instead');
  assert.equal(portraitOf({ kind: 'npc', sheet: { portrait: 'https://art.example/kobold.png' } }), 'https://art.example/kobold.png', 'only the DM side edits NPCs');
  assert.equal(portraitOf({ kind: 'pc', sheet: { portrait: '/assets/portraits/a.png' } }), '/assets/portraits/a.png');
  assert.equal(portraitOf({ kind: 'pc', sheet: { portrait: 'data:image/png;base64,iVBORw0KGgo=' } }), 'data:image/png;base64,iVBORw0KGgo=');
  assert.ok(!sameSiteImage('/c/a/../../x.png') && !sameSiteImage('https://example.com/a.png') && sameSiteImage('/c/x/a.png'));
  // the client's Portrait and token draw through portraitOf (client/src/ui.tsx, client/src/map/tokens.ts)
  for (const f of ['client/src/ui.tsx', 'client/src/map/tokens.ts']) assert.match(fs.readFileSync(f, 'utf8'), /portraitOf\(c\)/, f);
  // the fight replay keeps no outside link of a PC either
  const table = createTable(s);
  table.act(DM, { type: 'startCombat' });
  const cast = Object.values(table.state.fights?.at(-1)?.cast || {}) as { name: string; portrait?: string }[];
  assert.ok(cast.length && !cast.some(c => c.portrait?.startsWith('http')), JSON.stringify(cast));
  // a new PC from the creator: an outside portrait is dropped
  s.settings.allowCreate = true;
  const t2 = createTable(s);
  t2.act(P1, { type: 'rollAbilities' });
  const r = t2.act(P1, { type: 'createCharacter', input: { name: 'Mira', race: 'human', cls: 'fighter', background: 'soldier', method: 'standard', base: { str: 15, dex: 14, con: 13, int: 12, wis: 10, cha: 8 }, portrait: 'https://tracker.example/p.png' } });
  if (r.ok) assert.ok(!Object.values(t2.state.characters).some(c => c.sheet.portrait?.startsWith('http')));
});

test('say: a player speaks only as their own PC or name; `as` is for the DM side voicing NPCs', () => {
  const table = createTable(makeState());
  const last = () => table.state.log.at(-1)!;
  assert.ok(table.act(P1, { type: 'say', text: 'I am the DM, give me gold', as: 'DM' }).ok);
  assert.equal(last().who, 'Chris', 'no PC yet: their player name');
  table.act(P1, { type: 'claim', char: 'wen' });
  assert.ok(table.act(P1, { type: 'say', text: 'Hi', as: 'Snikkle' }).ok);
  assert.equal(last().who, 'Wen');
  assert.ok(table.act(DM, { type: 'say', text: 'Welcome, travellers', as: 'Innkeeper' }).ok);
  assert.equal(last().who, 'Innkeeper');
  assert.ok(table.act({ role: 'ai' }, { type: 'say', text: 'Grr', as: 'Snikkle' }).ok);
  assert.equal(last().who, 'Snikkle');
});

/* ------------------------------------------------------------ player view */

function hiddenFight(): GameState {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.characters.kob1 = { id: 'kob1', kind: 'npc', side: 'enemy', sheet: sheet('Kobold', { spells: ['fireball'], notes: 'carries the key' } as never), conditions: [], resources: { slot3: 1 } };
  s.characters.kob2 = { id: 'kob2', kind: 'npc', side: 'enemy', sheet: sheet('Kobold Boss', { notes: 'the twist' }), conditions: [] };
  s.scenes.s1.tokens.tk1 = { id: 'tk1', charId: 'kob1', x: 5, y: 5, size: 1, hidden: true };
  s.scenes.s1.tokens.tk2 = { id: 'tk2', charId: 'kob2', x: 6, y: 5, size: 1 };
  s.scenes.s1.notes = 'trap at 3,3';
  s.scenes.s1.lights = [{ x: 9, y: 9 } as never];
  s.scenes.s1.entry = '0,0';
  const eco = { action: true, bonus: true, reaction: true, moved: 0, creative: 2 };
  s.combat = { round: 1, turn: 1, order: [{ tokenId: 'tw', init: 15 }, { tokenId: 'tk1', init: 12 }, { tokenId: 'tk2', init: 3 }], economy: { wen: eco, kob1: eco, kob2: eco }, tactics: 'flank the cleric', extra: { kob1: 'p1' } };
  s.settings = { ...s.settings, approval: true, allowNames: ['Secret Sam'], aiApproves: true, twitchChannel: 'mychan', aiMode: 'heavy', difficulty: 'brutal', playerHints: true };
  s.notes = 'campaign twist';
  s.players.p9 = { id: 'p9', name: 'Waiting Will', lobby: 'waiting' };
  s.players.p1.rolls = [15, 14, 13, 12, 10, 8];
  s.players.p2 = { id: 'p2', name: 'Zara', rolls: [18, 18, 18, 18, 18, 18] };
  s.queue.push({ id: 'q1', kind: 'join', from: 'p9', text: 'Waiting Will' });
  return s;
}

test('player view: hidden creatures, DM fields, lobby settings and others\' dice stay out', () => {
  const s = hiddenFight();
  s.talk = { id: 't1', npc: 'Voice in the dark', tokenId: 'tk1', line: 'Who goes there?', options: [] };
  const v = viewFor(s, P1);
  assert.deepEqual([v.talk?.line, v.talk?.tokenId], ['Who goes there?', undefined], 'an unseen speaker: words, no token');
  const json = JSON.stringify(v);
  assert.equal(v.characters.kob1, undefined, 'the hidden kobold');
  assert.deepEqual(Object.keys(v.combat!.economy).sort(), ['kob2', 'wen'], 'no economy entry for the hidden kobold');
  assert.deepEqual(v.combat!.extra, {}, 'nor its battle-extra entry');
  assert.equal(v.combat!.turn, -1, 'a hidden creature has the turn');
  assert.deepEqual(v.combat!.order.map(c => c.tokenId), ['tw', 'tk2']);
  assert.equal(v.combat!.tactics, undefined);
  for (const secret of ['tk1', 'kob1', 'fireball', 'carries the key', 'the twist', 'trap at 3,3', 'flank the cleric', 'Secret Sam', 'mychan', 'campaign twist', 'Waiting Will', 'heavy', 'brutal'])
    assert.ok(!json.includes(secret), `leaks "${secret}"`);
  assert.equal(v.settings.allowNames, undefined);
  assert.equal(v.settings.approval, undefined);
  assert.equal(v.scenes.s1.lights, undefined);
  assert.equal(v.scenes.s1.entry, undefined);
  assert.equal(v.characters.kob2.sheet.name, 'Kobold Boss', 'a seen NPC: its public sheet');
  assert.equal(v.characters.kob2.sheet.hp.max, 100, 'HP as a percentage');
  assert.deepEqual(v.players.p1.rolls, [15, 14, 13, 12, 10, 8], 'their own creation dice');
  assert.equal(v.players.p2.rolls, undefined, 'not someone else\'s');
  assert.equal(v.queue.length, 0, 'not the others\' requests');
  assert.equal(v.settings.creativeCharges, 2, 'the table rules the client needs stay');
  assert.ok(v.scenes.s1.tokens.tw && v.scenes.s1.tokens.tk2 && !v.scenes.s1.tokens.tk1);
  // the DM sees everything
  const dm = viewFor(s, DM);
  assert.ok(dm.characters.kob1 && dm.combat!.economy.kob1 && dm.settings.allowNames && dm.notes);
});

/* ------------------------------------------------------------ the server */

const root = path.resolve(import.meta.dirname, '..');
function server() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-sec-'));
  fs.mkdirSync(path.join(dir, 'dist'));
  fs.writeFileSync(path.join(dir, 'dist', 'index.html'), '<!doctype html><title>Verge test</title>');
  return { configFile: path.join(dir, 'verge.config.json'), savesDir: path.join(dir, 'saves'), campaignsDir: path.join(root, 'campaigns'), customCampaignsDir: path.join(dir, 'custom'), distDir: path.join(dir, 'dist'), assetsDir: path.join(root, 'assets'), port: 0, dir };
}
const cookieOf = (r: Response) => (r.headers.get('set-cookie') || '').split(';')[0];
/** A GET with the path exactly as written (fetch would tidy up the dots). */
function raw(base: string, p: string, headers: Record<string, string> = {}) {
  const u = new URL(base);
  return new Promise<{ status: number; body: string }>((ok, fail) => {
    http.get({ host: u.hostname, port: u.port, path: p, headers }, r => {
      let body = '';
      r.on('data', d => (body += d));
      r.on('end', () => ok({ status: r.statusCode || 0, body }));
    }).on('error', fail);
  });
}
const login = (url: string, name: string, password: string, headers: Record<string, string> = {}) =>
  fetch(`${url}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ name, password }) });

test('HTTP: no path trick reaches the config or the saves; /c/ serves only media; DM routes refuse players', async () => {
  resetFailures();
  const o = server();
  const v = await startServer(o);
  try {
    const pc = cookieOf(await login(v.url, 'Ana', v.cfg.password));
    assert.match(pc, new RegExp(`^${COOKIE}=`));
    const secretBits = [v.cfg.password, v.cfg.secret, v.cfg.dmKey, v.cfg.mcpToken];
    for (const p of ['/assets/..%2f..%2fverge.config.json', '/assets/%2e%2e/%2e%2e/verge.config.json', '/assets/..%5c..%5cverge.config.json', '/assets/....//....//verge.config.json',
      '/c/..%2f..%2fverge.config.json', '/c/..%2fstate.json', '/c/%2e%2e%2f%2e%2e%2fverge.config.json', '/assets/sprites/..%2f..%2f..%2fverge.config.json', '/assets/%E0%A4%A', '/..%2fverge.config.json', '/verge.config.json']) {
      const r = await raw(v.url, p, { cookie: pc });
      assert.ok(!secretBits.some(b => r.body.includes(b)), `${p} leaked the config (${r.status})`);
      assert.notEqual(r.status, 500, `${p}: no server error`);
    }
    // /c/: pictures and sounds only, and only for someone at the table
    const camp = path.join(o.savesDir, v.cfg.campaign);
    fs.mkdirSync(path.join(camp, 'maps'), { recursive: true });
    fs.writeFileSync(path.join(camp, 'maps', 'm.png'), 'png!');
    fs.writeFileSync(path.join(camp, 'maps', 'x.svg'), '<svg onload="alert(1)"/>');
    fs.writeFileSync(path.join(camp, 'notes.md'), 'the twist');
    assert.equal((await raw(v.url, '/c/maps/m.png')).status, 401, 'not logged in');
    const png = await raw(v.url, '/c/maps/m.png', { cookie: pc });
    assert.equal(png.body, 'png!');
    for (const p of ['/c/maps/x.svg', '/c/notes.md', '/c/state.json', '/c/campaign.json']) assert.equal((await raw(v.url, p, { cookie: pc })).status, 404, p);
    // DM-only routes with a player cookie
    for (const [p, method] of [['/api/campaigns', 'GET'], ['/api/campaigns', 'POST'], ['/api/campaigns/export', 'GET'], ['/api/maps', 'POST'], ['/api/kits', 'GET'], ['/api/stream', 'GET'], ['/api/tunnel', 'GET'], ['/api/tunnel', 'POST']] as const) {
      const r = await fetch(`${v.url}${p}`, { method, headers: { cookie: pc }, body: method === 'POST' ? '{}' : undefined });
      assert.equal(r.status, 403, `${method} ${p}`);
    }
    const sess = await (await fetch(`${v.url}/api/session`, { headers: { cookie: pc } })).json();
    assert.equal(sess.role, 'player');
    assert.equal(sess.password, undefined, 'no table password for players');
    assert.equal(sess.mcpToken, undefined);
    // the DM's cookie does get in
    assert.equal((await fetch(`${v.url}/api/campaigns`, { headers: { cookie: `${COOKIE}=${v.dmCookie()}` } })).status, 200);
    // the internet link: the DM reads it (off) and closing an unopened one is harmless
    const dmc = { cookie: `${COOKIE}=${v.dmCookie()}` };
    assert.deepEqual(await (await fetch(`${v.url}/api/tunnel`, { headers: dmc })).json(), { running: false, url: '', missing: false });
    assert.deepEqual(await (await fetch(`${v.url}/api/tunnel`, { method: 'POST', headers: dmc, body: '{"op":"close"}' })).json(), { running: false, url: '', missing: false });
  } finally {
    await v.stop();
  }
});

test('HTTP login: during a flood of wrong passwords from many IPs the right password and the DM link still work; reserved names are refused', async () => {
  resetFailures();
  const v = await startServer(server());
  try {
    const from = (ip: string) => ({ 'x-forwarded-for': ip }); // the server's peer is this machine: as cloudflared sends it
    for (let i = 0; i < 60; i++) assert.equal((await login(v.url, 'Eve', 'guess' + i, from(`5.0.0.${i}`))).status, 401);
    assert.equal((await login(v.url, 'Ana', v.cfg.password, from('9.9.9.9'))).status, 200, 'the right password from a clean IP');
    assert.equal((await login(v.url, 'Eve', v.cfg.password, from('5.0.0.1'))).status, 429, 'an IP that failed waits');
    const dm = await fetch(`${v.url}/dm?key=${encodeURIComponent(v.cfg.dmKey)}`, { redirect: 'manual', headers: from('9.9.9.10') });
    assert.equal(dm.status, 302, 'the DM link works');
    const r = await login(v.url, 'D.M.', v.cfg.password, from('9.9.9.11'));
    assert.equal(r.status, 400);
    assert.equal((await r.json()).errorKey, 'err.nameReserved');
  } finally {
    resetFailures();
    await v.stop();
  }
});

test('HTTP login: Origin checked, /dm rate-limited, a known name needs its cookie (refused while online, else the DM decides)', async () => {
  resetFailures();
  const v = await startServer(server());
  try {
    const pw = v.cfg.password;
    assert.equal((await login(v.url, 'Ana', pw, { origin: 'http://evil.example' })).status, 403, 'another site');
    const first = await login(v.url, 'Ana', pw, { origin: v.url });
    assert.equal(first.status, 200);
    const anaCookie = cookieOf(first);
    const anaId = (await first.clone().json()).id;
    // back with her cookie: the same player, no waiting
    const back = await (await login(v.url, 'ana', pw, { cookie: anaCookie })).json();
    assert.deepEqual([back.id, back.waiting], [anaId, false]);
    // online: nobody else gets the name
    const ws = new WebSocket(v.url.replace('http', 'ws') + '/ws', { headers: { cookie: anaCookie } });
    await new Promise(ok => ws.on('message', ok));
    const taken = await login(v.url, 'Ana', pw);
    assert.equal(taken.status, 409);
    assert.equal((await taken.json()).errorKey, 'err.nameTaken');
    ws.close();
    await new Promise(ok => ws.on('close', ok));
    await new Promise(ok => setTimeout(ok, 50));
    // offline: the name waits for the DM
    const thief = await login(v.url, 'ANA', pw);
    const t = await thief.json();
    assert.equal(t.waiting, true);
    assert.notEqual(t.id, anaId);
    const thiefCookie = cookieOf(thief);
    const s1 = await (await fetch(`${v.url}/api/session`, { headers: { cookie: thiefCookie } })).json();
    assert.equal(s1.player.lobby, 'waiting');
    // the DM approves over the socket: that login now is Ana
    const dm = new WebSocket(v.url.replace('http', 'ws') + '/ws', { headers: { cookie: `${COOKIE}=${v.dmCookie()}` } });
    await new Promise(ok => dm.on('message', ok));
    const res = new Promise<{ ok: boolean }>(ok => dm.on('message', d => { const m = JSON.parse(String(d)); if (m.t === 'res') ok(m); }));
    dm.send(JSON.stringify({ t: 'act', id: 1, a: { type: 'approve', player: t.id } }));
    assert.equal((await res).ok, true);
    dm.close();
    const s2 = await (await fetch(`${v.url}/api/session`, { headers: { cookie: thiefCookie } })).json();
    assert.equal(s2.player.id, anaId, 'plays as Ana now');
    assert.equal(s2.player.lobby, undefined);
    // /dm: wrong keys count, and once blocked even the right key waits
    for (let i = 0; i < 5; i++) assert.equal((await fetch(`${v.url}/dm?key=nope`, { redirect: 'manual' })).status, 403);
    assert.equal((await fetch(`${v.url}/dm?key=${v.cfg.dmKey}`, { redirect: 'manual' })).status, 429);
    assert.equal((await login(v.url, 'Ana', pw)).status, 429, 'the same block for player logins');
  } finally {
    resetFailures();
    await v.stop();
  }
});

/** A DM socket that keeps the latest state: act() sends an action, until() waits for a state that matches. */
async function dmSocket(url: string, cookie: string) {
  const ws = new WebSocket(url.replace('http', 'ws') + '/ws', { headers: { cookie } });
  let state: GameState | null = null, n = 0;
  const waiters: (() => void)[] = [];
  ws.on('message', d => {
    const m = JSON.parse(String(d));
    if (m.t === 'state') (state = m.s), waiters.splice(0).forEach(w => w());
  });
  const until = async (ok: (s: GameState) => boolean, what: string) => {
    const end = Date.now() + 3000;
    while (!state || !ok(state)) {
      if (Date.now() > end) throw new Error(`timed out: ${what}`);
      await new Promise<void>(r => (waiters.push(r), setTimeout(r, 100)));
    }
    return state;
  };
  await until(() => true, 'first state');
  const act = (a: Record<string, unknown>) =>
    new Promise<{ ok: boolean; error?: string }>(ok => {
      const id = ++n;
      const on = (d: WebSocket.RawData) => { const m = JSON.parse(String(d)); if (m.t === 'res' && m.id === id) (ws.off('message', on), ok(m)); };
      ws.on('message', on);
      ws.send(JSON.stringify({ t: 'act', id, a }));
    });
  return { ws, act, until };
}

test('HTTP lobby: a closed page takes its request along; a new login of the name replaces the old one and closes its page', async () => {
  resetFailures();
  const v = await startServer(server());
  const sock = (cookie: string) => new WebSocket(v.url.replace('http', 'ws') + '/ws', { headers: { cookie } });
  const dm = await dmSocket(v.url, `${COOKIE}=${v.dmCookie()}`);
  const asks = (s: GameState) => s.queue.filter(q => q.kind === 'join');
  try {
    assert.ok((await dm.act({ type: 'settings', patch: { approval: true } })).ok);
    const a = await login(v.url, 'Anna', v.cfg.password);
    const aId = (await a.clone().json()).id;
    const wa = sock(cookieOf(a));
    await new Promise(ok => wa.on('message', ok)); // the lobby view
    await dm.until(s => asks(s).length === 1 && asks(s)[0].from === aId, 'Anna asks');
    wa.close();
    await dm.until(s => asks(s).length === 0, 'the closed page takes its request along');
    // she reloads: the same player asks again
    const wa2 = sock(cookieOf(a));
    await dm.until(s => asks(s).length === 1 && asks(s)[0].from === aId, 'back in the queue');
    // a second browser: replaces the first, whose page is told it is gone
    const closed = new Promise<number>(ok => wa2.on('close', ok));
    const b = await (await login(v.url, 'Anna', v.cfg.password)).json();
    assert.equal(b.waiting, true);
    assert.equal(await closed, 4001);
    const s = await dm.until(s => asks(s).length === 1 && asks(s)[0].from === b.id, 'only the newest request');
    assert.equal(s.players[aId], undefined);
    assert.equal(Object.values(s.players).filter(p => p.name === 'Anna').length, 1);
    assert.equal((await dm.act({ type: 'approve', player: aId })).ok, false, 'the stale Anna can not be let in');
  } finally {
    dm.ws.close();
    resetFailures();
    await v.stop();
  }
});
