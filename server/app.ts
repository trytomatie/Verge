// Verge server: one process holds the game, serves the web app, talks WebSocket to every client and
// offers the AI an MCP endpoint. startServer() is the whole server; server/main.ts (the command line) and
// desktop/main.ts (the Windows app) call it. Every folder can be given; the defaults are the repo's.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ClientMsg, ServerMsg } from '../shared/protocol.ts';
import type { Actor, GameState } from '../shared/types.ts';
import { clientIp, COOKIE, loadConfig, loginBlocked, makeAuth, newStreamKey, originOk, recordFailure, writeConfig, type Who } from './auth.ts';
import { campaignStore } from './campaigns.ts';
import { pullCount, pullNew } from './pull.ts';
import { admitted, joinPlayer, leaveLobby, loginPlayer, requestJoin } from './lobby.ts';
import { createHub } from './events.ts';
import { createMcp } from './mcp.ts';
import { createAiDm, type AiDm } from './aidm.ts';
import { createSeatMcp } from './seat-mcp.ts';
import { createSeatStore } from './seats.ts';
import { staleJobIds } from './heavy.ts';
import { AUDIO_MAX_BYTES, listAudio, storeAudio } from './audio.ts';
import { MAP_MAX_BYTES, storeMap } from './scenes.ts';
import { kitOverlay, kitWalls, listKits, saveKitMask } from './kits.ts';
import { campaignDir, load, makeSaver, ROOT } from './store.ts';
import { createTable } from './table.ts';
import { settleSceneChange } from './sceneready.ts';
import { startTunnel, type Tunnel } from './tunnel.ts';
import { lanUrl } from './lan.ts';
import { dmKeyPage, pageLang } from './dmpage.ts';
import { createStream } from './stream.ts';
import { createTwitchChat, type TwitchChat } from './twitch-irc.ts';
import { eventFor, fightFor, tokenVisible, viewFor } from './view.ts';
import { packScene } from '../shared/grid.ts';
import { visionMatters } from '../shared/vision.ts';
import { sfxManifest } from './sfxbank.ts';
import { reviewRoute } from './review.ts';
import { cleaned } from './validate.ts';
import type { CatalogObject } from '../shared/objects.ts';
import { buildPackScene, listPacks, packFile, removePack } from './mappack.ts';

export interface ServerOptions {
  root?: string; // the folder the defaults below are in (the repo)
  configFile?: string; // verge.config.json
  savesDir?: string; // saves/
  campaignsDir?: string; // built-in campaign seeds: campaigns/<id>/campaign.json (in git, shipped)
  customCampaignsDir?: string; // the DM's own seeds, same shape (campaigns-custom/: never in git or the installer)
  distDir?: string; // the built client (vite build)
  assetsDir?: string; // assets/ (sprites, icons, UI)
  port?: number; // 0 = any free port
  campaign?: string;
  tunnel?: boolean; // start the Cloudflare tunnel right away
  dev?: boolean; // Vite middleware with live reload instead of distDir
  fresh?: boolean; // drop the campaign's save first (start from the seed)
  reviewsDir?: string; // dev review tool saves (default reviews/ in the repo, or env VERGE_REVIEWS_DIR)
  noTwitch?: boolean; // never connect to Twitch (tests; also env VERGE_NO_TWITCH=1): the test chat still works
  localOnly?: boolean; // preparing (Windows app Prepare): listen on 127.0.0.1 only, no tunnel, players can't log in
  prep?: boolean; // "preparing the scene" (settings.prep) on or off at the start, through the normal settings action; unset = as saved
}

export type Verge = Awaited<ReturnType<typeof startServer>>;

