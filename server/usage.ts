// Token usage of an app-run AI DM run (server/aidm.ts), read from the CLI's JSON lines as they stream in, so the
// DM's AI tab can show the numbers growing while a run is still going.
//
// claude -p --output-format stream-json --verbose: one JSON object per line. "assistant" lines carry
// message.{id, model, usage: {input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens}};
// one message can come in several lines (one per content block), so usage is kept per message id (the latest
// wins) and summed. The closing "result" line has the run's total (modelUsage per model, or usage) and
// total_cost_usd (Claude Code's estimate at API prices) and the final text in "result".
// codex exec --json (checked against Codex CLI 0.166): thread.started, turn.started, item.started / updated /
// completed (item.type agent_message has the text), turn.completed {usage: {input_tokens (cached included),
// cached_input_tokens, cache_write_input_tokens, output_tokens, reasoning_output_tokens}}, turn.failed, error.
// Codex prints usage only when the turn ends (no running count) and no cost.
// Other CLIs: plain text, no usage (runs and time only). Lines that aren't JSON, or lack fields, are skipped.
import type { AiDmUsage } from '../shared/types.ts';

/** Normalised: `in` = every input token (cache reads and writes included), `cached` = of those read from cache. */
export interface Usage {
  in: number;
  cached: number;
  cacheWrite: number;
  out: number;
  cost?: number; // USD, the CLI's own estimate at API prices (claude); unset = not given
  model?: string;
}

export const noUsage = (): Usage => ({ in: 0, cached: 0, cacheWrite: 0, out: 0 });
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/** Claude's usage block -> Usage (its input_tokens leave the cache out). */
function claudeUsage(u: any): Usage {
  const read = num(u?.cache_read_input_tokens ?? u?.cacheReadInputTokens), write = num(u?.cache_creation_input_tokens ?? u?.cacheCreationInputTokens);
  return { in: num(u?.input_tokens ?? u?.inputTokens) + read + write, cached: read, cacheWrite: write, out: num(u?.output_tokens ?? u?.outputTokens) };
}
const add = (a: Usage, b: Usage): Usage => ({ in: a.in + b.in, cached: a.cached + b.cached, cacheWrite: a.cacheWrite + b.cacheWrite, out: a.out + b.out });
const max = (a: Usage, b: Usage): Usage => ({ in: Math.max(a.in, b.in), cached: Math.max(a.cached, b.cached), cacheWrite: Math.max(a.cacheWrite, b.cacheWrite), out: Math.max(a.out, b.out) });

/** Feed it stdout chunks as they come (lines may be split anywhere); `usage()` is the run so far. */
export function createUsageReader(cli: string) {
  let buf = '';
  const perMsg = new Map<string, Usage>(); // claude: usage per assistant message id
  let anon = 0;
  let final: Usage | undefined; // claude's result line / codex's completed turns
  let codex = noUsage(), codexTurns = 0;
  let cost: number | undefined, model: string | undefined, text = '', isError = false;
  const json = cli === 'claude' || cli === 'codex';

  function line(l: string) {
    const s = l.trim();
    if (!s.startsWith('{')) return;
    let e: any;
    try {
      e = JSON.parse(s);
    } catch {
      return;
    }
    if (cli === 'claude') {
      if (e.type === 'assistant' && e.message) {
        if (e.message.model) model = e.message.model;
        if (e.message.usage) perMsg.set(String(e.message.id || `anon${++anon}`), claudeUsage(e.message.usage));
        const said = (Array.isArray(e.message.content) ? e.message.content : []).filter((c: any) => c?.type === 'text').map((c: any) => String(c.text)).join(' ');
        if (said.trim()) text = said;
      } else if (e.type === 'result') {
        if (typeof e.total_cost_usd === 'number') cost = e.total_cost_usd;
        if (typeof e.result === 'string') text = e.result;
        isError = !!e.is_error;
        const models = e.modelUsage && typeof e.modelUsage === 'object' ? Object.values(e.modelUsage) : [];
        if (models.length) final = models.map(claudeUsage).reduce(add, noUsage());
        else if (e.usage) final = claudeUsage(e.usage);
      }
    } else if (cli === 'codex') {
      if (e.type === 'turn.completed' && e.usage) {
        const u = e.usage, read = num(u.cached_input_tokens);
        codex = add(codex, { in: num(u.input_tokens), cached: read, cacheWrite: num(u.cache_write_input_tokens), out: num(u.output_tokens) });
        codexTurns++;
      } else if ((e.type === 'item.completed' || e.type === 'item.updated') && e.item?.type === 'agent_message' && typeof e.item.text === 'string') text = e.item.text;
      else if (e.type === 'turn.failed' || e.type === 'error') (isError = true), (text = String(e.error?.message || e.message || text));
    }
  }

  return {
    /** Does this CLI print usage at all (the JSON formats)? */
    json,
    feed(chunk: string) {
      if (!json) return;
      buf += chunk;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        line(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
      if (buf.length > 4e6) buf = ''; // a runaway line: drop it rather than grow without end
    },
    /** The end of the output (a last line without a newline). */
    end() {
      if (buf) line(buf);
      buf = '';
    },
    usage(): Usage {
      let u = [...perMsg.values()].reduce(add, noUsage());
      if (cli === 'claude' && final) u = max(u, final); // the result's total; never less than what streamed
      if (cli === 'codex' && codexTurns) u = codex;
      return { ...u, ...(cost !== undefined ? { cost } : {}), ...(model ? { model } : {}) };
    },
    /** The model's last words (the run's summary), '' when none came. */
    text: () => text,
    isError: () => isError,
  };
}
export type UsageReader = ReturnType<typeof createUsageReader>;

/** Sums runs' usage; `costRuns` = how many of them gave a cost (so the page can say "estimate for N runs"). */
export function total(list: (Usage & { at?: number })[]): AiDmUsage {
  const t = { ...noUsage(), cost: 0, runs: 0, costRuns: 0 };
  for (const u of list) {
    t.in += num(u.in);
    t.cached += num(u.cached);
    t.cacheWrite += num(u.cacheWrite);
    t.out += num(u.out);
    t.runs++;
    if (typeof u.cost === 'number') (t.cost += u.cost), t.costRuns++;
  }
  return t;
}
