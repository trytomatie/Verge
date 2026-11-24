// The AI's area and prepared-fight tools over real MCP: set_area / remove_area, move_token into an area,
// prepare_encounter (with the difficulty), edit / list / start / remove, and look_at_table's words block.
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

const s = makeState();
s.settings.aiRole = 'full';
s.library.kob.cr = '1/4';
const table = createTable(s, { rng: n => Math.ceil(n / 2) });
const mcp = createMcp({ table, hub: createHub(), auth: { checkMcp: t => t === 'tok' } });
const server = http.createServer((req, res) => void mcp(req, res));
let client: Client;
const text = async (name: string, args: Record<string, unknown> = {}) => {
  const r: any = await client.callTool({ name, arguments: args });
  return (r.content as { text?: string }[]).map(c => c.text || '').join('\n');
};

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

test('set_area / remove_area: rectangles, add, rename; look_at_table lists them and who stands where', async () => {
  assert.match(await text('set_area', { name: 'the bar', cells: [{ x: 0, y: 0, w: 3, h: 2 }] }), /the bar \(0,0-2,1, 6 squares\)/);
  assert.match(await text('set_area', { name: 'ridge', cells: ['6,0-9,0'] }), /ridge \(6,0-9,0, 4 squares\)/);
  assert.match(await text('set_area', { name: 'ridge', add: ['6,1'], rename: 'the ridge' }), /the ridge \(6,0-9,1, 5 squares\)/);
  assert.match(await text('set_area', { name: 'x', cells: ['99,99'] }), /Refused/);
  const look = await text('look_at_table');
  assert.match(look, /Areas \(DM-only; set_area \/ remove_area\): the bar .*; the ridge/);
  assert.match(look, /- Wen \(in the bar\): next to Zib/);
});

test('move_token into an area: a free spot in it', async () => {
  assert.doesNotMatch(await text('move_token', { token: 'Zib', area: 'ridge' }), /Refused/);
  const z = table.state.scenes.s1.tokens.tz;
  assert.ok(z.x >= 6 && z.y <= 1, `${z.x},${z.y} is on the ridge`);
  assert.match(await text('move_token', { token: 'Zib', area: 'attic' }), /No area "attic" \(have: the bar, the ridge\)/);
  assert.match(await text('move_token', { token: 'Zib' }), /Give x and y, or area/);
});

test('prepare_encounter rates it; edit, list, start (one step), remove', async () => {
  const prep = await text('prepare_encounter', { name: 'Ridge ambush', creatures: [{ creature: 'Kobold', count: 3, area: 'the ridge' }], trigger_area: 'the bar', hidden: true, tactics: 'shoot from the ridge', narration: 'Arrows hiss down.' });
  assert.match(prep, /Prepared: \[e\w+\] Ridge ambush: Kobold x3 in the ridge; hidden; starts when a PC enters the bar; (EASY|MEDIUM|HARD|DEADLY|TRIVIAL) \(150 XP/);
  assert.match(prep, /tactics: shoot from the ridge; opening line: "Arrows hiss down."/);
  assert.match(await text('edit_encounter', { id: 'ridge', hidden: false, by_hand: true }), /Changed: .*; seen; starts by hand/);
  assert.match(await text('list_encounters'), /- \[e\w+\] Ridge ambush/);
  assert.match(await text('look_at_table'), /Prepared fights \(DM-only; start_encounter, edit_encounter, list_encounters\):\n  \[e\w+\] Ridge ambush/);
  assert.match(await text('remove_area', { name: 'the ridge' }), /Refused: the ridge is used by the prepared fight Ridge ambush/);
  const start = await text('start_encounter', { id: 'Ridge ambush' });
  assert.match(start, /Initiative|initiative/);
  assert.match(start, /Arrows hiss down/);
  assert.ok(table.state.combat);
  assert.equal(table.state.combat!.tactics, 'shoot from the ridge');
  const look = await text('look_at_table');
  assert.match(look, /STARTED already/);
  assert.match(look, /Where \(engine view; next to/);
  assert.match(await text('remove_encounter', { id: 'Ridge' }), /Removed Ridge ambush/);
});
