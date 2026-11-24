// A stand-in for a command-line agent in tests (never a real model): speaks MCP to the Verge player endpoint
// like `codex exec` would and plays one turn: wait_for_my_turn, then (on its fight turn) walk toward the
// target, attack, write a note and end the turn. FAKE_LAZY=1 leaves the turn open (the runner must finish it).
// Env from the runner: VERGE_MCP_URL, VERGE_SEAT_KEY, VERGE_PROMPT; FAKE_TARGET (default Doughling).
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const url = process.env.VERGE_MCP_URL!, key = process.env.VERGE_SEAT_KEY!, target = process.env.FAKE_TARGET || 'Doughling';
if (!/wait_for_my_turn/.test(process.env.VERGE_PROMPT || '') && !/still your turn/.test(process.env.VERGE_PROMPT || '')) throw new Error('unexpected prompt');
const c = new Client({ name: 'fake-cli', version: '1' });
await c.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${key}` } } }));
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r: any = await c.callTool({ name, arguments: args });
  const text = r.content.map((x: any) => x.text).join('\n');
  console.log(`> ${name} ${JSON.stringify(args)}\n${text}\n`);
  return text as string;
};
const woke = await call('wait_for_my_turn', { timeout_s: 5 });
if (/YOUR turn/.test(woke) && !process.env.FAKE_LAZY) {
  await call('move', { toward: target });
  await call('attack', { target });
  await call('remember', { text: `Fought the ${target} in the cellar.` });
  await call('end_turn');
}
console.log('Turn done.');
await c.close();
