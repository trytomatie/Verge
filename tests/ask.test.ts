// The AI DM asks the human DM (server/ask.ts, MCP ask_dm): who may ask and answer, answers by option or
// own text, "later" (still open), the caps, the DM-only view, the chat thread, and the MCP round trip over
// real HTTP (the answer arrives in wait_for_events; wait:true returns it).
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ASK_KEEP, ASK_OPEN_MAX, openAsks } from '../server/ask.ts';
import { unanswered } from '../server/chat.ts';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { createTable } from '../server/table.ts';
import { viewFor } from '../server/view.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
const OPTS = [{ label: 'Three goblins', description: 'An easy fight' }, { label: 'Five goblins' }, { label: 'A goblin boss' }];

test('ask: only the AI asks, only the DM answers; arguments are checked', () => {
  const table = createTable(makeState());
  const ask = (actor: typeof AI | typeof DM | typeof P1, a: Record<string, unknown>) => table.act(actor, { type: 'askDm', ...a });
  assert.equal(ask(DM, { question: 'q', options: OPTS }).ok, false);
  assert.equal(ask(P1, { question: 'q', options: OPTS }).ok, false);
  assert.match(ask(AI, { question: ' ', options: OPTS }).error!, /Give a question/);
  assert.match(ask(AI, { question: 'q', options: [] }).error!, /1-3 options/);
  assert.match(ask(AI, { question: 'q', options: [...OPTS, { label: 'x' }] }).error!, /1-3 options/);
  assert.match(ask(AI, { question: 'q', options: [{ label: '' }] }).error!, /needs a label/);
  assert.match(ask(AI, { question: 'q', options: [{ label: 'x'.repeat(81) }] }).error!, /short/);
  assert.equal(table.state.asks, undefined);
  const r = ask(AI, { question: 'How many goblins at the door?', context: 'You said "some goblins".', options: OPTS });
  assert.deepEqual(r.data, { id: 'q-1' });
  assert.deepEqual(table.state.asks![0], { ...table.state.asks![0], question: 'How many goblins at the door?', context: 'You said "some goblins".', options: OPTS, status: 'open' });
  assert.equal(table.act(P1, { type: 'answerAsk', id: 'q-1', choice: 1 }).ok, false);
  assert.equal(table.act(AI, { type: 'answerAsk', id: 'q-1', choice: 1 }).ok, false);
  assert.match(table.act(DM, { type: 'answerAsk', id: 'q-9', choice: 1 }).error!, /No question/);
  assert.match(table.act(DM, { type: 'answerAsk', id: 'q-1', choice: 4 }).error!, /from 1 to 3/);
  assert.match(table.act(DM, { type: 'answerAsk', id: 'q-1', text: '  ' }).error!, /Pick an option or write/);
  assert.equal(table.state.log.length, 0); // stays out of the log
  assert.equal(table.act(DM, { type: 'undo' }).ok, false); // and out of undo
});

test('ask: answered by option or by own text, recorded in the chat; "later" keeps it open', () => {
  const table = createTable(makeState());
  table.act(AI, { type: 'askDm', question: 'How many goblins?', options: OPTS });
  table.act(AI, { type: 'askDm', question: 'Night or day?', options: [{ label: 'Night' }, { label: 'Day' }] });
  table.act(AI, { type: 'askDm', question: 'Music?', options: [{ label: 'Yes' }] });
  // "Later" is the DM screen's own: nothing is sent and the question simply stays open
  assert.deepEqual(openAsks(table.state).map(q => q.id), ['q-1', 'q-2', 'q-3']);
  assert.deepEqual(table.act(DM, { type: 'answerAsk', id: 'q-1', choice: 2 }).data, { id: 'q-1', answer: 'Five goblins' });
  assert.match(table.act(DM, { type: 'answerAsk', id: 'q-1', choice: 1 }).error!, /already answered/);
  table.act(DM, { type: 'answerAsk', id: 'q-2', text: ' dusk, with fog ' });
  const [q1, q2] = table.state.asks!;
  assert.deepEqual([q1.status, q1.answer, q1.choice], ['answered', 'Five goblins', 2]);
  assert.deepEqual([q2.status, q2.answer, q2.choice], ['answered', 'dusk, with fog', undefined]);
  assert.deepEqual(openAsks(table.state).map(q => q.id), ['q-3']);
  // the thread: each question (with its options) from the AI, each answer from the DM, tied by ask id
  const chat = table.state.chat!;
  assert.deepEqual(chat.map(l => [l.from, l.ask]), [['ai', 'q-1'], ['ai', 'q-2'], ['ai', 'q-3'], ['dm', 'q-1'], ['dm', 'q-2']]);
  assert.equal(chat[0].text, 'How many goblins?\n1. Three goblins\n2. Five goblins\n3. A goblin boss');
  assert.equal(chat[3].text, 'Five goblins');
  assert.deepEqual(unanswered(table.state), []); // an answer owes no reply_dm
});

