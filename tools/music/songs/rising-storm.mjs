// "Rising Storm": a fast, tense fight against a strong rival or elite foes. Electric guitar lead over galloping
// strings, power chords, finger bass and rock drums; a choir and high strings join the chorus; a short
// breakdown with piano and choir before it starts again. F# minor, 168 BPM. Original melody.
import { render, chord, melody } from '../engine.mjs';

const BPM = 168;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar

const instruments = {
  lead:     { prog: 29, gain: 0.45, pan: 0.1, vib: [6, 0.006, 0.2] },   // overdrive guitar lead
  power:    { prog: 30, gain: 0.55, pan: -0.35, release: 0.05 },       // distortion power chords
  bass:     { prog: 33, gain: 0.38, release: 0.05 },
  ostinato: { prog: 48, gain: 0.7, pan: 0.3, release: 0.06 },          // galloping strings
  violins:  { prog: 48, gain: 0.7, pan: 0.2 },
  choir:    { bank: 1, prog: 52, gain: 0.45 },
  piano:    { prog: 0, gain: 0.8, pan: -0.1 },
  hit:      { prog: 55, gain: 0.25 },                                 // orchestra hit
  kick:     { bank: 128, prog: 16, key: 36, gain: 0.38 },
  snare:    { bank: 128, prog: 16, key: 38, gain: 0.36, pan: 0.05 },
  hat:      { bank: 128, prog: 16, key: 42, gain: 0.7, pan: 0.3 },
  crash:    { bank: 128, prog: 16, key: 49, gain: 0.4, pan: -0.3 },
  tom:      { bank: 128, prog: 16, gain: 0.5, pan: -0.15 },
};

// a simple hook (long-short-short-long, mostly steps) repeated and moved a step; long held notes in the chorus
const A = { ch: ['F#m', 'D', 'E', 'F#m', 'F#m', 'D', 'E', 'C#'], mel: [
  'C#6:3 B5:1 A5:2 C#6:2', 'D6:3 C#6:1 A5:4', 'B5:3 A5:1 G#5:2 B5:2', 'A5:2 B5:2 C#6:4',
  'C#6:3 B5:1 A5:2 C#6:2', 'F#6:3 E6:1 D6:4', 'E6:3 D6:1 B5:2 E6:2', 'C#6:2 E#6:2 G#6:4'] };
const B = { ch: ['D', 'E', 'C#m', 'F#m', 'D', 'E', 'C#', 'C#'], mel: [
  'F#6:6 E6:2', 'G#6:6 F#6:2', 'E6:6 F#6:2', 'F#6:4 A6:4',
  'A6:6 F#6:2', 'B6:6 G#6:2', 'G#6:4 E#6:4', 'G#6:8'] };

const SECTIONS = [
  { ch: ['F#m', 'F#m', 'D', 'C#'], kind: 'intro' },
  { ...A, parts: ['ostinato', 'power', 'bass', 'drums'] },
  { ...A, parts: ['ostinato', 'power', 'bass', 'drums', 'choir'], octave: true },
  { ...B, parts: ['ostinato', 'power', 'bass', 'drums', 'choir', 'violins', 'hits'] },
  { ch: ['Bm', 'D', 'E', 'C#'], kind: 'breakdown' },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
const low = n => { let x = n - 24; while (x < 30) x += 12; return x; };  // bass in F#1 and up
let bar = 0;
for (const sec of SECTIONS) {
  const has = p => sec.parts?.includes(p);
  sec.ch.forEach((c, bi) => {
    const b = (bar + bi) * 16, { r, t, f } = chord(c), first = bi === 0, last = bi === sec.ch.length - 1;

    if (sec.kind === 'intro') {
      // strings gallop alone, power chords join, toms roll into the first part
      for (let beat = 0; beat < 4; beat++) [0, 2, 3].forEach((s, k) => ev('ostinato', b + beat * 4 + s, k ? 0.8 : 1.6, r + (beat === 3 ? 12 : 0), k ? 0.7 : 0.9));
      if (bi >= 2) for (let s = 0; s < 16; s += 4) [0, 7, 12].forEach(iv => ev('power', b + s, 3.5, r - 12 + iv, 0.8));
      if (bi === 0) ev('hit', b, 4, r + 12, 0.9);
      if (last) [[8, 50], [10, 48], [12, 47], [13, 47], [14, 45], [15, 45]].forEach(([s, k]) => ev('tom', b + s, 1, k, 0.85));
      return;
    }
    if (sec.kind === 'breakdown') {
      // half time: piano 16ths and the choir, a kick on one, a snare build at the end
      const pat = [0, 7, 12, 12 + t, 19, 12 + t, 12, 7];
      for (let s = 0; s < 16; s++) ev('piano', b + s, 1, r + pat[s % 8], s % 4 === 0 ? 0.8 : 0.55);
      [12, 12 + t, 12 + f].forEach(iv => ev('choir', b, 15.5, r + iv, 0.7));
      ev('bass', b, 15, low(r), 0.8);
      ev('kick', b, 1, 0, 0.9);
      if (last) for (let s = 0; s < 16; s += s < 8 ? 2 : 1) ev('snare', b + s, 1, 0, 0.4 + s * 0.035);
      return;
    }

    if (has('ostinato')) for (let beat = 0; beat < 4; beat++)
      [0, 2, 3].forEach((s, k) => ev('ostinato', b + beat * 4 + s, k ? 0.8 : 1.6, r + (beat === 2 ? f : beat === 3 ? 12 : 0), k ? 0.7 : 0.9));
    if (has('power')) for (let s = 0; s < 16; s += 2) [0, 7, 12].forEach(iv => ev('power', b + s, s % 4 ? 1.2 : 1.8, r - 12 + iv, s % 4 ? 0.75 : 0.95));
    if (has('bass')) for (let s = 0; s < 16; s += 2) ev('bass', b + s, 1.6, low(r) + (s === 14 ? 12 : 0), s % 4 ? 0.75 : 0.95);
    if (has('choir')) [12, 12 + t, 12 + f].forEach(iv => ev('choir', b, 15.5, r + iv, 0.65));
    if (has('hits') && bi % 2 === 0) ev('hit', b, 4, r + 12, 0.8);
    if (has('drums')) {
      [0, 6, 8, 11].forEach(s => ev('kick', b + s, 1, 0, s ? 0.8 : 0.95));
      if (last) for (let s = 8; s < 16; s++) ev('snare', b + s, 1, 0, 0.5 + (s - 8) * 0.06);
      else [4, 12].forEach(s => ev('snare', b + s, 1, 0, 0.95));
      for (let s = 0; s < 16; s += 2) ev('hat', b + s, 1, 0, s % 4 ? 0.6 : 0.85);
      if (first) ev('crash', b, 8, 0, 0.9);
    }
    melody(events, 'lead', b, sec.mel[bi], 0.9, { scale: 2, gap: 0.15 });
    if (sec.octave) melody(events, 'violins', b, sec.mel[bi], 0.6, { scale: 2, gap: 0.1, shift: 12 });
    if (has('violins')) melody(events, 'violins', b, sec.mel[bi], 0.7, { scale: 2, gap: 0.1, shift: -12 });
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'rising-storm.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.25, wet: 0.16 } });
