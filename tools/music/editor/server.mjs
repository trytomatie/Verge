// The song editor: a local page to see every note of a song, play it with the real soundfont instruments, edit
// notes (saved to tools/music/edits/<id>.json, which the build applies), mark sections and send feedback to
// Claude (feedback.json, see wait.mjs). The page reloads a song live when its code or edits change.
//   node tools/music/editor/server.mjs [port]     then open http://localhost:18300
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { TRACKS } from '../../../shared/audio.ts';
import { play } from '../engine.mjs';

const run = promisify(execFile);
const HERE = import.meta.dirname, MUSIC = path.join(HERE, '..'), SONGS_DIR = path.join(MUSIC, 'songs');
const EDITS = path.join(MUSIC, 'edits'), CACHE = path.join(HERE, '.cache');
const FEEDBACK = path.join(HERE, 'feedback.json'), REVIEWS = path.join(HERE, 'reviews.json');
const PORT = +(process.argv[2] || 18300);
for (const d of [EDITS, CACHE, path.join(CACHE, 'samples'), path.join(CACHE, 'songs'), path.join(CACHE, 'renders')]) fs.mkdirSync(d, { recursive: true });

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const mtime = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };

// track id -> [song file, variant], from build.mjs so the two never disagree
const variants = () => Object.fromEntries([...fs.readFileSync(path.join(MUSIC, 'build.mjs'), 'utf8')
  .matchAll(/'([a-z-]+)': \['([a-z-]+)', '([a-z]+)'\]/g)].map(m => [m[1], [m[2], m[3]]]));
function songList() {
  const en = fs.readFileSync(path.join(MUSIC, '..', '..', 'shared', 'i18n', 'en.ts'), 'utf8');
  const files = fs.readdirSync(SONGS_DIR).filter(f => f.endsWith('.mjs')).map(f => f.slice(0, -4));
  const reviews = readJson(REVIEWS, {}), V = variants();
  return [...TRACKS.map(t => ({ id: t.id, use: t.use, group: t.icon })),
    ...files.filter(f => !TRACKS.some(t => t.id === f)).map(f => ({ id: f, use: '', group: 'new' }))].map(t => {
    const [song] = V[t.id] || [t.id], src = fs.readFileSync(path.join(SONGS_DIR, `${song}.mjs`), 'utf8');
    const ops = readJson(path.join(EDITS, `${t.id}.json`), []);
    return { ...t, song, name: en.match(new RegExp(`'track\\.${t.id}': ['"](.+?)['"],`))?.[1] || src.match(/^\/\/ "([^"]+)"/)?.[1] || t.id,
      use: t.use || (src.match(/^\/\/ "[^"]+": ([^.]+)/)?.[1] || '').trim(),
      edits: ops.length, verdict: reviews[t.id]?.verdict || '' };
  });
}

// the sample strip for an instrument sound: a fixed key once, or keys every 4 semitones (drum kits: 35-59)
const stripOf = s => s.key != null ? { keys: [s.key], slot: 2.5, hold: 1 }
  : (s.bank ?? 0) === 128 ? { keys: Array.from({ length: 25 }, (_, i) => 35 + i), slot: 1.5, hold: 0.5 }
  : { keys: Array.from({ length: 19 }, (_, i) => 28 + i * 4), slot: 2.6, hold: 2.2 };
const sampleName = s => `b${s.bank ?? 0}p${s.prog}${s.key != null ? `k${s.key}` : ''}`;

