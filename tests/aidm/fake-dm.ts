// A stand-in for the app-run AI DM's command-line agent in tests (never a real model): started by server/aidm.ts
// through the 'custom' adapter, it notes each run in a log file, then does what its mode says over the Verge MCP
// endpoint like `claude -p` would. Env from the server: VERGE_MCP_URL, VERGE_MCP_TOKEN, VERGE_PROMPT.
//   node tests/aidm/fake-dm.ts <log file> <mode>
// modes: narrate (one narration: the AI's own doing, which must not start another run), turn (monster_turn:
// plays the AI's fight turn, the engine ends it), idle (does nothing), sleep:<ms> (waits, then narrates),
// crash (prints the token, which the server must hide, then exit 3), hang (never ends: the server must stop it).
import fs from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const [log, mode = 'narrate'] = process.argv.slice(2);
const prompt = process.env.VERGE_PROMPT || '';
const url = process.env.VERGE_MCP_URL!, token = process.env.VERGE_MCP_TOKEN!;
const news = prompt.split('=== New since your last run ===')[1]?.trim() || '';
const why = prompt.split('=== Why you are called ===')[1]?.split('===')[0].trim() || '';
fs.appendFileSync(log, JSON.stringify({ t: Date.now(), mode, pid: process.pid, news, why, hasRules: prompt.includes('Do NOT call wait_for_events'), tokenInArgs: process.argv.join(' ').includes(token) }) + '\n');

async function call(name: string, args: Record<string, unknown> = {}) {
  const c = new Client({ name: 'fake-dm', version: '1' });
  await c.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  try {
    const r: any = await c.callTool({ name, arguments: args });
    const text = r.content.map((x: any) => x.text).join('\n');
    console.log(`> ${name}\n${text}`);
    return text;
  } finally {
    await c.close();
  }
}

if (mode === 'crash') {
  console.error(`fake crash, token ${token}`);
  process.exit(3);
}
if (mode === 'hang') await new Promise(() => setInterval(() => {}, 1000));
if (mode.startsWith('sleep:')) await new Promise(r => setTimeout(r, Number(mode.slice(6))));
if (mode === 'narrate' || mode.startsWith('sleep:')) await call('narrate', { text: 'The fake DM nods.' });
if (mode === 'turn') {
  await call('monster_turn', {});
}
console.log('Run done.');