test('ask: caps (open questions, kept answered ones) and DM-only in the view', () => {
  const table = createTable(makeState());
  for (let i = 0; i < ASK_OPEN_MAX; i++) assert.ok(table.act(AI, { type: 'askDm', question: `q${i}`, options: [{ label: 'a' }] }).ok);
  assert.match(table.act(AI, { type: 'askDm', question: 'one more', options: [{ label: 'a' }] }).error!, /already waiting/);
  for (let i = 0; i < ASK_KEEP + 20; i++) {
    const id = openAsks(table.state)[0].id;
    table.act(DM, { type: 'answerAsk', id, choice: 1 });
    table.act(AI, { type: 'askDm', question: `more ${i}`, options: [{ label: 'a' }] });
  }
  assert.equal(table.state.asks!.length, ASK_KEEP);
  assert.equal(openAsks(table.state).length, ASK_OPEN_MAX); // open ones are never dropped
  assert.equal(viewFor(table.state, P1).asks, undefined);
  assert.equal(viewFor(table.state, P1).chat, undefined);
  assert.equal(viewFor(table.state, DM).asks!.length, ASK_KEEP);
});

/* --------------------------------------------------------------- over MCP (real HTTP) */

const hub = createHub();
const table = createTable(makeState(), { onEvent: e => hub.push('event', { event: e }) });
const mcp = createMcp({ table, hub, auth: { checkMcp: t => t === 'tok' } });
const server = http.createServer((req, res) => void mcp(req, res));
let client: Client;
async function call(name: string, args: Record<string, unknown> = {}) {
  const r: any = await client.callTool({ name, arguments: args });
  return r.content.map((c: any) => c.text).join('\n') as string;
}
const sinceOf = (text: string) => /since[^:]*: (\d+:\d+)/.exec(text)![1];
/** The DM answers the way main.ts does: the action, then the hub entry. */
function dmAnswers(a: Record<string, unknown>) {
  const act = { type: 'answerAsk', ...a };
  assert.ok(table.act(DM, act).ok);
  hub.push('action', { who: 'DM', role: 'dm', action: act });
}

before(async () => {
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
  table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
});
after(async () => {
  await client.close();
  server.closeAllConnections();
  await new Promise(res => server.close(res));
});

test('MCP: ask_dm returns at once; look_at_table lists it; the answer arrives in wait_for_events', async () => {
  const since = sinceOf(await call('look_at_table'));
  const r = await call('ask_dm', { question: 'How many goblins at the door?', context: 'You said "some".', options: OPTS });
  assert.match(r, /^Asked the DM \(q-1\); the answer comes in wait_for_events/);
  assert.match(await call('look_at_table'), /Your questions to the DM, not answered yet .*\[q-1\] "How many goblins at the door\?"/);
  const waiting = call('wait_for_events', { since, timeout_s: 5 });
  setTimeout(() => dmAnswers({ id: 'q-1', choice: 2 }), 50);
  const evs = await waiting;
  assert.match(evs, /DM answered your question q-1 \("How many goblins at the door\?"\): "Five goblins" \(option 2\)/);
  assert.doesNotMatch(evs, /answerAsk/);
  assert.doesNotMatch(await call('look_at_table'), /Your questions to the DM/);
  // strict arguments: unknown names, more than 3 options, unknown option fields are refused
  assert.match(await call('ask_dm', { question: 'x', options: OPTS, choices: [] }), /Unknown argument choices for ask_dm\. Valid arguments: question \(required\), options \(required\), context, wait/);
  assert.match(await call('ask_dm', { question: 'x', options: [...OPTS, { label: 'd' }] }), /error|too_big|3/i);
  assert.match(await call('ask_dm', { question: 'x', options: [{ label: 'a', text: 'b' }] }), /text/);
});

test('MCP: ask_dm wait:true returns the answer (own text), and the next wait_for_events does not repeat it', async () => {
  const since = sinceOf(await call('look_at_table'));
  const asking = call('ask_dm', { question: 'Night or day?', options: [{ label: 'Night' }, { label: 'Day' }], wait: true });
  await new Promise(res => setTimeout(res, 150));
  const id = openAsks(table.state)[0].id;
  dmAnswers({ id, text: 'dusk, with fog' });
  assert.equal(await asking, `DM answered your question ${id} ("Night or day?"): "dusk, with fog" (their own answer)`);
  assert.doesNotMatch(await call('wait_for_events', { since, timeout_s: 1 }), /DM answered/);
});

test('MCP: ask_dm works for the "npcs" role too', async () => {
  table.act(DM, { type: 'settings', patch: { aiRole: 'npcs' } });
  assert.match(await call('ask_dm', { question: 'Should the innkeeper lie?', options: [{ label: 'Yes' }, { label: 'No' }] }), /^Asked the DM/);
  table.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
});
