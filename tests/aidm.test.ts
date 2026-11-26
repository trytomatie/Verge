// The app-run AI DM (server/aidm.ts): the scheduler with a fake feed and fake runs (one event = one run, bursts
// batched, never two at once, news during a run starts the next, failures back off and retry, the hourly cap,
// an AI turn left open, Wake, off by default), the prompt, what wakes it, the settings check; then end to end
// against a real server (startServer) with a fake command-line agent (tests/aidm/fake-dm.ts) through the
// 'custom' adapter: it acts over /mcp, its own actions start no run, it counts as a DM at the table, a run that
// hangs is killed, a crash is shown without the token. No test ever starts a real model.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { aiTurn, briefMark, cleanPatch, createAiDm, dmSystem, FULL_EVERY, needFullBrief, PLAYER_GAP_MS, toolProfile, createTroubleReader, KEEP_LOGS, runPrompt, todoReasons, turnTrouble, wakeReasons, type DmFeed } from '../server/aidm.ts';
import { tr } from '../shared/i18n/index.ts';
import { startServer, type Verge } from '../server/app.ts';
import { buildTurn, type RunResult, type TurnRun } from '../server/cli-agents.ts';
import type { HubEvent } from '../server/events.ts';
import { createTable } from '../server/table.ts';
import { AIDM_NOTES } from '../shared/connect.ts';
import type { GameState } from '../shared/types.ts';
import { makeState } from './fixture.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verge-aidm-test-'));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
/* ------------------------------------------------------------------ the scheduler */

let rigN = 0;
/** A scheduler with a fake feed (news = what `say` pushed), fake runs you end by hand, and a hand-moved clock. */
function rig(file: object | null = {}, s: GameState = (() => { const x = makeState(); x.settings.aiRole = 'full'; return x; })(), usageAs = '') {
  const f = path.join(dir, `ai-dm-${++rigN}.json`), usageName = usageAs || String(rigN);
  if (file) fs.writeFileSync(f, JSON.stringify({ enabled: true, cli: 'custom', command: ['fake'], debounceMs: 30, ...file }));
  const hub: HubEvent[] = [];
  let clock = 1_000_000;
  const runs: { prompt: string; args: string[]; url: string; end: (r?: Partial<RunResult>) => void; stopped: boolean; out: (chunk: string) => void }[] = [];
  const turns: number[] = [];
  const ended: { name: string; why: string }[] = []; // what the server said when it ended an AI turn
  const feed: DmFeed = {
    look: () => 'LOOK-AT-TABLE',
    newsAfter: c => ({ got: hub.filter(e => e.n > c.hub), logs: [], cursor: { hub: hub.length, log: 0 } }),
    lines: got => got.map(e => `${((e.event || e) as any).who}: "${((e.event || e.action) as any).text}"`),
    cursor: () => ({ hub: hub.length, log: 0 }),
    brief: prev => `SHORT-BRIEF after ${prev}`,
    snap: () => `snap@${hub.length}`,
  };
  const dm = createAiDm({
    file: f, scratch: path.join(dir, `scratch-${rigN}`), url: () => 'http://127.0.0.1:1/mcp', token: () => 'TOKEN', state: () => s, feed,
    endTurn: e => (turns.push(clock), ended.push(e), (s.combat = null)), now: () => clock, // the fake ends the fight
    check: async () => ({ ok: true, installed: true }),
    usageFile: () => path.join(dir, `usage-${usageName}.json`), logDir: () => path.join(dir, `logs-${usageName}`),
    start: (turn: TurnRun, opts) => {
      let end!: (r?: Partial<RunResult>) => void;
      const done = new Promise<RunResult>(res => (end = r => res({ code: 0, out: 'ok', timedOut: false, ...r })));
      const run = { prompt: turn.stdin, args: turn.args, url: turn.env.VERGE_MCP_URL, end, stopped: false, out: (c: string) => opts.onOut?.(c) };
      runs.push(run);
      return { done, stop: () => ((run.stopped = true), end({ code: null })) };
    },
  });
  const say = (who: string, text: string) => {
    hub.push({ n: hub.length + 1, t: clock, kind: 'event', event: { type: 'say', who, text } });
    dm.poke();
  };
  return { dm, s, say, runs, turns, ended, hub, tick: (ms: number) => (clock += ms), file: f, logs: path.join(dir, `logs-${usageName}`) };
}

test('aidm: one event starts exactly one run; its own end starts nothing more', async t => {
  const { dm, say, runs } = rig();
  t.after(() => dm.stop());
  await sleep(50); // the CLI check
  assert.equal(dm.view().status, 'listening');
  assert.equal(runs.length, 0, 'no news, no run');
  say('Wen', 'Hello?');
  await sleep(120);
  assert.equal(runs.length, 1);
  assert.equal(dm.view().status, 'thinking');
  assert.match(runs[0].prompt, /Wen: "Hello\?"/);
  assert.match(runs[0].prompt, /- Wen spoke/);
  runs[0].end();
  await sleep(150);
  assert.equal(runs.length, 1);
  assert.equal(dm.view().status, 'listening');
  assert.equal(dm.view().runs, 1);
  assert.equal(dm.view().last?.ok, true);
});

test('aidm: a burst becomes one run with all of it', async t => {
  const { dm, say, runs } = rig({ debounceMs: 400 }); // wide enough that a busy test machine's 10 ms gaps stay a burst
  t.after(() => dm.stop());
  await sleep(50);
  for (let i = 1; i <= 5; i++) say('Wen', `line ${i}`), await sleep(10);
  assert.equal(runs.length, 0, 'still quiet time');
  await sleep(900);
  assert.equal(runs.length, 1);
  for (let i = 1; i <= 5; i++) assert.match(runs[0].prompt, new RegExp(`line ${i}`));
});