// a song's notes (without edits), cached until the song file or the engine changes
async function dump(id) {
  const [song, variant] = variants()[id] || [id];
  const file = path.join(SONGS_DIR, `${song}.mjs`), out = path.join(CACHE, 'songs', `${id}.json`);
  const stamp = `${mtime(file)}-${mtime(path.join(MUSIC, 'engine.mjs'))}`;
  const cached = readJson(out, null);
  if (cached?.stamp === stamp) return cached;
  await run(process.execPath, [file, `${id}.wav`, ...(variant ? [variant] : [])], { env: { ...process.env, DUMP: path.join(CACHE, 'songs') } });
  const data = readJson(out, null);
  for (const inst of Object.values(data.instruments)) { inst.sample = sampleName(inst); inst.strip = stripOf(inst); }
  data.bar = +(fs.readFileSync(file, 'utf8').match(/(\d+) per bar/)?.[1] || 16);
  data.stamp = stamp;
  data.hash = crypto.createHash('sha1').update(JSON.stringify(data.events)).digest('hex').slice(0, 12);
  fs.writeFileSync(out, JSON.stringify(data));
  return data;
}

const SR = 44100;
function wav16(chans, n) {
  const c = chans.length, buf = Buffer.alloc(44 + n * 2 * c);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2 * c, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(c, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2 * c, 28); buf.writeUInt16LE(2 * c, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2 * c, 40);
  for (let i = 0; i < n; i++) for (let k = 0; k < c; k++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, chans[k][i])) * 32767), 44 + (i * c + k) * 2);
  return buf;
}
async function sample(name) {
  const ogg = path.join(CACHE, 'samples', `${name}.ogg`);
  if (fs.existsSync(ogg)) return ogg;
  const m = name.match(/^b(\d+)p(\d+)(?:k(\d+))?$/);
  if (!m) throw new Error('bad sample');
  const s = { bank: +m[1], prog: +m[2], key: m[3] != null ? +m[3] : undefined }, strip = stripOf(s);
  const n = Math.ceil(strip.keys.length * strip.slot * SR), L = new Float32Array(n), R = new Float32Array(n);
  strip.keys.forEach((k, i) => play(L, R, { bank: s.bank, prog: s.prog, release: 0.3 }, i * strip.slot, strip.hold, k, 0.8));
  const mono = L.map((x, i) => (x + R[i]) / 2), wav = ogg.replace(/\.ogg$/, '.wav');
  fs.writeFileSync(wav, wav16([mono], n));
  await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-c:a', 'libvorbis', '-q:a', '3', ogg]);
  fs.rmSync(wav);
  return ogg;
}
// the real render of the song as it is now (code + edits), cached until either changes
const rendering = new Map();
async function render(id) {
  const [song, variant] = variants()[id] || [id];
  const file = path.join(SONGS_DIR, `${song}.mjs`), dir = path.join(CACHE, 'renders');
  const stamp = `${mtime(file)}-${mtime(path.join(MUSIC, 'engine.mjs'))}-${mtime(path.join(EDITS, `${id}.json`))}`;
  const ogg = path.join(dir, `${id}.ogg`), meta = path.join(dir, `${id}.stamp`);
  if (fs.existsSync(ogg) && fs.existsSync(meta) && fs.readFileSync(meta, 'utf8') === stamp) return ogg;
  if (!rendering.has(id)) rendering.set(id, (async () => {
    const wav = path.join(dir, `${id}.wav`);
    await run(process.execPath, [file, wav, ...(variant ? [variant] : [])]);
    await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-c:a', 'libvorbis', '-q:a', '5', ogg]);
    fs.rmSync(wav); fs.writeFileSync(meta, stamp);
  })().finally(() => rendering.delete(id)));
  await rendering.get(id);
  return ogg;
}

// live updates: the page listens and reloads what changed
const clients = new Set();
const send = msg => { for (const c of clients) c.write(`data: ${JSON.stringify(msg)}\n\n`); };
const pending = new Map();
const later = (key, msg) => { clearTimeout(pending.get(key)); pending.set(key, setTimeout(() => send(msg), 250)); };
fs.watch(SONGS_DIR, (e, f) => {
  if (!f?.endsWith('.mjs')) return;
  const song = f.slice(0, -4), V = variants();
  for (const t of songList()) if ((V[t.id]?.[0] || t.id) === song) later('s:' + t.id, { type: 'song', id: t.id });
  later('list', { type: 'list' });
});
fs.watch(EDITS, (e, f) => { if (f?.endsWith('.json')) { later('s:' + f.slice(0, -5), { type: 'song', id: f.slice(0, -5) }); later('list', { type: 'list' }); } });
fs.watch(path.join(MUSIC, 'engine.mjs'), () => later('engine', { type: 'all' }));
fs.watch(HERE, (e, f) => { if (f === 'feedback.json') later('fb', { type: 'feedback' }); });

