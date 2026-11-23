// A headless table client for testing: logs in as a player (or the DM), sends actions, prints events.
//   node tools/bot.ts [--url http://localhost:8090] [--config verge.config.json] [--dm | --name Bot] [--quiet] [commands...]
// Commands (given as arguments, one per argument, or typed line by line when none are given):
//   claim char=Zib              any action: <type> key=value ...  (values: JSON if it parses, else text;
//   move token=Zib x=4 y=5        token/char/targets accept names, resolved against the current state)
//   use char=Zib action=fire-bolt targets=Kobold
//   state                       a compact summary of what this client sees
//   hotbar [char]               the hotbar entries (needs shared/hotbar.ts)
//   sleep 500                   wait (ms)
//   quit
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import WebSocket from 'ws';
import type { Action, ServerMsg } from '../shared/protocol.ts';
import type { GameState } from '../shared/types.ts';
import { unpackScene } from '../shared/grid.ts';

const argv = process.argv.slice(2);
const opt = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
const flags = new Set(['--url', '--config', '--name']);
const cmds = argv.filter((a, i) => !a.startsWith('--') && !flags.has(argv[i - 1]));
const cfgFile = path.resolve(opt('--config') || 'verge.config.json');
const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
const base = opt('--url') || `http://localhost:${cfg.port}`;
const quiet = argv.includes('--quiet');

async function login(base: string, cfg: { password: string; dmKey: string }, who: { dm: true } | { name: string }) {
  const r = 'dm' in who
    ? await fetch(`${base}/dm?key=${cfg.dmKey}`, { redirect: 'manual' })
    : await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: who.name, password: cfg.password }) });
  const cookie = r.headers.get('set-cookie')?.split(';')[0];
  if (!cookie) throw new Error(`login failed: ${r.status} ${await r.text()}`);
  return cookie;
}

let state: GameState | null = null;
let n = 0;
const waiting = new Map<number, (m: any) => void>();

const cookie = await login(base, cfg, argv.includes('--dm') ? { dm: true } : { name: opt('--name') || 'Bot' });
const ws = new WebSocket(base.replace(/^http/, 'ws') + '/ws', { headers: { cookie } });
const firstState = new Promise<void>(res => {
  ws.on('message', raw => {
    const m: ServerMsg = JSON.parse(String(raw));
    if (m.t === 'state') {
      state = { ...m.s, scenes: Object.fromEntries(Object.entries(m.s.scenes).map(([id, sc]) => [id, unpackScene(sc)])) }; // big scenes come packed
      res();
    } else if (m.t === 'res') {
      waiting.get(m.id)?.(m);
      waiting.delete(m.id);
    } else if (m.t === 'ev' && !quiet) console.log('event', JSON.stringify(m.e));
    else if (m.t === 'hello') console.log('hello', JSON.stringify(m.you));
  });
});
ws.on('close', (code, why) => (console.log(`closed ${code} ${why}`), process.exit(code === 1000 ? 0 : 1)));
await firstState;

/** Name -> id for tokens and characters (exact or unique prefix, case-insensitive). */
function resolve(key: string, v: unknown): unknown {
  if (!state || typeof v !== 'string') return v;
  const s = state;
  const tokens = Object.values(s.scenes[s.activeScene]?.tokens || {});
  const tname = (t: (typeof tokens)[0]) => (t.charId ? s.characters[t.charId]?.sheet.name : t.name) || '';
  const find = <T>(list: T[], id: (x: T) => string, name: (x: T) => string) => {
    const q = v.toLowerCase();
    return list.find(x => id(x) === v) || list.find(x => name(x).toLowerCase() === q) || (list.filter(x => name(x).toLowerCase().startsWith(q)).length === 1 ? list.find(x => name(x).toLowerCase().startsWith(q)) : undefined);
  };
  if (key === 'token' || key === 'targets') return find(tokens, t => t.id, tname)?.id ?? v;
  if (key === 'char') return find(Object.values(s.characters), c => c.id, c => c.sheet.name)?.id ?? v;
  return v;
}

function parse(line: string): Action {
  const [type, ...rest] = line.trim().split(/\s+(?=\w+=)/);
  const a: Action = { type };
  for (const kv of rest) {
    const i = kv.indexOf('=');
    const k = kv.slice(0, i), raw = kv.slice(i + 1);
    let v: unknown;
    try {
      v = JSON.parse(raw);
    } catch {
      v = raw;
    }
    if (k === 'targets') v = (Array.isArray(v) ? v : String(v).split(',')).map(x => resolve('targets', x));
    else v = resolve(k, v);
    a[k] = v;
  }
  return a;
}

function summary(s: GameState) {
  const sc = s.scenes[s.activeScene];
  const lines = [`scene ${sc?.name} ${sc?.grid.cols}x${sc?.grid.rows}${s.combat ? `  combat round ${s.combat.round}, turn ${s.combat.turn}` : ''}`];
  for (const t of Object.values(sc?.tokens || {})) {
    const c = t.charId ? s.characters[t.charId] : undefined;
    lines.push(`  ${t.id.padEnd(14)} ${(c?.sheet.name || t.name || '?').padEnd(22)} (${t.x},${t.y}) hp ${c ? `${c.sheet.hp.cur}/${c.sheet.hp.max}` : '-'} ${c?.conditions.join(',') || ''}${t.hidden ? ' hidden' : ''}`);
  }
  lines.push(...s.log.slice(-6).map(e => `  log: ${e.who ? e.who + ': ' : ''}${e.text}`));
  if (s.queue.length) lines.push(...s.queue.map(q => `  queue ${q.id}: ${q.kind} ${q.text}`));
  return lines.join('\n');
}

async function run(line: string) {
  if (!line.trim()) return;
  const [word, arg1] = line.trim().split(/\s+/);
  if (word === 'quit') return ws.close(1000), void 0;
  if (word === 'sleep') return new Promise(r => setTimeout(r, Number(arg1) || 500));
  if (word === 'state') return void console.log(summary(state!));
  if (word === 'hotbar') {
    const { hotbarOf } = await import('../shared/hotbar.ts');
    const me = Object.values(state!.characters).find(c => c.player && state!.players[c.player]?.name === (opt('--name') || 'Bot'));
    const id = arg1 ? (resolve('char', arg1) as string) : me?.id;
    const hb = hotbarOf(state!, id!);
    return void console.log(hb.entries.map(e => `  ${e.id.padEnd(18)} ${e.name} [${e.cost}, ${e.target}${e.disabled ? `, ${e.disabled}` : ''}]`).join('\n'));
  }
  const a = parse(line);
  const id = ++n;
  ws.send(JSON.stringify({ t: 'act', id, a }));
  const r = await new Promise<any>(res => waiting.set(id, res));
  await new Promise(res => setTimeout(res, 30)); // let the state broadcast arrive
  console.log(r.ok ? `ok ${a.type}${r.data !== undefined ? ' ' + JSON.stringify(r.data) : ''}` : `refused ${a.type}: ${r.error}`);
}

if (cmds.length) {
  for (const c of cmds) await run(c);
  ws.close(1000);
} else {
  const rl = readline.createInterface({ input: process.stdin });
  for await (const line of rl) await run(line);
  ws.close(1000);
}
