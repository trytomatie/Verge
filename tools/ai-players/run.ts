// AI player seats runner (npm run ai-players): plays each configured seat as a loop of short, fresh,
// non-interactive CLI runs, one per turn. Between turns no model runs: the runner long-polls the server's
// /mcp/player/peek (cheap) and starts the CLI only when the seat is needed (its turn, a dialogue answer, a
// reaction, someone speaking to it). The character's notes (remember / recall) carry over between runs.
//
//   node tools/ai-players/run.ts [--config tools/ai-players/players.json] [--once] [--only Wen] [--wait 60]
//
// --once: each seat plays at most one turn (waiting up to --wait seconds for one), then the runner exits.
// Config: tools/ai-players/players.example.json (copy it to players.json, which git ignores: it holds keys).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildTurn, resolveCommand, UNTESTED, type SeatConfig } from './adapters.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export interface RunnerConfig {
  server: string; // http://localhost:8090 (the Verge server; the runner adds /mcp/player)
  scratch?: string; // where each seat gets its empty working folder and logs (default: the system temp folder)
  turnTimeoutS?: number; // a CLI run longer than this is stopped (default 300)
  seats: SeatConfig[];
}

type Peek = { seated: boolean; name?: string; wake: string[]; turn: { mine: boolean; open: boolean; stamp: number } };
type Word = 'waiting' | 'thinking' | 'acted' | 'error';

export function turnPrompt(name: string, still = false): string {
  if (still)
    return `You are playing ${name} in a D&D 5e game on Verge (the "verge" tools). It is still your turn in the fight from before: call look, finish your turn (move, attack, cast or use_action), then call end_turn last, on its own. Call the tools one at a time. Use only the verge tools, then stop.`;
  return [
    `You are playing ${name} in a D&D 5e game on Verge (the "verge" tools). This run is one turn.`,
    '1. Call wait_for_my_turn first.',
    '2. If it says nothing needs you, stop at once.',
    `3. Otherwise act as ${name}, in character. In a fight on your turn: move, attack, cast or use_action, then end_turn. When someone speaks to you, answer with say, or choose for dialogue options. For a reaction offer, use react.`,
    '4. If something is worth keeping for later turns (a plan, a promise, a clue), call remember.',
    '5. Then stop. Keep it quick. Use only the verge tools.',
    'Call the tools one at a time and read each result before the next (a refusal tells you what to do instead). In a fight, call end_turn last, on its own, after your other actions have worked.',
  ].join('\n');
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const stamp = () => new Date().toTimeString().slice(0, 8);
const short = (s: string, n = 160) => { const x = s.replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 3) + '...' : x; };

