// "Village": calm town by day. Flute melody, harp arpeggios, acoustic bass, slow strings, brush kit.
// D major, 100 BPM. Original melody.
import { render, chord, melody } from '../engine.mjs';

const BPM = 100;
const STEP = 60 / BPM / 2;  // one step = an 8th note, 8 per bar

const instruments = {
  flute:   { prog: 73, gain: 1.0, vib: [5.0, 0.004, 0.25] },
  strings: { prog: 49, gain: 0.42 },
  harp:    { prog: 46, gain: 0.75, pan: -0.3 },
  bass:    { prog: 32, gain: 0.9 },
  kick:    { bank: 128, prog: 40, key: 36, gain: 0.7 },
  brush:   { bank: 128, prog: 40, key: 38, gain: 0.45, pan: 0.15 },
  shaker:  { bank: 128, prog: 40, key: 82, gain: 0.25, pan: 0.4 },
};

// "crazy" version (node village.mjs out.wav crazy): same notes, an 8-bit village: chiptune lead, banjo, chipmunk voices, tuba, birds
if (process.argv[3] === 'crazy') Object.assign(instruments, {
  flute:   { prog: 80, gain: 1.76 },                              // square lead (8-bit)
  harp:    { prog: 105, gain: 1.64, pan: -0.3 },                 // banjo
  strings: { prog: 54, gain: 0.82, warp: 12 },                   // synth voices an octave up
  bass:    { prog: 58, gain: 0.71 },                              // tuba
  shaker:  { prog: 123, key: 84, gain: 0.16, pan: 0.4 },         // birds
});

const A_CH = ['D', 'G', 'Bm', 'A', 'D', 'G', 'A', 'D'];
const A_MEL = [
  'A4:2 D5:2 F#5:3 E5:1', 'D5:2 B4:2 G4:4', 'F#4:2 B4:2 D5:2 C#5:1 B4:1', 'C#5:4 A4:4',
  'A4:2 D5:2 F#5:2 A5:2', 'G5:2 F#5:1 E5:1 D5:2 B4:2', 'C#5:2 E5:2 A4:2 C#5:2', 'D5:6 r:2',
];
const B_CH = ['G', 'A', 'F#m', 'Bm', 'G', 'A', 'Bm|A', 'D'];
const B_MEL = [
  'B5:3 A5:1 G5:2 D5:2', 'E5:2 F#5:1 G5:1 A5:4', 'F#5:3 E5:1 C#5:2 A4:2', 'D5:2 F#5:2 B5:4',
  'B5:2 A5:2 G5:2 E5:2', 'C#5:2 E5:2 A5:2 G5:2', 'F#5:2 D5:2 E5:2 C#5:2', 'D5:8',
];

const SECTIONS = [
  { ch: ['D', 'A'], mel: null, parts: ['harp'] },
  { ch: A_CH, mel: A_MEL, parts: ['harp', 'bass'] },
  { ch: A_CH, mel: A_MEL, parts: ['harp', 'bass', 'strings', 'drums'] },
  { ch: B_CH, mel: B_MEL, parts: ['harp', 'bass', 'strings', 'drums'] },
  { ch: A_CH, mel: A_MEL, parts: ['harp', 'bass', 'drums'] },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0;
for (const sec of SECTIONS) {
  sec.ch.forEach((chs, bi) => {
    const b = (bar + bi) * 8, has = p => sec.parts.includes(p);
    const halves = chs.split('|');  // "Bm|A" = two chords in one bar
    halves.forEach((c, hi) => {
      const { r, t } = chord(c);
      const span = 8 / halves.length, h = b + hi * span;
      if (has('harp')) {
        const pat = halves.length === 1 ? [0, 7, 12, 12 + t, 19, 12 + t, 12, 7] : [0, 7, 12, 12 + t];
        pat.forEach((iv, k) => ev('harp', h + k, 2, r + iv, k % 4 === 0 ? 0.85 : 0.65));
      }
      if (has('bass')) {
        ev('bass', h, Math.min(4, span) - 0.3, r - 12, 0.85);
        if (span === 8) ev('bass', h + 4, 3.7, r - 12 + 7, 0.7);
      }
      if (has('strings')) [12, 12 + t, 19].forEach(iv => ev('strings', h, span, r + iv, 0.7));
    });
    if (has('drums')) {
      ev('kick', b, 1, 0, 0.9); ev('kick', b + 4, 1, 0, 0.75);
      ev('brush', b + 2, 1, 0, 0.8); ev('brush', b + 6, 1, 0, 0.8);
      for (let k = 0; k < 8; k++) ev('shaker', b + k, 1, 0, k % 2 ? 0.55 : 0.8);
    }
    if (sec.mel) melody(events, 'flute', b, sec.mel[bi], 0.85, { gap: 0.1 });
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'village.wav', stepSec: STEP, steps: bar * 8, instruments, events });
