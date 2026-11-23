// Fights in the dark (server/sight.ts): fog that follows the party's sight, attackers giving their square
// away, and the AI DM's warning when enemies see the party but the party sees none of them.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { GameState } from '../shared/types.ts';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { unseenFoes } from '../server/sight.ts';
import { createTable } from '../server/table.ts';
import { eventFor, viewFor } from '../server/view.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
const WALL = ['5,0', '5,1', '5,2', '5,3', '5,4', '5,5', '5,6', '5,7'];

/** A dark 10x8 cellar, Wen (played by p1) carrying a torch at (1,1), Zib next to her. */
function cellar(mut?: (s: GameState) => void) {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.characters.wen.sheet.inventory.push('Torch');
  s.scenes.s1.light = 'dark';
  s.library.kob.senses = 'darkvision 60 ft.';
  s.library.kob.sheet.hp = { cur: 30, max: 30, temp: 0 };
  s.library.kob.sheet.attacks.push({ name: 'Sling', bonus: 4, damage: '1d4+2 bludgeoning', range: '80/320 ft' });
  mut?.(s);
  const q: number[] = [];
  const table = createTable(s, { rng: n => (q.length ? q.shift()! : Math.ceil(n / 2)) });
  return { table, q };
}
const open = (s: GameState) => new Set(s.scenes.s1.fog?.revealed);

test('fog follows sight: seen squares lift, explored ones stay open, walls keep the rest; manual and bright maps are the DM\'s', () => {
  const { table } = cellar();
  table.act(DM, { type: 'walls', set: WALL });
  table.act(DM, { type: 'fog', all: 'hide' });
  let o = open(table.state);
  assert.ok(o.has('1,1') && o.has('4,6') && o.has('5,3')); // lit and in sight (a wall's face too)
  assert.ok(!o.has('7,3')); // behind the wall
  table.act(DM, { type: 'walls', remove: ['5,1'] }); // a door opens
  o = open(table.state);
  assert.ok(o.has('7,1'));
  table.act(DM, { type: 'walls', add: ['5,1'] }); // and shuts again: what was seen stays explored
  assert.ok(open(table.state).has('7,1'));
  // the DM's hide brush on squares the party sees is undone at once in auto mode, kept in manual mode
  table.act(DM, { type: 'fog', hide: ['2,2'] });
  assert.ok(open(table.state).has('2,2'));
  table.act(DM, { type: 'fog', auto: false, all: 'hide' });
  assert.equal(table.state.scenes.s1.fogManual, true);
  assert.equal(table.state.scenes.s1.fog!.revealed.length, 0);
  table.act(DM, { type: 'move', token: 'tw', x: 2, y: 2 });
  assert.equal(table.state.scenes.s1.fog!.revealed.length, 0);
  table.act(DM, { type: 'fog', auto: true });
  assert.ok(open(table.state).has('2,2'));
  // bright and no walls: the PCs would see everything, so the fog stays as the DM paints it
  const b = cellar(s => (s.scenes.s1.light = 'bright')).table;
  b.act(DM, { type: 'fog', all: 'hide' });
  assert.equal(b.state.scenes.s1.fog!.revealed.length, 0);
});

test('players see the creatures their PCs see; fog the DM keeps stays black (no grey darkvision under it)', () => {
  const { table } = cellar(s => (s.characters.wen.sheet.race = 'Elf'));
  table.act(DM, { type: 'fog', all: 'hide' });
  const kob = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 3, y: 1 }).data as { token: string };
  assert.ok(viewFor(table.state, P1).scenes.s1.tokens[kob.token]); // auto fog: in sight = on the map, clickable
  table.act(DM, { type: 'fog', auto: false, all: 'hide' });
  const v = viewFor(table.state, P1).scenes.s1;
  assert.equal(v.tokens[kob.token], undefined);
  assert.ok(!/[1-9]/.test(v.vis!)); // every square fogged: nothing drawn as seen
  table.act(DM, { type: 'fog', reveal: ['8,6'] });
  assert.equal(viewFor(table.state, P1).scenes.s1.vis![6 * 10 + 8], '1'); // revealed + darkvision: grey
});