test('aidm: never two runs at once; news during a run starts the next right after, with only the new lines', async t => {
  const { dm, say, runs } = rig();
  t.after(() => dm.stop());
  await sleep(50);
  say('Wen', 'first');
  await sleep(100);
  assert.equal(runs.length, 1);
  say('Zib', 'second');
  await sleep(150);
  assert.equal(runs.length, 1, 'waits for the running one');
  runs[0].end();
  await sleep(150);
  assert.equal(runs.length, 2);
  assert.match(runs[1].prompt, /Zib: "second"/);
  assert.doesNotMatch(runs[1].prompt, /"first"/);
});

test('aidm: a crash backs off, shows the error without the token, then retries the same news', async t => {
  const { dm, say, runs, tick } = rig();
  t.after(() => dm.stop());
  await sleep(50);
  say('Wen', 'help!');
  await sleep(100);
  runs[0].end({ code: 1, out: 'boom: TOKEN is bad' });
  await sleep(50);
  const v = dm.view();
  assert.equal(v.status, 'error');
  assert.equal(v.why, 'failed');
  assert.match(v.error!, /exit 1: boom: <key> is bad/);
  assert.doesNotMatch(v.error!, /TOKEN/);
  assert.ok(v.retryAt! >= 1_000_000 + 10_000);
  say('Zib', 'anyone?');
  await sleep(100);
  assert.equal(runs.length, 1, 'no run while backing off');
  tick(11_000);
  dm.poke();
  await sleep(100);
  assert.equal(runs.length, 2);
  assert.match(runs[1].prompt, /help!/, 'the failed run\'s news again');
  assert.match(runs[1].prompt, /anyone\?/);
  assert.match(runs[1].prompt, /Your last run stopped early \(exit 1/);
  runs[1].end({ timedOut: true, code: null });
  await sleep(50);
  assert.match(dm.view().error!, /took longer than 300 s/);
  assert.ok(dm.view().retryAt! >= 1_011_000 + 20_000, 'the wait doubles');
  tick(21_000);
  dm.poke();
  await sleep(100);
  runs[2].end();
  await sleep(50);
  assert.equal(dm.view().status, 'listening');
  assert.equal(dm.view().error, undefined, 'a run that works clears it');
});

test('aidm: the hourly cap stops runs until the oldest is an hour old', async t => {
  const { dm, say, runs, tick } = rig({ maxPerHour: 2 });
  t.after(() => dm.stop());
  await sleep(50);
  for (let i = 0; i < 3; i++) {
    say('Wen', `n${i}`);
    await sleep(100);
    runs.at(-1)!.end();
    await sleep(50);
  }
  assert.equal(runs.length, 2);
  assert.equal(dm.view().status, 'error');
  assert.equal(dm.view().why, 'capped');
  assert.equal(dm.present(), false, 'a capped DM is not at the table');
  tick(3600_000);
  dm.poke();
  await sleep(100);
  assert.equal(runs.length, 3);
  assert.match(runs[2].prompt, /n2/, 'the news waited');
});

test('aidm wake limit: one run per player per PLAYER_GAP_MS for their own news; a flood waits and merges; the DM chat and other players are not held', async t => {
  const { dm, runs, hub, tick } = rig();
  t.after(() => dm.stop());
  await sleep(50);
  const push = (e: object) => (hub.push({ n: hub.length + 1, t: 0, ...e } as HubEvent), dm.poke());
  const says = (pl: string, who: string, text: string) => push({ kind: 'event', event: { type: 'say', who, text, pl } });
  says('p2', 'Zib', 'one');
  await sleep(120);
  assert.equal(runs.length, 1);
  runs[0].end();
  await sleep(80);
  for (let i = 0; i < 10; i++) says('p2', 'Zib', `flood ${i}`); // the pentest's run-burner, faster
  await sleep(200);
  assert.equal(runs.length, 1, 'the same player within the gap: held');
  push({ kind: 'action', who: 'DM', role: 'dm', action: { type: 'dmChat', text: 'carry on' } });
  await sleep(150);
  assert.equal(runs.length, 2, 'the human DM is never held');
  assert.match(runs[1].prompt, /flood 0[\s\S]*flood 9/, 'the held news came with it');
  runs[1].end();
  await sleep(80);
  says('p2', 'Zib', 'again');
  await sleep(150);
  assert.equal(runs.length, 2, 'the gap counts from the last run that took their news');
  says('p1', 'Wen', 'me too');
  await sleep(150);
  assert.equal(runs.length, 3, 'another player is not held');
  assert.match(runs[2].prompt, /again[\s\S]*me too/);
  runs[2].end();
  await sleep(80);
  says('p2', 'Zib', 'later');
  await sleep(120);
  assert.equal(runs.length, 3);
  tick(PLAYER_GAP_MS);
  dm.poke();
  await sleep(150);
  assert.equal(runs.length, 4, 'after the gap their news runs');
  assert.match(runs[3].prompt, /later/);
});

test('aidm wake limit: player news never uses up the hour\'s reserve; the DM chat still gets a run', async t => {
  const { dm, runs, hub, tick } = rig({ maxPerHour: 4 }); // reserve: 1 run
  t.after(() => dm.stop());
  await sleep(50);
  const push = (e: object) => (hub.push({ n: hub.length + 1, t: 0, ...e } as HubEvent), dm.poke());
  for (let i = 0; i < 4; i++) {
    push({ kind: 'event', event: { type: 'say', who: 'Zib', text: `say ${i}`, pl: 'p2' } });
    await sleep(120);
    runs.at(-1)?.end();
    await sleep(60);
    tick(PLAYER_GAP_MS);
  }
  assert.equal(runs.length, 3, 'player news stops at 3 of 4');
  push({ kind: 'action', who: 'DM', role: 'dm', action: { type: 'dmChat', text: 'status?' } });
  await sleep(150);
  assert.equal(runs.length, 4, 'the reserved run goes to the DM');
  assert.match(runs[3].prompt, /say 3/, 'with the held news');
});

test('aidm: an AI turn left open gets two more runs, then the server ends it', async t => {
  const s = makeState();
  s.settings.aiRole = 'full';
  const table = createTable(s, { rng: () => 1 });
  const kob = table.act({ role: 'dm' }, { type: 'placeToken', libraryId: 'kob', x: 2, y: 1 }).data as { token: string };
  assert.equal(table.act({ role: 'dm' }, { type: 'startCombat' }).ok, true);
  table.state.combat!.turn = table.state.combat!.order.findIndex(o => o.tokenId === kob.token);
  assert.equal(aiTurn(table.state)?.name, 'Kobold');
  const { dm, runs, turns, say } = rig({}, table.state);
  t.after(() => dm.stop());
  await sleep(100); // the start looks at what waits: the kobold's turn
  assert.equal(runs.length, 1);
  assert.match(runs[0].prompt, /Kobold's turn \(yours to play\)/);
  runs[0].end();
  await sleep(100);
  assert.equal(runs.length, 2, 'still its turn: again');
  runs[1].end();
  await sleep(100);
  assert.equal(runs.length, 2);
  assert.equal(turns.length, 1, 'two runs on one turn: the server ends it');
  say('Wen', 'ok');
  await sleep(100);
  assert.equal(runs.length, 3);
});

/** A table where it is the kobold's turn (the AI's to play). */
function koboldTurn() {
  const s = makeState();
  s.settings.aiRole = 'full';
  const table = createTable(s, { rng: () => 1 });
  const kob = table.act({ role: 'dm' }, { type: 'placeToken', libraryId: 'kob', x: 2, y: 1 }).data as { token: string };
  table.act({ role: 'dm' }, { type: 'startCombat' });
  table.state.combat!.turn = table.state.combat!.order.findIndex(o => o.tokenId === kob.token);
  return table;
}
/** claude stream-json lines: a tool call and its answer. */
const toolUse = (id: string, name: string) => JSON.stringify({ type: 'assistant', message: { id: 'm' + id, content: [{ type: 'tool_use', id, name: `mcp__verge__${name}`, input: {} }] } }) + '\n';
const toolResult = (id: string, text: string, isError = false) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }], ...(isError ? { is_error: true } : {}) }] } }) + '\n';

