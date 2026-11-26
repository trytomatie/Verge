// Token usage from the CLIs' JSON lines (server/usage.ts), fed as they stream: Claude's stream-json and Codex's
// exec --json, lines split across chunks, a run killed mid-stream, missing or odd fields, other CLIs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createUsageReader, total } from '../server/usage.ts';

const j = (o: object) => JSON.stringify(o) + '\n';
const claudeMsg = (id: string, usage: object, text?: string) => j({ type: 'assistant', message: { id, model: 'claude-haiku-4-5', usage, content: text ? [{ type: 'text', text }] : [{ type: 'tool_use', name: 'mcp__verge__say' }] } });

test('usage claude: per message (repeats of one message count once), the result line\'s total and cost win', () => {
  const r = createUsageReader('claude');
  r.feed(j({ type: 'system', subtype: 'init', tools: ['mcp__verge__say'] }));
  r.feed(claudeMsg('m1', { input_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200, output_tokens: 5 }));
  r.feed(claudeMsg('m1', { input_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200, output_tokens: 40 })); // same message, more blocks
  assert.deepEqual(r.usage(), { in: 1210, cached: 1000, cacheWrite: 200, out: 40, model: 'claude-haiku-4-5' }, 'live, before the end');
  r.feed(j({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } }));
  r.feed(claudeMsg('m2', { input_tokens: 3, cache_read_input_tokens: 1300, output_tokens: 20 }, 'Greeted the party.'));
  assert.equal(r.usage().in, 1210 + 1303);
  assert.equal(r.usage().out, 60);
  assert.equal(r.text(), 'Greeted the party.');
  r.feed(j({ type: 'result', subtype: 'success', is_error: false, result: 'Done: greeted them.', total_cost_usd: 0.0123, usage: { input_tokens: 13, cache_read_input_tokens: 2300, cache_creation_input_tokens: 200, output_tokens: 60 }, modelUsage: { 'claude-haiku-4-5': { inputTokens: 13, outputTokens: 61, cacheReadInputTokens: 2300, cacheCreationInputTokens: 200, costUSD: 0.0123 } } }));
  r.end();
  assert.deepEqual(r.usage(), { in: 2513, cached: 2300, cacheWrite: 200, out: 61, cost: 0.0123, model: 'claude-haiku-4-5' });
  assert.equal(r.text(), 'Done: greeted them.');
  assert.equal(r.isError(), false);
});

test('usage claude: lines split anywhere across chunks; a run killed mid-stream keeps what streamed', () => {
  const all = claudeMsg('a', { input_tokens: 100, output_tokens: 7 }) + claudeMsg('b', { input_tokens: 50, output_tokens: 3 });
  const r = createUsageReader('claude');
  for (const ch of all.match(/[\s\S]{1,7}/g)!) r.feed(ch); // 7 characters at a time
  assert.deepEqual([r.usage().in, r.usage().out], [150, 10]);
  const killed = createUsageReader('claude');
  const half = claudeMsg('c', { input_tokens: 999, output_tokens: 9 });
  killed.feed(claudeMsg('a', { input_tokens: 100, output_tokens: 7 }) + half.slice(0, 30)); // stopped here: no result line
  killed.end(); // the cut line is broken JSON: skipped
  assert.deepEqual(killed.usage(), { in: 100, cached: 0, cacheWrite: 0, out: 7, model: 'claude-haiku-4-5' });
  assert.equal(killed.usage().cost, undefined, 'no cost without the result line');
});

test('usage claude: missing or odd fields count as 0; an error result is an error; non-JSON lines are skipped', () => {
  const r = createUsageReader('claude');
  r.feed('Warning: something on stderr\n');
  r.feed(claudeMsg('a', {}));
  r.feed(j({ type: 'assistant', message: { id: 'b', usage: { input_tokens: 'many', output_tokens: -5, cache_read_input_tokens: null } } }));
  r.feed(j({ type: 'assistant' }));
  r.feed('{not json\n');
  assert.deepEqual([r.usage().in, r.usage().out], [0, 0]);
  r.feed(j({ type: 'result', subtype: 'error_during_execution', is_error: true }));
  r.end();
  assert.equal(r.isError(), true);
  assert.equal(r.usage().cost, undefined);
});

test('usage codex: turn.completed carries the usage (cached is part of input); the agent message is the text', () => {
  const r = createUsageReader('codex');
  r.feed(j({ type: 'thread.started', thread_id: 't1' }));
  r.feed(j({ type: 'turn.started' }));
  r.feed(j({ type: 'item.completed', item: { id: 'i1', type: 'mcp_tool_call', server: 'verge', tool: 'say', status: 'completed' } }));
  assert.deepEqual([r.usage().in, r.usage().out], [0, 0], 'codex counts only when the turn ends');
  r.feed(j({ type: 'item.completed', item: { id: 'i2', type: 'agent_message', text: 'Narrated the arrival.' } }));
  const done = j({ type: 'turn.completed', usage: { input_tokens: 24000, cached_input_tokens: 20000, output_tokens: 900, reasoning_output_tokens: 300 } });
  r.feed(done.slice(0, 20));
  r.feed(done.slice(20));
  r.end();
  assert.deepEqual(r.usage(), { in: 24000, cached: 20000, cacheWrite: 0, out: 900 });
  assert.equal(r.text(), 'Narrated the arrival.');
  const bad = createUsageReader('codex');
  bad.feed(j({ type: 'turn.failed', error: { message: 'usage limit reached' } }));
  bad.feed(j({ type: 'turn.completed' })); // no usage field
  bad.end();
  assert.equal(bad.isError(), true);
  assert.equal(bad.text(), 'usage limit reached');
  assert.deepEqual([bad.usage().in, bad.usage().out], [0, 0]);
});

test('usage: other CLIs print text: nothing is counted; totals sum runs and say how many gave a cost', () => {
  const r = createUsageReader('gemini');
  r.feed(j({ type: 'assistant', message: { id: 'x', usage: { input_tokens: 5 } } }));
  assert.equal(r.json, false);
  assert.deepEqual([r.usage().in, r.usage().out], [0, 0]);
  const t = total([{ in: 100, cached: 50, cacheWrite: 0, out: 10, cost: 0.5 }, { in: 10, cached: 0, cacheWrite: 0, out: 1 }]);
  assert.deepEqual(t, { runs: 2, in: 110, cached: 50, cacheWrite: 0, out: 11, cost: 0.5, costRuns: 1 });
});
