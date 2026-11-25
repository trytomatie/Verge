// Hit dice (shared/hitdice.ts, server/rules/hitdice.ts): the pool, spending on a short rest (the player's window,
// auto-spending for creatures nobody plays), half back on a long rest, Song of Rest, Durable / Periapt, migration,
// and the AI's tools (rest, spend_hit_dice, look_at_table).
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { migrate } from '../server/store.ts';
import { dieRange, hdText, hitDice, hitDiceOf, migrateHitDice } from '../shared/hitdice.ts';
import { en } from '../shared/i18n/en.ts';
import { de } from '../shared/i18n/de.ts';
import type { GameState } from '../shared/types.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
const P2 = { role: 'player', id: 'p2' } as const;

/** Wen: p1's rogue 3 (d8, CON 14 = +2) at 5/24, p1 online. Zib: an unclaimed fighter 2 (d10, CON 12 = +1) at 2/20.
 *  Dice come from `q` in order (the middle of the die when it's empty). */
function table(mut?: (s: GameState) => void) {
  const s = makeState();
  s.players.p1 = { id: 'p1', name: 'Chris', online: true, charId: 'wen' };
  s.players.p2 = { id: 'p2', name: 'Dana', online: true };
  s.characters.wen.player = 'p1';
  Object.assign(s.characters.wen.sheet, { classId: 'rogue', level: 3, abilities: { ...s.characters.wen.sheet.abilities, con: 14 }, hp: { cur: 5, max: 24, temp: 0 } });
  Object.assign(s.characters.zib.sheet, { classId: 'fighter', level: 2, hp: { cur: 2, max: 20, temp: 0 } });
  mut?.(s);
  const q: number[] = [];
  const t = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)) });
  return { t, q, s: () => t.state, ch: (id: string) => t.state.characters[id] };
}

test('the pool: class die x level, a stat block\'s hit dice, none otherwise; texts', () => {
  assert.deepEqual(hitDiceOf(sheet('A', { classId: 'fighter', level: 5 })), { die: 10, total: 5, used: 0, left: 5 });
  assert.deepEqual(hitDiceOf(sheet('B', { classId: 'wizard', level: 3, hitDiceUsed: 2 })), { die: 6, total: 3, used: 2, left: 1 });
  assert.equal(hitDiceOf(sheet('C', { classId: 'barbarian', level: 1 }))?.die, 12);
  assert.equal(hitDiceOf(sheet('D', { classId: 'artificer', level: 4 }))?.die, 8);
  assert.deepEqual(hitDiceOf(sheet('Ogre'), '7d10+21'), { die: 10, total: 7, used: 0, left: 7 });
  assert.equal(hitDiceOf(sheet('Rat')), undefined);
  assert.equal(hitDiceOf(sheet('E', { classId: 'rogue', level: 2, hitDiceUsed: 9 }))?.left, 0, 'clamped to the pool');
  assert.equal(hdText({ die: 8, total: 3, used: 1, left: 2 }), '2/3 d8');
  // an NPC copy reads its library template
  const { t } = table(s => (s.library.kob.hpDice = '2d6'));
  const k = t.act(DM, { type: 'placeToken', libraryId: 'kob', x: 5, y: 5 }).data as { char: string };
  assert.deepEqual(hitDice(t.state, t.state.characters[k.char]), { die: 6, total: 2, used: 0, left: 2 });
  for (const k of Object.keys(en).filter(x => x.startsWith('hd.') || x.startsWith('log.hd.') || x.startsWith('err.hd.'))) assert.ok(de[k], `${k} in German`);
});

test('a short rest: the unclaimed PC spends by himself; the online player gets the window', () => {
  const { t, q, ch, s } = table();
  q.push(9, 7); // Zib: d10 9 +1 = 10 (2 -> 12), then 7 +1 = 8 (-> 20)
  const r = t.act(DM, { type: 'rest', kind: 'short' });
  assert.ok(r.ok, String(r.error));
  assert.equal(ch('zib').sheet.hp.cur, 20);
  assert.equal(ch('zib').sheet.hitDiceUsed, 2);
  assert.deepEqual((r.data as { hitDice: unknown }).hitDice, { Zib: { dice: 2, hp: 18 } });
  assert.deepEqual((r.data as { spending: unknown }).spending, ['Wen']);
  assert.ok(s().log.some(e => e.key === 'log.hd.spend' && e.params?.n === 2 && e.params?.hp === 18));
  assert.deepEqual(s().rest?.chars, ['wen']);
  assert.equal(ch('wen').sheet.hp.cur, 5, 'the player spends with the card');
});

test('auto-spending stops when the next die would overheal by more than half a die', () => {
  const { t, ch } = table(s => {
    s.characters.zib.sheet.hp.cur = 19; // 1 missing: a d10 (+1) averages 6, 5 over = half a die: still spends
    s.characters.wen.player = undefined; // Wen unclaimed too: 23/24 with d8 +2 (avg 6, 5 over > 4): keeps her dice
    s.characters.wen.sheet.hp.cur = 23;
  });
  t.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(ch('zib').sheet.hitDiceUsed, 1);
  assert.equal(ch('zib').sheet.hp.cur, 20, 'capped at max HP');
  assert.equal(ch('wen').sheet.hitDiceUsed ?? 0, 0);
  assert.equal(t.state.rest, undefined, 'nobody to wait for: no window');
});

