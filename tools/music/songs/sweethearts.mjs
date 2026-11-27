// "Sweethearts": gleeful, giddy romance: falling in love, a happy reunion, a wedding, a dance at the fair.
// A skipping (dotted) tune on flute over a strummed ukulele, bouncing bass, piano offbeats, claps and
// tambourine; the chorus bursts out on violin and flute together, strings and a crash; the second time a
// glockenspiel sparkles on the tune and voices hum the chorus. A major, 144 BPM. Original melody.
import { render, chord, melody, voice } from '../engine.mjs';

const BPM = 144;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar

const instruments = {
  flute:   { prog: 73, gain: 0.5, pan: 0.15, vib: [5.5, 0.004, 0.2] },
  violin:  { prog: 40, gain: 0.8, pan: 0.2, vib: [6, 0.005, 0.15] },
  glock:   { prog: 9, gain: 0.7, pan: 0.35 },
  uke:     { bank: 8, prog: 24, gain: 0.4, pan: -0.3, release: 0.08 },
  bass:    { prog: 32, gain: 0.7, release: 0.06 },
  piano:   { prog: 0, gain: 0.6, pan: -0.1, release: 0.08 },
  strings: { prog: 48, gain: 0.4, pan: 0.1 },
  hum:     { prog: 53, gain: 0.5 },
  kick:    { bank: 128, prog: 0, key: 36, gain: 0.4 },
  clap:    { bank: 128, prog: 0, key: 39, gain: 1.0, pan: 0.1 },
  tamb:    { bank: 128, prog: 0, key: 54, gain: 4.0, pan: 0.35 },
  crash:   { bank: 128, prog: 0, key: 49, gain: 0.35, pan: -0.3 },
};

// verse: a skipping hook (long-short, long-short, held) moved up a step; chorus: the same leap up, held high
const A = { ch: ['A', 'F#m', 'D', 'E7', 'A', 'C#m', 'D', 'E7'], mel: [
  'A5:3 B5:1 C#6:3 A5:1 E6:8', 'C#6:3 B5:1 A5:3 B5:1 C#6:8', 'D6:3 C#6:1 D6:3 E6:1 F#6:8', 'B5:3 C#6:1 D6:3 B5:1 E6:8',
  'A5:3 B5:1 C#6:3 A5:1 E6:8', 'C#6:3 D6:1 E6:3 C#6:1 E6:8', 'F#6:3 E6:1 D6:3 C#6:1 A5:3 C#6:1 D6:4', 'B5:3 C#6:1 D6:3 B5:1 E6:8'] };
const B = { ch: ['D', 'E', 'C#m7', 'F#m7', 'Bm7', 'E7', 'A', 'E7'], mel: [
  'A5:4 D6:4 F#6:8', 'G#5:4 B5:4 E6:8', 'G#5:4 C#6:4 E6:8', 'C#6:4 E6:4 A6:8',
  'A6:6 F#6:2 D6:4 F#6:4', 'G#6:6 E6:2 B6:8', 'A6:6 E6:2 C#6:4 E6:4', 'D6:4 E6:4 G#6:8'] };

const SECTIONS = [
  { ch: ['A', 'F#m', 'D', 'E'], parts: ['uke', 'tamb'], sparkle: true },
  { ...A, lead: 'flute', parts: ['uke', 'bass', 'piano', 'drums'] },
  { ...B, lead: 'violin', also: 'flute', parts: ['uke', 'bass', 'piano', 'drums', 'strings'], crash: true },
  { ...A, lead: 'flute', also: 'glock', parts: ['uke', 'bass', 'piano', 'drums'] },
  { ...B, lead: 'violin', also: 'flute', parts: ['uke', 'bass', 'piano', 'drums', 'strings', 'hum'], crash: true },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0, uv = null, pv = null, sv = null;
for (const sec of SECTIONS) {
  const has = p => sec.parts.includes(p);
  sec.ch.forEach((name, bi) => {
    const b = (bar + bi) * 16, c = chord(name), last = bi === sec.ch.length - 1;
    const root = 33 + ((c.r - 33) % 12 + 12) % 12;  // bass from A1
    uv = voice(c.r, c.tones.slice(0, 3), uv, 57, 71);
    // ukulele: a skipping strum on every beat (long on the beat, short on the dotted "and")
    if (has('uke')) for (let beat = 0; beat < 4; beat++) [[0, 2.6, 0.8], [3, 0.9, 0.55]].forEach(([s, len, v]) =>
      uv.forEach((m, k) => ev('uke', b + beat * 4 + s + k * 0.1, len, m, v)));
    if (has('bass')) [[0, 0], [8, c.f]].forEach(([s, iv]) => ev('bass', b + s, 5, root + iv, 0.9));
    if (has('bass')) ev('bass', b + 14, 1.5, root + c.f - 2 + (bi % 2 ? 0 : 2), 0.6);  // a little pickup
    pv = voice(c.r, c.tones.slice(0, 4), pv, 55, 68);
    if (has('piano')) [4, 12].forEach(s => pv.forEach(m => ev('piano', b + s, 1.5, m, 0.6)));
    sv = voice(c.r, c.tones, sv, 60, 76);
    if (has('strings')) sv.forEach(m => ev('strings', b, 15.8, m, 0.6));
    if (has('hum')) sv.slice(0, 3).forEach(m => ev('hum', b, 15.8, m - 12, 0.6));
    if (has('drums')) {
      [0, 8].forEach(s => ev('kick', b + s, 1, 0, 0.9));
      [4, 12].forEach(s => ev('clap', b + s, 1, 0, 0.8));
    }
    if (has('drums') || has('tamb')) for (let s = 0; s < 16; s += 4) { ev('tamb', b + s, 1, 0, 0.7); ev('tamb', b + s + 3, 1, 0, 0.45); }
    if (sec.crash && bi === 0) ev('crash', b, 8, 0, 0.9);
    if (sec.sparkle) [12, 12 + c.t, 12 + c.f, 24].forEach((iv, k) => ev('glock', b + 8 + k * 2, 3, c.r + 12 + iv, 0.6));
    if (sec.mel) {
      melody(events, sec.lead, b, sec.mel[bi], 0.85, { gap: 0.4 });
      if (sec.also) melody(events, sec.also, b, sec.mel[bi], sec.also === 'glock' ? 0.6 : 0.55, { gap: 0.4 });
    }
    // a run up into the chorus
    if (last && sec.ch === A.ch) [64, 66, 68, 69].forEach((m, k) => ev('glock', b + 12 + k, 1, m + 12, 0.5 + k * 0.1));
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'sweethearts.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.2, wet: 0.14 } });
