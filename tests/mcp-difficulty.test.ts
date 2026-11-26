// The AI DM and fight difficulty over real MCP: look_at_table names the setting and its band, encounter says
// the target and what to add, start_combat's result rates the fight, scale_fight brings the enemies on the map
// or a prepared fight up to the target, and an NPC's turn comes with a tactics hint.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { connectPrompt, heavyPrompt } from '../shared/connect.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;
const s = makeState();
s.settings.aiRole = 'full';
s.scenes.s1.grid.cols = 20;
s.scenes.s1.grid.rows = 12;
s.characters.wen.sheet.level = 4;
s.characters.zib.sheet.level = 3;
for (const [i, n] of ['Ana', 'Bo', 'Cy', 'Dee', 'Eli'].entries()) {
  const id = n.toLowerCase();
  s.characters[id] = { id, kind: 'pc', side: 'party', conditions: [], sheet: sheet(n, { level: 4, hp: { cur: 30, max: 30, temp: 0 } }) };
  s.scenes.s1.tokens[`t${id}`] = { id: `t${id}`, charId: id, x: 1 + i, y: 3, size: 1 };
}
s.library.kob.cr = '1/8';
s.library.kob.type = 'humanoid (kobold)';
s.library.boss = { id: 'boss', side: 'enemy', cr: '2', type: 'humanoid (kobold)', sheet: sheet('Kobold foreman', { hp: { cur: 30, max: 30, temp: 0 }, attacks: [{ name: 'Mace', bonus: 4, damage: '1d6+2 bludgeoning' }] }) };
s.library.ogre = { id: 'ogre', side: 'enemy', cr: '2', type: 'giant', sheet: sheet('Ogre') };
const hub = createHub();
const table = createTable(s, { rng: n => Math.ceil(n / 2), onEvent: e => hub.push('event', { event: e }) });
for (const [x, y] of [[14, 5], [15, 5], [14, 6]]) table.act(DM, { type: 'placeToken', libraryId: 'kob', x, y });
const mcp = createMcp({ table, hub, auth: { checkMcp: t => t === 'tok' } });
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

test('look_at_table names the setting and its band; encounter says the target and what to add', async () => {
  const look = await text('look_at_table');
  assert.match(look.split('\n')[0], /difficulty: Normal \(aim fights at medium to hard: 1650-3399 adjusted XP for this party of 7; check with encounter, raise with scale_fight\)/);
  const enc = await text('encounter');
  assert.match(enc, /Table difficulty: Normal = aim for medium to hard, 1650-3399 adjusted XP\./);
  assert.match(enc, /XP 75 x1\.5 = 113 adjusted -> TRIVIAL/);
  assert.match(enc, /Below the target: add \d+ Kobold foreman \(CR 2\)/);
  assert.match(await text('encounter', { creatures: ['Kobold foreman x3', 'Kobold x3'] }), /On target\./);
  const { tools } = await client.listTools();
  const desc = (n: string) => tools.find(x => x.name === n)!.description!;
  assert.match(desc('start_combat'), /scale_fight/);
  assert.match(desc('scale_fight'), /difficulty setting/);
});

test('start_combat rates the fight; scale_fight brings it on target; look_at_table rates the running fight', async () => {
  const start = await text('start_combat');
  assert.match(start, /This fight looks trivial for the party \(easier than your Normal setting; add \d+ Kobold foreman \(CR 2\).*\) \[113 adjusted XP; Normal wants 1650 to 3399\].*\[secret\]/);
  assert.match(await text('look_at_table'), /Difficulty: TRIVIAL for this party of 7 .*below the target\. To fix: add .*Kobold foreman.* scale_fight adds fitting creatures/);
  const scaled = await text('scale_fight');
  assert.match(scaled, /Cellar scaled: .*Kobold foreman.* added \(113 to \d+ adjusted XP, now (Medium|Hard)\)/);
  assert.match(await text('look_at_table'), /Difficulty: (MEDIUM|HARD) .*: on target\./);
  assert.match(await text('scale_fight'), /^Refused: The fight already reaches Normal/);
});

test('the connect prompts tell the DM roles to check difficulty and scale fights below the target', () => {
  assert.match(connectPrompt({ url: 'u', token: 't', role: 'full' }), /encounter before you place them.*below the target.*scale_fight/);
  assert.match(heavyPrompt({ url: 'u', role: 'live' }), /below the target", scale_fight/);
  assert.match(heavyPrompt({ url: 'u', role: 'worker' }), /scale_fight fight=<id>/);
});

test("an NPC's turn comes with a tactics hint", async () => {
  let seen = '';
  for (let i = 0; i < 12 && !seen; i++) {
    const r = await text('next_turn');
    seen = r.split('\n').find(l => /^Turn: Kobold/.test(l)) || '';
  }
  assert.match(seen, /^Turn: Kobold[^(]*\(hint: go for \w+.*\)$/);
});

test('scale_fight on a prepared fight grows it; list_encounters says below / on target', async () => {
  await text('end_combat');
  await text('set_area', { name: 'the den', cells: [{ x: 15, y: 0, w: 4, h: 2 }] });
  await text('prepare_encounter', { name: 'Den', creatures: [{ creature: 'Kobold', count: 2, area: 'the den' }] });
  assert.match(await text('list_encounters'), /Den: .*TRIVIAL .*Normal wants medium to hard 1650-3399: BELOW the target/);
  const r = await text('scale_fight', { fight: 'Den' });
  assert.match(r, /Den scaled: .* added/);
  assert.match(r, /Now: .*Den: .*on target/);
});
