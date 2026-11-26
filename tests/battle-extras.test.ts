// Battle extras: during a fight the DM (or the AI) hands a player more PCs (Combat.extra) so a small group
// plays the full party. They get those PCs' turns, sight and prompts; offline the AI plays them again; the
// fight's end hands them back (to their own player or the AI DM). Also over real MCP (assign_battle).
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { boardHolder } from '../server/heavy.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable, turnChar } from '../server/table.ts';
import { viewFor, visionOf } from '../server/view.ts';
import { actingChar, heldBy, holderOf, humanHolder, humanPlays } from '../shared/hotbar.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
const P2 = { role: 'player', id: 'p2' } as const;

/** Chris (p1, online) plays Wen; Dana (p2) is at the table without a PC; a fight is on. */
function fight() {
  const s = makeState();
  s.players.p1.online = true;
  s.players.p2 = { id: 'p2', name: 'Dana', online: true };
  const table = createTable(s, { rng: () => 4 });
  assert.equal(table.act(P1, { type: 'claim', char: 'wen' }).ok, true);
  assert.equal(table.act(DM, { type: 'startCombat' }).ok, true);
  return table;
}
/** Ends turns (as the DM) until it is this character's. */
function turnTo(table: ReturnType<typeof createTable>, id: string) {
  for (let i = 0; i < 5 && turnChar(table.state)?.id !== id; i++) table.act(DM, { type: 'nextTurn' });
  assert.equal(turnChar(table.state)?.id, id);
}
const lastLog = (table: ReturnType<typeof createTable>) => table.state.log.at(-1)?.text;

test('battle extras: refused outside a fight and for strangers; the DM side only', () => {
  const s = makeState();
  s.players.p1.online = true;
  const table = createTable(s, { rng: () => 4 });
  assert.equal(table.act(DM, { type: 'assignBattle', char: 'zib', player: 'p1' }).error, 'Only during a fight');
  table.act(DM, { type: 'startCombat' });
  assert.equal(table.act(P1, { type: 'assignBattle', char: 'zib', player: 'p1' }).error, 'Not allowed');
  assert.equal(table.act(DM, { type: 'assignBattle', char: 'zib', player: 'nobody' }).error, 'No such player');
  assert.equal(table.act(DM, { type: 'assignBattle', char: 'kob', player: 'p1' }).error, 'No such character');
  assert.equal(table.act(DM, { type: 'assignBattle', char: 'zib' }).error, 'Zib is not handed out for this fight');
});

test('battle extras: the player acts on the extra\'s turn, keeps their own PC, and the fight\'s end hands it back', () => {
  const table = fight();
  turnTo(table, 'zib');
  assert.equal(table.act(P1, { type: 'move', token: 'tz', x: 3, y: 2 }).error, 'Not your token');

  assert.equal(table.act(DM, { type: 'assignBattle', char: 'zib', player: 'p1' }).ok, true);
  assert.equal(lastLog(table), 'Chris also plays Zib in this fight');
  assert.equal(table.act(DM, { type: 'assignBattle', char: 'zib', player: 'p1' }).error, 'Chris already plays Zib');
  assert.equal(table.act(DM, { type: 'assignBattle', char: 'wen', player: 'p1' }).error, "Wen is already Chris's own character");
  const st = () => table.state; // a refusal rolls the state back to a fresh copy
  assert.deepEqual(heldBy(st(), 'p1').map(c => c.id), ['wen', 'zib']); // own PC first
  assert.equal(st().players.p1.charId, 'wen'); // the claim stays single
  assert.equal(st().characters.zib.player, undefined);
  assert.equal(actingChar(st(), 'p1')?.id, 'zib'); // Zib's turn: speaks and rolls as Zib

  assert.equal(table.act(P1, { type: 'move', token: 'tz', x: 3, y: 2 }).ok, true);
  assert.equal(table.act(P1, { type: 'use', char: 'zib', action: 'act:dodge' }).ok, true);
  assert.ok(st().characters.zib.conditions.includes('dodging'));
  table.act(P1, { type: 'say', text: 'Behind me!' });
  assert.equal(st().log.at(-1)?.who, 'Zib');
  assert.equal(table.act(P1, { type: 'move', token: 'tw', x: 1, y: 2 }).error, 'Not your turn'); // Wen waits for hers
  assert.equal(table.act(P2, { type: 'move', token: 'tz', x: 4, y: 2 }).error, 'Not your token');
  assert.equal(table.act(P1, { type: 'nextTurn' }).ok, true);

  assert.equal(table.act(DM, { type: 'endCombat' }).ok, true);
  assert.ok(st().log.some(e => e.text === 'Zib goes back from Chris to the AI DM'));
  assert.equal(st().combat, null);
  assert.deepEqual(heldBy(st(), 'p1').map(c => c.id), ['wen']);
  assert.equal(st().characters.wen.player, 'p1');
  assert.equal(table.act(P1, { type: 'move', token: 'tz', x: 5, y: 5 }).error, 'Not your token');
});

