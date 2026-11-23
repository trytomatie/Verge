// Verge server: one process holds the game, serves the web app, talks WebSocket to every client and
// offers the AI an MCP endpoint.
// `node server/main.ts [--dev] [--tunnel] [--port N] [--config file] [--saves dir] [--fresh] [--campaign id]`
// --config/--saves/--fresh let tests and tools run a throwaway table (--fresh starts from the campaign seed).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMsg, ServerMsg } from '../shared/protocol.ts';
import type { Actor } from '../shared/types.ts';
import { clientIp, loadConfig, loginBlocked, makeAuth, originOk, recordFailure, type Who } from './auth.ts';
import { createHub } from './events.ts';
import { createMcp } from './mcp.ts';
import { MAP_MAX_BYTES, storeMap } from './scenes.ts';
import { campaignDir, load, makeSaver, ROOT } from './store.ts';
import { createTable, newId } from './table.ts';
import { startTunnel } from './tunnel.ts';
import { eventFor, tokenVisible, viewFor } from './view.ts';

const argv = process.argv.slice(2);
const arg = (f: string) => (argv.includes(f) ? argv[argv.indexOf(f) + 1] : undefined);
const dev = argv.includes('--dev');
const cfg = loadConfig(arg('--config') && path.resolve(arg('--config')!));
if (arg('--port')) cfg.port = Number(arg('--port'));
if (arg('--campaign')) cfg.campaign = arg('--campaign')!;
if (argv.includes('--tunnel')) cfg.tunnel = true;
const auth = makeAuth(cfg);
const savesDir = path.resolve(arg('--saves') || path.join(ROOT, 'saves'));
if (argv.includes('--fresh')) fs.rmSync(path.join(savesDir, cfg.campaign), { recursive: true, force: true });

const saver = makeSaver(cfg.campaign, savesDir);
const hub = createHub();
const clients = new Map<WebSocket, Who>();

const send = (ws: WebSocket, m: ServerMsg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));
let broadcastQueued = false;
// shortcut: sends each client its whole filtered state per change; switch to diffs if states get big.
function broadcastState() {
  if (broadcastQueued) return;
  broadcastQueued = true;
  setImmediate(() => {
    broadcastQueued = false;
    for (const [ws, who] of clients) send(ws, { t: 'state', s: viewFor(table.state, who) });
  });
}

const table = createTable(load(cfg.campaign, savesDir), {
  onChange(s, action) {
    // Out of combat a move changes only that token: send its position, not every client's whole state
    // (WASD walking sends several moves a second).
    if (action?.type === 'move' && !s.combat) {
      saver.save(s);
      const tok = s.scenes[s.activeScene]?.tokens[String(action.token)];
      if (tok)
        for (const [ws, who] of clients)
          if (who.role === 'dm' || tokenVisible(s, tok.id)) send(ws, { t: 'pos', token: tok.id, x: tok.x, y: tok.y, facing: tok.facing });
      return;
    }
    saver.save(s);
    broadcastState();
  },
  onEvent(e) {
    const pe = eventFor(table.state, e);
    for (const [ws, who] of clients) {
      const out = who.role === 'dm' ? e : pe;
      if (out) send(ws, { t: 'ev', e: out });
    }
    hub.push('event', { event: e });
  },
});

const actorOf = (who: Who): Actor => (who.role === 'dm' ? { role: 'dm' } : { role: 'player', id: who.id });

/* --------------------------------------------------------------------------- http */

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ico': 'image/x-icon',
};

