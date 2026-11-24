// Tools that keep the AI DM consistent (server/dmtools.ts and their MCP tools): NPC voices.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { talksLike } from '../server/dmtools.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

const hub = createHub();
const table = createTable(makeState(), { onEvent: e => hub.push('event', { event: e }) });
const mcp = createMcp({ table, hub, auth: { checkMcp: t => t === 'tok' } });
const server = http.createServer((req, res) => {
  mcp(req, res).catch(err => {
    console.error(err);
    if (!res.headersSent) res.writeHead(500).end();
  });
});
let client: Client;
async function call(name: string, args: Record<string, unknown> = {}) {
  const r: any = await client.callTool({ name, arguments: args });
  return r.content.map((c: any) => c.text).join('\n') as string;
}

before(async () => {
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
  table.act(P1, { type: 'claim', char: 'wen' });
});
after(async () => {
  await client.close();
  server.closeAllConnections();
  await new Promise(res => server.close(res));
});

test('NPC voices: create_npc and update_npc set it; say, talk and look_at_table show it; players never get it', async () => {
  assert.match(await call('create_npc', { name: 'Old Mags', side: 'neutral', voice: 'gruff, short sentences' }), /Created Old Mags/);
  const mags = Object.values(table.state.library).find(t => t.sheet.name === 'Old Mags')!;
  assert.equal(mags.voice, 'gruff, short sentences');
  // the kobold has none yet: update_npc gives it one (by name)
  assert.match(await call('update_npc', { npc: 'kobold', voice: 'hisses, calls everyone "softskin"' }), /talks: hisses/);
  assert.match(await call('update_npc', { npc: 'kobold' }), /Give voice/);
  table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 5, y: 5 });
  table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 6, y: 5 });
  table.act(DM, { type: 'placeToken', libraryId: mags.id, x: 4, y: 4 });
  const s = table.state;
  const kob2 = Object.values(s.characters).find(c => c.sheet.name === 'Kobold 2')!;
  assert.equal(talksLike(s, { charId: kob2.id })?.voice, 'hisses, calls everyone "softskin"');
  assert.equal(talksLike(s, { name: 'Kobold 7' })?.name, 'Kobold'); // a numbered copy's name finds the template
  assert.equal(talksLike(s, { name: 'Wen' }), undefined);
  // a placed copy also works for update_npc
  assert.match(await call('update_npc', { npc: 'Kobold 2', voice: 'hisses' }), /Updated Kobold/);

  assert.match(await call('say', { token: 'Kobold 2', text: 'Shiny!' }), /How Kobold talks: hisses/);
  assert.match(await call('say', { as: 'Old Mags', text: 'Pay up.' }), /How Old Mags talks: gruff/);
  assert.doesNotMatch(await call('say', { as: 'Narrator', text: 'Hm.' }), /talks:/);
  assert.match(await call('talk', { npc: 'Old Mags', token: 'Old Mags', line: 'What do you want?', options: [{ text: 'Beer.' }] }), /How Old Mags talks: gruff/);

  const look = await call('look_at_table');
  assert.match(look, /Talk: Old Mags said .*; talks: gruff, short sentences/);
  assert.equal(look.match(/talks: hisses/g)?.length, 1, 'two kobold copies, one voice line');
  assert.match(look, /- Old Mags .* talks: gruff/);

  const pv = viewFor(table.state, { role: 'player', id: 'p1' });
  assert.deepEqual(pv.library, {});
  assert.ok(!JSON.stringify(pv).includes('softskin') && !JSON.stringify(pv).includes('gruff'));
});
