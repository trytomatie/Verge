// Exports every song for the song editor page: songs/<id>.json (all notes, instruments, echo), songs.json (the
// list) and samples/<instrument>.ogg (each soundfont instrument rendered at a few pitches, so the page plays the
// real sounds).
//   node tools/music/editor-export.mjs <out dir>
// Notes come from the song code without edits/; the page saves its changes as edits for edits/<id>.json.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { TRACKS } from '../../shared/audio.ts';
import { play } from './engine.mjs';

const HERE = import.meta.dirname, OUT = process.argv[2];
if (!OUT) throw new Error('usage: node tools/music/editor-export.mjs <out dir>');
for (const d of ['songs', 'samples']) fs.mkdirSync(path.join(OUT, d), { recursive: true });

// track id -> [song file, variant], read from build.mjs so the two never disagree
const SONGS = Object.fromEntries([...fs.readFileSync(path.join(HERE, 'build.mjs'), 'utf8')
  .matchAll(/'([a-z-]+)': \['([a-z-]+)', '([a-z]+)'\]/g)].map(m => [m[1], [m[2], m[3]]]));
const en = fs.readFileSync(path.join(HERE, '..', '..', 'shared', 'i18n', 'en.ts'), 'utf8');
const nameOf = id => en.match(new RegExp(`'track\\.${id}': ['"](.+?)['"],`))?.[1];
const files = fs.readdirSync(path.join(HERE, 'songs')).filter(f => f.endsWith('.mjs')).map(f => f.slice(0, -4));
// built-in tracks first, then songs that aren't tracks yet (previews)
const list = [...TRACKS.map(t => ({ id: t.id, use: t.use, group: t.icon })),
  ...files.filter(f => !TRACKS.some(t => t.id === f)).map(f => ({ id: f, use: '', group: 'new' }))];

const insts = new Map();  // sample file -> instrument sound (bank, prog, key)
for (const t of list) {
  const [song, variant] = SONGS[t.id] || [t.id];
  const src = fs.readFileSync(path.join(HERE, 'songs', `${song}.mjs`), 'utf8');
  execFileSync(process.execPath, [path.join(HERE, 'songs', `${song}.mjs`), `${t.id}.wav`, ...(variant ? [variant] : [])],
    { env: { ...process.env, DUMP: path.join(OUT, 'songs') }, stdio: ['ignore', 'ignore', 'inherit'] });
  const file = path.join(OUT, 'songs', `${t.id}.json`), data = JSON.parse(fs.readFileSync(file, 'utf8'));
  t.name = nameOf(t.id) || src.match(/^\/\/ "([^"]+)"/)?.[1] || t.id;
  if (!t.use) t.use = (src.match(/^\/\/ "[^"]+": ([^.]+)/)?.[1] || '').trim();
  t.bar = +(src.match(/(\d+) per bar/)?.[1] || 16);
  for (const inst of Object.values(data.instruments)) {
    inst.sample = `b${inst.bank ?? 0}p${inst.prog}${inst.key != null ? `k${inst.key}` : ''}`;
    insts.set(inst.sample, { bank: inst.bank ?? 0, prog: inst.prog, key: inst.key });
  }
  data.bar = t.bar;
  fs.writeFileSync(file, JSON.stringify(data));
  console.log(t.id, data.events.length, 'notes');
}
fs.writeFileSync(path.join(OUT, 'songs.json'), JSON.stringify(list));

// samples: a fixed drum key once, or pitches every 4 semitones (drum kits without a key: every key 35-59)
const SR = 44100, strips = {};
for (const [name, s] of insts) {
  const ogg = path.join(OUT, 'samples', `${name}.ogg`);
  // slot: seconds per key in the file; hold: how long the key was held (the page loops inside it for longer notes)
  const strip = s.key != null ? { keys: [s.key], slot: 2.5, hold: 1 }
    : s.bank === 128 ? { keys: Array.from({ length: 25 }, (_, i) => 35 + i), slot: 1.5, hold: 0.5 }
    : { keys: Array.from({ length: 19 }, (_, i) => 28 + i * 4), slot: 2.6, hold: 2.2 };
  strips[name] = strip;
  if (fs.existsSync(ogg)) continue;
  const n = Math.ceil(strip.keys.length * strip.slot * SR), L = new Float32Array(n), R = new Float32Array(n);
  const inst = { bank: s.bank, prog: s.prog, release: 0.3 };
  strip.keys.forEach((k, i) => play(L, R, inst, i * strip.slot, strip.hold, k, 0.8));
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, (L[i] + R[i]) / 2)) * 32767), 44 + i * 2);
  const wav = ogg.replace(/\.ogg$/, '.wav');
  fs.writeFileSync(wav, buf);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-c:a', 'libvorbis', '-q:a', '2', ogg]);
  fs.rmSync(wav);
}
fs.writeFileSync(path.join(OUT, 'samples.json'), JSON.stringify(strips));
console.log(list.length, 'songs,', insts.size, 'instrument samples');