/** Serves a file from inside `base`; false if it isn't there (or tries to leave `base`). */
function serveFile(res: http.ServerResponse, base: string, rel: string, cache = 'no-cache') {
  const file = path.resolve(base, '.' + path.posix.normalize('/' + decodeURIComponent(rel)));
  if (!file.startsWith(path.resolve(base) + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': cache });
  fs.createReadStream(file).pipe(res);
  return true;
}

function json(res: http.ServerResponse, code: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

async function body(req: http.IncomingMessage, limit = 1e6): Promise<any> {
  let s = '';
  for await (const chunk of req) {
    s += chunk;
    if (s.length > limit) throw new Error('too big');
  }
  return s ? JSON.parse(s) : {};
}

/** The raw request body; past `limit` bytes the rest is drained and a buffer one byte too long comes back
 *  (storeMap refuses it). */
async function rawBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let n = 0;
  for await (const chunk of req) {
    n += chunk.length;
    if (n <= limit) parts.push(chunk);
  }
  return n > limit ? Buffer.alloc(limit + 1) : Buffer.concat(parts);
}

const mcp = createMcp({ table, hub, auth, storeMap: (bytes, name) => storeMap(path.join(savesDir, cfg.campaign, 'maps'), bytes, name) });
let vite: import('vite').ViteDevServer | null = null;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://x');
  const p = url.pathname;
  try {
    if (p === '/mcp' || p.startsWith('/mcp/')) return await mcp(req, res);

    if (p === '/api/login' && req.method === 'POST') {
      const ip = clientIp(req);
      if (loginBlocked(ip)) return json(res, 429, { error: 'Too many tries, wait a few minutes', errorKey: 'err.tooManyTries' });
      const b = await body(req, 10_000);
      if (!auth.checkPassword(String(b.password || ''))) {
        recordFailure(ip);
        return json(res, 401, { error: 'Wrong password', errorKey: 'err.wrongPassword' });
      }
      const name = String(b.name || '').trim().slice(0, 30) || 'Player';
      const s = table.state;
      let player = Object.values(s.players).find(pl => pl.name.toLowerCase() === name.toLowerCase());
      if (!player) {
        player = { id: newId('p'), name };
        s.players[player.id] = player; // shortcut: added outside act(); no undo step for joins
        hub.push('action', { who: name, action: { type: 'join' } });
        broadcastState();
        saver.save(s);
      }
      return json(res, 200, { ok: true }, { 'set-cookie': auth.cookie(req, { role: 'player', id: player.id }) });
    }

    if (p === '/dm') {
      if (!auth.checkDmKey(url.searchParams.get('key') || '')) {
        recordFailure(clientIp(req));
        res.writeHead(403).end('Wrong DM key');
        return;
      }
      res.writeHead(302, { location: '/', 'set-cookie': auth.cookie(req, { role: 'dm' }) }).end();
      return;
    }

    const who = auth.who(req);
    if (p === '/api/session') {
      if (!who) return json(res, 401, { campaign: table.state.campaign.name });
      const s = table.state;
      return json(res, 200, {
        role: who.role,
        player: who.role === 'player' ? s.players[who.id] : undefined,
        campaign: s.campaign.name,
        // DM extras: the links to hand out
        ...(who.role === 'dm' ? { mcpToken: cfg.mcpToken, password: cfg.password, publicUrl } : {}),
      });
    }
    // the DM uploads a map picture (raw body, ?name=); it lands in the save folder and is served under /c/maps/
    if (p === '/api/maps' && req.method === 'POST') {
      if (who?.role !== 'dm' || !originOk(req)) return json(res, 403, { error: 'DM only' });
      const r = storeMap(path.join(savesDir, cfg.campaign, 'maps'), await rawBody(req, MAP_MAX_BYTES), url.searchParams.get('name') || 'map');
      return typeof r === 'string' ? json(res, 400, { error: r }) : json(res, 200, r);
    }
    if (p.startsWith('/c/')) {
      if (!who) return void res.writeHead(401).end();
      // seed files (campaigns/<id>/), then uploads (saves/<id>/)
      if (serveFile(res, campaignDir(cfg.campaign), p.slice(3), 'max-age=3600')) return;
      if (serveFile(res, path.join(savesDir, cfg.campaign), p.slice(3), 'max-age=3600')) return;
      return void res.writeHead(404).end();
    }
    if (p.startsWith('/assets/') && serveFile(res, path.join(ROOT, 'assets'), p.slice(8), 'max-age=3600')) return;

    if (vite) return vite.middlewares(req, res);
    if (p !== '/' && serveFile(res, path.join(ROOT, 'dist'), p, 'max-age=86400')) return;
    if (!serveFile(res, path.join(ROOT, 'dist'), 'index.html')) res.writeHead(500).end('Run `npm run build` first (or start with --dev)');
  } catch (err) {
    console.error('[http]', p, err);
    if (!res.headersSent) json(res, 500, { error: 'Server error' });
  }
});

/* ---------------------------------------------------------------------- websocket */

const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url || '/', 'http://x').pathname !== '/ws') return; // vite's HMR socket handles its own
  const who = auth.who(req);
  if (!who || !originOk(req)) return void socket.destroy();
  wss.handleUpgrade(req, socket, head, ws => {
    clients.set(ws, who);
    const pl = who.role === 'player' ? table.state.players[who.id] : undefined;
    if (who.role === 'player' && !pl) return void ws.close(4001, 'unknown player');
    if (pl) pl.online = true;
    send(ws, { t: 'hello', you: { role: who.role, id: pl?.id, name: pl?.name } });
    send(ws, { t: 'state', s: viewFor(table.state, who) });
    broadcastState();
    ws.on('message', raw => {
      let m: ClientMsg;
      try {
        m = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (m.t !== 'act' || !m.a || typeof m.a.type !== 'string') return;
      const r = table.act(actorOf(who), m.a);
      if (r.ok) hub.push('action', { who: pl?.name || 'DM', role: who.role, action: m.a });
      if (m.id !== undefined) send(ws, { t: 'res', id: m.id, ...r });
    });
    ws.on('close', () => {
      clients.delete(ws);
      if (pl && ![...clients.values()].some(w => w.role === 'player' && w.id === pl.id)) pl.online = false;
      broadcastState();
    });
  });
});

/* -------------------------------------------------------------------------- start */

let publicUrl = '';
if (dev) {
  const { createServer } = await import('vite');
  vite = await createServer({ configFile: path.join(ROOT, 'vite.config.ts'), server: { middlewareMode: true, hmr: { server } }, appType: 'spa' });
}
server.listen(cfg.port, cfg.tunnel ? '127.0.0.1' : '0.0.0.0', () => {
  const local = `http://localhost:${cfg.port}`;
  console.log(`Verge: ${table.state.campaign.name}`);
  console.log(`  Players: ${local}   password: ${cfg.password}`);
  console.log(`  DM:      ${local}/dm?key=${cfg.dmKey}`);
  console.log(`  AI MCP:  ${local}/mcp   (Bearer token in verge.config.json, shown on the DM's Connect AI page)`);
  if (cfg.tunnel)
    startTunnel(cfg, local, url => {
      publicUrl = url;
      console.log(`  Internet: ${url}   (players use this link)`);
    });
});

for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    saver.flush();
    process.exit(0);
  });
