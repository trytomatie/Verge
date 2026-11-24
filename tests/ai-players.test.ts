// The AI players runner (tools/ai-players/) end to end against a real Verge server (startServer, a throwaway
// save) with a fake command-line agent (tests/ai-players/fake-cli.ts), so no test ever uses a real model:
// the DM makes a seat over /api/seats, a fight reaches the seat's turn, the runner starts the "CLI", which plays
// the turn over /mcp/player. Also: the runner finishing a turn the agent left open, and the adapters' safety flags.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { startServer, type Verge } from '../server/app.ts';
import { buildTurn } from '../tools/ai-players/adapters.ts';
import { playSeat, turnPrompt } from '../tools/ai-players/run.ts';
import type { GameState } from '../shared/types.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-aip-'));
const FAKE = path.resolve('tests/ai-players/fake-cli.ts');
let srv: Verge;
let ws: WebSocket;
let state: GameState;
let n = 0;
const pending = new Map<number, (r: any) => void>();
const act = (a: object) => new Promise<any>(res => {
  const id = ++n;
  pending.set(id, res);
  ws.send(JSON.stringify({ t: 'act', id, a }));
});
const settle = () => new Promise(r => setTimeout(r, 60)); // the coalesced state broadcast
const cookie = () => `verge=${srv.dmCookie()}`;
const seatsApi = async (body?: object) => (await fetch(srv.url + '/api/seats', { method: body ? 'POST' : 'GET', headers: { cookie: cookie(), 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json();
const turnToken = () => state.combat?.order[state.combat.turn]?.tokenId;
const tokenOf = (char: string) => Object.values(state.scenes[state.activeScene].tokens).find(t => t.charId === char)!;

before(async () => {
  srv = await startServer({ configFile: path.join(dir, 'verge.config.json'), savesDir: path.join(dir, 'saves'), port: 0, campaign: 'guild-of-last-resort', fresh: true });
  ws = new WebSocket(srv.url.replace('http', 'ws') + '/ws', { headers: { cookie: cookie() } });
  ws.on('message', raw => {
    const m = JSON.parse(String(raw));
    if (m.t === 'state') state = m.s;
    if (m.t === 'res') pending.get(m.id)?.(m), pending.delete(m.id);
  });
  await new Promise(r => ws.once('open', r));
  await settle();
});
after(async () => {
  ws.close();
  await srv.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('/api/seats is the DM\'s only', async () => {
  assert.equal((await fetch(srv.url + '/api/seats')).status, 403);
  assert.deepEqual(await seatsApi(), { seats: [] });
});

test('the runner plays a seat\'s fight turn through a fake CLI', async () => {
  const r = await seatsApi({ op: 'add', char: 'wen', label: 'Fake model' });
  const key = r.seats[0].key;
  assert.ok(key);
  await settle();
  assert.equal(state.characters.wen.player, 'ai-wen');
  assert.ok(!JSON.stringify(state).includes(key), 'the key is not in the DM\'s state either');
  const wen = tokenOf('wen').id, dough = tokenOf('doughling').id;
  assert.equal((await act({ type: 'startCombat', tokens: [wen, dough] })).ok, true);
  await settle();
  for (let i = 0; i < 3 && turnToken() !== wen; i++) await act({ type: 'nextTurn' }), await settle();
  assert.equal(turnToken(), wen);
  const lines: string[] = [];
  const cfg = { server: srv.url, scratch: path.join(dir, 'scratch'), turnTimeoutS: 60, seats: [] };
  const res: any = await playSeat(cfg, { name: 'Wen', cli: 'custom', key, command: [process.execPath, FAKE] }, { once: true, waitS: 10, log: l => lines.push(l) });
  assert.equal(res.played, true, lines.join('\n'));
  assert.equal(res.code, 0, res.out);
  assert.match(res.out, /Why you are called: It is Wen Thistlewick's turn/);
  assert.match(res.out, /> end_turn/);
  assert.match(res.out, /Your turn is over/);
  await settle();
  assert.notEqual(turnToken(), wen);
  const status = await seatsApi();
  assert.equal(status.seats[0].online, true);
  assert.equal(status.seats[0].runner, 'acted');
  assert.equal(status.seats[0].last.tool, 'end_turn');
  assert.ok(lines.some(l => /Wen \(custom\): thinking - It is Wen/.test(l)), lines.join('\n'));
  const log = fs.readFileSync(path.join(dir, 'scratch', 'Wen', 'last-run.log'), 'utf8');
  assert.ok(!log.includes(key), 'the key is not written to the run log');
});

test('the runner finishes a turn the agent left open, then ends it itself', async () => {
  const key = (await seatsApi()).seats[0].key;
  const wen = tokenOf('wen').id;
  for (let i = 0; i < 3 && turnToken() !== wen; i++) await act({ type: 'nextTurn' }), await settle();
  assert.equal(turnToken(), wen);
  const lines: string[] = [];
  process.env.FAKE_LAZY = '1';
  try {
    const cfg = { server: srv.url, scratch: path.join(dir, 'scratch'), turnTimeoutS: 60, seats: [] };
    await playSeat(cfg, { name: 'Wen', cli: 'custom', key, command: [process.execPath, FAKE] }, { log: l => lines.push(l), until: () => turnToken() !== wen });
  } finally {
    delete process.env.FAKE_LAZY;
  }
  assert.equal(lines.filter(l => /thinking - finishing its turn/.test(l)).length, 2, lines.join('\n'));
  assert.ok(lines.some(l => /acted - ended the turn/.test(l)), lines.join('\n'));
});

test('adapters: only the Verge tools, no shell, no user config; the key stays out of the command line', () => {
  const ctx = { url: 'http://localhost:1/mcp/player', prompt: turnPrompt('Wen'), dir };
  const codex = buildTurn({ name: 'Wen', cli: 'codex', key: 'seat_SECRET', model: 'gpt-5.5' }, ctx);
  const a = codex.args.join(' ');
  for (const want of ['exec', '--ignore-user-config', '--ephemeral', '-s read-only', 'approval_policy="never"', '--disable shell_tool', '--disable unified_exec', 'web_search="disabled"', 'mcp_servers.verge.url="http://localhost:1/mcp/player"', 'bearer_token_env_var="VERGE_SEAT_KEY"', `-C ${dir}`])
    assert.ok(a.includes(want), want);
  assert.ok(!a.includes('seat_SECRET'));
  assert.equal(codex.env.VERGE_SEAT_KEY, 'seat_SECRET');
  const claude = buildTurn({ name: 'Zib', cli: 'claude', key: 'seat_SECRET', model: 'haiku' }, ctx);
  const b = claude.args;
  assert.equal(b[b.indexOf('--tools') + 1], '');
  assert.equal(b[b.indexOf('--allowedTools') + 1], 'mcp__verge__*');
  for (const t of ['Bash', 'Edit', 'Write', 'WebFetch']) assert.ok(b[b.indexOf('--disallowedTools') + 1].split(',').includes(t), t);
  assert.ok(b.includes('--strict-mcp-config') && b.includes('-p'));
  assert.ok(!b.join(' ').includes('seat_SECRET'));
  for (const cli of ['gemini', 'qwen', 'copilot', 'cursor'] as const) assert.ok(buildTurn({ name: 'X', cli, key: 'k' }, ctx).cmd);
});
