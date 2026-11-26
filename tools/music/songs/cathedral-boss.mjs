// "Cathedral Boss": gothic boss fight. Pipe organ, harpsichord ostinato, chanting choir, a choir
// pitched two octaves down, trombones, taiko, church bells. C minor, 126 BPM. Original melody.
import { render, chord, melody } from '../engine.mjs';

const BPM = 126;
const STEP = 60 / BPM / 4;

const instruments = {
  organ:   { prog: 19, gain: 0.87, pan: 0.0 },
  organpad:{ prog: 19, gain: 0.3, pan: 0.0 },
  harpsi:  { prog: 6, gain: 0.68, pan: -0.35, release: 0.1 },
  choir:   { bank: 1, prog: 52, gain: 0.7, pan: 0.15 },
  demon:   { bank: 1, prog: 52, gain: 0.33, warp: -24 },
  bones:   { prog: 57, gain: 0.47, pan: 0.2, release: 0.12 },
  taiko:   { prog: 116, gain: 0.37, pan: -0.1 },
  timp:    { prog: 47, gain: 0.5, pan: 0.1 },
  bell:    { bank: 8, prog: 14, gain: 0.8, pan: 0.25 },
  crash:   { bank: 128, prog: 48, key: 49, gain: 0.4, pan: 0.3 },
};

const A = { ch: ['Cm', 'Ab', 'Fm', 'G', 'Cm', 'Db', 'Bdim', 'G'], mel: [
  'G4:4 C5:4', 'Eb5:4 C5:2 Ab4:2', 'F5:4 Eb5:2 C5:2', 'D5:8',
  'G5:4 Eb5:2 C5:2', 'F5:4 Ab5:2 F5:2', 'D5:4 F5:2 Ab4:2', 'B4:8'] };
const B = { ch: ['Fm', 'Cm', 'Ab', 'Eb', 'Fm', 'Cm', 'Db', 'G'], mel: [
  'C5:2 F5:2 Ab5:3 G5:1', 'Eb5:2 G5:2 C6:4', 'Bb5:2 Ab5:2 G5:2 Eb5:2', 'G5:6 r:2',
  'Ab5:2 G5:2 F5:2 C5:2', 'Eb5:2 F5:2 G5:4', 'Ab5:2 F5:2 Db5:2 F5:2', 'G5:4 B4:4'] };

const SECTIONS = [
  { ch: ['Cm', 'Ab', 'Db', 'G'], parts: ['bell', 'organpad', 'demon'] },
  { ...A, lead: 'choir', parts: ['harpsi', 'bones', 'demon', 'timp'] },
  { ...B, lead: 'organ', parts: ['harpsi', 'bones', 'taiko', 'choirpad', 'demon'] },
  { ...A, lead: 'choir', also: 'organ', parts: ['harpsi', 'bones', 'taiko', 'demon', 'organpad', 'bell'] },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0;
for (const sec of SECTIONS) {
  sec.ch.forEach((c, bi) => {
    const b = (bar + bi) * 16, { r, t, f } = chord(c), has = p => sec.parts.includes(p);
    const last = bi === sec.ch.length - 1;
    if (has('bell') && (bi % 2 === 0 || !sec.mel)) ev('bell', b, 8, 72, 0.9);
    if (has('organpad')) [0, t, f, 12].forEach(iv => ev('organpad', b, 15.8, r + iv, 0.8));
    if (has('demon')) [24, 24 + f].forEach(iv => ev('demon', b, 15.8, r + iv, 0.85));
    if (has('choirpad')) [12, 12 + t, 12 + f].forEach(iv => ev('choir', b, 15.8, r + iv, 0.55));
    if (has('harpsi')) {  // baroque pedal: chord tone, high root, chord tone, high root...
      const tones = [12, 12 + t, 12 + f, 12 + t];
      for (let s = 0; s < 16; s++) ev('harpsi', b + s, 1, r + (s % 2 ? 24 : tones[(s >> 1) % 4]), s % 4 === 0 ? 0.9 : 0.65);
    }
    if (has('bones')) [[0, 2.6, 1], [3, 2.6, 0.8], [6, 1.6, 0.85], [8, 7.5, 0.95]].forEach(([s, l, v]) => {
      ev('bones', b + s, l, r - 12, v); ev('bones', b + s, l, r - 12 + f, v * 0.8);
    });
    if (has('timp')) { ev('timp', b, 4, 36 + (r % 12), 0.9); ev('timp', b + 8, 4, 36 + ((r + f) % 12), 0.7); }
    if (has('taiko')) [0, 3, 6, 8, 11, 14].forEach(s => ev('taiko', b + s, 2, 0 + 48, s === 0 || s === 8 ? 0.95 : 0.7));
    if (last && sec.mel) for (let s = 0; s < 16; s++) ev('timp', b + s, 1, 36, 0.35 + 0.04 * s);  // roll into the next part
    if (bi === 0 && sec.mel) ev('crash', b, 8, 0, 0.9);
    if (sec.mel) {
      melody(events, sec.lead, b, sec.mel[bi], 0.9, { scale: 2, gap: 0.2 });
      if (sec.also) melody(events, sec.also, b, sec.mel[bi], 0.8, { scale: 2, gap: 0.2 });
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'cathedral-boss.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM, feedback: 0.42, wet: 0.3 } });
