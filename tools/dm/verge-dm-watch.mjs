// The AI DM's watcher: run it in the background (Claude Code: run_in_background) when the table goes quiet.
// It long-polls wait_for_events as the "watcher" (the table shows the AI DM as dozing) and exits with the events
// on the first thing that happens, which wakes the session that started it.
//   node tools/dm/verge-dm-watch.mjs [since]     (since: the cursor from the last wait_for_events / look_at_table)
// The MCP address and token come from the "verge" server in ~/.claude.json for this project (VERGE_MCP_URL and
// VERGE_MCP_TOKEN override them). Nothing is printed but the events, never the token.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function mcpConfig() {
  if (process.env.VERGE_MCP_URL) return { url: process.env.VERGE_MCP_URL, auth: process.env.VERGE_MCP_TOKEN ? `Bearer ${process.env.VERGE_MCP_TOKEN}` : '' };
  const j = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude.json'), 'utf8'));
  const root = path.resolve(import.meta.dirname, '..', '..').replaceAll('\\', '/');
  const proj = Object.entries(j.projects || {}).find(([k]) => k.toLowerCase() === root.toLowerCase())?.[1];
  const s = proj?.mcpServers?.verge || j.mcpServers?.verge;
  if (!s?.url) throw new Error('No "verge" MCP server configured for this project');
  return { url: s.url, auth: s.headers?.Authorization || '' };
}

const { url, auth } = mcpConfig();
let id = 0;
async function call(args) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-verge-watcher': '1', ...(auth ? { authorization: auth } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name: 'wait_for_events', arguments: args } }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`MCP ${res.status}`);
  const json = body.trimStart().startsWith('{') ? body : body.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5)).pop() || '{}';
  const msg = JSON.parse(json);
  if (msg.error) throw new Error(msg.error.message || 'MCP error');
  return (msg.result?.content || []).map(c => c.text || '').join('\n');
}

let since = process.argv[2];
if (!since) since = (await call({})).match(/^since: (\S+)/m)?.[1];
let fails = 0;
for (;;) {
  try {
    const text = await call({ since, timeout_s: 50 });
    fails = 0;
    if (!text.includes('(nothing happened)')) {
      console.log(text);
      process.exit(0);
    }
    since = text.match(/^since: (\S+)/m)?.[1] || since;
  } catch (e) {
    // the table restarting: keep trying for a while, then wake the DM to say so
    if (++fails >= 20) {
      console.log(`Watcher: the table is not answering (${e.message}). since: ${since}`);
      process.exit(1);
    }
    await new Promise(r => setTimeout(r, 15000));
  }
}
