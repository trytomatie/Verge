// Claude Code Stop hook for a session running a Verge table as AI DM: it may not end its turn while the table
// is up unless the watcher (tools/dm/verge-dm-watch.mjs) runs in the background to wake it on the next event.
// Only sessions that used the Verge MCP tools are held; others stop as usual. Registered in
// .claude/settings.local.json (hooks.Stop). Never blocks twice in a row (stop_hook_active).
import fs from 'node:fs';
import net from 'node:net';
import { execFileSync } from 'node:child_process';

const input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
const done = () => process.exit(0);
if (input.stop_hook_active) done();

// a DM session: it called the Verge tools
let transcript = '';
try {
  transcript = fs.readFileSync(input.transcript_path, 'utf8');
} catch {
  done();
}
if (!transcript.includes('mcp__verge__')) done();

// the table is up
const port = Number(process.env.VERGE_PORT || 8090);
const up = await new Promise(r => {
  const s = net.connect({ host: '127.0.0.1', port }, () => (s.destroy(), r(true)));
  s.on('error', () => r(false));
  s.setTimeout(1500, () => (s.destroy(), r(false)));
});
if (!up) done();

// a watcher is already running
let watching = false;
try {
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', "(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*verge-dm-watch*' }).Count"], { encoding: 'utf8', timeout: 8000, windowsHide: true });
  watching = Number(out.trim()) > 0;
} catch {
  done(); // can't tell: don't hold the session
}
if (watching) done();

console.log(JSON.stringify({
  decision: 'block',
  reason: `The Verge table on port ${port} is running and nothing will wake you. Before ending your turn, start the watcher in the background (Bash with run_in_background: true): node C:/Users/Chris/RiderProjects/Verge/tools/dm/verge-dm-watch.mjs <since cursor from your last wait_for_events>. It exits with the events on the next thing that happens, which wakes you; then react and loop again. If the game is really over, say so to the user instead.`,
}));
