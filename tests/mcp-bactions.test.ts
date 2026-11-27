// The core actions over real MCP (server/mcp.ts, server/map-mcp.ts): start_combat's surprised list, Grapple through
// use_action, ready_action (ready and fire), set_exhaustion, set_walls rough.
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
const q: number[] = [];
const s0 = makeState();
s0.library.kob.sheet.hp = { cur: 20, max: 20, temp: 0 };
s0.characters.wen.sheet.abilities.str = 16;
const table = createTable(s0, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => hub.push('event', { event: e }) });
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

test('MCP: start_combat surprised, Grapple with use_action, ready_action, set_exhaustion, set_walls rough', async () => {
  const k = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 3, y: 1 }).data as { token: string; char: string };
  q.push(20, 1, 5);
  await call('start_combat', { tokens: ['Wen', 'Zib', 'Kobold'], surprised: ['Kobold'] });
  assert.ok(table.state.characters[k.char].conditions.includes('surprised'));
  q.push(18, 2); // Wen 18 + 3 vs the kobold's 2 + 2
  const g = await call('use_action', { char: 'Wen', action: 'Grapple', targets: ['Kobold'] });
  assert.match(g, /success/);
  assert.ok(table.state.characters[k.char].conditions.includes('grappled'));
  await call('next_turn'); // the kobold (surprised), then Zib: Zib readies an attack for a free-text trigger
  await call('next_turn');
  const r = await call('ready_action', { char: 'Zib', action: 'Unarmed strike', trigger: 'other', text: 'the kobold reaches for the lever' });
  assert.match(r, /readied/);
  assert.equal(table.state.characters.zib.ready?.trigger, 'other');
  assert.match(await call('ready_action', { char: 'Zib' }), /Give action and trigger/);
  const f = await call('ready_action', { char: 'Zib', fire: true, target: 'Kobold' });
  assert.doesNotMatch(f, /Refused/);
  assert.equal(table.state.characters.zib.ready, undefined);
  await call('set_exhaustion', { char: 'Wen', level: 2 });
  assert.ok(table.state.characters.wen.conditions.includes('exhaustion:2'));
  await call('set_exhaustion', { token: 'Wen', delta: -1 });
  assert.ok(table.state.characters.wen.conditions.includes('exhaustion:1'));
  await call('set_walls', { add: ['5,5', '6,5'], rough: true });
  assert.deepEqual(table.state.scenes.s1.rough, ['5,5', '6,5']);
  assert.ok(table.state.scenes.s1.difficult?.includes('5,5'));
});
