// The AI's argument checks and party tools over real MCP: unknown argument names are refused with the valid
// ones listed; create_pc, grant_level and encounter (server/party-mcp.ts, shared/builds.ts, shared/encounter.ts).
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { assess, multiplier, partyBudget } from '../shared/encounter.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const hub = createHub();
const table = createTable(makeState(), { rng: () => 4, onEvent: e => hub.push('event', { event: e }) });
table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
const mcp = createMcp({ table, hub, auth: { checkMcp: t => t === 'tok' } });
const server = http.createServer((req, res) => void mcp(req, res));
let client: Client;

async function call(name: string, args: Record<string, unknown> = {}) {
  const r: any = await client.callTool({ name, arguments: args });
  return r.content.map((c: any) => c.text).join('\n') as string;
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

test('unknown argument names are refused, naming the valid ones; nothing happens', async () => {
  const before = table.state.characters.wen.sheet.gold;
  const out = await call('give_gold', { to: 'Wen', gold: 60 });
  assert.match(out, /Unknown argument gold for give_gold\. Valid arguments: .*\bamount\b/);
  assert.equal(table.state.characters.wen.sheet.gold, before);
  assert.match(await call('look_at_table', { verbose: true }), /Unknown argument verbose for look_at_table\. It takes no arguments/);
  assert.match(await call('move_token', { token: 'Wen', x: 1, y: 1, z: 3, speed: 2 }), /Unknown arguments z, speed for move_token\. Valid arguments: token \(required\), x, y, area/);
  const { tools } = await client.listTools();
  assert.equal((tools.find(t => t.name === 'move_token')!.inputSchema as any).additionalProperties, false);
});

test('encounter: 5e budget for the party, a planned group rated, placed enemies by default', async () => {
  // the DMG tables: 4 level-1 PCs vs 3 goblins (CR 1/4) = 150 XP x2 = 300 adjusted: hard (deadly starts at 400)
  assert.deepEqual(partyBudget([1, 1, 1, 1]), { easy: 100, medium: 200, hard: 300, deadly: 400 });
  assert.equal(multiplier(1, 2), 1.5); // small party: one step up
  assert.equal(multiplier(8, 6), 2); // big party: one step down
  const r = assess([1, 1, 1, 1], [{ name: 'Goblin', cr: '1/4' }, { name: 'Goblin', cr: '1/4' }, { name: 'Goblin', cr: '1/4' }]);
  assert.deepEqual([r.xp, r.mult, r.adjusted, r.rating], [150, 2, 300, 'hard']);
  assert.match(assess([1], [{ name: 'Ogre', cr: '2' }]).warnings.join(), /above the party's level/);

  table.state.library.kob.cr = '1/8';
  const out = await call('encounter', { creatures: ['Kobold x4', 'CR 1/2'] });
  assert.match(out, /Party: 2 PCs, levels 1, 1\. Budget \(adjusted XP\): easy 50, medium 100, hard 150, deadly 200/);
  assert.match(out, /Creatures: Kobold x4, CR 1\/2/);
  assert.match(out, /XP 200 x2.5 = 500 adjusted -> DEADLY/); // 5 monsters, small party: x2 -> x2.5
  assert.match(await call('encounter', { creatures: ['Dragon'] }), /No library creature "Dragon"/);
  assert.match(await call('encounter'), /No living enemies on the active scene/);
  table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 5, y: 5 });
  assert.match(await call('encounter'), /Creatures: Kobold\.\nXP 25 x1.5 = 38 adjusted -> TRIVIAL/);
});

test('create_pc: a starter build for the class, at a level; grant_level levels it with sensible picks', async () => {
  assert.match(await call('create_pc', { cls: 'wizard', preview: true }), /Elowen: elf\/high-elf wizard, sage; High Elf Evocation wizard/);
  assert.equal(Object.values(table.state.characters).filter(c => c.sheet.name === 'Elowen').length, 0);
  const out = await call('create_pc', { cls: 'fighter', name: 'Bram', level: 3 });
  assert.match(out, /Bram is now Fighter 3 \(Champion\)/);
  const bram = Object.values(table.state.characters).find(c => c.sheet.name === 'Bram')!;
  assert.equal(bram.sheet.choices?.['fighting-style'], 'defense');
  assert.equal(bram.player, undefined);

  // the AI plays it: levels right away; ASI at 4 goes to STR
  const str = bram.sheet.abilities.str;
  assert.match(await call('grant_level', { char: 'Bram' }), /Bram is now Fighter 4 \(Champion\).*ASI STR\+2/);
  assert.equal(table.state.characters[bram.id].sheet.abilities.str, str + 2);
  // explicit picks win
  assert.match(await call('create_pc', { cls: 'wizard', name: 'Ilse' }), /Ilse/);
  assert.match(await call('grant_level', { char: 'Ilse', subclass: 'Divination' }), /Ilse is now Wizard 2 \(School of Divination\)/);
  assert.match(await call('grant_level', { char: 'Ilse', subclass: 'Pyromancy' }), /No subclass "Pyromancy"/);

  // a human plays it: the levels are granted (once the DM allows the AI's grant: server/aigrants.ts), the player picks
  table.act(DM, { type: 'assign', player: 'p1', char: bram.id });
  assert.match(await call('grant_level', { char: 'Bram', n: 2 }), /Sent to the human DM for approval: 2 levels for Bram[\s\S]*Chris picks on their level-up screen/);
  assert.equal(table.state.characters[bram.id].levelUps ?? 0, 0, 'nothing yet');
  const held = table.state.queue.find(q => q.kind === 'aiGrant')!;
  assert.ok(table.act(DM, { type: 'aiGrantDecide', id: held.id, ok: true }).ok);
  assert.equal(table.state.characters[bram.id].levelUps, 2);
  assert.equal(table.state.characters[bram.id].sheet.level, 4);
  // its player is connected: the AI makes no level-up choices for them, setting or not
  table.state.players.p1.online = true;
  table.act(DM, { type: 'settings', patch: { aiGrants: true } });
  assert.match(await call('grant_level', { char: 'Bram', auto: true }), /^Refused: Bram's player Chris is connected: they make their own level-up choices/);
  table.state.players.p1.online = false;
  assert.match(await call('grant_level', { char: 'Bram', auto: true }), /Fighter 5/);
  table.act(DM, { type: 'settings', patch: { aiGrants: false } });
  assert.match(await call('grant_level', { char: 'Kobold' }), /not a PC/);
});
