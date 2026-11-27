// AI player seats (server/seats.ts, server/seat-mcp.ts, server/seat-look.ts) over real HTTP with the SDK client:
// keys, the seat acting only as its PC's player through table.act, no DM tools or DM-only information, and
// wait_for_my_turn / the runner's peek waking up.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createSeatMcp } from '../server/seat-mcp.ts';
import { createSeatStore } from '../server/seats.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import type { Action } from '../shared/protocol.ts';
import type { Actor } from '../shared/types.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-seats-'));
const hub = createHub();
const state = makeState();
state.characters.kob = { id: 'kob', kind: 'npc', side: 'enemy', libraryId: 'kob', sheet: sheet('Kobold', { ac: 12, hp: { cur: 5, max: 5, temp: 0 }, attacks: [{ name: 'Dagger', bonus: 4, damage: '1d4+2 piercing' }] }), conditions: [] };
state.characters.lurk = { id: 'lurk', kind: 'npc', side: 'enemy', sheet: sheet('Lurker', { hp: { cur: 30, max: 30, temp: 0 } }), conditions: [] };
state.scenes.s1.tokens.tk = { id: 'tk', charId: 'kob', x: 5, y: 1, size: 1 };
state.scenes.s1.tokens.tl = { id: 'tl', charId: 'lurk', x: 7, y: 6, size: 1, hidden: true };
state.notes = 'DM SECRET: the mayor is the cult leader';
const table = createTable(state, { onEvent: e => hub.push('event', { event: e }) });
const acts: { actor: Actor; type: string }[] = [];
const realAct = table.act;
table.act = (actor: Actor, a: Action) => (acts.push({ actor, type: a.type }), realAct(actor, a));
const store = createSeatStore(path.join(dir, 'ai-seats.json'));
let campaign = 'test';
const seats = createSeatMcp({ table, hub, seats: store, campaign: () => campaign });
const server = http.createServer((req, res) => {
  seats(req, res).catch(err => {
    console.error(err);
    if (!res.headersSent) res.writeHead(500).end();
  });
});
let url = '';
let wenKey = '';
let wen: Client;