/** Runs one CLI turn; resolves with its exit code and output (stopped after `timeoutS`). */
function runCli(seat: SeatConfig, url: string, prompt: string, dir: string, timeoutS: number): Promise<{ code: number | null; out: string; timedOut: boolean }> {
  fs.mkdirSync(dir, { recursive: true });
  const turn = buildTurn(seat, { url, prompt, dir });
  const { cmd, args } = resolveCommand(turn.cmd, turn.args);
  return new Promise(res => {
    let out = '', timedOut = false;
    const child = spawn(cmd, args, { cwd: turn.cwd, env: { ...process.env, ...turn.env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32' && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill('SIGKILL');
    }, timeoutS * 1000);
    child.stdout.on('data', d => (out += d));
    child.stderr.on('data', d => (out += d));
    child.on('error', e => {
      clearTimeout(timer);
      res({ code: -1, out: out + `\n${e.message}`, timedOut });
    });
    child.on('close', code => {
      clearTimeout(timer);
      fs.writeFileSync(path.join(dir, 'last-run.log'), `$ ${cmd} ${args.map(a => (a.includes(seat.key) ? '<key>' : a)).join(' ')}\n\n${out}`);
      res({ code, out, timedOut });
    });
    child.stdin.end(turn.stdin);
  });
}

/** One seat's loop. `once`: play at most one turn, waiting up to `waitS` for it. */
export async function playSeat(cfg: RunnerConfig, seat: SeatConfig, opts: { once?: boolean; waitS?: number; log?: (line: string) => void; until?: () => boolean } = {}) {
  const base = cfg.server.replace(/\/+$/, '');
  const url = `${base}/mcp/player`;
  const dir = path.join(cfg.scratch || path.join(os.tmpdir(), 'verge-ai-players'), seat.name.replace(/[^\w-]/g, '_'));
  const log = opts.log || ((l: string) => console.log(l));
  const tag = `${seat.name} (${seat.cli}${seat.model ? ' ' + seat.model : ''})`;
  let word: Word = 'waiting', note = '';
  const say = (w: Word, text = '') => {
    word = w;
    note = w === 'error' ? short(text, 200) : '';
    log(`${stamp()} ${tag}: ${w}${text ? ` - ${short(text)}` : ''}`);
  };
  const peek = async (timeoutS: number, extra: object = {}): Promise<Peek> => {
    const r = await fetch(`${url}/peek`, { method: 'POST', headers: { authorization: `Bearer ${seat.key}`, 'content-type': 'application/json' }, body: JSON.stringify({ timeout_s: timeoutS, status: word, note, ...extra }) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  };
  /** Ends a turn the model left open (as the player: the same end_turn tool). */
  const endTurn = async () => {
    const c = new Client({ name: 'verge-ai-players', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${seat.key}` } } }));
    try {
      const r: any = await c.callTool({ name: 'end_turn', arguments: {} });
      return r.content.map((x: any) => x.text).join(' ');
    } finally {
      await c.close();
    }
  };
  if (UNTESTED.has(seat.cli)) log(`${stamp()} ${tag}: note - the ${seat.cli} adapter is untested`);
  let fails = 0, stuck = 0;
  let next: Peek | undefined; // what the check right after a run found: acted on without waiting
  let openStamp = -1, openRuns = 0; // a fight turn the model left open: up to 2 more runs, then end_turn
  const gaveUp = new Set<number>(); // turns ended (or tried) by the runner: never run again for them
  const deadline = Date.now() + (opts.waitS ?? 60) * 1000;
  say('waiting');
  for (;;) {
    if (opts.until?.()) return { played: false };
    let p: Peek;
    if (next) (p = next), (next = undefined);
    else
      try {
        p = await peek(opts.once ? Math.max(0, Math.min(50, (deadline - Date.now()) / 1000)) : 40);
      } catch (e) {
        fails++;
        say('error', `server: ${(e as Error).message}`);
        if (opts.once) return { played: false, error: (e as Error).message };
        await sleep(Math.min(120, 5 * 2 ** Math.min(5, fails - 1)) * 1000);
        continue;
      }
    if (!p.seated) {
      if ((word as Word) !== 'error') say('error', 'this seat is not at the table (the DM gave the PC to someone else)');
      if (opts.once) return { played: false, error: 'not seated' };
      await sleep(15_000);
      continue;
    }
    let still = false;
    if (!p.wake.length) {
      if (!p.turn.open || gaveUp.has(p.turn.stamp)) {
        if (opts.once && Date.now() >= deadline) return { played: false };
        continue;
      }
      if (p.turn.stamp !== openStamp) (openStamp = p.turn.stamp), (openRuns = 0);
      if (openRuns >= 2) {
        gaveUp.add(p.turn.stamp); // two runs and still not ended: end it so the table goes on
        try {
          say('acted', `ended the turn: ${await endTurn()}`);
        } catch (e) {
          say('error', `could not end the turn: ${(e as Error).message}`);
        }
        continue;
      }
      openRuns++;
      still = true;
    }
    say('thinking', still ? 'finishing its turn' : p.wake.join(' '));
    const r = await runCli(seat, url, turnPrompt(p.name || seat.name, still), dir, cfg.turnTimeoutS ?? 300);
    if (r.code !== 0 || r.timedOut) {
      fails++;
      say('error', r.timedOut ? `the turn took too long (over ${cfg.turnTimeoutS ?? 300} s)` : `exit ${r.code}: ${r.out.trim().split('\n').slice(-3).join(' ')}`);
    } else {
      fails = 0;
      say('acted', r.out.trim().split('\n').filter(Boolean).slice(-2).join(' '));
    }
    // a run that didn't take what it was called for (it never called wait_for_my_turn) would start again at once
    let after: Peek | undefined;
    try {
      after = await peek(0);
    } catch {}
    if (after && after.wake.length && after.wake.join() === p.wake.join()) {
      stuck++;
      if (stuck >= 2) {
        await peek(0, { skip: true }).catch(() => {}); // twice not taken: hand it over without a model
        stuck = 0;
        after = undefined;
      }
    } else stuck = 0;
    if (opts.once) return { played: true, code: r.code, out: r.out };
    if (after && (after.wake.length || (after.turn.open && !gaveUp.has(after.turn.stamp)))) next = after;
    if (fails) await sleep(Math.min(120, 5 * 2 ** Math.min(5, fails - 1)) * 1000);
  }
}

function readConfig(file: string): RunnerConfig {
  if (!fs.existsSync(file)) {
    console.error(`No config at ${file}. Copy tools/ai-players/players.example.json to players.json and put in the seat keys from the DM's AI players card.`);
    process.exit(1);
  }
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8')) as RunnerConfig;
  if (!cfg.server || !Array.isArray(cfg.seats)) throw new Error(`${file}: needs "server" and "seats"`);
  for (const s of cfg.seats) if (!s.key || s.key.includes('paste')) throw new Error(`${file}: seat ${s.name} has no key`);
  return cfg;
}

async function main() {
  const argv = process.argv.slice(2);
  const opt = (k: string) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  const cfg = readConfig(path.resolve(opt('--config') || path.join(HERE, 'players.json')));
  const only = opt('--only')?.toLowerCase();
  const seats = cfg.seats.filter(s => !only || s.name.toLowerCase() === only);
  if (!seats.length) throw new Error('No seats to play');
  const once = argv.includes('--once');
  console.log(`Verge AI players: ${seats.map(s => `${s.name} (${s.cli})`).join(', ')} at ${cfg.server}${once ? ' (one turn each)' : ' (Ctrl+C stops)'}`);
  const results = await Promise.all(seats.map(s => playSeat(cfg, s, { once, waitS: Number(opt('--wait') || 60) })));
  if (once) console.log(JSON.stringify(results.map((r, i) => ({ seat: seats[i].name, played: r?.played, error: (r as any)?.error })), null, 0));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(e => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
