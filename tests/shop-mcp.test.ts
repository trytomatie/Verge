// The AI's shop/loot/equip tools over the real MCP client.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const hub = createHub();
const table = createTable(makeState());
const mcp = createMcp({ table, hub, auth: { checkMcp: t => t === 'tok' } });
const server = http.createServer((req, res) => void mcp(req, res));
let client: Client;
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r: any = await client.callTool({ name, arguments: args });
  return r.content.map((c: any) => c.text).join('\n') as string;
};

before(async () => {
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
});
after(async () => {
  await client.close();
  server.closeAllConnections();
  await new Promise(res => server.close(res));
});

test('shop: create, open for one PC, edit by name, close', async () => {
  const out = await call('shop', { name: 'The Rusty Nail', keeper: 'Grim', stock: ['Potion of healing x2', 'Torch'], open: true, for_chars: ['Wen'] });
  assert.match(out, /The Rusty Nail .*OPEN to Wen.*Potion of healing x2, Torch/);
  assert.match(await call('shop', { name: 'the rusty nail', mult: 2 }), /prices x2/);
  assert.match(await call('shop', { name: 'The Rusty Nail', open: false }), /closed/);
  assert.equal(Object.keys(table.state.shops || {}).length, 1);
  assert.match(await call('list_items', { query: 'potion' }), /Potion of healing: potion, 50 gp, 0.5 lb, heals 2d4\+2/);
});

test('loot and gold: pile, give, take, split; equip', async () => {
  assert.match(await call('loot_pile', { x: 4, y: 4, name: 'Bandit corpse', items: ['Shortsword', 'Gem'], gold: 3 }), /token/);
  assert.match(await call('loot_pile'), /Bandit corpse .* at \(4,4\): Shortsword, Gem; 3 gp/);
  assert.match(await call('give_item', { to: 'Wen', item: 'Chain mail' }), /Wen gets 1x Chain mail/);
  assert.match(await call('give_item', { to: 'Bandit corpse', item: 'Gem', take: true }), /loses 1x Gem/);
  assert.match(await call('give_gold', { amount: 4, split: true }), /4 gp split among 2: 2 gp each/);
  assert.match(await call('give_gold', { to: 'Zib', amount: -1 }), /Zib loses 1 gp/);
  assert.match(await call('equip', { char: 'Wen', item: 'chain mail' }), /Wen equips Chain mail/);
  assert.match(await call('equip', { char: 'Wen' }), /body: Chain mail/);
});

test('magic items: grant_item (loose name, equip, attune, charges), attune, list_items by rarity, ungrant_item; unknown args refused', async () => {
  table.state.characters.zib.sheet.spells = ['Fire Bolt'];
  const out = await call('grant_item', { char: 'Zib', item: 'wand of fireball', attune: true, charges: 4 });
  assert.match(out, /Zib gets 1 x Wand of fireballs; Wand of fireballs: wand, rare, attunement \(caster\).*; attuned \(1\/3\); 4\/7 charges/);
  assert.match(await call('grant_item', { char: 'Wen', item: 'Cloak of protection', equip: true }), /worn: cloak/);
  assert.match(await call('attune', { char: 'Wen', item: 'cloak of protection' }), /Wen is attuned to: Cloak of protection/);
  assert.match(await call('equip', { char: 'Wen' }), /attuned \(1\/3\): Cloak of protection; magic items working: Cloak of protection/);
  assert.match(await call('grant_item', { char: 'Wen', item: "Grandpa's pipe" }), /custom item/);
  assert.match(await call('grant_item', { char: 'Wen', item: 'Holy avenger', attune: true }), /not attuned \(.*attune/);
  assert.match(await call('grant_item', { char: 'Wen', item: 'x', bonus: 1 }), /Unknown argument bonus for grant_item\. Valid arguments: char \(required\), item \(required\), qty, equip, attune, charges/);
  const leg = await call('list_items', { magic: true, rarity: 'legendary' });
  assert.match(leg, /Vorpal sword: weapon, legendary, attunement/);
  assert.doesNotMatch(leg, /rare,/);
  assert.match(await call('list_items', { query: 'flammenzunge', details: true }), /Flame tongue: .* - .*fire/);
  assert.match(await call('ungrant_item', { char: 'Zib', item: 'Wand of fireballs' }), /Zib has: nothing/);
  assert.equal(table.state.characters.zib.sheet.attuned, undefined);
  assert.match(await call('shop', { name: 'Curio Cabinet', add_magic: { rarity: 'rare', n: 2 } }), /Curio Cabinet .*: .*x1, .*x1/);
});