test('an attacker in the dark keeps its advantage but gives its square away until it moves or hides', () => {
  const { table, q } = cellar();
  const kob = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 9, y: 7 }).data as { token: string; char: string };
  q.push(1, 20, 5); // initiative: Wen 1, Zib 20, kobold 5
  table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', kob.token] });
  assert.equal(viewFor(table.state, P1).scenes.s1.tokens[kob.token], undefined); // out in the dark
  q.push(3, 15, 2);
  const r = table.act(DM, { type: 'use', char: kob.char, action: 'w:1', targets: ['tw'] });
  assert.ok(r.ok, String(r.error));
  const line = table.state.log.filter(e => e.key === 'log.attack').at(-1)!;
  assert.equal(line.params?._adv, 'frag.adv'); // still unseen: advantage, as the rules say
  assert.match(String(line.params?._why), /why\.unseen/);
  assert.equal(line.who, 'Kobold'); // the log says who shot
  assert.equal(table.state.scenes.s1.tokens[kob.token].seenAt, '9,7');
  const v = viewFor(table.state, P1);
  assert.ok(v.scenes.s1.tokens[kob.token]); // now on the players' map: they can click it and shoot back
  assert.ok(v.combat!.order.some(o => o.tokenId === kob.token));
  assert.ok(eventFor(table.state, { type: 'anim', token: kob.token, anim: 'attack', target: 'tw' }, P1));
  table.act(DM, { type: 'move', token: kob.token, x: 9, y: 6 });
  assert.equal(viewFor(table.state, P1).scenes.s1.tokens[kob.token], undefined); // moved: lost in the dark again
  table.act(DM, { type: 'use', char: kob.char, action: 'w:1', targets: ['tw'] });
  assert.ok(viewFor(table.state, P1).scenes.s1.tokens[kob.token]);
  table.act(DM, { type: 'endCombat' });
  assert.equal(table.state.scenes.s1.tokens[kob.token].seenAt, undefined);
});

test('unseenFoes: enemies that see the party while no PC sees them', () => {
  const { table } = cellar();
  const kob = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 9, y: 7 }).data as { token: string; char: string };
  assert.deepEqual(unseenFoes(table.state), ['Kobold']);
  table.act(DM, { type: 'move', token: kob.token, x: 3, y: 2 }); // into the torchlight
  assert.deepEqual(unseenFoes(table.state), []);
  table.act(DM, { type: 'light', level: 'bright' });
  table.act(DM, { type: 'move', token: kob.token, x: 9, y: 7 });
  assert.deepEqual(unseenFoes(table.state), []); // bright, no walls: everyone sees everyone
});

test('MCP: the AI DM is warned at the fight\'s start, in look_at_table and when the DM starts a fight', async () => {
  const hub = createHub();
  const { table } = cellar(s => (s.settings.aiRole = 'full'));
  const t2 = createTable(table.state, { onEvent: e => hub.push('event', { event: e }) });
  const kob = t2.act(DM, { type: 'placeToken', libraryId: 'kob', x: 9, y: 7 }).data as { token: string };
  const mcp = createMcp({ table: t2, hub, auth: { checkMcp: t => t === 'tok' } });
  const server = http.createServer((req, res) => void mcp(req, res));
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })) as any).content.map((c: any) => c.text).join('\n') as string;
  try {
    assert.match(await call('look_at_table'), /Sight warning: Kobold sees the party but no PC sees it/);
    assert.match(await call('start_combat', { tokens: ['Wen', 'Zib', kob.token] }), /Sight warning: Kobold/);
    await call('end_combat');
    // the human DM starts the next fight: wait_for_events carries the warning
    const since = /since[^:]*: (\d+:\d+)/.exec(await call('look_at_table'))![1];
    t2.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', kob.token] });
    hub.push('action', { who: 'DM', role: 'dm', action: { type: 'startCombat' } });
    assert.match(await call('wait_for_events', { since, timeout_s: 1 }), /Sight warning: Kobold/);
    assert.match(await call('set_fog', { all: 'hide', auto: false }), /fogged/);
    assert.equal(t2.state.scenes.s1.fogManual, true);
  } finally {
    await client.close();
    server.closeAllConnections();
    await new Promise(res => server.close(res));
  }
});
