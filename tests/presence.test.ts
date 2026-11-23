// The AI DM's presence (server/presence.ts): here / dozing / waking / away from MCP traffic, the watcher flag,
// change-only updates, and the same over real HTTP through createMcp.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { AWAY_MS, createPresence, HERE_MS, isWatcher, WAKE_MS } from '../server/presence.ts';
import { createTable } from '../server/table.ts';
import { de } from '../shared/i18n/de.ts';
import { en } from '../shared/i18n/en.ts';
import type { AiPresence } from '../shared/types.ts';
import { makeState } from './fixture.ts';

/** A presence with a hand-moved clock and the list of states it reported. */
function rig() {
  let t = 1_000_000;
  const seen: AiPresence[] = [];
  const p = createPresence({ now: () => t, onChange: x => seen.push(x) });
  return { p, seen, tick: (ms: number) => ((t += ms), p.emit()) };
}

test('presence: the watcher flag comes from the X-Verge-Watcher header or ?watcher=1', () => {
  assert.equal(isWatcher('/mcp', { 'x-verge-watcher': '1' }), true);
  assert.equal(isWatcher('/mcp/tok?watcher=1', {}), true);
  assert.equal(isWatcher('/mcp?role=live&watcher=true', {}), true);
  assert.equal(isWatcher('/mcp', {}), false);
  assert.equal(isWatcher('/mcp?watcher=0', { 'x-verge-watcher': '0' }), false);
});

test('presence: away at first, here while the AI calls, still here up to a minute after', () => {
  const { p, seen, tick } = rig();
  assert.equal(p.state(), 'away');
  const end = p.begin(false); // wait_for_events open
  assert.equal(p.state(), 'here');
  tick(HERE_MS * 3);
  assert.equal(p.state(), 'here', 'an open call keeps it here however long');
  end();
  tick(HERE_MS - 1000);
  assert.equal(p.state(), 'here');
  tick(AWAY_MS);
  assert.equal(p.state(), 'away');
  assert.deepEqual(seen, ['here', 'away'], 'reported only on change');
});

test('presence: the AI hands over to the watcher -> dozing; the watcher gets an event -> waking; the AI calls -> here', () => {
  const { p, seen, tick } = rig();
  p.begin(false)(); // the AI's last call
  tick(1000);
  let w = p.begin(true);
  tick(HERE_MS); // the AI is quiet for a minute, the watcher keeps polling
  assert.equal(p.state(), 'dozing');
  w(); // a wait timed out with nothing
  w = p.begin(true);
  tick(5 * HERE_MS);
  assert.equal(p.state(), 'dozing', 'an open watcher call keeps it dozing');
  w(true); // its wait handed over events: the watcher exits, the AI wakes
  assert.equal(p.state(), 'waking');
  tick(5000);
  assert.equal(p.state(), 'waking');
  const ai = p.begin(false);
  assert.equal(p.state(), 'here');
  ai();
  assert.deepEqual(seen, ['here', 'dozing', 'waking', 'here']);
});

test('presence: waking gives up after two minutes; a watcher that stopped goes away after 90 s', () => {
  const { p, tick } = rig();
  p.begin(true)(true); // the watcher woke the AI, which never came
  assert.equal(p.state(), 'waking');
  tick(WAKE_MS - 1000);
  assert.equal(p.state(), 'waking');
  tick(2000);
  assert.equal(p.state(), 'away');
  const w = p.begin(true);
  w(); // one empty poll, then nothing
  assert.equal(p.state(), 'dozing');
  tick(HERE_MS + 1000);
  assert.equal(p.state(), 'dozing', '60-90 s quiet keeps the last state');
  tick(AWAY_MS - HERE_MS);
  assert.equal(p.state(), 'away');
});

test('presence: watcher events while the AI is itself mid-call do not show waking', () => {
  const { p } = rig();
  const ai = p.begin(false);
  p.begin(true)(true);
  assert.equal(p.state(), 'here');
  ai();
});

test('presence: every state has a label and a tip in English and German', () => {
  for (const s of ['here', 'dozing', 'waking', 'away']) for (const k of [`aiPres.${s}`, `aiPres.${s}Tip`]) assert.ok(en[k] && de[k], k);
});

/* ---------------------------------------------------------------- over real HTTP */

const hub = createHub();
const table = createTable(makeState(), { onEvent: e => hub.push('event', { event: e }) });
const seen: AiPresence[] = [];
const mcp = createMcp({ table, hub, auth: { checkMcp: x => x === 'tok' }, onPresence: p => seen.push(p) });
const server = http.createServer((req, res) => void mcp(req, res));
let url = '';
const clients: Client[] = [];
async function session(query: string, headers: Record<string, string> = {}) {
  const c = new Client({ name: 'test', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp${query}`), { requestInit: { headers: { authorization: 'Bearer tok', ...headers } } }));
  clients.push(c);
  return async (name: string, args: Record<string, unknown> = {}) => ((await c.callTool({ name, arguments: args })) as any).content.map((x: any) => x.text).join('\n') as string;
}
const sinceOf = (text: string) => /since[^:]*: (\d+:\d+)/.exec(text)![1];

before(async () => {
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  table.act({ role: 'dm' }, { type: 'settings', patch: { aiRole: 'full' } });
});
after(async () => {
  for (const c of clients) await c.close();
  server.closeAllConnections();
  await new Promise(res => server.close(res));
});

test('MCP presence: the AI is here; the watcher (header or query) wakes it on an event; the AI calling makes it here again', async () => {
  const ai = await session('');
  const since = sinceOf(await ai('look_at_table'));
  assert.equal(mcp.presence.state(), 'here');
  for (const watcher of [await session('', { 'x-verge-watcher': '1' }), await session('?watcher=1')]) {
    const empty = await watcher('wait_for_events', { since: sinceOf(await watcher('look_at_table')), timeout_s: 1 });
    assert.match(empty, /nothing happened/);
    assert.equal(mcp.presence.state(), 'here', 'the AI called within the minute');
    const wait = watcher('wait_for_events', { since, timeout_s: 5 });
    await new Promise(res => setTimeout(res, 50));
    table.act({ role: 'dm' }, { type: 'say', text: 'Wake up' });
    assert.match(await wait, /Wake up/);
    assert.equal(mcp.presence.state(), 'waking');
    await ai('look_at_table');
    assert.equal(mcp.presence.state(), 'here');
  }
  assert.deepEqual(seen, ['here', 'waking', 'here', 'waking', 'here']);
});
