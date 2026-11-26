// The AI DM's object tools over MCP: list_objects (the catalog, filtered) and place_object (a catalog object on the
// map with its picture and rules). server/mcp.ts, shared/objects.ts.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import type { CatalogObject } from '../shared/objects.ts';
import { makeState } from './fixture.ts';

const CATALOG: CatalogObject[] = [
  { id: 'crate', name: 'crate', kind: 'crate', set: 'town', file: 'crate.png', px: 64, block: 'low', movable: true, hp: 10, ac: 15 },
  { id: 'well', name: 'well', kind: 'well', set: 'town', file: 'well.png', px: 64, block: 'full' },
];
const hub = createHub();
const state = makeState();
state.settings.aiRole = 'full'; // the AI runs the table
const table = createTable(state);
const mcp = createMcp({ table, hub, auth: { checkMcp: t => t === 'tok' }, objectCatalog: () => CATALOG });
const server = http.createServer((req, res) => void mcp(req, res).catch(() => !res.headersSent && res.writeHead(500).end()));
let client: Client;
const call = async (name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })) as { content: { text: string }[] }).content.map(c => c.text).join('\n');

before(async () => {
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  client = new Client({ name: 'test', version: '1' });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
});
after(async () => {
  await client.close();
  server.close();
});

test('list_objects shows the catalog with what each object does; a query filters it', async () => {
  const all = await call('list_objects');
  assert.match(all, /crate \(crate, town\): blocks movement, half cover, movable, 10 hp, AC 15/);
  assert.match(all, /well \(well, town\): blocks movement and sight, unbreakable/);
  assert.doesNotMatch(await call('list_objects', { query: 'well' }), /crate/);
});

test('place_object puts a catalog object on the map with its picture and rules', async () => {
  const r = await call('place_object', { object: 'crate', x: 5, y: 2 });
  assert.doesNotMatch(r, /Refused/);
  const tok = Object.values(table.state.scenes.s1.tokens).find(t => t.prop?.obj === 'crate')!;
  assert.deepEqual([tok.x, tok.y, tok.name, tok.prop!.url, tok.prop!.block, tok.prop!.hp], [5, 2, 'crate', '/assets/objects/crate.png', 'low', { cur: 10, max: 10 }]);
  assert.match(await call('place_object', { object: 'throne', x: 1, y: 1 }), /throne/i);
});