test('the player spends in the window: die + CON, capped at max; Done closes it', () => {
  const { t, q, ch, s } = table();
  t.act(DM, { type: 'rest', kind: 'short' });
  q.push(3, 6);
  const r = t.act(P1, { type: 'spendHitDice', char: 'wen', n: 2 });
  assert.ok(r.ok, String(r.error));
  assert.equal(ch('wen').sheet.hp.cur, 5 + (3 + 2) + (6 + 2));
  assert.equal(hitDice(s(), ch('wen'))?.left, 1);
  assert.ok(s().log.some(e => e.key === 'log.hd.spend' && e.who === undefined && e.params?.name === 'Wen' && e.params?.hp === 13));
  assert.equal(t.act(P1, { type: 'spendHitDice', char: 'wen', n: 2 }).errorKey, 'err.hd.left');
  assert.ok(t.act(P1, { type: 'restDone', char: 'wen' }).ok);
  assert.equal(s().rest, undefined);
  assert.ok(s().log.some(e => e.key === 'log.hd.over'));
  assert.equal(t.act(P1, { type: 'spendHitDice', char: 'wen' }).errorKey, 'err.hd.noRest', 'closed again');
});

test('the window closes by itself when the last spender is full or out of dice; the cap holds', () => {
  const { t, q, ch, s } = table(s => (s.characters.wen.sheet.hp.cur = 20));
  t.act(DM, { type: 'rest', kind: 'short' });
  q.push(8);
  t.act(P1, { type: 'spendHitDice', char: 'wen', n: 1 });
  assert.equal(ch('wen').sheet.hp.cur, 24);
  assert.equal(s().rest, undefined);
  assert.equal(t.act(DM, { type: 'spendHitDice', char: 'wen' }).errorKey, 'err.hd.full');
});

test('a die heals at least 0 with a low CON', () => {
  const { t, q, ch } = table(s => (s.characters.wen.sheet.abilities.con = 4)); // -3
  t.act(DM, { type: 'rest', kind: 'short' });
  q.push(1);
  t.act(P1, { type: 'spendHitDice', char: 'wen' });
  assert.equal(ch('wen').sheet.hp.cur, 5);
  assert.equal(ch('wen').sheet.hitDiceUsed, 1, 'the die is spent anyway');
});

test('players spend only in a short rest and only for their own creature; the DM any time out of a fight', () => {
  const { t, ch, s } = table();
  assert.equal(t.act(P1, { type: 'spendHitDice', char: 'wen' }).errorKey, 'err.hd.noRest');
  t.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(t.act(P2, { type: 'spendHitDice', char: 'wen' }).errorKey, 'err.notYourChar');
  assert.equal(t.act(P1, { type: 'spendHitDice', char: 'zib' }).errorKey, 'err.notYourChar');
  assert.equal(t.act(P2, { type: 'restDone', char: 'wen' }).errorKey, 'err.notYourChar');
  assert.equal(t.act(P1, { type: 'spendHitDice', char: 'wen', n: 0 }).errorKey, 'err.hd.count');
  assert.ok(t.act(P1, { type: 'spendHitDice' }).ok, 'no char: the player\'s own PC');
  assert.equal(t.act(P1, { type: 'restEnd' }).ok, false, 'only the DM ends it');
  // a fight ends the window
  t.act(DM, { type: 'startCombat', tokens: ['tw', 'tz'] });
  assert.equal(s().rest, undefined);
  assert.equal(t.act(DM, { type: 'spendHitDice', char: 'wen' }).errorKey, 'err.hd.fight');
  t.act(DM, { type: 'endCombat' });
  const before = ch('wen').sheet.hp.cur;
  assert.ok(t.act(DM, { type: 'spendHitDice', char: 'wen' }).ok, 'the DM side out of a rest');
  assert.ok(ch('wen').sheet.hp.cur > before);
});

test('restEnd: the DM closes the window; the next long rest gives back half (at least 1)', () => {
  const { t, ch, s } = table(s => {
    s.characters.zib.sheet.hitDiceUsed = 2;
    s.characters.wen.sheet.hitDiceUsed = 1;
  });
  t.act(DM, { type: 'rest', kind: 'short' });
  assert.ok(t.act(DM, { type: 'restEnd' }).ok);
  assert.equal(s().rest, undefined);
  ch('wen').sheet.hitDiceUsed = 3;
  t.act(DM, { type: 'rest', kind: 'long' });
  assert.equal(ch('wen').sheet.hitDiceUsed, 2, 'rogue 3: 3 / 2 = 1 back');
  assert.equal(ch('zib').sheet.hitDiceUsed, 1, 'fighter 2: 1 back');
  const big = table(s => Object.assign(s.characters.zib.sheet, { level: 9, hitDiceUsed: 9 }));
  big.t.act(DM, { type: 'rest', kind: 'long' });
  assert.equal(big.ch('zib').sheet.hitDiceUsed, 5, '9 / 2 = 4 back');
  const one = table(s => Object.assign(s.characters.zib.sheet, { level: 1, hitDiceUsed: 1 }));
  one.t.act(DM, { type: 'rest', kind: 'long' });
  assert.equal(one.ch('zib').sheet.hitDiceUsed, 0, 'at least 1 back');
});

