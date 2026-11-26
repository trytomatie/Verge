// Battle theme: E minor, 152 BPM, galloping strings, horn/trumpet melody, timpani, choir.
import { render, chord, melody } from '../engine.mjs';

const BPM = 152;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 steps per bar

const instruments = {
  ostinato: { prog: 48, gain: 0.55, pan: -0.25, release: 0.08 },  // fast strings, short notes
  lowstr:   { prog: 43, gain: 0.5, pan: 0.1, release: 0.15 },     // contrabass
  horns:    { prog: 60, gain: 1.15, pan: 0.2 },
  trumpet:  { prog: 56, gain: 0.9, pan: -0.1, vib: [5.5, 0.003, 0.3] },
  brass:    { prog: 61, gain: 0.3, pan: 0.0, release: 0.15 },
  histr:    { prog: 48, gain: 0.9, pan: 0.25 },                   // strings melody in the B part
  choir:    { prog: 52, gain: 0.35, pan: 0.0 },
  timp:     { prog: 47, gain: 0.55, pan: -0.1 },
  bd:       { bank: 128, prog: 48, key: 36, gain: 0.4 },
  sn:       { bank: 128, prog: 48, key: 38, gain: 0.5, pan: 0.1 },
  crash:    { bank: 128, prog: 48, key: 49, gain: 0.45, pan: 0.3 },
};

// "crazy" version: same notes, odd instruments (node battle.mjs out.wav crazy)
if (process.argv[3] === 'crazy') Object.assign(instruments, {
  ostinato: { prog: 30, gain: 1.0, pan: -0.3, release: 0.05 },          // distortion guitar
  lowstr:   { bank: 8, prog: 38, gain: 0.65, pan: 0.0, release: 0.1 },   // acid bass
  horns:    { prog: 106, gain: 2.0, pan: 0.25 },                         // shamisen
  trumpet:  { prog: 109, gain: 0.6, pan: -0.1 },                         // bagpipes
  brass:    { prog: 55, gain: 0.22, pan: 0.0 },                           // orchestra hit
  histr:    { bank: 11, prog: 78, gain: 0.57, pan: 0.2 },                 // whistling
  choir:    { bank: 1, prog: 52, gain: 0.5, pan: 0.0, warp: -24 },       // choir two octaves down
  timp:     { prog: 116, gain: 0.42, pan: -0.1 },                         // taiko
  crash:    { bank: 3, prog: 127, key: 60, gain: 0.7, pan: 0.0 },        // explosion
});

const A_CH = ['Em', 'C', 'D', 'B', 'Em', 'C', 'D', 'B'];
const A_MEL = [
  'E4:2 G4:1 B4:1 E5:4', 'D5:2 C5:1 B4:1 C5:2 G4:2', 'A4:2 B4:1 C5:1 D5:2 F#4:2', 'B4:4 D#5:2 B4:2',
  'E5:2 D5:1 E5:1 G5:4', 'F#5:2 E5:1 D5:1 E5:2 C5:2', 'D5:2 C5:1 B4:1 A4:2 D5:2', 'B4:6 r:2',
];
const B_CH = ['Am', 'Em', 'C', 'D', 'Am', 'Em', 'C', 'B'];
const B_MEL = [
  'C5:3 B4:1 A4:2 E5:2', 'B4:3 A4:1 G4:2 B4:2', 'C5:2 D5:2 E5:2 G5:2', 'F#5:4 D5:4',
  'A5:3 G5:1 E5:2 C5:2', 'B4:3 C5:1 B4:2 G4:2', 'E5:2 G5:2 C5:2 E5:2', 'D#5:4 F#5:4',
];

const SECTIONS = [
  { ch: ['Em', 'Em'], intro: true, parts: ['ostinato', 'timp'] },
  { ch: A_CH, mel: A_MEL, lead: 'horns', parts: ['ostinato', 'lowstr', 'timp', 'drums'] },
  { ch: A_CH, mel: A_MEL, lead: 'trumpet', double: 'horns', parts: ['ostinato', 'lowstr', 'timp', 'drums', 'choir', 'brass'] },
  { ch: B_CH, mel: B_MEL, lead: 'histr', parts: ['ostinato', 'lowstr', 'timp', 'drums', 'choir', 'hornpad'] },
  { ch: A_CH, mel: A_MEL, lead: 'trumpet', double: 'horns', parts: ['ostinato', 'lowstr', 'timp', 'drums', 'brass'] },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
const drum = n => 40 + ((n - 40) % 12 + 12) % 12;  // timpani pitch in E2..D#3
let bar = 0;
for (const sec of SECTIONS) {
  sec.ch.forEach((c, bi) => {
    const b = (bar + bi) * 16, { r, t, f } = chord(c), has = p => sec.parts.includes(p);
    const lastBar = bi === sec.ch.length - 1;
    if (has('ostinato')) {
      // gallop per beat (8th + two 16ths); beat 4 jumps to the octave
      for (let beat = 0; beat < 4; beat++) {
        const n = beat === 3 ? r + 12 : beat === 2 ? r + f : r;
        [0, 2, 3].forEach((s, k) => ev('ostinato', b + beat * 4 + s, k === 0 ? 1.6 : 0.8, n, k === 0 ? 0.95 : 0.75));
      }
    }
    if (has('lowstr')) { ev('lowstr', b, 6, r - 12, 0.9); ev('lowstr', b + 6, 2, r - 12, 0.7); ev('lowstr', b + 8, 7, r - 12 + f, 0.85); }
    if (has('timp')) {
      if (sec.intro && bi === 1) for (let s = 0; s < 16; s++) ev('timp', b + s, 1, 40, 0.4 + 0.5 * s / 16);  // roll, crescendo
      else { ev('timp', b, 4, drum(r), 0.9); ev('timp', b + 8, 4, drum(r + f), 0.7); }
    }
    if (has('drums')) {
      [0, 6, 8].forEach(s => ev('bd', b + s, 1, 0, s === 6 ? 0.7 : 0.9));
      if (lastBar) for (let s = 8; s < 16; s++) ev('sn', b + s, 1, 0, 0.5 + 0.06 * (s - 8));  // fill into the next part
      else [4, 12].forEach(s => ev('sn', b + s, 1, 0, 0.85));
      if (bi === 0) ev('crash', b, 8, 0, 0.9);
    }
    if (has('choir')) [12, 12 + t, 12 + f].forEach(iv => ev('choir', b, 15.5, r + iv, 0.75));
    if (has('hornpad')) [t, f, 12].forEach(iv => ev('horns', b, 15.5, r + iv, 0.6));
    if (has('brass')) { [12, 12 + t, 12 + f].forEach(iv => ev('brass', b, 2, r + iv, 1)); }
    if (sec.mel) {
      melody(events, sec.lead, b, sec.mel[bi], 0.95, { scale: 2, gap: 0.2 });
      if (sec.double) melody(events, sec.double, b, sec.mel[bi], 0.8, { scale: 2, gap: 0.2, shift: -12 });
    }
  });
  bar += sec.ch.length;
}

render({
  out: process.argv[2] || 'battle-march.wav',
  stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.25, wet: 0.15 },
});