test('aidm: a turn left open: the next run is told the refusal; then the server ends it and says why', async t => {
  const table = koboldTurn();
  const { dm, runs, ended } = rig({}, table.state);
  t.after(() => dm.stop());
  await sleep(100);
  assert.equal(runs.length, 1);
  assert.doesNotMatch(runs[0].prompt, /left Kobold's turn open/, 'the first run has nothing to fix');
  runs[0].out(toolUse('a', 'look_at_table') + toolResult('a', 'AI role: full'));
  runs[0].out(toolUse('b', 'move_token') + toolResult('b', 'Refused: That square is taken by Wen.\nmore detail'));
  runs[0].end();
  await sleep(100);
  assert.equal(runs.length, 2);
  assert.match(runs[1].prompt, /- Your last run left Kobold's turn open \(move_token: Refused: That square is taken by Wen\.\)\. Fix it now/);
  assert.doesNotMatch(runs[1].prompt, /more detail/, 'the first line of the answer only');
  runs[1].end(); // plain output, nothing readable: the earlier refusal is still the best reason
  await sleep(100);
  assert.deepEqual(ended, [{ name: 'Kobold', why: 'move_token: Refused: That square is taken by Wen.' }]);
});

test('aidm: a run that made no tool call is "ended without acting"; a crash on the turn gives its error', async t => {
  const table = koboldTurn();
  const { dm, runs, ended, tick } = rig({ cli: 'claude' }, table.state);
  t.after(() => dm.stop());
  await sleep(100);
  runs[0].out(JSON.stringify({ type: 'result', is_error: false, result: 'Thinking about it.' }) + '\n');
  runs[0].end();
  await sleep(100);
  assert.match(runs[1].prompt, /left Kobold's turn open \(the run ended without acting\)/);
  runs[1].end({ code: 2, out: 'model overloaded' });
  await sleep(50);
  tick(11_000);
  dm.poke();
  await sleep(100);
  assert.deepEqual(ended, [{ name: 'Kobold', why: 'exit 2: model overloaded' }], 'two tries used up: the server ends the turn');
  assert.ok(runs.slice(2).every(r => !/Kobold's turn/.test(r.prompt.split('=== Why you are called ===')[1])), 'no third run on the turn (only the failed run\'s news again)');
});

test('aidm trouble reader: claude, codex and plain output; refusals, errors, call counts', () => {
  const c = createTroubleReader();
  const lines = toolUse('1', 'hotbar') + toolResult('1', 'Shihoru (their turn)\nFire Bolt 120ft') + toolUse('2', 'use_action') + toolResult('2', 'No hotbar entry "firebolt" (have: Fire Bolt)');
  c.feed(lines.slice(0, 50));
  c.feed(lines.slice(50)); // split anywhere
  c.end();
  assert.deepEqual([c.calls(), c.refusal()], [2, 'use_action: No hotbar entry "firebolt" (have: Fire Bolt)']);
  const e = createTroubleReader();
  e.feed(toolUse('9', 'move_token') + toolResult('9', 'connection reset', true));
  assert.equal(e.refusal(), 'move_token: connection reset', 'is_error counts whatever the text');
  const x = createTroubleReader();
  x.feed(JSON.stringify({ type: 'item.completed', item: { type: 'mcp_tool_call', tool: 'use_action', result: { content: [{ type: 'text', text: 'Refused: Shihoru has no action left' }] } } }) + '\n');
  assert.deepEqual([x.calls(), x.refusal()], [1, 'use_action: Refused: Shihoru has no action left']);
  const p = createTroubleReader();
  p.feed('> move_token\nRefused: That square is a wall\nRun done.\n');
  assert.deepEqual([p.calls(), p.refusal()], [undefined, 'Refused: That square is a wall']);
  assert.equal(turnTrouble(p), 'Refused: That square is a wall');
  const quiet = createTroubleReader();
  assert.equal(turnTrouble(quiet), 'the run ended without ending the turn', 'unreadable output: no claim it did nothing');
  quiet.feed('{"type":"result"}\n');
  assert.equal(turnTrouble(quiet), 'the run ended without acting');
  assert.equal(turnTrouble(quiet, 'exit 1: boom'), 'exit 1: boom');
});

test('aidm: the server ending an AI turn logs it for the DM (en + de), with the reason; players cannot', () => {
  const table = koboldTurn();
  const n = table.state.logN;
  assert.equal(table.act({ role: 'ai' }, { type: 'nextTurn', stuck: 'move_token: Refused: That square is taken by Wen.' }).ok, true);
  const line = table.state.log.find(e => e.n > n && e.key === 'log.aiTurnEnded')!;
  assert.ok(line, 'the line is there');
  assert.equal(line.secret, true, 'the DM\'s only');
  assert.equal(line.text, "The AI DM didn't finish Kobold's turn, so it ended: move_token: Refused: That square is taken by Wen.");
  assert.equal(tr('de', line.key!, line.params), 'Der KI-SL hat den Zug von Kobold nicht zu Ende gespielt, er wurde beendet: move_token: Refused: That square is taken by Wen.');
  const t2 = koboldTurn();
  const n2 = t2.state.logN;
  t2.act({ role: 'ai' }, { type: 'nextTurn', stuck: '' });
  assert.equal(t2.state.log.find(e => e.n > n2 && e.key === 'log.aiTurnEndedNoWhy')?.text, "The AI DM didn't finish Kobold's turn, so it ended");
  const t3 = koboldTurn();
  const n3 = t3.state.logN;
  t3.act({ role: 'ai' }, { type: 'nextTurn' }); // the AI's own next_turn: no such line
  t3.act({ role: 'dm' }, { type: 'nextTurn', stuck: 'x' }); // only the app-run AI DM says it gave up
  assert.equal(t3.state.log.filter(e => e.n > n3 && /^log\.aiTurnEnded/.test(e.key || '')).length, 0);
});

test('aidm: run logs keep the newest 200', async t => {
  assert.equal(KEEP_LOGS, 200);
  const { dm, say, runs, logs } = rig({}, undefined, 'keep');
  t.after(() => dm.stop());
  fs.mkdirSync(logs, { recursive: true });
  for (let i = 0; i < 205; i++) fs.writeFileSync(path.join(logs, `run-1960-01-01T00-00-${String(i).padStart(3, '0')}Z.log`), 'old');
  await sleep(50);
  say('Wen', 'hi');
  await sleep(100);
  runs[0].end();
  await sleep(100);
  const left = fs.readdirSync(logs).sort();
  assert.equal(left.length, 200);
  assert.ok(!left.includes('run-1960-01-01T00-00-005Z.log'), 'the oldest went');
  assert.ok(left.some(f => !f.startsWith('run-1960')), 'the new run\'s log stays');
});

test('aidm: Wake starts a run without news; off by default; no file = nothing', async t => {
  const { dm, runs } = rig();
  t.after(() => dm.stop());
  await sleep(50);
  const r: any = await dm.api('POST', { op: 'wake' });
  assert.equal(r.view.status, 'listening');
  await sleep(50);
  assert.equal(runs.length, 1);
  assert.match(runs[0].prompt, /pressed Wake/);
  const busy: any = await dm.api('POST', { op: 'wake' });
  assert.equal(busy.busy, true, 'already awake: no second run');
  runs[0].end();
  const off = rig(null);
  t.after(() => off.dm.stop());
  await sleep(50);
  off.say('Wen', 'hi');
  await sleep(100);
  assert.equal(off.runs.length, 0);
  assert.equal(off.dm.view().status, 'off');
  assert.equal(off.dm.present(), false);
  assert.equal(await off.dm.api('POST', { op: 'wake' }), 'The app-run AI DM is off');
});

test('aidm: switching it off stops a running run; settings from the AI tab are saved to the file', async t => {
  const { dm, say, runs, file } = rig();
  t.after(() => dm.stop());
  await sleep(50);
  say('Wen', 'x');
  await sleep(100);
  const r: any = await dm.api('POST', { op: 'set', patch: { enabled: false, model: 'haiku', maxPerHour: 30 } });
  assert.equal(r.view.status, 'off');
  assert.equal(runs[0].stopped, true);
  const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual([disk.enabled, disk.model, disk.maxPerHour, disk.command], [false, 'haiku', 30, ['fake']]);
});

test('aidm: the AI role off means offline (no runs); a failed CLI check says why', async t => {
  const { dm, s, say, runs } = rig();
  t.after(() => dm.stop());
  s.settings.aiRole = 'off';
  await sleep(50);
  assert.deepEqual([dm.view().status, dm.view().why], ['offline', 'roleOff']);
  say('Wen', 'x');
  await sleep(100);
  assert.equal(runs.length, 0);
  const f = path.join(dir, 'ai-dm-login.json');
  fs.writeFileSync(f, JSON.stringify({ enabled: true, cli: 'claude' }));
  const st = makeState();
  st.settings.aiRole = 'full';
  const dm2 = createAiDm({ file: f, scratch: dir, url: () => '', token: () => '', state: () => st, feed: { look: () => '', newsAfter: () => ({ got: [], logs: [], cursor: { hub: 0, log: 0 } }), lines: () => [], cursor: () => ({ hub: 0, log: 0 }) }, endTurn: () => {}, check: async () => ({ ok: false, installed: true, loggedIn: false, problem: 'login' }) });
  t.after(() => dm2.stop());
  await sleep(30);
  assert.deepEqual([dm2.view().status, dm2.view().why], ['offline', 'login']);
  const test = createAiDm({ file: f, scratch: dir, url: () => '', token: () => '', state: () => st, feed: { look: () => '', newsAfter: () => ({ got: [], logs: [], cursor: { hub: 0, log: 0 } }), lines: () => [], cursor: () => ({ hub: 0, log: 0 }) }, endTurn: () => {}, noRealCli: true });
  t.after(() => test.stop());
  await sleep(30);
  assert.deepEqual([test.view().status, test.view().why], ['offline', 'testMode'], 'the e2e server never starts a real CLI');
});

/* ---------------------------------------------------------------------- token usage */

const line = (o: object) => JSON.stringify(o) + '\n';
const msg = (id: string, input: number, out: number, read = 0) => line({ type: 'assistant', message: { id, model: 'claude-haiku-4-5', usage: { input_tokens: input, output_tokens: out, cache_read_input_tokens: read } } });

test('aidm usage: claude streams JSON; the numbers grow during the run, then count for the session and the hour, saved with the campaign', async t => {
  const { dm, say, runs } = rig({ cli: 'claude', model: 'haiku' }, undefined, 'claude');
  t.after(() => dm.stop());
  await sleep(50);
  say('Wen', 'hi');
  await sleep(100);
  const a = runs[0].args;
  assert.equal(a[a.indexOf('--output-format') + 1], 'stream-json');
  assert.ok(a.includes('--verbose'));
  runs[0].out(msg('m1', 10, 5, 1000).slice(0, 25)); // half a line: nothing yet
  runs[0].out(msg('m1', 10, 5, 1000).slice(25));
  await sleep(1100); // the live view updates at most once a second
  assert.deepEqual([dm.view().usage?.live?.in, dm.view().usage?.live?.out, dm.view().usage?.session.in], [1010, 5, 1010], 'live, mid-run');
  runs[0].out(msg('m2', 20, 15, 1000) + line({ type: 'result', is_error: false, result: 'Greeted Wen.', total_cost_usd: 0.004 }));
  runs[0].end();
  await sleep(50);
  const u = dm.view().usage!;
  assert.equal(u.live, undefined);
  assert.deepEqual([u.session.runs, u.session.in, u.session.cached, u.session.out, u.session.cost, u.session.costRuns], [1, 2030, 2000, 20, 0.004, 1]);
  assert.deepEqual(u.hour, u.session);
  assert.equal(u.counts, true);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'usage-claude.json'), 'utf8')).runs;
  assert.equal(saved.length, 1);
  assert.deepEqual([saved[0].cli, saved[0].model, saved[0].in, saved[0].out, saved[0].cost, saved[0].ok], ['claude', 'claude-haiku-4-5', 2030, 20, 0.004, true]);
  const logs = fs.readdirSync(path.join(dir, 'logs-claude'));
  assert.equal(logs.length, 1);
  const log = fs.readFileSync(path.join(dir, 'logs-claude', logs[0]), 'utf8');
  assert.match(log, /=== prompt ===/);
  assert.doesNotMatch(log, /TOKEN/, 'the token is hidden in the run log');
});

test('aidm usage: a run stopped mid-stream still counts what streamed; a restart reads the hour (and the cap) back from the file', async t => {
  const first = rig({ cli: 'claude', maxPerHour: 2 }, undefined, 'restart');
  await sleep(50);
  first.say('Wen', 'a');
  await sleep(100);
  first.runs[0].out(msg('m1', 500, 50));
  await first.dm.api('POST', { op: 'set', patch: { enabled: false } }); // killed mid-run
  await sleep(30);
  assert.equal(first.runs[0].stopped, true);
  assert.deepEqual([first.dm.view().usage?.session.in, first.dm.view().usage?.session.costRuns], [500, 0]);
  first.dm.stop();
  const again = rig(null, undefined, 'restart'); // a new server: the same usage file
  t.after(() => again.dm.stop());
  const u = again.dm.view().usage!;
  assert.equal(u.session.runs, 0, 'nothing this session yet');
  assert.deepEqual([u.hour.runs, u.hour.in], [1, 500], 'the last hour survives the restart');
  assert.equal(again.dm.view().hour, 1, 'and counts toward the hourly cap');
});

test('aidm usage: tools without JSON output count runs and time only', async t => {
  const { dm, say, runs } = rig();
  t.after(() => dm.stop());
  await sleep(50);
  say('Wen', 'x');
  await sleep(100);
  runs[0].out(msg('m1', 999, 9)); // a custom tool printing look-alike lines: not read
  runs[0].end();
  await sleep(50);
  const u = dm.view().usage!;
  assert.deepEqual([u.session.runs, u.session.in, u.counts], [1, 0, false]);
});

/* ------------------------------------------------------------- prompt, wakes, settings */

test('aidm prompt: the briefing, the running notes, why, the news (newest 80 lines); the rules go in the system prompt', () => {
  const s = makeState();
  s.settings.aiRole = 'codm';
  s.topics = [{ id: 't1', title: AIDM_NOTES, text: 'The mayor lies about the well.', t: 1 }];
  const lines = Array.from({ length: 100 }, (_, i) => `line ${i}`);
  const p = runPrompt(s, { look: 'LOOK', lines, reasons: ['Wen spoke'] });
  const sys = dmSystem('codm');
  assert.doesNotMatch(p, /co-DM of this table/, 'no rules in the prompt');
  assert.match(sys, /co-DM of this table/);
  assert.match(sys, /Do NOT call wait_for_events/);
  assert.match(sys, /more_tools lists every other Verge tool/);
  assert.match(sys, /call look_at_table/);
  assert.doesNotMatch(dmSystem('npcs'), /more_tools/, 'the NPC voice has no more_tools');
  assert.equal(dmSystem('off'), dmSystem('full'));
  assert.equal(dmSystem('full'), dmSystem('full'), 'the same text every run (it is cached)');
  assert.doesNotMatch(dmSystem('full'), /\d{4}-\d\d-\d\d|\d\d:\d\d/, 'no dates or times');
  assert.match(runPrompt(s, { look: 'SHORT', short: true, lines: [], reasons: [] }), /=== Briefing: short \(what matters now; look_at_table gives the whole table\) ===\nSHORT/);
  assert.match(p, /=== Briefing: the table now \(look_at_table\) ===\nLOOK/);
  assert.match(p, /The mayor lies about the well\./);
  assert.match(p, /- Wen spoke/);
  assert.match(p, /\(20 older lines left out\)\nline 20\n/);
  assert.match(p, /line 99/);
  assert.doesNotMatch(p, /line 19\n/);
  assert.match(runPrompt(makeState(), { look: '', lines: [], reasons: [] }), /\(none yet\)/);
  const stuck = runPrompt(s, { look: '', lines: [], reasons: ["Shihoru's turn (yours to play)"], stuck: { name: 'Shihoru', why: 'move_token: Refused: blocked' } });
  assert.match(stuck, /=== Why you are called ===\n- Shihoru's turn \(yours to play\)\n- Your last run left Shihoru's turn open \(move_token: Refused: blocked\)\. Fix it now: .*then next_turn/);
  assert.doesNotMatch(p, /left .* turn open/);
  // the rules for PCs the AI plays and for actions in speech
  assert.match(sys, /never move_token into melee first/);
  assert.match(sys, /not the map picture/);
  assert.match(sys, /Always finish the turn: act \(Dodge, Help or Dash if nothing better/);
  assert.match(sys, /between asterisks and stays a few words/);
});

test('aidm briefing: full on the first run, after a failure or settings change, on a scene change, a fight starting or ending, a role or mode change, and every FULL_EVERY runs; short otherwise', () => {
  const m = { scene: 'a', fight: false, role: 'full', mode: 'light' };
  const full = (o: Partial<Parameters<typeof needFullBrief>[0]>) => needFullBrief({ last: m, now: m, shortRuns: 0, dirty: false, ...o });
  assert.equal(full({}), false, 'nothing changed: short');
  assert.equal(full({ last: undefined }), true, 'the first run');
  assert.equal(full({ dirty: true }), true, 'a failed run, Wake, the CLI changed');
  assert.equal(full({ now: { ...m, scene: 'b' } }), true, 'a new scene');
  assert.equal(full({ now: { ...m, fight: true } }), true, 'a fight starts');
  assert.equal(full({ last: { ...m, fight: true } }), true, 'a fight ends');
  assert.equal(full({ now: { ...m, role: 'codm' } }), true, 'the AI role changed');
  assert.equal(full({ now: { ...m, mode: 'budget' } }), true, 'the AI mode changed');
  assert.equal(full({ shortRuns: FULL_EVERY - 2 }), false);
  assert.equal(full({ shortRuns: FULL_EVERY - 1 }), true, 'every FULL_EVERY runs');
  const s = makeState();
  assert.deepEqual(briefMark(s), { scene: s.activeScene, fight: false, role: s.settings.aiRole, mode: 'light' });
});

test('aidm CLI args: claude gets the rules as its whole system prompt (a file, the same every run) and the 5-minute cache; codex as its base instructions; other CLIs at the top of the prompt', () => {
  const sys = dmSystem('full'), d = path.join(dir, 'cli-args');
  const ctx = { url: 'http://127.0.0.1:1/mcp?name=app-dm&tools=play', key: 'K', keyEnv: 'VERGE_MCP_TOKEN', prompt: 'THE BRIEFING', system: sys, cacheTtl: '5m' as const, dir: d, json: true };
  const a = buildTurn({ cli: 'claude', model: 'haiku' }, ctx), b = buildTurn({ cli: 'claude', model: 'haiku' }, ctx);
  const file = a.args[a.args.indexOf('--system-prompt-file') + 1];
  assert.ok(a.args.includes('--system-prompt-file') && !a.args.includes('--append-system-prompt'), 'replaces Claude Code\'s own prompt');
  assert.equal(fs.readFileSync(file, 'utf8'), sys);
  assert.deepEqual(a.args, b.args, 'the same command line every run');
  assert.equal(a.stdin, 'THE BRIEFING', 'the rules are not in the prompt');
  assert.equal(a.env.CLAUDE_CODE_PROMPT_CACHE_TTL, '5m');
  assert.equal(a.env.VERGE_MCP_URL, ctx.url);
  const c = buildTurn({ cli: 'codex' }, ctx);
  assert.ok(c.args.includes(`model_instructions_file=${JSON.stringify(file)}`), c.args.join(' '));
  assert.equal(c.stdin, 'THE BRIEFING');
  assert.equal(c.env.CLAUDE_CODE_PROMPT_CACHE_TTL, undefined);
  const x = buildTurn({ cli: 'custom', command: ['fake'] }, ctx);
  assert.equal(x.stdin, `${sys}\n\nTHE BRIEFING`);
  assert.equal(buildTurn({ cli: 'gemini' }, ctx).args[1], `${sys}\n\nTHE BRIEFING`);
  const seat = buildTurn({ cli: 'claude' }, { ...ctx, system: undefined, cacheTtl: undefined }); // the AI player seats: as before
  assert.ok(!seat.args.includes('--system-prompt-file') && seat.env.CLAUDE_CODE_PROMPT_CACHE_TTL === undefined);
});

test('aidm tools: npcs for the NPC voice, every tool for the human DM\'s chat, requests, jobs, Wake and retries, else fight or play', () => {
  const s = makeState();
  s.settings.aiRole = 'full';
  assert.equal(toolProfile(s, ['Wen spoke']), 'play');
  assert.equal(toolProfile(s, ['Chris: talkReply']), 'play');
  for (const r of ['the human DM wrote to you', 'the human DM answered your question', 'the human DM: aiRequest', 'the human DM: jobAdd', 'open DM requests', 'job j-3 ready', 'the human DM pressed Wake: look at the table'])
    assert.equal(toolProfile(s, ['Wen spoke', r]), 'all', r);
  assert.equal(toolProfile(s, ['Wen spoke'], true), 'all', 'a retry after a failed run');
  s.combat = { round: 1, turn: 0, order: [] } as any;
  assert.equal(toolProfile(s, ["Kobold's turn (yours to play)"]), 'fight');
  s.settings.aiRole = 'npcs';
  assert.equal(toolProfile(s, ['the human DM wrote to you']), 'npcs');
});

test('aidm scheduler: the first run gets the whole table, the next ones a short briefing with the last snap, a failure or a fight brings it back; the MCP link carries the tool profile', async t => {
  const { dm, s, say, runs, tick } = rig();
  t.after(() => dm.stop());
  await sleep(50);
  const next = async (who: string) => {
    const n = runs.length;
    say(who, 'hi');
    await sleep(120);
    assert.equal(runs.length, n + 1);
    return runs[n];
  };
  let r = await next('Wen');
  assert.match(r.prompt, /=== Briefing: the table now \(look_at_table\) ===\nLOOK-AT-TABLE/);
  assert.match(r.prompt, /Do NOT call wait_for_events/, 'a custom CLI gets the rules at the top of its prompt');
  assert.match(r.url, /\/mcp\?tools=play$/);
  r.end();
  await sleep(80);
  r = await next('Mia');
  assert.match(r.prompt, /=== Briefing: short .*\nSHORT-BRIEF after snap@1/);
  r.end({ code: 2, out: 'boom' }); // a failed run: the retry gets the whole table and every tool
  await sleep(80);
  tick(11_000);
  dm.poke();
  await sleep(120);
  r = runs.at(-1)!;
  assert.match(r.prompt, /LOOK-AT-TABLE/);
  assert.match(r.prompt, /Your last run stopped early/);
  assert.doesNotMatch(r.url, /tools=/, 'every tool');
  r.end();
  await sleep(80);
  r = await next('Wen');
  assert.match(r.prompt, /SHORT-BRIEF/);
  r.end();
  await sleep(80);
  s.combat = { round: 1, turn: 0, order: [] } as any; // a fight starts
  r = await next('Wen');
  assert.match(r.prompt, /LOOK-AT-TABLE/);
  assert.match(r.url, /tools=fight/);
  r.end();
  await sleep(80);
  for (let i = 0; i < FULL_EVERY - 1; i++) {
    r = await next('Wen');
    assert.match(r.prompt, /SHORT-BRIEF/, `short run ${i + 1}`);
    r.end();
    await sleep(60);
  }
  r = await next('Wen');
  assert.match(r.prompt, /LOOK-AT-TABLE/, 'the whole table again after FULL_EVERY runs');
  r.end();
});

test('aidm wakes: speech, a gambit, the DM chat and an AI turn wake it; walks, the DM moving things and hotbar uses in a fight do not', () => {
  const s = makeState();
  s.settings.aiRole = 'full';
  const ev = (event: object): HubEvent => ({ n: 1, t: 0, kind: 'event', event });
  const ac = (who: string, role: string | undefined, action: object): HubEvent => ({ n: 1, t: 0, kind: 'action', who, role, action });
  assert.deepEqual(wakeReasons(s, [ev({ type: 'walk', token: 'x', path: [[1, 1]] }), ev({ type: 'damage', token: 'x', amount: 3 })], []), []);
  assert.deepEqual(wakeReasons(s, [ac('Chris', 'player', { type: 'move' }), ac('DM', 'dm', { type: 'settings' }), ac('DM', 'dm', { type: 'placeToken' })], []), []);
  assert.deepEqual(wakeReasons(s, [ev({ type: 'say', who: 'Wen', text: 'hi' })], []), ['Wen spoke']);
  assert.deepEqual(wakeReasons(s, [ac('DM', 'dm', { type: 'dmChat', text: 'spawn goblins' })], []), ['the human DM wrote to you']);
  assert.deepEqual(wakeReasons(s, [ac('Chris', 'player', { type: 'talkReply' })], []), ['player Chris: talkReply']);
  assert.deepEqual(wakeReasons(s, [ac('Chris', 'player', { type: 'use' })], []), ['player Chris: use'], 'out of a fight a hotbar use may need the DM');
  assert.deepEqual(wakeReasons(s, [ac('Mia', undefined, { type: 'join', waiting: true })], []), ['Mia: join']);
  assert.deepEqual(wakeReasons(s, [], [{ n: 1, t: 0, kind: 'act', text: 'Wen tries to swing on the chandelier' } as any]), ['Wen tries to swing on the chandelier']);
  const table = createTable(s, { rng: () => 1 });
  const kob = table.act({ role: 'dm' }, { type: 'placeToken', libraryId: 'kob', x: 2, y: 1 }).data as { token: string };
  table.act({ role: 'dm' }, { type: 'startCombat' });
  const st = table.state;
  assert.deepEqual(wakeReasons(st, [ac('Chris', 'player', { type: 'use' })], []), [], 'the engine judges a fight\'s hotbar use');
  assert.deepEqual(wakeReasons(st, [], [{ n: 1, t: 0, kind: 'roll', key: 'log.attack', text: 'Wen hits' } as any]), []);
  st.combat!.turn = st.combat!.order.findIndex(o => o.tokenId === kob.token);
  assert.deepEqual(wakeReasons(st, [ev({ type: 'turn', token: kob.token, name: 'Kobold' })], []), ["Kobold's turn (yours to play)"]);
  assert.deepEqual(todoReasons(st), ["Kobold's turn (yours to play)"]);
  st.settings.aiRole = 'npcs';
  assert.equal(aiTurn(st), undefined, 'the NPC voice plays no monsters');
  assert.deepEqual(wakeReasons(st, [ev({ type: 'turn', token: kob.token, name: 'Kobold' }), ac('Chris', 'player', { type: 'rest' })], []), []);
});

test('aidm settings: the AI tab can\'t set a command or flags; the cap has bounds', () => {
  const file = { enabled: false, cli: 'claude' as const };
  assert.deepEqual(cleanPatch({ enabled: true, cli: 'codex', model: 'gpt-5.5', effort: 'low', maxPerHour: 60 }, file), { enabled: true, cli: 'codex', model: 'gpt-5.5', effort: 'low', maxPerHour: 60 });
  assert.equal(typeof cleanPatch({ model: '--dangerously-skip-permissions' }, file), 'string');
  assert.equal(typeof cleanPatch({ effort: 'high; rm' }, file), 'string');
  assert.equal(typeof cleanPatch({ cli: 'bash' }, file), 'string');
  assert.match(cleanPatch({ cli: 'custom' }, file) as string, /ai-dm\.json/);
  assert.deepEqual(cleanPatch({ cli: 'custom' }, { ...file, command: ['node', 'x.js'] }), { cli: 'custom' });
  assert.equal(typeof cleanPatch({ maxPerHour: 0 }, file), 'string');
  assert.equal(typeof cleanPatch({ maxPerHour: 5000 }, file), 'string');
  assert.deepEqual(cleanPatch({ model: '' }, file), { model: undefined });
  assert.deepEqual(cleanPatch({ command: ['evil'], args: ['--x'] }, file), {}, 'unknown fields are dropped');
});

/* ------------------------------------------------------------ end to end (a real server) */

const FAKE = path.resolve('tests/aidm/fake-dm.ts');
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
const cookie = () => `verge=${srv.dmCookie()}`;
const api = async (body?: object) => (await fetch(srv.url + '/api/aidm', { method: body ? 'POST' : 'GET', headers: { cookie: cookie(), 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json();
const saves = path.join(dir, 'saves');
const runLog = path.join(dir, 'runs.jsonl');
const runsDone = () => (fs.existsSync(runLog) ? fs.readFileSync(runLog, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
const setMode = (mode: string, extra: object = {}) =>
  fs.writeFileSync(path.join(saves, 'ai-dm.json'), JSON.stringify({ enabled: true, cli: 'custom', command: [process.execPath, FAKE, runLog, mode], debounceMs: 100, ...extra }));
async function until(f: () => boolean, ms = 8000, what = 'condition') {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(40);
  }
}

before(async () => {
  fs.mkdirSync(saves, { recursive: true });
  setMode('narrate');
  srv = await startServer({ configFile: path.join(dir, 'verge.config.json'), savesDir: saves, port: 0, campaign: 'guild-of-last-resort', fresh: true });
  ws = new WebSocket(srv.url.replace('http', 'ws') + '/ws', { headers: { cookie: cookie() } });
  ws.on('message', raw => {
    const m = JSON.parse(String(raw));
    if (m.t === 'state') state = m.s;
    if (m.t === 'res') pending.get(m.id)?.(m), pending.delete(m.id);
  });
  await new Promise(r => ws.once('open', r));
  await until(() => !!state, 3000, 'the first state');
});
after(async () => {
  ws?.close();
  await srv?.stop();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); // after the server let go of its files
});

test('aidm e2e: /api/aidm is the DM\'s only', async () => {
  assert.equal((await fetch(srv.url + '/api/aidm')).status, 403);
  const r = await api();
  assert.equal(r.config.cli, 'custom');
  assert.equal(r.config.hasCommand, true);
});

test('aidm e2e: a DM chat line starts one run that acts over /mcp; its own narration starts no other; it counts as a DM', async () => {
  assert.equal((await act({ type: 'settings', patch: { aiRole: 'full' } })).ok, true);
  await until(() => state.aiDm?.status === 'listening', 8000, 'listening');
  assert.equal(state.aiPresence, 'here', 'listening counts as a DM at the table (no MCP call yet)');
  assert.equal(runsDone().length, 0, 'switching the role on is the DM\'s own doing: no run');
  assert.equal((await act({ type: 'dmChat', text: 'Greet the party.' })).ok, true);
  await until(() => state.log.some(e => e.kind === 'narr' && e.text === 'The fake DM nods.'), 15000, 'the narration');
  await until(() => state.aiDm?.status === 'listening' && state.aiDm.runs === 1, 8000, 'the run to end');
  await sleep(600); // a second run would have started by now
  const runs = runsDone();
  assert.equal(runs.length, 1, JSON.stringify(runs));
  assert.match(runs[0].news, /DM tells you .*Greet the party\./);
  assert.match(runs[0].why, /the human DM wrote to you/);
  assert.equal(runs[0].hasRules, true);
  assert.equal(runs[0].tokenInArgs, false, 'the MCP token is not on the command line');
  assert.equal(state.aiDm?.last?.ok, true);
});

test('aidm e2e: players never get the app DM\'s status or token usage (the presence badge only)', async () => {
  assert.ok(state.aiDm?.usage, 'the DM has the usage');
  const login = await fetch(srv.url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: srv.url }, body: JSON.stringify({ name: 'Pia', password: srv.cfg.password }) });
  assert.equal(login.status, 200);
  const pc = login.headers.get('set-cookie')!.split(';')[0];
  const pws = new WebSocket(srv.url.replace('http', 'ws') + '/ws', { headers: { cookie: pc, origin: srv.url } });
  const seen: string[] = [];
  pws.on('message', raw => seen.push(String(raw)));
  await new Promise(r => pws.once('open', r));
  await until(() => seen.some(m => JSON.parse(m).t === 'state'), 3000, 'the player\'s state');
  pws.close();
  const ps = JSON.parse(seen.find(m => JSON.parse(m).t === 'state')!).s as GameState;
  assert.equal(ps.aiDm, undefined);
  assert.equal(ps.aiPresence, 'here');
  assert.ok(!seen.join('').includes('"usage"') && !seen.join('').includes('costRuns'));
});

test('aidm e2e: a run that hangs is stopped with its process tree; a crash shows without the token', async () => {
  setMode('hang', { timeoutS: 2 });
  await api(); // re-reads the file
  assert.equal((await act({ type: 'dmChat', text: 'Wait forever.' })).ok, true);
  await until(() => state.aiDm?.status === 'error', 15000, 'the timeout');
  assert.match(state.aiDm!.error!, /longer than 2 s/);
  const pid = runsDone().at(-1).pid;
  await until(() => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  }, 5000, 'the hung process to be gone');
  setMode('crash');
  const r = await api({ op: 'wake' });
  assert.equal(r.view.status === 'thinking' || r.view.status === 'listening' || r.view.status === 'error', true);
  await until(() => /exit 3/.test(state.aiDm?.error || ''), 15000, 'the crash');
  assert.match(state.aiDm!.error!, /fake crash, token <key>/);
  assert.ok(!JSON.stringify(state).includes(srv.cfg.mcpToken), 'the token is nowhere in the DM\'s state');
  await api({ op: 'set', patch: { enabled: false } });
  await until(() => state.aiDm === undefined, 3000, 'off');
});
