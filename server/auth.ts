// Config, login cookies and the login rate limit (ported from MithosPlayerBridge/bridge.mjs).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import { ROOT, writeAtomic } from './store.ts';

export interface Config {
  port: number;
  password: string; // the table password players type
  dmKey: string; // the DM's link carries this once (/dm?key=...)
  mcpToken: string; // bearer token for the AI's MCP endpoint
  streamKey: string; // the stream page's link carries this (/stream?key=...): read-only, what the party sees
  secret: string; // signs cookies
  campaign: string;
  tunnel: boolean;
  cloudflared: string; // path to cloudflared.exe, empty = look on PATH
}

function randomPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  const s = [...crypto.randomBytes(12)].map(x => abc[x % abc.length]).join('');
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

/** Reads verge.config.json, filling in and saving anything missing (so passwords stay the same). A missing file
 *  is made; one that can't be read throws and is left alone (never new keys over the DM's links and tokens). */
export function loadConfig(file = path.join(ROOT, 'verge.config.json')): Config {
  let saved: Partial<Config> = {};
  if (fs.existsSync(file)) {
    try {
      saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('not a JSON object');
    } catch (e) {
      throw new Error(`The config file ${file} could not be read (${(e as Error).message}). Fix it, or move it away to start with new keys and password.`);
    }
  }
  const cfg: Config = {
    port: 8090,
    password: randomPassword(),
    dmKey: crypto.randomBytes(16).toString('hex'),
    mcpToken: crypto.randomBytes(24).toString('hex'),
    streamKey: newStreamKey(),
    secret: crypto.randomBytes(32).toString('hex'),
    campaign: 'guild-of-last-resort',
    tunnel: false,
    cloudflared: '',
    ...saved,
  };
  if (JSON.stringify(cfg) !== JSON.stringify(saved)) writeConfig(file, cfg);
  return cfg;
}

/** Writes the config file atomically (server/store.ts writeAtomic). `patch` = fields to change in what is on disk
 *  now (the active campaign, a new stream key); throws when the file can't be read or written. */
export function writeConfig(file: string, cfg: object, patch = false) {
  const next = patch ? { ...JSON.parse(fs.readFileSync(file, 'utf8')), ...cfg } : cfg;
  writeAtomic(file, JSON.stringify(next, null, 2) + '\n');
}

/** A fresh stream key (the DM's "New link" makes another; the old link stops working). */
export const newStreamKey = () => crypto.randomBytes(16).toString('hex');

export const COOKIE = 'verge';
/** The stream page's own cookie, so a browser signed in as DM or player keeps that login next to it. */
export const STREAM_COOKIE = 'verge-stream';
const COOKIE_DAYS = 30;
/** stream: the spectator page (server/view.ts party view); it never acts. */
export type Who = { role: 'dm' } | { role: 'player'; id: string } | { role: 'stream' };

