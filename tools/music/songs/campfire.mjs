// "Campfire": quiet, sad or tender moments, resting at camp, a farewell. Piano, nylon guitar arpeggios,
// slow strings, oboe, cello. A minor, 76 BPM. Original melody.
import { render, chord, melody } from '../engine.mjs';

const BPM = 76;
const STEP = 60 / BPM / 2;  // 8th note

const instruments = {
  piano:   { prog: 0, gain: 1.6, pan: -0.1 },
  oboe:    { prog: 68, gain: 0.7, pan: 0.15, vib: [5, 0.004, 0.3] },
  guitar:  { prog: 24, gain: 0.5, pan: -0.3 },
  strings: { prog: 49, gain: 0.3, pan: 0.2 },
  cello:   { prog: 42, gain: 0.37, pan: 0.1 },
};

// "crazy" version (node campfire.mjs out.wav crazy): same notes, a sad cowboy: honky-tonk piano, harmonica, banjo, whistling, fretless bass
if (process.argv[3] === 'crazy') Object.assign(instruments, {
  piano:   { prog: 3, gain: 1.75, pan: -0.1 },                    // honky-tonk piano
  oboe:    { prog: 22, gain: 1.51, pan: 0.15 },                   // harmonica
  guitar:  { prog: 105, gain: 0.62, pan: -0.3 },                  // banjo
  strings: { bank: 11, prog: 78, gain: 0.22, pan: 0.2 },          // whistling
  cello:   { prog: 35, gain: 0.52, pan: 0.1 },                   // fretless bass
});

const A = { ch: ['Am', 'F', 'C', 'G', 'Am', 'F', 'Dm', 'E'], mel: [
  'E5:4 C5:2 B4:2', 'A4:4 C5:2 F5:2', 'E5:4 G5:2 E5:2', 'D5:6 r:2',
  'E5:3 F5:1 E5:2 C5:2', 'A4:4 C5:2 A4:2', 'F5:4 E5:2 D5:2', 'E5:2 G#4:2 B4:4'] };
const B = { ch: ['F', 'G', 'Em', 'Am', 'F', 'G', 'E', 'E'], mel: [
  'A5:4 G5:2 F5:2', 'G5:4 F5:2 E5:2', 'E5:2 D5:2 B4:2 G5:2', 'A5:6 r:2',
  'F5:2 A5:2 C6:2 A5:2', 'B5:4 G5:2 D5:2', 'E5:4 G#5:2 B5:2', 'E5:8'] };

const SECTIONS = [
  { ch: ['Am', 'E'], lead: null, parts: [] },
  { ...A, lead: 'piano', parts: [] },
  { ...A, lead: 'oboe', parts: ['strings', 'cello'] },
  { ...B, lead: 'piano', parts: ['strings'] },
  { ...A, lead: 'piano', also: 'oboe', parts: ['strings', 'cello'] },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0;
for (const sec of SECTIONS) {
  sec.ch.forEach((c, bi) => {
    const b = (bar + bi) * 8, { r, t, f } = chord(c), has = p => sec.parts.includes(p);
    [0, f, 12, 12 + t, 12 + f, 12 + t, 12, f].forEach((iv, k) => ev('guitar', b + k, 2, r - 12 + iv, k === 0 ? 0.85 : 0.6));
    if (has('strings')) [12, 12 + t, 12 + f].forEach(iv => ev('strings', b, 7.9, r + iv, 0.6));
    if (has('cello')) { ev('cello', b, 3.8, r - 12, 0.8); ev('cello', b + 4, 3.8, r - 12 + f, 0.7); }
    if (sec.lead) melody(events, sec.lead, b, sec.mel[bi], 0.8, { gap: 0.1 });
    if (sec.also) melody(events, sec.also, b, sec.mel[bi], 0.6, { gap: 0.1, shift: -12 });
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'campfire.wav', stepSec: STEP, steps: bar * 8, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.35, wet: 0.25 } });