test('battle extras: taken back by the DM; one with an own (offline) player goes back to them', () => {
  const table = fight();
  const st = () => table.state; // a refusal rolls the state back to a fresh copy
  st().characters.zib.player = 'p3';
  st().players.p3 = { id: 'p3', name: 'Mara', charId: 'zib', online: true };
  assert.equal(table.act(DM, { type: 'assignBattle', char: 'zib', player: 'p2' }).error, 'Zib is taken'); // Mara is playing it
  st().players.p3.online = false;
  assert.equal(table.act(DM, { type: 'assignBattle', char: 'zib', player: 'p2' }).ok, true);
  assert.equal(holderOf(st(), st().characters.zib), 'p2');
  assert.equal(table.act(DM, { type: 'assignBattle', char: 'zib' }).ok, true);
  assert.equal(lastLog(table), 'Zib goes back from Dana to Mara');
  assert.equal(st().combat?.extra, undefined);

  table.act(DM, { type: 'assignBattle', char: 'zib', player: 'p2' });
  table.act(DM, { type: 'endCombat' });
  assert.ok(st().log.some(e => e.text === 'Zib goes back from Dana to Mara'));
  assert.equal(st().characters.zib.player, 'p3');
  assert.equal(st().players.p3.charId, 'zib');
});

test('battle extras: the own player claims it back; kicking the player hands extras back too', () => {
  const table = fight();
  const st = () => table.state; // a refusal rolls the state back to a fresh copy
  st().characters.zib.player = 'p3';
  st().players.p3 = { id: 'p3', name: 'Mara', charId: 'zib' };
  table.act(DM, { type: 'assignBattle', char: 'zib', player: 'p2' });
  st().players.p3.online = true; // Mara comes back mid-fight: her PC is hers again
  assert.equal(table.act({ role: 'player', id: 'p3' }, { type: 'claim', char: 'zib' }).ok, true);
  assert.equal(st().combat?.extra?.zib, undefined);
  assert.equal(holderOf(st(), st().characters.zib), 'p3');

  st().characters.zib.player = undefined;
  st().players.p3.charId = undefined;
  table.act(DM, { type: 'assignBattle', char: 'zib', player: 'p2' });
  assert.equal(table.act(DM, { type: 'kick', player: 'p2' }).ok, true);
  assert.equal(st().combat?.extra?.zib, undefined);
});

test('battle extras: the player gets the extra\'s reaction prompt and answers it', () => {
  const s = makeState();
  s.players.p1.online = true;
  s.characters.zib.sheet.attacks = [{ name: 'Club', bonus: 4, damage: '1d4+2 bludgeoning' }];
  s.library.kob.sheet.hp = { cur: 30, max: 30, temp: 0 };
  s.scenes.s1.tokens.tw.x = 8; // Wen far away, Zib next to the kobold
  const q: number[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)) });
  table.act(P1, { type: 'claim', char: 'wen' });
  const kob = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 3, y: 1 }).data as { token: string; char: string };
  table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', kob.token] });
  table.act(DM, { type: 'assignBattle', char: 'zib', player: 'p1' });
  turnTo(table, kob.char);
  table.act(DM, { type: 'move', token: kob.token, x: 7, y: 5 }); // leaves Zib's reach
  assert.equal(table.state.characters.zib.ask?.feature, 'opportunity'); // asked, not taken by the engine
  const hp = table.state.characters[kob.char].sheet.hp.cur;
  q.push(15, 2); // club: hits AC 12, 2 + 2
  assert.equal(table.act(P1, { type: 'react', char: 'zib', use: true }).ok, true);
  assert.equal(table.state.characters[kob.char].sheet.hp.cur, hp - 4);
});

