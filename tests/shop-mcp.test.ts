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