export function makeAuth(cfg: Config) {
  const sign = (exp: number, who: string) =>
    crypto.createHmac('sha256', cfg.secret).update(`${exp}\n${who}\n${cfg.password}`).digest('base64url');

  // the stream cookie also signs the current stream key: a new key (the DM's "New link") ends every old one
  const streamTag = () => `s:${cfg.streamKey}`;

  /** The signed cookie value for this login. */
  function token(who: Exclude<Who, { role: 'stream' }>) {
    const exp = Date.now() + COOKIE_DAYS * 864e5;
    const w = who.role === 'dm' ? 'dm' : `p:${who.id}`;
    return `${exp}.${w}.${sign(exp, w)}`;
  }

  const secureOf = (req: IncomingMessage) => (req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '');
  function cookie(req: IncomingMessage, who: Exclude<Who, { role: 'stream' }>) {
    return `${COOKIE}=${token(who)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_DAYS * 86400}${secureOf(req)}`;
  }
  /** The stream page's cookie (STREAM_COOKIE), set when /stream is opened with the right key. */
  function streamCookie(req: IncomingMessage) {
    const exp = Date.now() + COOKIE_DAYS * 864e5;
    return `${STREAM_COOKIE}=${exp}.s.${sign(exp, streamTag())}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_DAYS * 86400}${secureOf(req)}`;
  }

  const cookieOf = (req: IncomingMessage, name: string) => {
    let v = '';
    for (const part of String(req.headers.cookie || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === name) v = part.slice(i + 1).trim();
    }
    return v;
  };
  const signedOk = (exp: number, w: string, mac: string) => {
    const want = Buffer.from(sign(exp, w));
    const got = Buffer.from(mac);
    return want.length === got.length && crypto.timingSafeEqual(want, got);
  };

  /** Who this request belongs to, from its cookie; null when not logged in. */
  function who(req: IncomingMessage): Exclude<Who, { role: 'stream' }> | null {
    const [expStr, w, mac] = cookieOf(req, COOKIE).split('.');
    const exp = Number(expStr);
    if (!exp || exp < Date.now() || !w || !mac || !signedOk(exp, w, mac)) return null;
    return w === 'dm' ? { role: 'dm' } : w.startsWith('p:') ? { role: 'player', id: w.slice(2) } : null;
  }

  /** Does this request carry a valid stream cookie (for the current stream key)? */
  function streamOk(req: IncomingMessage) {
    const [expStr, w, mac] = cookieOf(req, STREAM_COOKIE).split('.');
    const exp = Number(expStr);
    return !!exp && exp >= Date.now() && w === 's' && !!mac && signedOk(exp, streamTag(), mac);
  }

  const same = (a: string, b: string) => {
    const x = Buffer.from(a), y = Buffer.from(b);
    return x.length === y.length && crypto.timingSafeEqual(x, y);
  };

  return {
    cookie, token, who, streamCookie, streamOk,
    checkPassword: (p: string) => same(p, cfg.password),
    checkDmKey: (k: string) => same(k, cfg.dmKey),
    checkMcp: (t: string) => same(t, cfg.mcpToken),
    checkStreamKey: (k: string) => !!cfg.streamKey && same(k, cfg.streamKey),
  };
}

/** The real client IP. Forwarded headers are only trusted from a local proxy (cloudflared). */
export function clientIp(req: IncomingMessage) {
  const peer = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (peer === '127.0.0.1' || peer === '::1') {
    const fwd = req.headers['cf-connecting-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0];
    if (fwd) return String(fwd).trim();
  }
  return peer;
}

// Failed logins: 5 per IP per 10 minutes, 50 overall per 10 minutes.
const WINDOW = 10 * 60_000;
const failures = new Map<string, number[]>();
let globalFailures: number[] = [];
export function loginBlocked(ip: string) {
  const now = Date.now();
  globalFailures = globalFailures.filter(t => now - t < WINDOW);
  const mine = (failures.get(ip) || []).filter(t => now - t < WINDOW);
  if (mine.length) failures.set(ip, mine);
  else failures.delete(ip);
  return mine.length >= 5 || globalFailures.length >= 50;
}
export function recordFailure(ip: string) {
  const now = Date.now();
  // forget IPs whose tries are all older than the window, so the map can't grow forever
  if (failures.size >= 1000) for (const [k, ts] of failures) if (!ts.some(t => now - t < WINDOW)) failures.delete(k);
  failures.set(ip, [...(failures.get(ip) || []), now].slice(-10));
  globalFailures.push(now);
  if (globalFailures.length > 100) globalFailures = globalFailures.slice(-100);
}
/** Tests: start without any recorded failures. */
export const resetFailures = () => (failures.clear(), (globalFailures = []));
/** How many IPs have failures on record (tests). */
export const failureCount = () => failures.size;

/** WebSockets must come from a page on this same site (stops other sites riding the cookie). */
export function originOk(req: IncomingMessage) {
  const origin = req.headers.origin;
  if (!origin) return true;
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return false;
  }
  const hosts = [req.headers.host, req.headers['x-forwarded-host']]
    .filter(Boolean)
    .flatMap(h => String(h).split(','))
    .map(h => h.trim());
  return hosts.includes(host);
}