test('battle extras: offline the AI plays it again (prompts, engine turns, heavy board lock, use_action guard)', () => {
  const table = fight();
  const st = () => table.state; // a refusal rolls the state back to a fresh copy
  table.act(DM, { type: 'assignBattle', char: 'zib', player: 'p2' });
  turnTo(table, 'zib');
  const zib = st().characters.zib;
  assert.equal(humanPlays(st(), zib), true); // reaction prompts go to Dana
  assert.equal(humanHolder(st(), zib)?.name, 'Dana'); // the AI must not act for Zib
  assert.equal(boardHolder(st(), 0), ''); // a player's turn: the board is free
  assert.match(String(table.act(DM, { type: 'monsterTurn' }).error), /played by a player/);

  st().players.p2.online = false;
  assert.equal(humanPlays(st(), zib), false);
  assert.equal(humanHolder(st(), zib), undefined);
  assert.match(boardHolder(st(), 0), /Zib's turn/);
  assert.equal(table.act(DM, { type: 'monsterTurn', next: false }).ok, true); // the engine plays Zib's turn
});

test('battle extras: the view carries them, the player sees with all their PCs, death saves stay visible', () => {
  const table = fight();
  const st = () => table.state; // a refusal rolls the state back to a fresh copy
  const sc = st().scenes.s1;
  sc.walls = Array.from({ length: sc.grid.rows }, (_, y) => `5,${y}`); // a wall down the middle
  sc.tokens.tz.x = 8;
  sc.tokens.tz.y = 6;
  st().settings.deathSavesPublic = false;
  st().characters.zib.deathSaves = { ok: 1, fail: 0 };
  const sees = (x: number, y: number) => !!visionOf(st(), P1)?.[y * sc.grid.cols + x];
  assert.equal(sees(8, 5), false); // Wen alone can't see past the wall
  assert.equal(viewFor(st(), P1).characters.zib.deathSaves, undefined);

  table.act(DM, { type: 'assignBattle', char: 'zib', player: 'p1' });
  assert.equal(sees(8, 5), true); // Zib's eyes too
  const v = viewFor(st(), P1);
  assert.deepEqual(v.combat?.extra, { zib: 'p1' });
  assert.deepEqual(v.characters.zib.deathSaves, { ok: 1, fail: 0 });
  assert.equal(viewFor(st(), P2).characters.zib.deathSaves, undefined);
});

test('assign_battle over real MCP: strict arguments, hand out and take back, look_at_table shows who plays what', async () => {
  const hub = createHub();
  const s = makeState();
  s.players.p1.online = true;
  const table = createTable(s, { rng: () => 4, onEvent: e => hub.push('event', { event: e }) });
  table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
  table.act(P1, { type: 'claim', char: 'wen' });
  const mcp = createMcp({ table, hub, auth: { checkMcp: t => t === 'tok' } });
  const server = http.createServer((req, res) => void mcp(req, res));
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r: any = await client.callTool({ name, arguments: args });
    return r.content.map((c: any) => c.text).join('\n') as string;
  };
  try {
    assert.match(await call('assign_battle', { char: 'Zib', player: 'Chris' }), /Refused: Only during a fight/);
    assert.match(await call('assign_battle', { char: 'Zib', player: 'Chris', turns: 2 }), /Unknown argument turns for assign_battle\. Valid arguments: char \(required\), player/);
    await call('start_combat');
    assert.match(await call('assign_battle', { char: 'Zib', player: 'Nobody' }), /No player "Nobody"/);
    assert.match(await call('assign_battle', { char: 'Zib', player: 'chris' }), /Chris also plays Zib in this fight/);
    assert.equal(table.state.combat?.extra?.zib, 'p1');
    assert.match(await call('look_at_table'), /Zib \(zib, [^)]*\) - player Chris \(this fight\)/);
    assert.match(await call('use_action', { char: 'Zib', action: 'Dodge' }), /Zib is played by Chris: never act for them/);
    table.state.players.p1.online = false;
    assert.match(await call('look_at_table'), /Chris \(this fight, offline -> you play it\)/);
    table.state.players.p1.online = true;
    assert.match(await call('assign_battle', { char: 'Zib' }), /Zib goes back from Chris to the AI DM/);
    assert.match(await call('look_at_table'), /Zib \(zib, [^)]*\) - unclaimed -> you play it/);
  } finally {
    await client.close();
    server.closeAllConnections();
    await new Promise(res => server.close(res));
  }
});
