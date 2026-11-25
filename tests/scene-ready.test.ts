// Scene changes the online players confirm (server/sceneready.ts): the switch waits in state.sceneChange until
// every online player is ready; Go now / Cancel for the DM; the AI's scene tool says who it waits for.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { settleSceneChange } from '../server/sceneready.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
const P2 = { role: 'player', id: 'p2' } as const;

/** Two players seated with Wen and Zib; `online` says who is connected. */
function table2(online: Record<string, boolean> = { p1: true, p2: true }) {
  const s = makeState();
  s.players = {
    p1: { id: 'p1', name: 'Chris', charId: 'wen', online: online.p1 },
    p2: { id: 'p2', name: 'Anna', charId: 'zib', online: online.p2 },
  };
  s.characters.wen.player = 'p1';
  s.characters.zib.player = 'p2';
  return createTable(s);
}

test('a switch with players online waits for them; it is instant with nobody online or the setting off', () => {
  const t = table2();
  const r = t.act(DM, { type: 'scene', id: 's2' });
  assert.ok(r.ok);
  assert.deepEqual((r.data as { waiting: string[] }).waiting, ['Chris', 'Anna']);
  assert.equal(t.state.activeScene, 's1');
  assert.deepEqual({ ...t.state.sceneChange, startedAt: 0 }, { to: 's2', name: 'Bakery', by: 'dm', party: true, ready: [], startedAt: 0 });
  assert.equal(t.state.log.at(-1)?.key, 'log.sceneAsk');
  // switching to the scene that is already active does nothing (the pending change stays)
  assert.ok(t.act(DM, { type: 'scene', id: 's1' }).ok);
  assert.equal(t.state.sceneChange?.to, 's2');

  const off = table2({ p1: false, p2: false });
  assert.ok(off.act(DM, { type: 'scene', id: 's2' }).ok);
  assert.equal(off.state.activeScene, 's2');
  assert.equal(off.state.sceneChange, undefined);

  const noCheck = table2();
  noCheck.state.settings.readyCheck = false;
  assert.ok(noCheck.act(DM, { type: 'scene', id: 's2' }).ok);
  assert.equal(noCheck.state.activeScene, 's2');

  // AI player seats and players without a PC don't count
  const seats = table2({ p1: true, p2: false });
  seats.state.players.p1.seat = true;
  seats.state.players.p3 = { id: 'p3', name: 'Lurker', online: true };
  assert.ok(seats.act(DM, { type: 'scene', id: 's2' }).ok);
  assert.equal(seats.state.activeScene, 's2');
});

test('Ready toggles; when everyone is ready the scene switches (party along) and the change clears', () => {
  const t = table2();
  t.act(DM, { type: 'scene', id: 's2' });
  assert.ok(t.act(P1, { type: 'sceneReady', ready: true }).ok);
  assert.deepEqual(t.state.sceneChange?.ready, ['p1']);
  assert.ok(t.act(P1, { type: 'sceneReady', ready: false }).ok); // taken back
  assert.deepEqual(t.state.sceneChange?.ready, []);
  t.act(P1, { type: 'sceneReady', ready: true });
  assert.equal(t.state.activeScene, 's1');
  assert.ok(t.act(P2, { type: 'sceneReady' }).ok);
  assert.equal(t.state.activeScene, 's2');
  assert.equal(t.state.sceneChange, undefined);
  assert.deepEqual(Object.values(t.state.scenes.s2.tokens).map(x => x.charId).sort(), ['wen', 'zib']);
  const keys = t.state.log.slice(-2).map(e => e.key);
  assert.deepEqual(keys, ['log.sceneGo', 'log.scene']);
  // nothing waiting any more
  assert.equal(t.act(P1, { type: 'sceneReady' }).errorKey, 'err.noSceneChange');
});

test('a new request replaces the pending one; now:true switches at once and clears it', () => {
  const t = table2();
  t.state.scenes.s3 = { ...t.state.scenes.s2, id: 's3', name: 'Tower', tokens: {} };
  t.act(DM, { type: 'scene', id: 's2' });
  t.act(P1, { type: 'sceneReady' });
  t.act(AI, { type: 'scene', id: 's3' });
  assert.deepEqual([t.state.sceneChange?.to, t.state.sceneChange?.by, t.state.sceneChange?.ready], ['s3', 'ai', []]);
  assert.ok(t.act(DM, { type: 'scene', id: 's2', now: true }).ok);
  assert.equal(t.state.activeScene, 's2');
  assert.equal(t.state.sceneChange, undefined);
});

