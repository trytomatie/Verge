// Sample-based song renderer: SoundFont samples, pitch-shifted by playback speed, looped
// while held, then an echo. Songs give instruments + events; output is a seamless-loop WAV.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { loadSf2 } from './sf2.mjs';

const SR = 44100;
const HERE = path.dirname(fileURLToPath(import.meta.url));
let sf = null;

function lowpass(fc) {  // RBJ biquad, Q 0.707
  const w = 2 * Math.PI * Math.min(fc, SR * 0.45) / SR, al = Math.sin(w) / (2 * 0.707), cw = Math.cos(w);
  const a0 = 1 + al;
  return { b0: (1 - cw) / 2 / a0, b1: (1 - cw) / a0, b2: (1 - cw) / 2 / a0, a1: -2 * cw / a0, a2: (1 - al) / a0 };
}

export function play(L, R, inst, t0, dur, key, vel) {
  sf ??= loadSf2(path.join(HERE, 'sf', 'GeneralUser-GS.sf2'));
  const v127 = Math.max(1, Math.min(127, Math.round(vel * 127)));
  for (const r of sf.regions(inst.bank ?? 0, inst.prog, inst.key ?? key, v127)) {
    const e = r.env, d = r.data;
    const susDb = 20 * Math.log10(Math.max(e.sustain, 1e-5));
    const pan = Math.max(-1, Math.min(1, r.pan + (inst.pan ?? 0)));
    const g = r.gain * (inst.gain ?? 1) * vel * vel;
    const gl = Math.cos((pan + 1) * Math.PI / 4) * g, gr = Math.sin((pan + 1) * Math.PI / 4) * g;
    const f = r.cutoff < 18000 ? lowpass(r.cutoff) : null;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    const release = inst.release ?? Math.min(e.release, 3);
    const start = Math.floor(t0 * SR), off = Math.floor(dur * SR);
    const maxLen = Math.floor((dur + release) * SR);
    let pos = r.start, relDb = null;
    const step0 = r.ratio / SR * 2 ** ((inst.warp ?? 0) / 12);  // warp: pitch the sample past its natural range
    for (let i = 0; i < maxLen; i++) {
      const t = i / SR;
      // volume envelope in dB: delay, attack, hold, decay (96 dB per decay time) to sustain, release
      let db;
      const ta = t - e.delay;
      if (ta < 0) db = -96;
      else if (ta < e.attack) db = 20 * Math.log10(Math.max(ta / e.attack, 1e-5));
      else if (ta < e.attack + e.hold) db = 0;
      else db = Math.max(susDb, -96 * (ta - e.attack - e.hold) / e.decay);
      if (i >= off) {
        if (relDb === null) relDb = db;
        db = Math.min(db, relDb - 96 * (i - off) / SR / release);
      }
      if (db <= -90 && i > off) break;
      let step = step0;
      if (inst.vib) {
        const [rate, depth, delay] = inst.vib;
        step *= 1 + (t < delay ? 0 : Math.min(1, (t - delay) / 0.3)) * depth * Math.sin(2 * Math.PI * rate * t);
      }
      if (r.loop) { while (pos >= r.loopEnd) pos -= r.loopEnd - r.loopStart; }
      else if (pos >= r.end - 1) break;
      const k = Math.floor(pos), fr = pos - k;
      let s = (d[k] + (d[k + 1] - d[k]) * fr) / 32768;
      if (f) { const y = f.b0 * s + f.b1 * x1 + f.b2 * x2 - f.a1 * y1 - f.a2 * y2; x2 = x1; x1 = s; y2 = y1; y1 = y; s = y; }
      s *= 10 ** (db / 20);
      const o = start + i;
      if (o >= L.length) break;
      L[o] += s * gl; R[o] += s * gr;
      pos += step;
    }
  }
}