const body = req => new Promise((ok, no) => { let s = ''; req.on('data', d => { s += d; if (s.length > 5e6) req.destroy(); }); req.on('end', () => { try { ok(s ? JSON.parse(s) : null); } catch (e) { no(e); } }); });
const json = (res, data, code = 200) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
const file = (res, f, type) => { res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); fs.createReadStream(f).pipe(res); };
const ID = /^[a-z0-9-]+$/;

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), p = url.pathname;
  try {
    if (p === '/' || p === '/index.html') return file(res, path.join(HERE, 'index.html'), 'text/html; charset=utf-8');
    if (p === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write('retry: 1000\n\n'); clients.add(res); req.on('close', () => clients.delete(res)); return;
    }
    if (p === '/api/songs') return json(res, songList());
    let m;
    if ((m = p.match(/^\/api\/song\/([a-z0-9-]+)$/))) {
      const id = m[1];
      return json(res, { song: await dump(id), ops: readJson(path.join(EDITS, `${id}.json`), []), review: readJson(REVIEWS, {})[id] || {} });
    }
    if ((m = p.match(/^\/api\/edits\/([a-z0-9-]+)$/)) && req.method === 'PUT') {
      const ops = await body(req), f = path.join(EDITS, `${m[1]}.json`);
      if (!Array.isArray(ops)) return json(res, { error: 'expected a list' }, 400);
      if (ops.length) fs.writeFileSync(f, JSON.stringify(ops, null, 1) + '\n'); else fs.rmSync(f, { force: true });
      return json(res, { ok: true, edits: ops.length });
    }
    if ((m = p.match(/^\/api\/review\/([a-z0-9-]+)$/)) && req.method === 'PUT') {
      const r = await body(req), all = readJson(REVIEWS, {});
      all[m[1]] = { verdict: String(r?.verdict || ''), note: String(r?.note || '') };
      fs.writeFileSync(REVIEWS, JSON.stringify(all, null, 1) + '\n');
      return json(res, { ok: true });
    }
    if (p === '/api/feedback' && req.method === 'GET') return json(res, readJson(FEEDBACK, []));
    if (p === '/api/feedback' && req.method === 'POST') {
      const f = await body(req), all = readJson(FEEDBACK, []);
      if (!ID.test(f?.song || '') || !String(f.text || '').trim()) return json(res, { error: 'song and text needed' }, 400);
      const item = { id: (all.at(-1)?.id || 0) + 1, song: f.song, from: +f.from || 0, to: +f.to || 0, insts: Array.isArray(f.insts) ? f.insts.map(String) : [],
        where: String(f.where || ''), text: String(f.text).trim(), status: 'open', reply: '', at: new Date().toISOString() };
      all.push(item); fs.writeFileSync(FEEDBACK, JSON.stringify(all, null, 1) + '\n');
      return json(res, item);
    }
    if ((m = p.match(/^\/samples\/(b\d+p\d+(?:k\d+)?)\.ogg$/))) return file(res, await sample(m[1]), 'audio/ogg');
    if ((m = p.match(/^\/render\/([a-z0-9-]+)\.ogg$/))) return file(res, await render(m[1]), 'audio/ogg');
    res.writeHead(404); res.end('not found');
  } catch (e) {
    console.error(p, e.message);
    if (!res.headersSent) json(res, { error: e.message }, 500);
  }
}).listen(PORT, '127.0.0.1', () => console.log(`song editor: http://localhost:${PORT}`));