test('a player going offline stops counting: the server switches when nobody unready is left', () => {
  const t = table2();
  t.act(DM, { type: 'scene', id: 's2' });
  t.act(P1, { type: 'sceneReady' });
  settleSceneChange(t); // Anna is still online and not ready: nothing happens
  assert.equal(t.state.activeScene, 's1');
  t.state.players.p2.online = false; // Anna's socket closes (app.ts), then the broadcast settles
  settleSceneChange(t);
  assert.equal(t.state.activeScene, 's2');
  assert.equal(t.state.sceneChange, undefined);
  assert.equal(t.state.log.at(-1)?.key, 'log.scene');
  // an offline player can't confirm
  t.act(DM, { type: 'scene', id: 's1' });
  assert.equal(t.act(P2, { type: 'sceneReady' }).errorKey, 'err.notWaitedFor');
});

test('Go now and Cancel are the DM side only; players ready only for themselves', () => {
  const t = table2();
  t.act(DM, { type: 'scene', id: 's2' });
  assert.ok(!t.act(P1, { type: 'sceneGo' }).ok);
  assert.ok(!t.act(P1, { type: 'sceneCancel' }).ok);
  assert.ok(!t.act(DM, { type: 'sceneReady' }).ok);
  t.act(P1, { type: 'sceneReady', player: 'p2' }); // the player field is ignored: it is always the sender
  assert.deepEqual(t.state.sceneChange?.ready, ['p1']);
  assert.ok(t.act(DM, { type: 'sceneCancel' }).ok);
  assert.equal(t.state.sceneChange, undefined);
  assert.equal(t.state.activeScene, 's1');
  assert.equal(t.state.log.at(-1)?.key, 'log.sceneCancel');
  t.act(DM, { type: 'scene', id: 's2' });
  assert.ok(t.act(DM, { type: 'sceneGo' }).ok);
  assert.equal(t.state.activeScene, 's2');
  assert.equal(t.state.sceneChange, undefined);
  assert.equal(t.act(DM, { type: 'sceneGo' }).errorKey, 'err.noSceneChange');
});

test('sceneAdd activate waits too; players see the pending change by name, the stream page not at all', () => {
  const t = table2();
  const r = t.act(DM, { type: 'sceneAdd', name: 'Tavern', grid: { cols: 12, rows: 10 }, activate: true });
  assert.ok(r.ok);
  assert.deepEqual((r.data as { waiting: string[] }).waiting, ['Chris', 'Anna']);
  assert.equal(t.state.activeScene, 's1');
  const v = viewFor(t.state, { role: 'player', id: 'p1' });
  assert.equal(v.sceneChange?.name, 'Tavern');
  assert.equal(v.scenes.tavern, undefined); // not the scene itself
  assert.equal(viewFor(t.state, { role: 'stream' }).sceneChange, undefined);
});

test('MCP scene: waits and names the players; now:true goes at once; look_at_table shows the pending change', async () => {
  const table = table2();
  table.state.settings.aiRole = 'full';
  const mcp = createMcp({ table, hub: createHub(), auth: { checkMcp: x => x === 'tok' } });
  const server = http.createServer((req, res) => void mcp(req, res));
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  const call = async (name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })) as any).content.map((c: any) => c.text).join('\n') as string;
  try {
    const out = await call('scene', { id: 'Bakery' });
    assert.match(out, /Waiting for the players to be ready: Chris, Anna\. The scene changes by itself when they are \(or call it again with now:true to go at once\)\./);
    assert.equal(table.state.activeScene, 's1');
    table.act(P1, { type: 'sceneReady' });
    assert.match(await call('look_at_table'), /Scene change waiting: to Bakery \(s2\); ready: Chris; waiting for: Anna/);
    const now = await call('scene', { id: 'Bakery', now: true });
    assert.doesNotMatch(now, /Waiting/);
    assert.equal(table.state.activeScene, 's2');
    assert.equal(table.state.sceneChange, undefined);
    assert.doesNotMatch(await call('look_at_table'), /Scene change waiting/);
  } finally {
    await client.close();
    server.closeAllConnections();
    await new Promise(res => server.close(res));
  }
});
