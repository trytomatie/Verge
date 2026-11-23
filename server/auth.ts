// Config, login cookies and the login rate limit (ported from MithosPlayerBridge/bridge.mjs).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import { ROOT } from './store.ts';

export interface Config {
  port: number;
  password: string; // the table password players type
  dmKey: string; // the DM's link carries this once (/dm?key=...)
  mcpToken: string; // bearer token for the AI's MCP endpoint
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

/** Reads verge.config.json, filling in and saving anything missing (so passwords stay the same). */
export function loadConfig(file = path.join(ROOT, 'verge.config.json')): Config {
  let saved: Partial<Config> = {};
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {}
  const cfg: Config = {
    port: 8090,
    password: randomPassword(),
    dmKey: crypto.randomBytes(16).toString('hex'),
    mcpToken: crypto.randomBytes(24).toString('hex'),
    secret: crypto.randomBytes(32).toString('hex'),
    campaign: 'guild-of-last-resort',
    tunnel: false,
    cloudflared: '',
    ...saved,
  };
  if (JSON.stringify(cfg) !== JSON.stringify(saved)) fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
  return cfg;
}

export const COOKIE = 'verge';
const COOKIE_DAYS = 30;
export type Who = { role: 'dm' } | { role: 'player'; id: string };

export function makeAuth(cfg: Config) {
  const sign = (exp: number, who: string) =>
    crypto.createHmac('sha256', cfg.secret).update(`${exp}\n${who}\n${cfg.password}`).digest('base64url');

  /** The signed cookie value for this login. */
  function token(who: Who) {
    const exp = Date.now() + COOKIE_DAYS * 864e5;
    const w = who.role === 'dm' ? 'dm' : `p:${who.id}`;
    return `${exp}.${w}.${sign(exp, w)}`;
  }

  function cookie(req: IncomingMessage, who: Who) {
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return `${COOKIE}=${token(who)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_DAYS * 86400}${secure}`;
  }

  /** Who this request belongs to, from its cookie; null when not logged in. */
  function who(req: IncomingMessage): Who | null {
    let v = '';
    for (const part of String(req.headers.cookie || '').split(';')) {
      const i = part.indexOf('=');
      if (i > 0 && part.slice(0, i).trim() === COOKIE) v = part.slice(i + 1).trim();
    }
    const [expStr, w, mac] = v.split('.');
    const exp = Number(expStr);
    if (!exp || exp < Date.now() || !w || !mac) return null;
    const want = Buffer.from(sign(exp, w));
    const got = Buffer.from(mac);
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
    return w === 'dm' ? { role: 'dm' } : w.startsWith('p:') ? { role: 'player', id: w.slice(2) } : null;
  }

  const same = (a: string, b: string) => {
    const x = Buffer.from(a), y = Buffer.from(b);
    return x.length === y.length && crypto.timingSafeEqual(x, y);
  };

  return { cookie, token, who, checkPassword: (p: string) => same(p, cfg.password), checkDmKey: (k: string) => same(k, cfg.dmKey), checkMcp: (t: string) => same(t, cfg.mcpToken) };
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
  failures.set(ip, mine);
  return mine.length >= 5 || globalFailures.length >= 50;
}
export function recordFailure(ip: string) {
  const now = Date.now();
  failures.set(ip, [...(failures.get(ip) || []), now]);
  globalFailures.push(now);
}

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
