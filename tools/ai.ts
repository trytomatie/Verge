// Calls the table's MCP tools from the shell, the way a connected AI would (for testing the AI side).
//   node tools/ai.ts [--url http://localhost:8090] [--config verge.config.json] <tool> [key=value ...] [-- <tool> ...]
//   node tools/ai.ts --list
// Values are JSON when they parse, else text: node tools/ai.ts use_action char=Zib action=spell:fire-bolt 'targets=["Snikkle"]'
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const argv = process.argv.slice(2);
const opt = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
const cfg = JSON.parse(fs.readFileSync(path.resolve(opt('--config') || 'verge.config.json'), 'utf8'));
const base = opt('--url') || `http://localhost:${cfg.port}`;
const rest = argv.filter((a, i) => !['--url', '--config'].includes(a) && !['--url', '--config'].includes(argv[i - 1]));

const client = new Client({ name: 'verge-test-cli', version: '0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${cfg.mcpToken}` } } }));

if (rest.includes('--list')) {
  for (const t of (await client.listTools()).tools) console.log(`${t.name.padEnd(16)} ${(t.description || '').split('\n')[0].slice(0, 110)}`);
} else {
  // several calls in one run: tool a=1 -- tool b=2
  const calls: string[][] = [[]];
  for (const a of rest) a === '--' ? calls.push([]) : calls.at(-1)!.push(a);
  for (const [name, ...kvs] of calls.filter(c => c.length)) {
    const args: Record<string, unknown> = {};
    for (const kv of kvs) {
      const i = kv.indexOf('=');
      const raw = kv.slice(i + 1);
      try {
        args[kv.slice(0, i)] = JSON.parse(raw);
      } catch {
        args[kv.slice(0, i)] = raw;
      }
    }
    const t0 = Date.now();
    const r: any = await client.callTool({ name, arguments: args });
    console.log(`--- ${name} (${Date.now() - t0} ms)${r.isError ? ' ERROR' : ''}`);
    for (const c of r.content || []) console.log(c.type === 'text' ? c.text : `[${c.type}]`);
  }
}
await client.close();
