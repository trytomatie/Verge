// "Skirmish": quick SNES-style rock battle. Overdrive guitar power chords, finger bass,
// square-wave lead, saw lead in the middle part, rock kit. A minor, 176 BPM. Original melody.
import { render, chord, melody } from '../engine.mjs';

const BPM = 176;
const STEP = 60 / BPM / 4;

const instruments = {
  guitar: { prog: 29, gain: 0.38, pan: -0.35, release: 0.05 },
  bass:   { prog: 33, gain: 0.33, release: 0.05 },
  square: { bank: 13, prog: 80, gain: 0.8, pan: 0.15, vib: [6, 0.004, 0.2] },
  saw:    { prog: 81, gain: 0.7, pan: 0.15, vib: [6, 0.004, 0.2] },
  kick:   { bank: 128, prog: 16, key: 36, gain: 0.37 },
  snare:  { bank: 128, prog: 16, key: 38, gain: 0.4, pan: 0.05 },
  hat:    { bank: 128, prog: 16, key: 42, gain: 0.75, pan: 0.3 },
  crash:  { bank: 128, prog: 16, key: 49, gain: 0.4, pan: 0.3 },
  tom:    { bank: 128, prog: 16, gain: 0.5, pan: -0.15 },
};

const A = { ch: ['Am', 'F', 'G', 'Am', 'Am', 'F', 'G', 'E'], mel: [
  'A4:1 C5:1 E5:1 A5:1 G5:2 E5:2', 'F5:1 E5:1 C5:1 A4:1 C5:2 F5:2', 'G5:1 F5:1 D5:1 B4:1 D5:2 G5:2', 'E5:4 A5:4',
  'C6:2 B5:1 A5:1 E5:2 A5:2', 'A5:2 G5:1 F5:1 C5:2 F5:2', 'B5:2 A5:1 G5:1 D5:2 G5:2', 'G#5:4 B5:2 E6:2'] };
const B = { ch: ['Dm', 'Am', 'F', 'G', 'Dm', 'Am', 'F', 'E'], mel: [
  'F5:4 A5:4', 'E5:4 C5:2 E5:2', 'F5:2 G5:2 A5:2 C6:2', 'B5:6 G5:2',
  'D6:4 C6:2 A5:2', 'C6:4 B5:2 A5:2', 'A5:2 F5:2 C6:2 A5:2', 'G#5:4 E5:4'] };

const SECTIONS = [
  { ch: ['Am', 'Am'], intro: true },
  { ...A, lead: 'square' },
  { ...A, lead: 'square', double: 'saw' },
  { ...B, lead: 'saw' },
  { ...A, lead: 'square', double: 'saw' },
];

const low = n => { let x = n - 24; while (x < 28) x += 12; return x; };  // bass register E1 and up
const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0;
for (const sec of SECTIONS) {
  sec.ch.forEach((c, bi) => {
    const b = (bar + bi) * 16, { r } = chord(c), last = bi === sec.ch.length - 1;
    // power chords in 8ths (root, fifth, octave), first hit rings longer
    for (let s = 0; s < 16; s += 2) [0, 7, 12].forEach(iv => ev('guitar', b + s, s === 0 ? 1.8 : 1.2, r - 12 + iv, s === 0 ? 1 : 0.8));
    if (!(sec.intro && bi === 0)) for (let s = 0; s < 16; s += 2) ev('bass', b + s, 1.6, low(r), s % 4 ? 0.75 : 0.95);
    [0, 8, 10].forEach(s => ev('kick', b + s, 1, 0, 0.95));
    if (last) [[8, 50], [9, 50], [10, 48], [11, 48], [12, 47], [13, 47], [14, 45], [15, 45]].forEach(([s, k]) => ev('tom', b + s, 1, k, 0.85));
    else [4, 12].forEach(s => ev('snare', b + s, 1, 0, 0.95));
    for (let s = 0; s < (last ? 8 : 16); s += 2) ev('hat', b + s, 1, 0, s % 4 ? 0.6 : 0.85);
    if (bi === 0) ev('crash', b, 8, 0, 0.9);
    if (sec.mel) {
      melody(events, sec.lead, b, sec.mel[bi], 0.9, { scale: 2, gap: 0.2 });
      if (sec.double) melody(events, sec.double, b, sec.mel[bi], 0.7, { scale: 2, gap: 0.2, shift: -12 });
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'skirmish.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.22, wet: 0.14 } });