async function connect(key: string) {
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(url + '/mcp/player'), { requestInit: { headers: { authorization: `Bearer ${key}` } } }));
  return c;
}
async function call(c: Client, name: string, args: Record<string, unknown> = {}) {
  const r: any = await c.callTool({ name, arguments: args });
  return r.content.map((x: any) => x.text).join('\n') as string;
}
const peek = async (key: string, body: object = {}) => (await fetch(url + '/mcp/player/peek', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();

before(async () => {
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const r: any = seats.api('POST', { op: 'add', char: 'wen', label: 'Codex' });
  wenKey = r.seats.find((x: any) => x.char === 'wen').key;
  wen = await connect(wenKey);
});
after(async () => {
  await wen.close();
  seats.stop();
  server.closeAllConnections();
  await new Promise(res => server.close(res));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a seat: random key in its own file, never in the game state; its player plays the PC', () => {
  assert.match(wenKey, /^seat_[\w-]{30,}$/);
  const s = table.state;
  assert.equal(s.characters.wen.player, 'ai-wen');
  assert.deepEqual({ ...s.players['ai-wen'], online: undefined }, { id: 'ai-wen', name: 'Codex', charId: 'wen', seat: true, online: undefined });
  for (const v of [s, viewFor(s, DM), viewFor(s, { role: 'player', id: 'p1' })]) assert.ok(!JSON.stringify(v).includes(wenKey));
  assert.ok(fs.readFileSync(path.join(dir, 'ai-seats.json'), 'utf8').includes(wenKey));
  assert.equal(store.byKey(wenKey)?.seat.char, 'wen');
  assert.equal(store.byKey('seat_nope'), undefined);
});

test('wrong or missing key: 401; a seat of a campaign that is not open: 403', async () => {
  assert.equal((await fetch(url + '/mcp/player', { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await fetch(url + '/mcp/player', { method: 'POST', headers: { authorization: 'Bearer seat_wrong' }, body: '{}' })).status, 401);
  await assert.rejects(connect('seat_wrong'));
  campaign = 'other';
  assert.equal((await fetch(url + '/mcp/player', { method: 'POST', headers: { authorization: `Bearer ${wenKey}` }, body: '{}' })).status, 403);
  campaign = 'test';
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp/player/${wenKey}`))); // key in the path
  assert.ok((await c.listTools()).tools.length > 5);
  await c.close();
});

test('only player tools, persona in the instructions', async () => {
  const names = (await wen.listTools()).tools.map(t => t.name).sort();
  assert.deepEqual(names, ['attack', 'cast', 'choose', 'copy_spell', 'death_save', 'end_turn', 'level_up', 'look', 'move', 'prepare_spells', 'react', 'recall', 'remember', 'say', 'try_something', 'use_action', 'use_item', 'wait_for_my_turn'].sort());
  assert.match(String(wen.getInstructions()), /You are Wen, a player character .* played by Codex/);
});

test('look: own sheet and what the PC sees; no hidden token, NPC stats, secrets or DM notes', async () => {
  const t = await call(wen, 'look');
  assert.match(t, /You are Wen/);
  assert.match(t, /HP 10\/10, AC 13, speed 25 ft/);
  assert.match(t, /Shortsword \(\+5 to hit, 1d6\+3 piercing/);
  assert.match(t, /Kobold \(enemy\), at \(5,1\), 20 ft away, HP 100%/);
  assert.match(t, /Zib \(ally PC\), at \(2,1\), 5 ft away, next to you/);
  for (const leak of ['Lurker', 'fire-stone', 'DM SECRET', 'Dagger', '+4']) assert.ok(!t.includes(leak), leak);
  assert.ok(!t.includes('Who you are'), 'no notes, no line');
  // the sheet's notes (personality, backstory) reach the seat
  const me = Object.values(table.state.characters).find(c => c.sheet.name === 'Wen')!;
  table.act(DM, { type: 'setSheet', char: me.id, patch: { notes: 'Scolds people while bandaging them.\nWants Chris back in the family.' } });
  assert.match(await call(wen, 'look'), /Who you are \(your sheet's notes\): Scolds people while bandaging them\. Wants Chris back/);
  table.act(DM, { type: 'setSheet', char: me.id, patch: { notes: '' } });
  table.act(DM, { type: 'updateToken', token: 'tl', hidden: false });
  assert.match(await call(wen, 'look'), /Lurker/);
  table.act(DM, { type: 'updateToken', token: 'tl', hidden: true });
});

test('a hidden creature cannot be named as a target, by name or id', async () => {
  for (const q of ['Lurker', 'tl', 'lurk']) assert.match(await call(wen, 'say', { text: 'psst', to: q }), /No creature you can see/);
});

test('actions go through table.act as the seat\'s player; refusals are the engine\'s words', async () => {
  acts.length = 0;
  const out = await call(wen, 'move', { x: 1, y: 3 });
  assert.equal(table.state.scenes.s1.tokens.tw.y, 3);
  assert.ok(acts.length >= 1 && acts.every(a => a.actor.role === 'player' && (a.actor as { id: string }).id === 'ai-wen'), JSON.stringify(acts));
  assert.doesNotMatch(out, /Refused/);
  assert.match(await call(wen, 'move', { x: 99, y: 3 }), /^Refused: /);
  assert.match(await call(wen, 'move', { toward: 'Kobold' }), /Done|moved|^$/);
  const tw = table.state.scenes.s1.tokens.tw;
  assert.ok(Math.max(Math.abs(tw.x - 5), Math.abs(tw.y - 1)) === 1, `next to the kobold: ${tw.x},${tw.y}`);
  assert.match(await call(wen, 'say', { text: 'Hello there', to: 'Kobold' }), /player Codex \(as Wen → Kobold\) says: "Hello there"/);
});

test('a seat cannot act for another PC or as the DM', async () => {
  // the engine refuses the seat's player on someone else's turn and on DM actions
  assert.equal(realAct({ role: 'player', id: 'ai-wen' }, { type: 'setHp', char: 'zib', hp: 1 }).ok, false);
  assert.equal(realAct({ role: 'player', id: 'ai-wen' }, { type: 'move', token: 'tz', x: 3, y: 3 }).ok, false);
  assert.equal(realAct({ role: 'player', id: 'ai-wen' }, { type: 'memoryRemember', char: 'zib', text: 'x' }).ok, false);
  assert.equal(realAct({ role: 'player', id: 'ai-wen' }, { type: 'memoryRemember', char: 'kob', text: 'x' }).ok, false);
  table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', 'tk'] });
  while (table.state.combat!.order[table.state.combat!.turn].tokenId !== 'tz') table.act(DM, { type: 'nextTurn' });
  assert.match(await call(wen, 'end_turn'), /^Refused: /);
  assert.match(await call(wen, 'attack', { target: 'Kobold' }), /^Refused: /);
  assert.equal(table.state.combat!.order[table.state.combat!.turn].tokenId, 'tz');
});

test('wait_for_my_turn wakes on the turn; the runner\'s peek sees it without taking it', async () => {
  // it's Zib's turn: nothing for Wen
  assert.match(await call(wen, 'wait_for_my_turn', { timeout_s: 0 }), /Nothing needs you/);
  assert.deepEqual((await peek(wenKey)).wake, []);
  const waiting = call(wen, 'wait_for_my_turn', { timeout_s: 20 });
  await new Promise(r => setTimeout(r, 150));
  while (table.state.combat!.order[table.state.combat!.turn].tokenId !== 'tw') table.act(DM, { type: 'nextTurn' });
  const t = await waiting;
  assert.match(t, /Why you are called: It is Wen's turn/);
  assert.match(t, /It is YOUR turn: action ready/);
  const p3 = await peek(wenKey);
  assert.deepEqual(p3.wake, []); // handed over
  assert.deepEqual({ mine: p3.turn.mine, open: p3.turn.open }, { mine: true, open: true });
  table.state.characters.wen.sheet.spells = ['Fire Bolt'];
  const hit = await call(wen, 'attack', { target: 'Kobold', weapon: 'Fire Bolt' }); // models reach for attack with a cantrip
  table.state.characters.wen.sheet.spells = [];
  assert.match(hit, /Fire Bolt/);
  assert.match(hit, /Still your turn: action used/);
  assert.match(await call(wen, 'end_turn'), /Your turn is over/);
  assert.equal((await peek(wenKey)).turn.mine, false);
});

test('wakes when an NPC talks to the PC with options; choose answers', async () => {
  table.act(DM, { type: 'endCombat' });
  table.act(DM, { type: 'talk', npc: 'Kobold', token: 'tk', line: 'Who goes there?', to: 'wen', options: [{ text: 'A friend.' }, { text: 'Your doom!' }] });
  const p1 = await peek(wenKey), p2 = await peek(wenKey);
  assert.equal(p1.wake.length, 1, JSON.stringify(p1.wake));
  assert.deepEqual(p2.wake, p1.wake); // peeking takes nothing
  const t = await call(wen, 'wait_for_my_turn', { timeout_s: 2 });
  assert.match(t, /Kobold talks to you/);
  assert.match(t, /1\. "A friend\."/);
  assert.match(await call(wen, 'choose', { option: 1 }), /player Codex \(as Wen\) says: "A friend\."/);
  assert.match(await call(wen, 'wait_for_my_turn', { timeout_s: 0 }), /Nothing needs you/);
});

test('wakes when someone names the PC or the DM asks the table; AI seats stop waking each other after a few lines', async () => {
  table.act(DM, { type: 'say', text: 'Wen, you hear scratching behind the door.' });
  assert.match(await call(wen, 'wait_for_my_turn', { timeout_s: 1 }), /speaks to you or about you/);
  table.act(DM, { type: 'narrate', text: 'The cellar is quiet. What do you do?' });
  assert.match(await call(wen, 'wait_for_my_turn', { timeout_s: 1 }), /The DM asks the group a question/);
  table.act(DM, { type: 'say', as: 'Manato', text: 'Hiro, everyone, what do you think?' }); // a companion the DM voices, to the group
  assert.match(await call(wen, 'wait_for_my_turn', { timeout_s: 1 }), /Manato asks the group a question/);
  table.act(DM, { type: 'say', as: 'Manato', text: 'Fine?', to: 'tz' }); // spoken to someone else: not for Wen
  assert.match(await call(wen, 'wait_for_my_turn', { timeout_s: 0 }), /Nothing needs you/);
  // Zib gets a seat too; the two chat
  const zr: any = seats.api('POST', { op: 'add', char: 'zib', label: 'Claude' });
  const zib = await connect(zr.seats.find((x: any) => x.char === 'zib').key);
  for (let i = 0; i < 6; i++) await call(i % 2 ? wen : zib, 'say', { text: i % 2 ? 'Zib, really?' : 'Wen, listen.' });
  const w = await call(wen, 'wait_for_my_turn', { timeout_s: 0 });
  assert.match(w, /Zib speaks to you/); // the first lines still wake
  await call(zib, 'say', { text: 'Wen, one more thing.' }); // the 7th line in a row between seats
  assert.match(await call(wen, 'wait_for_my_turn', { timeout_s: 0 }), /Nothing needs you/);
  table.act(DM, { type: 'say', text: 'A noise upstairs.' }); // someone else speaks: the count starts again
  await call(zib, 'say', { text: 'Wen, did you hear that?' });
  assert.match(await call(wen, 'wait_for_my_turn', { timeout_s: 0 }), /Zib speaks to you/);
  await zib.close();
  seats.api('POST', { op: 'remove', char: 'zib' });
  assert.equal(table.state.characters.zib.player, undefined);
  assert.equal(table.state.players['ai-zib'], undefined);
});

test('remember / recall: the PC\'s own notes, kept between runs', async () => {
  assert.match(await call(wen, 'remember', { text: 'The kobold answered to "friend".', pin: true }), /Noted/);
  const c2 = await connect(wenKey); // a fresh run
  assert.match(await call(c2, 'recall'), /"The kobold answered to \\"friend\\"\." \(written by the player\)/);
  assert.match(await call(c2, 'look'), /Your notes .*\n {2}\* "The kobold answered/);
  await c2.close();
});

test('say remember=: the note is kept in the same call, as the seat\'s player', async () => {
  const n = acts.length;
  const out = await call(wen, 'say', { text: 'Let us rest here.', remember: 'Rested in the cellar; the kobold keeps watch.' });
  assert.match(out, /Let us rest here/);
  assert.match(out, /Noted: Rested in the cellar/);
  assert.deepEqual(acts.slice(n).map(x => [x.actor.role, x.type]), [['player', 'say'], ['player', 'memoryRemember']]);
  assert.match(await call(wen, 'recall'), /Rested in the cellar/);
  assert.doesNotMatch(await call(wen, 'say', { text: 'Quiet.' }), /Noted/);
  assert.match(await call(wen, 'say', { text: 'Two\nlines.', remember: 'first\nsecond' }), /Noted: first second$/, 'echoes what was stored');
  assert.match(await call(wen, 'say', { text: 'Again.', remember: 'First, second!' }), /Already noted\.$/, 'the same note twice is kept once');
  assert.match(await call(wen, 'say', { text: 'Deal.', remember: 'I promised Zib a share' }), /Noted \(pinned\): I promised Zib a share$/, 'a promise pins itself');
  assert.match(await call(wen, 'say', { text: 'Yes.', remember: 'Zib gets a share, I promised' }), /Already noted\.$/, 'the same note in other words');
  for (const t of ['Owe the smith ten silver', 'Promised Yume a song', 'Swore to find the wagon'])
    await call(wen, 'remember', { text: t, tags: t.includes('wagon') ? ['wagon'] : undefined });
  assert.match(await call(wen, 'look'), /\(\d+ pinned notes; by tag: .*wagon 1.*; recall tag=<tag> reads them\)/);
  const r = await call(wen, 'recall', { tag: 'wagon' });
  assert.match(r, /Swore to find the wagon/);
  assert.doesNotMatch(r, /smith/);
  const refused = await call(wen, 'say', { text: '  ', remember: 'Should not be kept' }); // nothing to say: refused
  assert.match(refused, /^Refused/);
  assert.doesNotMatch(refused, /Noted/);
  assert.doesNotMatch(await call(wen, 'recall'), /Should not be kept/, 'a refused action keeps no note');
});

test('prepare_spells: shows the list, changes it as the seat\'s player', async () => {
  assert.match(await call(wen, 'prepare_spells'), /Wen does not prepare spells/);
  const sh = table.state.characters.wen.sheet, keep = { ...sh };
  Object.assign(sh, { classId: 'cleric', level: 1, abilities: { ...sh.abilities, wis: 16 } });
  try {
    assert.match(await call(wen, 'prepare_spells'), /Wen has 0 of 4 spells prepared .*\n.*Level 1: .*Bless/);
    const n = acts.length;
    assert.match(await call(wen, 'prepare_spells', { spells: ['Bless', 'Healing Word'] }), /Wen prepares 2 spells/);
    assert.deepEqual(acts.slice(n).map(x => [x.actor.role, x.type]), [['player', 'prepareSpells']]);
    assert.match(await call(wen, 'prepare_spells', { spells: ['Fireball'] }), /^Refused: .*\n.*Wen has 2 of 4/);
  } finally {
    for (const k of Object.keys(sh)) delete (sh as any)[k];
    Object.assign(sh, keep);
  }
});

test('a new key stops the old one; the DM giving the PC away unseats it', async () => {
  const r: any = seats.api('POST', { op: 'rotate', char: 'wen' });
  const fresh = r.seats.find((x: any) => x.char === 'wen').key;
  assert.notEqual(fresh, wenKey);
  assert.equal((await fetch(url + '/mcp/player', { method: 'POST', headers: { authorization: `Bearer ${wenKey}` }, body: '{}' })).status, 401);
  const c = await connect(fresh);
  table.act(DM, { type: 'assign', player: 'p1', char: 'wen' });
  assert.match(await call(c, 'say', { text: 'hi' }), /your seat is not at the table/);
  const list: any = seats.api('GET', {});
  assert.equal(list.seats[0].seated, false);
  await c.close();
});
