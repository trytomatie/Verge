// "Forest Path": travel and exploring the wilds by day. Pan flute melody, kalimba 8ths, marimba answer,
// nylon guitar, acoustic bass, shaker and wood block. F major, 112 BPM. Original melody.
import { render, chord, melody } from '../engine.mjs';

const BPM = 112;
const STEP = 60 / BPM / 2;  // 8th note

const instruments = {
  panflute: { prog: 75, gain: 0.68, pan: 0.05, vib: [5, 0.004, 0.25] },
  marimba:  { prog: 12, gain: 1.6, pan: 0.3 },
  kalimba:  { prog: 108, gain: 0.38, pan: -0.3 },
  guitar:   { prog: 24, gain: 0.45, pan: 0.2 },
  bass:     { prog: 32, gain: 0.64 },
  shaker:   { bank: 128, prog: 0, key: 70, gain: 0.95, pan: 0.4 },
  wood:     { bank: 128, prog: 0, key: 76, gain: 1.25, pan: -0.2 },
};

// "crazy" version (node forest-path.mjs out.wav crazy): same notes, calypso: muted trumpet, steel drums, harpsichord, ukulele, acid bass, agogo
if (process.argv[3] === 'crazy') Object.assign(instruments, {
  panflute: { prog: 59, gain: 3.41, pan: 0.05 },                 // muted trumpet
  marimba:  { prog: 114, gain: 2.16, pan: 0.3 },                  // steel drums
  kalimba:  { prog: 6, gain: 0.54, pan: -0.3 },                  // harpsichord
  guitar:   { bank: 8, prog: 24, gain: 0.55, pan: 0.2 },         // ukulele
  bass:     { bank: 8, prog: 38, gain: 0.73 },                   // acid bass
  wood:     { prog: 113, key: 72, gain: 0.39, pan: -0.2 },       // agogo
});

const A = { ch: ['F', 'C', 'Dm', 'Bb', 'F', 'C', 'Bb', 'C'], mel: [
  'C5:2 F5:2 A5:3 G5:1', 'E5:2 G5:2 C6:4', 'D5:2 F5:2 A5:2 D6:2', 'D6:3 C6:1 Bb5:4',
  'A5:2 C6:2 F5:2 A5:2', 'G5:4 E5:2 C5:2', 'D5:2 F5:2 Bb5:2 A5:2', 'G5:6 r:2'] };
const B = { ch: ['Dm', 'Bb', 'F', 'C', 'Dm', 'Bb', 'Gm', 'C'], mel: [
  'A5:3 F5:1 D5:4', 'Bb5:3 F5:1 D5:4', 'A5:2 C6:2 F6:2 C6:2', 'E5:4 G5:4',
  'F5:2 A5:2 D6:3 C6:1', 'Bb5:2 D6:2 F5:4', 'G5:2 Bb5:2 D6:2 C6:2', 'C6:4 E5:4'] };

const SECTIONS = [
  { ch: ['F', 'C'], lead: null },
  { ...A, lead: 'panflute' },
  { ...B, lead: 'marimba', also: 'panflute' },
  { ...A, lead: 'panflute', perc: true },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0;
for (const sec of SECTIONS) {
  sec.ch.forEach((c, bi) => {
    const b = (bar + bi) * 8, { r, t, f } = chord(c);
    [12, 12 + f, 24, 12 + t + 12, 24 + f - 12, 24, 12 + f, 12 + t].forEach((iv, k) => ev('kalimba', b + k, 1.5, r + iv, k % 2 ? 0.6 : 0.85));
    if (sec.lead) {
      [0, f, 12, 12 + t].forEach((iv, k) => ev('guitar', b + k * 2, 2.5, r + iv - 12 + 12, 0.7));
      ev('bass', b, 3.5, r - 12, 0.85); ev('bass', b + 4, 2, r - 12 + f, 0.7); ev('bass', b + 6, 2, r, 0.6);
      for (let k = 0; k < 8; k++) ev('shaker', b + k, 1, 0, k % 2 ? 0.55 : 0.8);
      if (sec.perc || sec.also) [3, 6].forEach(s => ev('wood', b + s, 1, 0, 0.8));
      melody(events, sec.lead, b, sec.mel[bi], 0.85, { gap: 0.12 });
      if (sec.also) melody(events, sec.also, b, sec.mel[bi], 0.55, { gap: 0.12, shift: -12 });
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'forest-path.wav', stepSec: STEP, steps: bar * 8, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.3, wet: 0.2 } });