test('Song of Rest: a resting bard\'s die once for each creature that spends a die, players too', () => {
  const { t, q, ch, s } = table(s => {
    s.characters.bard = { id: 'bard', kind: 'pc', side: 'party', conditions: [], sheet: sheet('Lute', { classId: 'bard', level: 2, features: [] }) };
    s.characters.zib.sheet.level = 3;
  });
  q.push(5, 5, 3); // Zib: die 5 (+1), song 3 -> 11; next die 5 +1 -> 17; next 3 +1 -> 20 (no second song)
  t.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(s().rest?.song, 6);
  assert.equal(ch('zib').sheet.hp.cur, 20);
  assert.equal(s().log.filter(e => e.key === 'log.hd.song').length, 1);
  q.push(2, 4, 2); // Wen: die 2 (+2), song 4 -> 13; then 2 +2 alone
  t.act(P1, { type: 'spendHitDice', char: 'wen' });
  assert.equal(ch('wen').sheet.hp.cur, 5 + 4 + 4);
  t.act(P1, { type: 'spendHitDice', char: 'wen' });
  assert.equal(ch('wen').sheet.hp.cur, 13 + 4, 'the song only once');
  assert.deepEqual(s().rest?.spent.wen, { dice: 2, hp: 12 });
});

test('Durable: at least twice CON; Periapt of Wound Closure doubles', () => {
  const { t, q, ch } = table(s => (s.characters.wen.sheet.feats = [{ id: 'durable', ab: 'con', picks: {} }]));
  assert.deepEqual(dieRange(ch('wen'), 8), { min: 4, max: 10, avg: 6 });
  t.act(DM, { type: 'rest', kind: 'short' });
  q.push(1);
  t.act(P1, { type: 'spendHitDice', char: 'wen' });
  assert.equal(ch('wen').sheet.hp.cur, 5 + 4, 'a 1 +2 becomes 4');
  const p = table(s => {
    s.characters.wen.sheet.inventory = ['Periapt of Wound Closure'];
    s.characters.wen.sheet.attuned = ['Periapt of Wound Closure'];
  });
  assert.equal(dieRange(p.ch('wen'), 8).max, 20);
  p.t.act(DM, { type: 'rest', kind: 'short' });
  p.q.push(3);
  p.t.act(P1, { type: 'spendHitDice', char: 'wen' });
  assert.equal(p.ch('wen').sheet.hp.cur, 5 + 10);
});

test('migration: old saves get every die back; counts are clamped', () => {
  const s = makeState();
  Object.assign(s.characters.wen.sheet, { classId: 'rogue', level: 3 });
  delete s.characters.wen.sheet.hitDiceUsed;
  s.characters.zib.sheet.hitDiceUsed = 99;
  migrate(s);
  assert.equal(s.characters.wen.sheet.hitDiceUsed, 0);
  assert.equal(s.characters.zib.sheet.hitDiceUsed, 1);
  const sh = sheet('X', { level: 4, hitDiceUsed: -2 });
  migrateHitDice(sh);
  assert.equal(sh.hitDiceUsed, 0);
});

/* ------------------------------------------------------------------ MCP */

const hub = createHub();
const ai = table(s => (s.settings.aiRole = 'full'));
const dmMcp = createMcp({ table: ai.t, hub, auth: { checkMcp: x => x === 'tok' } });
const server = http.createServer((req, res) => {
  dmMcp(req, res).catch(err => {
    console.error(err);
    if (!res.headersSent) res.writeHead(500).end();
  });
});
let client: Client;
async function call(name: string, args: Record<string, unknown> = {}) {
  const r: any = await client.callTool({ name, arguments: args });
  return r.content.map((x: any) => x.text).join('\n') as string;
}
before(async () => {
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
});
after(async () => {
  await client.close();
  server.closeAllConnections();
  await new Promise(res => server.close(res));
});

test('MCP: look_at_table shows hit dice; rest lists what was spent and who still spends; spend_hit_dice; rest kind=end', async () => {
  assert.match(await call('look_at_table'), /Wen \(tw\).* 5\/24hp AC13 HD 3\/3 d8/);
  const r = await call('rest', { kind: 'short' });
  assert.match(r, /Zib spends 2 hit dice: \+12 HP \(14\/20\)/);
  assert.match(r, /Short rest open: .*waiting for Wen/);
  assert.match(await call('look_at_table'), /Short rest open/);
  const sp = await call('spend_hit_dice', { char: 'Zib' });
  assert.match(sp, /Refused: Zib has no hit dice left/);
  const w = await call('spend_hit_dice', { char: 'Wen', n: 1 });
  assert.match(w, /Wen spends 1 hit die: \+\d+ HP/);
  assert.match(await call('rest', { kind: 'end' }), /The short rest is over/);
  assert.equal(ai.s().rest, undefined);
});