/** Starts the server; resolves once it listens (rejects with the listen error, e.g. EADDRINUSE). */
export async function startServer(opts: ServerOptions = {}) {
  const root = path.resolve(opts.root || ROOT);
  const dev = !!opts.dev;
  const cfgFile = path.resolve(opts.configFile || path.join(root, 'verge.config.json'));
  const cfg = loadConfig(cfgFile);
  if (opts.port !== undefined) cfg.port = opts.port;
  if (opts.campaign) cfg.campaign = opts.campaign;
  const localOnly = !!opts.localOnly;
  if (opts.tunnel && !localOnly) cfg.tunnel = true;
  if (localOnly) cfg.tunnel = false; // in memory only: the config keeps what the DM set
  const auth = makeAuth(cfg);
  const savesDir = path.resolve(opts.savesDir || path.join(root, 'saves'));
  const seedsDir = path.resolve(opts.campaignsDir || path.join(root, 'campaigns'));
  const customDir = path.resolve(opts.customCampaignsDir || path.join(root, 'campaigns-custom'));
  const seeds = customDir === seedsDir ? [seedsDir] : [seedsDir, customDir]; // a built-in id wins
  const distDir = path.resolve(opts.distDir || path.join(root, 'dist'));
  const assetsDir = path.resolve(opts.assetsDir || path.join(root, 'assets'));
  const reviewsDir = path.resolve(opts.reviewsDir || process.env.VERGE_REVIEWS_DIR || path.join(root, 'reviews'));
  if (opts.fresh) fs.rmSync(path.join(savesDir, cfg.campaign), { recursive: true, force: true });

  // the DM's "Saved" indicator: each write of the save goes to the DM's screens only (never to players)
  let lastSave: { ok: boolean; at: number } | null = null;
  const saved = (ok: boolean) => {
    lastSave = { ok, at: Date.now() };
    for (const [ws, who] of clients) if (who.role === 'dm') send(ws, { t: 'saved', ...lastSave });
  };
  const saverFor = (id: string) => makeSaver(id, savesDir, undefined, undefined, saved);
  let saver = saverFor(cfg.campaign);
  const campaigns = campaignStore(savesDir, seedsDir, customDir);
  const hub = createHub();
  const clients = new Map<WebSocket, Who>();
  // player ids from before a campaign switch -> their id in the open campaign (cookies carry the old one)
  // shortcut: in memory only; after a restart a player of another campaign logs in again.
  const moved = new Map<string, string>();
  // ... and approved name claims (server/lobby.ts loginPlayer): the claimant's id -> the player it plays as
  const resolve = (who: Who): Who => {
    if (who.role !== 'player' || table.state.players[who.id]) return who;
    const id = table.state.aliases?.[who.id] || moved.get(who.id);
    return id ? { role: 'player', id } : who;
  };
  /** Does this client get the table? The DM and the stream page always; players once the DM let them in (server/lobby.ts). */
  const seated = (who: Who) => who.role !== 'player' || admitted(table.state.players[who.id]);

  const send = (ws: WebSocket, m: ServerMsg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));
  let aiLink: GameState['aiLink']; // is an AI connected over MCP (listening / busy)? Not saved; the DM's view gets it
  let aiPresence: GameState['aiPresence'] = 'away'; // here / dozing / waking / away (server/presence.ts); everyone sees it
  // the app-run AI DM (server/aidm.ts), made once the port is known; while it listens or thinks it is a DM at the table
  let aidm: AiDm | undefined;
  const presenceNow = (): NonNullable<GameState['aiPresence']> => (aidm?.present() ? 'here' : aiPresence || 'away');
  // Clearly no DM: no DM page connected for DM_GRACE (a reload or a server restart doesn't count) and the AI DM
  // away (or switched off). Players can't attack or cast then (rules/combat.ts use).
  const DM_GRACE = 30_000;
  let dmLeftAt = Date.now();
  const dmAway = () =>
    ![...clients.values()].some(w => w.role === 'dm') && Date.now() - dmLeftAt > DM_GRACE && (table.state.settings.aiRole === 'off' || presenceNow() === 'away');
  const stateFor = (who: Who): GameState => {
    const p = table.state.settings.aiRole === 'off' ? undefined : presenceNow();
    const dmRun = aidm?.view();
    const v = who.role === 'dm' ? { ...viewFor(table.state, who), aiLink, aiPresence: p, stream: stream.view(), aiDm: dmRun?.status === 'off' ? undefined : dmRun } : { ...viewFor(table.state, who), aiPresence: p };
    return { ...v, scenes: Object.fromEntries(Object.entries(v.scenes).map(([id, sc]) => [id, packScene(sc)])) }; // big cell lists as run lengths (net.ts unpacks)
  };
  let broadcastQueued = false;
  // shortcut: sends each client its whole filtered state per change; switch to diffs if states get big.
  function broadcastState() {
    if (broadcastQueued) return;
    broadcastQueued = true;
    setImmediate(() => {
      broadcastQueued = false;
      settleSceneChange(table); // a player left: a scene change may wait for nobody now (server/sceneready.ts)
      for (let [ws, who] of clients) {
        try {
          const as = resolve(who);
          if (as !== who && as.role === 'player' && table.state.players[as.id]) {
            // an approved name claim: this socket now plays as the known player
            clients.set(ws, (who = as));
            const pl = table.state.players[as.id];
            pl.online = true;
            send(ws, { t: 'hello', you: { role: 'player', id: pl.id, name: pl.name } });
          }
          if (seated(who)) {
            send(ws, { t: 'state', s: stateFor(who) });
            continue;
          }
          // the lobby view: nothing of the table until the DM lets them in; denied or kicked = disconnected
          const p = who.role === 'player' ? table.state.players[who.id] : undefined;
          if (!p?.lobby) ws.close(4001, 'unknown player');
          else {
            send(ws, { t: 'lobby', status: p.lobby });
            if (p.lobby === 'denied') ws.close(4003, 'not let in');
          }
        } catch (e) {
          console.error(`[ws] could not send the state to ${who.role === 'player' ? `player ${who.id}` : who.role}:`, e); // the others still get theirs
        }
      }
    });
  }

  /** Only the DM's screens get a new state (the Twitch chat hooks change often; players see none of it). */
  let dmQueued = false;
  function broadcastDm() {
    if (dmQueued || broadcastQueued) return;
    dmQueued = true;
    setImmediate(() => {
      dmQueued = false;
      for (const [ws, who] of clients)
        if (who.role === 'dm')
          try {
            send(ws, { t: 'state', s: stateFor(who) });
          } catch (e) {
            console.error('[ws] could not send the state to the DM:', e);
          }
    });
  }

  // Streaming on Twitch (server/stream.ts): the chat hooks, and the read-only chat connection
  const noTwitch = !!opts.noTwitch || process.env.VERGE_NO_TWITCH === '1';
  let twitch: TwitchChat | null = null;
  const stream = createStream({
    table: () => table,
    hub,
    file: () => path.join(savesDir, cfg.campaign, 'stream.json'),
    onChange: broadcastDm,
    twitch: {
      connect: ch => {
        if (noTwitch) return 'Twitch is switched off on this server (test mode); use the test chat';
        return (twitch ||= createTwitchChat({ onChat: m => stream.chat(m), onStatus: () => stream.touch() })).connect(ch);
      },
      disconnect: () => twitch?.disconnect(),
      status: () => twitch?.status || { state: 'off' },
    },
  });
  /** Reads the campaign's channel if the DM left it connected; else lets go of Twitch. */
  function autoConnect() {
    const ch = table.state.settings.twitchChannel;
    if (!ch || !stream.saved.want || noTwitch) return void twitch?.disconnect();
    const now = twitch?.status;
    if (now && now.state !== 'off' && now.channel === ch) return; // reading it already
    stream.act({ role: 'dm' }, { type: 'streamConnect', channel: ch });
  }

  // an NPC's last line (talk end:true) stays up to be read, then the window closes for everyone (server/rules/talk.ts)
  let talkTimer: ReturnType<typeof setTimeout> | undefined, talkArmed = '';
  function armTalk(s: GameState) {
    const t = s.talk, key = t?.end && t.closeAt ? `${t.id}:${t.closeAt}` : '';
    if (key === talkArmed) return;
    talkArmed = key;
    clearTimeout(talkTimer);
    if (!key) return;
    talkTimer = setTimeout(() => void table.act({ role: 'dm' }, { type: 'talkExpire' }), Math.max(0, t!.closeAt! - Date.now()) + 50);
    talkTimer.unref();
  }
  const table = createTable(load(cfg.campaign, savesDir, seeds), {
    dmAway,
    onChange(s, action) {
      stream.observe(s, action); // fights for the chat's bets and cheers
      armTalk(s);
      // Out of combat a move changes only that token: send its position, not every client's whole state
      // (WASD walking sends several moves a second).
      if (action?.type === 'move' && !s.combat && !visionMatters(s.scenes[s.activeScene])) {
        saver.save(s);
        const tok = s.scenes[s.activeScene]?.tokens[String(action.token)];
        if (tok)
          for (const [ws, who] of clients)
            if (seated(who) && (who.role === 'dm' || tokenVisible(s, tok.id))) send(ws, { t: 'pos', token: tok.id, x: tok.x, y: tok.y, facing: tok.facing });
        return;
      }
      saver.save(s);
      broadcastState();
    },
    // per player: what their PCs see as it happens; sent only once the action went through (a refused one is silent)
    seeEvent(e) {
      const out: [WebSocket, ServerMsg][] = [];
      for (const [ws, who] of clients) {
        if (!seated(who)) continue;
        const ev = who.role === 'dm' ? e : eventFor(table.state, e, who);
        if (ev) out.push([ws, { t: 'ev', e: ev }]);
      }
      return () => {
        for (const [ws, m] of out) send(ws, m);
        hub.push('event', { event: e });
      };
    },
  });

  for (const p of Object.values(table.state.players)) p.online = false; // nobody is connected yet (a saved flag would hold up scene changes)
  // true: open with the players' curtain closed (settings.prep; the DM's "Curtain" switch opens it); false: open it to the players
  if (opts.prep !== undefined && !!table.state.settings.prep !== opts.prep) table.act({ role: 'dm' }, { type: 'settings', patch: { prep: opts.prep } });

  /* ---------------------------------------------------------------------- campaigns */

  /** Saves this campaign and opens another; connected players follow by name (the lobby is per campaign).
   *  loaded = a save state's game to open instead (the same campaign too: its game now was kept as a state first,
   *  so it is not saved over the file). */
  function switchCampaign(id: string, loaded?: GameState): { id: string } | string {
    if (!campaigns.exists(id)) return `No campaign "${id}"`;
    if (id === cfg.campaign && !loaded) return { id };
    for (const p of Object.values(table.state.players)) p.online = false;
    if (!loaded) {
      saver.save(table.state);
      saver.flush();
    }
    const s = loaded ?? load(id, savesDir, seeds);
    if (cfg.tunnel || tunnel) s.settings.approval = true; // the internet link is open: new names wait in this campaign too
    for (const [ws, w] of clients) {
      if (w.role !== 'player') continue;
      // a waiting claim on a known name (server/lobby.ts loginPlayer) must not become that name in the other campaign
      if (table.state.players[w.id]?.claims) {
        ws.close(4001, 'unknown player');
        continue;
      }
      const p = joinPlayer(s, table.state.players[w.id]?.name || '');
      p.online = true;
      moved.set(w.id, p.id);
      clients.set(ws, { role: 'player', id: p.id });
      send(ws, { t: 'hello', you: { role: 'player', id: p.id, name: p.name } });
    }
    stream.flush(); // the old campaign's stream.json, before the path changes
    cfg.campaign = id;
    saver = saverFor(id);
    try {
      writeConfig(cfgFile, { campaign: id }, true); // the next start opens it too
    } catch (e) {
      console.error('[campaigns] could not save the active campaign:', e);
    }
    table.replace(s); // saves and broadcasts
    stream.reload(); // its own chat hooks, leaderboard and channel
    autoConnect();
    hub.push('action', { who: 'DM', role: 'dm', action: loaded ? { type: 'loadState', id } : { type: 'switchCampaign', id } });
    console.log(`Verge: ${loaded ? 'loaded a save state of' : 'switched to'} ${s.campaign.name}`);
    return { id };
  }

  /** POST /api/campaigns { op, ... } (DM only). */
  function campaignOp(b: any): object | string {
    const id = String(b.id || '');
    if (b.op === 'create') return campaigns.create(b.name, b.template ? String(b.template) : undefined);
    if (b.op === 'switch') return switchCampaign(id);
    if (b.op === 'duplicate') {
      if (id === cfg.campaign) saver.flush();
      return campaigns.duplicate(id, b.name);
    }
    if (b.op === 'delete') return b.confirm === true ? campaigns.remove(id, cfg.campaign) : 'Confirm the delete';
    if (b.op === 'restore') return campaigns.restore(id, cfg.campaign); // a reset campaign's old save back
    if (b.op === 'import') return campaigns.importFrom(b.data, b.name);
    // "add what's new" from a campaign's seed into the open game (server/pull.ts): preview, then do it
    if (b.op === 'pullPreview' || b.op === 'pull') {
      const from = String(b.from || '');
      const seed = campaigns.seedGame(from);
      if (typeof seed === 'string') return seed;
      const files = campaigns.pullFiles(from, cfg.campaign, true);
      const added = pullNew(structuredClone(table.state), seed);
      if (b.op === 'pullPreview') return { added, files };
      if (!pullCount(added) && !files.length) return 'Nothing new in that campaign';
      saver.flush();
      const kept = campaigns.saveState(cfg.campaign, `Before adding from ${seed.campaign.name}`, table.state); // one click back
      if (typeof kept === 'string') return kept;
      campaigns.pullFiles(from, cfg.campaign);
      const s = structuredClone(table.state);
      pullNew(s, seed);
      table.replace(s); // saves and broadcasts
      hub.push('action', { who: 'DM', role: 'dm', action: { type: 'pullCampaign', from } });
      return { added, files };
    }
    // save states (server/campaigns.ts): every answer carries the campaign's list
    const withStates = (r: object | string) => {
      if (typeof r === 'string') return r;
      const states = campaigns.states(id);
      return typeof states === 'string' ? states : { ...r, states };
    };
    if (b.op === 'states') return withStates({});
    if (b.op === 'saveState') return withStates(campaigns.saveState(id, b.name, id === cfg.campaign ? table.state : undefined));
    if (b.op === 'renameState') return withStates(campaigns.renameState(id, String(b.state || ''), b.name));
    if (b.op === 'deleteState') return withStates(campaigns.deleteState(id, String(b.state || '')));
    if (b.op === 'loadState') {
      const sid = String(b.state || '');
      if (id !== cfg.campaign) return withStates(campaigns.loadState(id, sid, cfg.campaign));
      const s = campaigns.stateGame(id, sid);
      if (typeof s === 'string') return s;
      saver.flush();
      const kept = campaigns.keepBeforeLoad(id, table.state, sid); // the game now: one click back
      if (typeof kept === 'string') return kept;
      return withStates(switchCampaign(id, s));
    }
    return 'Unknown campaign operation';
  }

  /** assets/sprites/index.json plus the open campaign's sprites/index.json (built-in ids win). Each entry gets
   *  `v` = its PNG's file time: the PNGs are cached for an hour, so a redrawn sheet loads as `<id>.png?v=` and
   *  never pairs the new index (cell sizes) with an old cached image. */
  function spriteIndex(): { id: string; v?: string }[] {
    const read = (f: string): { id: string }[] => {
      try {
        const l = JSON.parse(fs.readFileSync(f, 'utf8'));
        return Array.isArray(l) ? l : [];
      } catch {
        return [];
      }
    };
    const base = read(path.join(assetsDir, 'sprites', 'index.json'));
    const have = new Set(base.map(s => s.id));
    const version = (dir: string) => (s: { id: string }) => {
      try {
        return { ...s, v: fs.statSync(path.join(dir, `${s.id}.png`)).mtimeMs.toString(36).replace('.', '') };
      } catch {
        return s;
      }
    };
    const out = base.map(version(path.join(assetsDir, 'sprites')));
    for (const own of ownSpriteDirs()) {
      const add = read(path.join(own, 'index.json')).filter(s => s && typeof s.id === 'string' && !have.has(s.id));
      for (const s of add) have.add(s.id);
      out.push(...add.map(version(own)));
    }
    return out;
  }
  /** The open campaign's sprite folders: its seed folder's, then its save's (a copy keeps the sprites there). */
  const ownSpriteDirs = () => [path.join(campaignDir(cfg.campaign, seeds), 'sprites'), path.join(savesDir, cfg.campaign, 'sprites')];

  /** Writes the game and the stream's file now; false when the game save failed (logged; it is retried). */
  function flush() {
    try {
      stream.flush();
    } catch (e) {
      console.error('[stream] could not write stream.json:', e);
    }
    return saver.flush();
  }

  const actorOf = (who: Exclude<Who, { role: 'stream' }>): Actor => (who.role === 'dm' ? { role: 'dm' } : { role: 'player', id: who.id });

  /* ------------------------------------------------------------------------- stream */

  /** A new stream key: saved to the config file, and every open stream page is let go (its link is dead). */
  function rotateStreamKey() {
    cfg.streamKey = newStreamKey();
    try {
      writeConfig(cfgFile, { streamKey: cfg.streamKey }, true);
    } catch (e) {
      console.error('[stream] could not save the new stream key:', e);
    }
    for (const [ws, w] of clients) if (w.role === 'stream') ws.close(4002, 'stream link changed');
    return cfg.streamKey;
  }

  /* --------------------------------------------------------------------------- http */

  const TYPES: Record<string, string> = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
    '.woff2': 'font/woff2', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.ico': 'image/x-icon',
  };
  /** What /c/ hands to players: a campaign's pictures and sounds, never its state, campaign.json or notes. No SVG:
   *  it can carry script, and an imported campaign brings files nobody checked (nothing ships or uploads SVG). */
  const PUBLIC_MEDIA = /\.(png|jpe?g|webp|gif|mp3|ogg|wav)$/i;

  /** Serves a file from inside `base`; false if it isn't there (or tries to leave `base`). */
  function serveFile(res: http.ServerResponse, base: string, rel: string, cache = 'no-cache') {
    let name: string;
    try {
      name = decodeURIComponent(rel);
    } catch {
      return false; // a broken %-escape
    }
    const file = path.resolve(base, '.' + path.posix.normalize('/' + name));
    if (!file.startsWith(path.resolve(base) + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
    res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': cache, 'x-content-type-options': 'nosniff' });
    fs.createReadStream(file)
      .on('error', e => {
        console.error('[http] could not read', file, e);
        res.destroy(); // headers are out: cut the response short
      })
      .pipe(res);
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

  /** The file behind a /c/ URL (a map picture for view_map): the seed folder first, then the uploads, like /c/ serves. */
  const mapFile = (url: string) => {
    const rel = decodeURIComponent(url.replace(/^\/c\//, '').split('?')[0]);
    if (!url.startsWith('/c/') || rel.split(/[\\/]/).includes('..')) return undefined;
    return [campaignDir(cfg.campaign, seeds), path.join(savesDir, cfg.campaign)].map(d => path.join(d, rel)).find(f => fs.existsSync(f) && fs.statSync(f).isFile());
  };
  // the object catalog (assets/objects/catalog.json): read again when the file changes
  let objCache: { at: number; list: CatalogObject[] } = { at: -1, list: [] };
  const objectCatalog = (): CatalogObject[] => {
    const f = path.join(assetsDir, 'objects', 'catalog.json');
    try {
      const at = fs.statSync(f).mtimeMs;
      if (at !== objCache.at) objCache = { at, list: (JSON.parse(fs.readFileSync(f, 'utf8')).objects || []).filter((o: CatalogObject) => o && typeof o.id === 'string' && typeof o.file === 'string') };
    } catch {
      objCache = { at: -1, list: [] };
    }
    return objCache.list;
  };
  const mcp = createMcp({ table, hub, auth, mapFile, stream, objectCatalog, packDir: () => path.join(savesDir, cfg.campaign, 'mappacks'), campaigns:{ list: () => campaigns.list(), active: () => cfg.campaign, create: (n, t) => campaigns.create(n, t), switchTo: switchCampaign }, storeMap: (bytes, name) => storeMap(path.join(savesDir, cfg.campaign, 'maps'), bytes, name), onLink: l => ((aiLink = l), broadcastState()), onPresence: p => ((aiPresence = p), broadcastState()) });
  // AI player seats (server/seats.ts, server/seat-mcp.ts): keys in a file next to the saves, never in the state
  const seatMcp = createSeatMcp({ table, hub, seats: createSeatStore(path.join(savesDir, 'ai-seats.json')), campaign: () => cfg.campaign, touched: () => (saver.save(table.state), broadcastState()) });
  // Heavy AI mode: a job whose worker disconnected or went quiet goes back to waiting (server/heavy.ts).
  const staleTimer = setInterval(() => {
    for (const id of staleJobIds(table.state, n => mcp.sessions.lastOfWorker(n), Date.now())) table.act({ role: 'dm' }, { type: 'jobRetry', id });
  }, 30_000);
  staleTimer.unref();
  armTalk(table.state); // a saved game with an ending line still up
  let vite: import('vite').ViteDevServer | null = null;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://x');
    const p = url.pathname;
    try {
      if (p === '/mcp/player' || p.startsWith('/mcp/player/')) return await seatMcp(req, res); // AI player seats
      if (p === '/mcp' || p.startsWith('/mcp/')) return await mcp(req, res);

      if (p === '/api/login' && req.method === 'POST') {
        const ip = clientIp(req);
        if (!originOk(req)) return json(res, 403, { error: 'Wrong origin' });
        if (localOnly) return json(res, 403, { error: 'The DM is preparing; the table is not open yet', errorKey: 'err.preparing' });
        if (loginBlocked(ip)) return json(res, 429, { error: 'Too many tries, wait a few minutes', errorKey: 'err.tooManyTries' });
        const b = await body(req, 10_000);
        if (!auth.checkPassword(String(b.password || ''))) {
          recordFailure(ip);
          return json(res, 401, { error: 'Wrong password', errorKey: 'err.wrongPassword' });
        }
        const s = table.state;
        const before = JSON.stringify([s.players, s.queue]);
        // a known name needs that player's own cookie; otherwise it is refused while they're here, or waits for the DM
        const had = auth.who(req), mine = had?.role === 'player' ? resolve(had) : undefined;
        const player = loginPlayer(s, String(b.name || ''), mine?.role === 'player' ? mine.id : undefined); // shortcut: outside act(); no undo step for joins
        if (player === 'taken') return json(res, 409, { error: 'That name is already at the table', errorKey: 'err.nameTaken' });
        if (player === 'reserved') return json(res, 400, { error: 'That name is kept for the DM and the game: pick another', errorKey: 'err.nameReserved' });
        if (JSON.stringify([s.players, s.queue]) !== before) {
          hub.push('action', { who: player.name, action: { type: 'join', waiting: !!player.lobby } });
          broadcastState();
          saver.save(s);
        }
        return json(res, 200, { ok: true, waiting: !!player.lobby, id: player.id }, { 'set-cookie': auth.cookie(req, { role: 'player', id: player.id }) });
      }
      // dev review tool (server/review.ts): screenshot + marks into reviews/; 404 without --dev
      // dev only, from this machine only: write the save now (a restart script calls it before stopping the server, which
      // on Windows can't catch a kill; the save is otherwise written 1 s after the last change)
      if (p === '/api/dev/flush') {
        const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '');
        if (!dev || !local || req.method !== 'POST') return json(res, 404, { error: 'Not found' });
        const ok = flush();
        return json(res, ok ? 200 : 500, { ok });
      }
      if (p === '/api/dev/review') return await reviewRoute(req, res, { enabled: dev, dir: reviewsDir, originOk, repo: root, loggedIn: r => !!auth.who(r) || auth.streamOk(r) });
      // the OBS overlay (no login: a browser source has none): only what the stream shows anyway (server/stream.ts)
      if (p === '/api/overlay') return json(res, 200, stream.overlay());
      if (p === '/overlay') {
        if (vite) {
          req.url = '/overlay.html' + url.search;
          return vite.middlewares(req, res);
        }
        if (!serveFile(res, distDir, 'overlay.html')) res.writeHead(500).end('Run `npm run build` first (or start with --dev)');
        return;
      }
      if (p === '/api/logout' && req.method === 'POST') return json(res, 200, { ok: true }, { 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` });

      if (p === '/dm') {
        // without the right key: a page in the browser's language on where the DM link comes from (server/dmpage.ts)
        const ip = clientIp(req), key = url.searchParams.get('key') || '';
        const page = (status: number, why: 'missing' | 'wrong' | 'blocked') =>
          void res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" })
            .end(dmKeyPage(pageLang(req.headers['accept-language']), why));
        if (loginBlocked(ip)) return page(429, 'blocked');
        if (!key) return page(403, 'missing'); // no guess, so no failed try
        if (!auth.checkDmKey(key)) {
          recordFailure(ip);
          return page(403, 'wrong');
        }
        res.writeHead(302, { location: '/', 'set-cookie': auth.cookie(req, { role: 'dm' }) }).end();
        return;
      }

      // the stream page (OBS): the right key sets its own cookie (STREAM_COOKIE, next to any DM / player login)
      // and serves the app, which shows the party view (client/src/stream/); a wrong key gets nothing
      if (p === '/stream') {
        const ip = clientIp(req);
        const key = url.searchParams.get('key');
        if (key !== null ? loginBlocked(ip) || !auth.checkStreamKey(key) : !auth.streamOk(req)) {
          if (key !== null) recordFailure(ip);
          res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }).end('Wrong stream key');
          return;
        }
        res.setHeader('set-cookie', auth.streamCookie(req));
        if (vite) return vite.middlewares(req, res);
        if (!serveFile(res, distDir, 'index.html')) res.writeHead(500).end('Run `npm run build` first (or start with --dev)');
        return;
      }

      const login = auth.who(req);
      const who = login && resolve(login);
      if (p === '/api/session') {
        if (!who) return json(res, 401, { campaign: table.state.campaign.name });
        const s = table.state;
        return json(res, 200, {
          role: who.role,
          player: who.role === 'player' ? s.players[who.id] : undefined,
          campaign: s.campaign.name,
          // DM extras: the links to hand out
          ...(who.role === 'dm' ? { mcpToken: cfg.mcpToken, password: cfg.password, publicUrl, lanUrl: homeLink(), localOnly } : {}),
        });
      }
      // the DM uploads a map picture (raw body, ?name=); it lands in the save folder and is served under /c/maps/
      if (p === '/api/maps' && req.method === 'POST') {
        if (who?.role !== 'dm' || !originOk(req)) return json(res, 403, { error: 'DM only' });
        const r = storeMap(path.join(savesDir, cfg.campaign, 'maps'), await rawBody(req, MAP_MAX_BYTES), url.searchParams.get('name') || 'map');
        return typeof r === 'string' ? json(res, 400, { error: r }) : json(res, 200, r);
      }
      // map paint packs (server/mappack.ts, DM only): list, a pack's files, the painting back (builds the scene), delete
      if (p.startsWith('/api/mappacks')) {
        if (who?.role !== 'dm' || !originOk(req)) return json(res, 403, { error: 'DM only' });
        const dir = path.join(savesDir, cfg.campaign, 'mappacks'), id = url.searchParams.get('id') || '';
        if (p === '/api/mappacks') return json(res, 200, listPacks(dir));
        if (p === '/api/mappacks/file') {
          const f = packFile(dir, id, url.searchParams.get('f') || '');
          return f && serveFile(res, path.dirname(f), path.basename(f)) ? undefined : json(res, 404, { error: 'No such file' });
        }
        if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
        if (p === '/api/mappacks/delete') return removePack(dir, id) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'No such paint pack' });
        if (p === '/api/mappacks/paint') {
          const r = await buildPackScene(dir, id, await rawBody(req, MAP_MAX_BYTES), {
            store: (bytes, name) => storeMap(path.join(savesDir, cfg.campaign, 'maps'), bytes, name),
            act: a => table.act({ role: 'dm' }, a as Parameters<typeof table.act>[1]),
            catalog: objectCatalog(),
            activate: url.searchParams.get('activate') === '1',
          });
          return typeof r === 'string' ? json(res, 400, { error: r }) : json(res, 200, r);
        }
        return json(res, 404, { error: 'Not found' });
      }
      // tile kits (DM only, server/kits.ts): list, and save an edited mask (raw PNG body, ?id=&layer=collision|over)
      if (p === '/api/kits' || p === '/api/kits/mask') {
        if (who?.role !== 'dm' || !originOk(req)) return json(res, 403, { error: 'DM only' });
        const dir = path.join(savesDir, cfg.campaign, 'kits');
        if (p === '/api/kits') return json(res, 200, listKits(dir));
        if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
        const id = url.searchParams.get('id') || '', layer = url.searchParams.get('layer') || '';
        const r = saveKitMask(dir, id, layer, await rawBody(req, MAP_MAX_BYTES));
        if (typeof r === 'string') return json(res, 400, { error: r });
        // every scene built from this kit follows: new walls (collision) or a redrawn overlay (covers characters)
        const scenes: string[] = [];
        for (const sc of Object.values(table.state.scenes)) {
          if (sc.kit?.id !== id) continue;
          if (layer === 'collision') {
            const walls = await kitWalls(dir, sc).catch((e: Error) => e.message);
            if (typeof walls !== 'string' && table.act({ role: 'dm' }, { type: 'walls', scene: sc.id, set: walls }).ok) scenes.push(sc.id);
          } else {
            const png = await kitOverlay(dir, sc).catch((e: Error) => e.message);
            const m = typeof png === 'string' ? png : storeMap(path.join(savesDir, cfg.campaign, 'maps'), png, `${sc.id}-over`);
            if (typeof m !== 'string' && table.act({ role: 'dm' }, { type: 'sceneUpdate', id: sc.id, over: m.url }).ok) scenes.push(sc.id);
          }
        }
        return json(res, 200, { ...r, scenes });
      }
      // campaigns (DM only): list, create/switch/duplicate/delete/import, export as one JSON with its files
      if (p === '/api/campaigns' || p === '/api/campaigns/export') {
        if (who?.role !== 'dm' || !originOk(req)) return json(res, 403, { error: 'DM only' });
        if (p === '/api/campaigns/export') {
          const id = url.searchParams.get('id') || cfg.campaign;
          if (id === cfg.campaign) saver.flush();
          const r = campaigns.exportOf(id);
          return typeof r === 'string' ? json(res, 404, { error: r }) : json(res, 200, r, { 'content-disposition': `attachment; filename="${id}.verge.json"` });
        }
        const r = req.method === 'POST' ? campaignOp(await body(req, 100e6)) : {};
        return typeof r === 'string' ? json(res, 400, { error: r }) : json(res, 200, { ...r, active: cfg.campaign, list: campaigns.list() });
      }
      // AI player seats (DM only): list with keys and status, add / relabel / new key / remove (server/seat-mcp.ts)
      if (p === '/api/seats') {
        if (who?.role !== 'dm' || !originOk(req)) return json(res, 403, { error: 'DM only' });
        const r = seatMcp.api(req.method || 'GET', req.method === 'POST' ? await body(req, 10_000) : {});
        return typeof r === 'string' ? json(res, 400, { error: r }) : json(res, 200, r);
      }
      // the app-run AI DM (DM only): settings, the CLI check, status, Wake (server/aidm.ts api)
      if (p === '/api/aidm') {
        if (who?.role !== 'dm' || !originOk(req) || !aidm) return json(res, 403, { error: 'DM only' });
        const r = await aidm.api(req.method || 'GET', req.method === 'POST' ? await body(req, 10_000) : {});
        return typeof r === 'string' ? json(res, 400, { error: r }) : json(res, 200, r);
      }
      // the DM's own music and ambience: upload (raw body, ?name=) and list; served under /c/audio/
      if (p === '/api/audio') {
        if (who?.role !== 'dm' || !originOk(req)) return json(res, 403, { error: 'DM only' });
        const dir = path.join(savesDir, cfg.campaign, 'audio');
        if (req.method !== 'POST') return json(res, 200, listAudio(dir));
        const r = storeAudio(dir, await rawBody(req, AUDIO_MAX_BYTES), url.searchParams.get('name') || 'track');
        return typeof r === 'string' ? json(res, 400, { error: r }) : json(res, 200, r);
      }
      // the stream link (DM only): read the key, or make a new one (the old link stops working)
      if (p === '/api/stream') {
        if (who?.role !== 'dm' || !originOk(req)) return json(res, 403, { error: 'DM only' });
        const b = req.method === 'POST' ? await body(req, 10_000) : {};
        return json(res, 200, { key: b.op === 'rotate' ? rotateStreamKey() : cfg.streamKey, publicUrl });
      }
      // the internet link (DM only): GET reads it, POST {op:'open'|'close'} starts or stops the Cloudflare tunnel.
      // The link shows up a few seconds after open (url stays '' until cloudflared reports it).
      if (p === '/api/tunnel') {
        if (who?.role !== 'dm' || !originOk(req)) return json(res, 403, { error: 'DM only' });
        const b = req.method === 'POST' ? await body(req, 1_000) : {};
        if (b.op === 'open') (tunnelMissing = false), openTunnel(undefined, () => (tunnelMissing = true));
        else if (b.op === 'close') closeTunnel();
        return json(res, 200, { running: !!tunnel, url: publicUrl, missing: tunnelMissing });
      }
      if (p.startsWith('/c/')) {
        if (!(who && seated(who)) && !auth.streamOk(req)) return void res.writeHead(401).end();
        // pictures and sound only: the folders also hold state.json, campaign.json and the DM's notes (.md)
        if (!PUBLIC_MEDIA.test(p)) return void res.writeHead(404).end();
        // seed files (campaigns/<id>/), then uploads (saves/<id>/)
        if (serveFile(res, campaignDir(cfg.campaign, seeds), p.slice(3), 'max-age=3600')) return;
        if (serveFile(res, path.join(savesDir, cfg.campaign), p.slice(3), 'max-age=3600')) return;
        return void res.writeHead(404).end();
      }
      // token sprites: the built-in list plus the open campaign's own (<seed>/sprites/, then saves/<id>/sprites/: index.json + <id>.png)
      // shortcut: public like the rest of /assets/, and a client fetches the list once (reload after a switch).
      if (p === '/assets/sprites/index.json') return json(res, 200, spriteIndex());
      if (p === '/assets/sfx/index.json') return json(res, 200, sfxManifest(path.join(assetsDir, 'sfx'))); // live: samples dropped in count after a reload
      if (p.startsWith('/assets/') && serveFile(res, assetsDir, p.slice(8), 'max-age=3600')) return;
      if (p.startsWith('/assets/sprites/') && ownSpriteDirs().some(d => serveFile(res, d, p.slice(16), 'max-age=3600'))) return;

      if (vite) return vite.middlewares(req, res);
      if (p !== '/' && serveFile(res, distDir, p, 'max-age=86400')) return;
      if (!serveFile(res, distDir, 'index.html')) res.writeHead(500).end('Run `npm run build` first (or start with --dev)');
    } catch (err) {
      console.error('[http]', p, err);
      if (!res.headersSent) json(res, 500, { error: 'Server error' });
    }
  });

  /* ---------------------------------------------------------------------- websocket */

  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
  server.on('upgrade', (req, socket, head) => {
    const u = new URL(req.url || '/', 'http://x');
    if (u.pathname !== '/ws') return; // vite's HMR socket handles its own
    // ?as=stream: the stream page, by its own cookie (the same browser may also be signed in as DM)
    const login = u.searchParams.get('as') === 'stream' ? (auth.streamOk(req) ? ({ role: 'stream' } as const) : null) : auth.who(req);
    if (!login || !originOk(req)) return void socket.destroy();
    const who: Who = login.role === 'stream' ? login : resolve(login);
    wss.handleUpgrade(req, socket, head, ws => {
      clients.set(ws, who);
      const pl = who.role === 'player' ? table.state.players[who.id] : undefined;
      if (who.role === 'player' && !pl) return void ws.close(4001, 'unknown player');
      if (pl) pl.online = true;
      if (pl && requestJoin(table.state, pl)) saver.save(table.state); // still waiting: their request is back in the queue
      send(ws, { t: 'hello', you: { role: who.role, id: pl?.id, name: pl?.name } });
      if (seated(who)) send(ws, { t: 'state', s: stateFor(who) });
      if (who.role === 'dm' && lastSave) send(ws, { t: 'saved', ...lastSave });
      broadcastState(); // a waiting player gets the lobby view from here
      ws.on('message', raw => {
        let m: ClientMsg;
        try {
          m = JSON.parse(String(raw));
          if (!m || typeof m !== 'object') return;
        } catch {
          return;
        }
        const w = clients.get(ws); // may change with a campaign switch
        if (m.t === 'ping') return void send(ws, { t: 'pong' }); // net.ts keeps the link alive with these
        if (m.t === 'fight' && typeof m.id === 'number') {
          // fight replay: reading only, so not an action (nothing changes, nobody else gets a state)
          const f = w && seated(w) ? fightFor(table.state, String(m.fight), w) : undefined;
          return void send(ws, f ? { t: 'res', id: m.id, ok: true, data: f } : { t: 'res', id: m.id, ok: false, error: 'That fight is no longer kept', errorKey: 'replay.gone' });
        }
        if (m.t !== 'act' || !m.a || typeof m.a.type !== 'string') return;
        if (w?.role === 'stream') return void (m.id !== undefined && send(ws, { t: 'res', id: m.id, ok: false, error: 'The stream only watches' })); // read-only
        if (!w || !seated(w)) return void (m.id !== undefined && send(ws, { t: 'res', id: m.id, ok: false, error: 'Waiting for the DM', errorKey: 'lobby.waiting' })); // in the lobby: no actions
        if (stream.owns(m.a.type)) { // the Stream tab: the chat hooks, not the table (and not news for the AI)
          const r = stream.act(actorOf(w), m.a);
          if (m.id !== undefined) send(ws, { t: 'res', id: m.id, ...r });
          return;
        }
        const r = table.act(actorOf(w), m.a);
        if (r.ok) hub.push('action', { who: w.role === 'player' ? table.state.players[w.id]?.name : 'DM', role: w.role, ...(w.role === 'player' ? { pid: w.id } : {}), action: cleaned(m.a) }); // as the handler saw it (server/validate.ts)
        if (m.id !== undefined) send(ws, { t: 'res', id: m.id, ...r });
      });
      ws.on('close', () => {
        const w = clients.get(ws);
        clients.delete(ws);
        if (w?.role === 'dm') dmLeftAt = Date.now();
        const p = w?.role === 'player' ? table.state.players[w.id] : undefined;
        if (p && ![...clients.values()].some(x => x.role === 'player' && x.id === p.id)) {
          p.online = false;
          if (leaveLobby(table.state, p.id)) saver.save(table.state); // gone while waiting: no Let in for a closed page
        }
        broadcastState();
      });
    });
  });

  /* -------------------------------------------------------------------------- start */

  let publicUrl = '';
  let tunnelMissing = false; // the last open found no cloudflared
  let tunnel: Tunnel | null = null;
  if (dev) {
    const { createServer } = await import('vite');
    vite = await createServer({ configFile: path.join(root, 'vite.config.ts'), server: { middlewareMode: true, hmr: { server } }, appType: 'spa' });
  }
  const loopbackOnly = !!(cfg.tunnel || localOnly); // nobody else in the home network reaches it then
  try {
    await new Promise<void>((ok, fail) => {
      server.once('error', fail);
      server.listen(cfg.port, loopbackOnly ? '127.0.0.1' : '0.0.0.0', () => {
        server.off('error', fail);
        ok();
      });
    });
  } catch (e) {
    // not listening (e.g. the port is taken): let go of what started already, the Windows app may try again
    clearInterval(staleTimer);
    clearTimeout(talkTimer);
    stream.stop();
    seatMcp.stop();
    wss.close();
    await vite?.close();
    throw e;
  }
  const port = (server.address() as import('node:net').AddressInfo).port;
  // The app-run AI DM: off unless <savesDir>/ai-dm.json switches it on (the AI tab). Its runs reach /mcp on this
  // machine with the MCP token (in their environment / a config file in a private temp folder, never on the
  // command line). VERGE_NO_AI_CLI=1 (the e2e server) runs no real CLI.
  const aidmScratch = path.join(os.tmpdir(), `verge-aidm-${crypto.randomBytes(6).toString('hex')}`);
  aidm = createAiDm({
    file: path.join(savesDir, 'ai-dm.json'),
    scratch: aidmScratch,
    url: () => `http://127.0.0.1:${port}/mcp?name=app-dm`, // mcp.ts APP_DM: instructions and look_at_table leave the session rules out
    token: () => cfg.mcpToken,
    state: () => table.state,
    feed: mcp.appDm,
    endTurn: t => void table.act({ role: 'ai' }, { type: 'nextTurn', stuck: t.why }), // runs left the AI's turn open twice: the table goes on, the DM's log says why
    onChange: broadcastState, // the DM's status card, and the presence everyone sees
    noRealCli: process.env.VERGE_NO_AI_CLI === '1',
    usageFile: () => path.join(savesDir, cfg.campaign, 'ai-dm-usage.json'), // tokens per run, kept with the campaign (DM only)
    logDir: () => path.join(savesDir, cfg.campaign, 'ai-dm-logs'),
  });
  const unlistenAidm = hub.listen(() => aidm?.poke());
  const local = `http://localhost:${port}`;
  /** The link for players in the home network ('' when they can't reach the table), read again each time: a laptop may change networks. */
  const homeLink = () => lanUrl(port, loopbackOnly);
  console.log(`Verge: ${table.state.campaign.name}`);
  if (localOnly) console.log(`  Preparing: this PC only, players can't join yet`);
  else if (homeLink()) console.log(`  Players: ${homeLink()}   password: ${cfg.password}   (on this PC: ${local})`);
  else console.log(`  Players: ${local}   password: ${cfg.password}`);
  console.log(`  DM:      ${local}/dm?key=${cfg.dmKey}`);
  console.log(`  AI MCP:  ${local}/mcp   (Bearer token in verge.config.json, shown on the DM's Connect AI page)`);
  campaigns.list(); // warns about an id that is both built-in and custom

  /** Opens the Cloudflare link for players (again: nothing). onMissing: cloudflared isn't installed. */
  function openTunnel(onUrl?: (url: string) => void, onMissing?: () => void) {
    if (tunnel || localOnly) return; // preparing: nobody from outside
    // over the internet anyone with the link may try: new names wait for the DM, every time the link opens
    // (the DM may switch it off again while it runs)
    if (!table.state.settings.approval) table.act({ role: 'dm' }, { type: 'settings', patch: { approval: true } });
    tunnel = startTunnel(
      cfg,
      local,
      url => {
        publicUrl = url;
        console.log(`  Internet: ${url}   (players use this link)`);
        broadcastState();
        onUrl?.(url);
      },
      () => {
        tunnel?.stop();
        tunnel = null;
        onMissing?.();
      },
    );
  }
  function closeTunnel() {
    tunnel?.stop();
    tunnel = null;
    publicUrl = '';
  }
  if (cfg.tunnel) openTunnel();
  autoConnect(); // the Twitch chat, if the DM left it connected

  let stopped: Promise<void> | null = null;
  return {
    url: local,
    /** Started with localOnly (preparing): this PC only, no players. */
    localOnly,
    port,
    cfg,
    cfgFile,
    savesDir,
    campaignsDir: seedsDir,
    customCampaignsDir: customDir,
    /** The internet link while the tunnel runs, else ''. */
    publicUrl: () => publicUrl,
    /** The home-network link for players, '' when they can't reach it there (server/lan.ts). */
    lanUrl: homeLink,
    tunnel: { open: openTunnel, close: closeTunnel, running: () => !!tunnel },
    campaigns: { list: () => campaigns.list(), active: () => cfg.campaign, switchTo: switchCampaign },
    /** The DM's login cookie value (cookie name: COOKIE), for a window that should open signed in. */
    dmCookie: () => auth.token({ role: 'dm' }),
    /** Writes the save (and stream.json) now; false when the save failed. The crash handlers call it. */
    flush,
    /** Saves the game, then closes every connection and the port. */
    stop(): Promise<void> {
      stopped ??= (async () => {
        closeTunnel();
        clearInterval(staleTimer);
        clearTimeout(talkTimer);
        unlistenAidm();
        aidm?.stop(); // a run going now is stopped with its process tree
        fs.rmSync(aidmScratch, { recursive: true, force: true });
        twitch?.disconnect();
        stream.stop(); // writes its stream.json
        seatMcp.stop();
        saver.flush();
        for (const ws of clients.keys()) ws.terminate();
        wss.close();
        await vite?.close();
        await new Promise<void>(ok => {
          server.close(() => ok());
          server.closeAllConnections();
        });
      })();
      return stopped;
    },
  };
}