// ---------- score helpers ----------
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export const midiOf = n => {
  const m = n.match(/^([A-G])(#|b)?(\d)$/);
  if (!m) throw new Error(`bad note ${n}`);
  return PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12 * (+m[3] + 1);
};
// chord name -> root in octave 3, third/fifth intervals, every tone, and the bass note.
//   "Bdim" minor third + flat fifth; "F#m7", "Dmaj7", "C#7", "C#7sus4", "Bm7b5", "Esus4", "Asus2", "F#madd9";
//   "C#/E#" = C# over an E# bass (the slash note nearest the root an octave down)
const pcOf = (l, acc) => PC[l] + (acc === '#' ? 1 : acc === 'b' ? -1 : 0);
export const chord = c => {
  const m = c.match(/^([A-G])(#|b)?(m|dim)?(maj7|7b5|7sus4|7|sus2|sus4|add9)?(?:\/([A-G])(#|b)?)?$/);
  if (!m) throw new Error(`bad chord ${c}`);
  const r = 48 + pcOf(m[1], m[2]), t = m[3] ? 3 : 4, f = m[3] === 'dim' || m[4] === '7b5' ? 6 : 7;
  const ext = m[4];
  const tones = [0, ext === 'sus2' ? 2 : ext === 'sus4' || ext === '7sus4' ? 5 : t, f];
  if (ext === '7' || ext === '7b5' || ext === '7sus4') tones.push(10);
  if (ext === 'maj7') tones.push(11);
  if (ext === 'add9') tones.push(14);
  // the bass: the root an octave down, or the slash note nearest to it (within a fifth either way)
  const bass = m[5] ? r - 12 + ((pcOf(m[5], m[6]) - r) % 12 + 18) % 12 - 6 : r - 12;
  return { r, t, f, tones, bass };
};
// voice leading: the chord's tones (intervals over root r) placed in [lo, hi], as close as possible to the
// previous voicing (common tones stay, the rest move by the smallest steps). No previous = closest to the middle.
export function voice(r, tones, prev, lo, hi) {
  const opts = tones.map(iv => { const o = []; for (let m = lo; m <= hi; m++) if ((m - r - iv) % 12 === 0) o.push(m); return o; });
  const target = prev?.length ? prev : [(lo + hi) / 2];
  let best = null, bestCost = Infinity;
  const pick = (i, cur) => {
    if (i === opts.length) {
      const s = [...cur].sort((a, b) => a - b);
      if (new Set(s).size < s.length) return;
      const cost = s.reduce((sum, m, k) => sum + Math.abs(m - target[Math.min(k, target.length - 1)]), 0) + (s.at(-1) - s[0] > 14 ? 6 : 0);
      if (cost < bestCost) { bestCost = cost; best = s; }
      return;
    }
    for (const m of opts[i]) pick(i + 1, [...cur, m]);
  };
  pick(0, []);
  return best;
}
// "A4:2 D5:2 r:4" -> events starting at step `at`, `scale` steps per token unit
// `expr: true` plays the line like a person instead of a grid: notes slur into each other (legato), the
// loudness rises toward the phrase's longest note and eases off after it, a quiet grace note slides into each
// long note from below, starts drift a hair (+-0.04 step) and velocities vary a little. Deterministic (seeded
// from the line), so both render passes match and the loop stays seamless.
export function melody(events, inst, at, line, vel, { scale = 1, gap = 0.1, shift = 0, expr = false } = {}) {
  const notes = [];
  let e = at;
  for (const tok of line.trim().split(/\s+/)) {
    const [n, l] = tok.split(':'); const len = +l * scale;
    notes.push({ n, at: e, len });
    e += len;
  }
  if (!expr) {
    for (const x of notes) if (x.n !== 'r') events.push({ inst, at: x.at, len: x.len - gap, midi: midiOf(x.n) + shift, vel });
    return e;
  }
  let seed = [...line].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 2147483647, 7 + Math.round(at));
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  const sounding = notes.filter(x => x.n !== 'r');
  const peak = sounding.reduce((p, x) => (x.len > p.len ? x : p), sounding[0] || { at });
  notes.forEach((x, i) => {
    if (x.n === 'r') return;
    const next = notes[i + 1], midi = midiOf(x.n) + shift;
    const len = !next ? x.len + 0.05 : next.n !== 'r' ? x.len + 0.12 : x.len * 0.92;  // slur on, breathe before a rest
    const toPeak = x.at <= peak.at ? 0.84 + 0.16 * (x.at - at) / Math.max(1, peak.at - at) : 0.9;  // swell to the long note
    const v = Math.min(1, vel * (toPeak + (x === peak ? 0.06 : 0)) + rnd() * 0.06);
    const start = x.at + (i ? rnd() * 0.08 : 0);
    events.push({ inst, at: start, len, midi, vel: v });
    const prev = sounding[sounding.indexOf(x) - 1];
    const pm = prev ? midiOf(prev.n) + shift : null;
    if (x.len >= 6 * scale && pm !== midi - 1 && pm !== midi)  // a grace note from below
      events.push({ inst, at: start - 0.35, len: 0.4, midi: midi - (pm === null || pm < midi ? 2 : 1), vel: v * 0.45 });
  });
  return e;
}

// level check: peak and RMS (dBFS, before normalizing) of each instrument alone
function stems({ stepSec, steps, instruments, events }) {
  const N = Math.ceil((steps * stepSec + 4) * SR);
  for (const name of Object.keys(instruments)) {
    const L = new Float32Array(N), R = new Float32Array(N);
    for (const e of events) if (e.inst === name) play(L, R, instruments[name], e.at * stepSec, e.len * stepSec, e.midi, e.vel);
    let peak = 0, sum = 0;
    for (let i = 0; i < N; i++) { peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); sum += L[i] * L[i] + R[i] * R[i]; }
    const db = x => (20 * Math.log10(x + 1e-9)).toFixed(1);
    console.log(name.padEnd(10), 'peak', db(peak).padStart(6), 'rms', db(Math.sqrt(sum / (2 * N))).padStart(6));
  }
}

// ---------- render ----------
// Note edits made in the song editor page: edits/<track id>.json (the id is the output file's name), a list of
//   {op: 'del', inst, at, midi} | {op: 'set', inst, at, midi, to: {at, len, midi, vel}} | {op: 'add', inst, at, len, midi, vel}
// matching the generated notes by instrument, start step and pitch.
function applyEdits(id, events) {
  const file = path.join(HERE, 'edits', `${id}.json`);
  if (!fs.existsSync(file)) return events;
  const ops = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = events.slice(), find = o => out.findIndex(e => e.inst === o.inst && e.midi === o.midi && Math.abs(e.at - o.at) < 1e-3);
  let missed = 0;
  for (const o of ops) {
    if (o.op === 'add') { out.push({ inst: o.inst, at: o.at, len: o.len, midi: o.midi, vel: o.vel }); continue; }
    const i = find(o);
    if (i < 0) { missed++; continue; }
    if (o.op === 'del') out.splice(i, 1); else out[i] = { ...out[i], ...o.to };
  }
  console.log(`${id}: ${ops.length} note edits from edits/${id}.json${missed ? `, ${missed} no longer match (the song changed)` : ''}`);
  return out;
}

export function render({ out, stepSec, steps, instruments, events, echo = {}, soundfont }) {
  const id = path.basename(out, path.extname(out));
  // DUMP=<dir>: write the song's notes for the song editor page instead of rendering (no edits applied)
  if (process.env.DUMP) {
    const round = x => Math.round(x * 1e4) / 1e4;
    fs.writeFileSync(path.join(process.env.DUMP, `${id}.json`), JSON.stringify({ id, stepSec, steps, echo, instruments,
      events: events.map(e => ({ inst: e.inst, at: round(e.at), len: round(e.len), midi: e.midi, vel: round(e.vel) })) }));
    return;
  }
  events = applyEdits(id, events);
  // a note humanized to start a hair before the loop start belongs at the end of the loop (else it clicks)
  events = events.map(e => e.at < 0 ? { ...e, at: e.at + steps } : e);
  sf ??= loadSf2(soundfont || path.join(HERE, 'sf', 'GeneralUser-GS.sf2'));
  if (process.env.STEMS) return stems({ stepSec, steps, instruments, events });
  const songSec = steps * stepSec;
  const N = Math.ceil((songSec * 2 + 4) * SR);
  const L = new Float32Array(N), R = new Float32Array(N);
  // two passes, keep the second: the loop point then carries the tails of the previous pass
  for (const pass of [0, 1])
    for (const e of events) {
      const inst = instruments[e.inst];
      if (!inst) throw new Error(`no instrument ${e.inst}`);
      play(L, R, inst, pass * songSec + e.at * stepSec, e.len * stepSec, e.midi, e.vel);
    }

  // echo: feedback delay with a low-pass in the loop, cross-fed left/right
  const { delay = 0.3, feedback = 0.33, wet = 0.22 } = echo;
  const dl = Math.floor(delay * SR);
  const bufL = new Float32Array(dl), bufR = new Float32Array(dl);
  let lpL = 0, lpR = 0;
  for (let i = 0; i < N; i++) {
    const j = i % dl;
    lpL += 0.4 * (bufL[j] - lpL); lpR += 0.4 * (bufR[j] - lpR);
    bufL[j] = L[i] + lpR * feedback; bufR[j] = R[i] + lpL * feedback;
    L[i] += lpL * wet; R[i] += lpR * wet;
  }

  const a = Math.floor(songSec * SR), b = Math.floor(songSec * 2 * SR);
  let peak = 0;
  for (let i = a; i < b; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  const g = 0.89 / peak, frames = b - a;
  const buf = Buffer.alloc(44 + frames * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + frames * 4, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i++) {
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[a + i] * g)) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[a + i] * g)) * 32767), 46 + i * 4);
  }
  fs.writeFileSync(out, buf);
  console.log(`${out}: ${songSec.toFixed(1)} s, ${events.length} notes`);
}
