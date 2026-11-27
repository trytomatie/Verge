// "Tavern Jig": a lively inn or festival. 6/8 jig: tin whistle and fiddle, accordion and guitar chops,
// acoustic bass, hand drum and tambourine. G major. Original melody.
import { render, chord, melody } from '../engine.mjs';

const BPM = 118;            // dotted quarters per minute
const STEP = 60 / BPM / 3;  // one step = an 8th note, 6 per bar

const instruments = {
  whistle: { bank: 24, prog: 75, gain: 0.8, pan: -0.15, vib: [5.5, 0.004, 0.2] },
  fiddle:  { prog: 110, gain: 0.7, pan: 0.2, vib: [6, 0.004, 0.15] },
  accord:  { bank: 8, prog: 21, gain: 0.44, pan: 0.3, release: 0.08 },
  guitar:  { prog: 24, gain: 0.28, pan: -0.35, release: 0.08 },
  bass:    { prog: 32, gain: 0.4, release: 0.1 },
  drum:    { bank: 128, prog: 0, key: 41, gain: 0.39 },             // low floor tom as a hand drum
  tamb:    { bank: 128, prog: 0, key: 54, gain: 4.0, pan: 0.4 },
};

// "crazy" version (node tavern-jig.mjs out.wav crazy): same notes, a metal jig: overdrive and distortion guitars, rock organ, synth bass, rock kick
if (process.argv[3] === 'crazy') Object.assign(instruments, {
  whistle: { prog: 29, gain: 0.59, pan: -0.15 },                  // overdrive guitar
  fiddle:  { prog: 30, gain: 4.57, pan: 0.2 },                    // distortion guitar
  accord:  { prog: 18, gain: 0.35, pan: 0.3, release: 0.08 },    // rock organ
  guitar:  { prog: 30, gain: 0.95, pan: -0.35, release: 0.05 },  // distortion chops
  bass:    { prog: 38, gain: 0.34, release: 0.08 },               // synth bass
  drum:    { bank: 128, prog: 16, key: 36, gain: 0.26 },         // rock kick
});

const A = { ch: ['G', 'C', 'G', 'D', 'G', 'C', 'D', 'G'], mel: [
  'D5:1 B4:1 D5:1 G5:2 B5:1', 'C6:1 B5:1 A5:1 G5:1 E5:1 C5:1', 'B4:1 D5:1 G5:1 B5:2 A5:1', 'A5:2 F#5:1 D5:3',
  'D5:1 G5:1 B5:1 D6:2 B5:1', 'C6:1 E6:1 C6:1 G5:1 E5:1 C5:1', 'D5:1 F#5:1 A5:1 C6:1 B5:1 A5:1', 'G5:3 G4:2 r:1'] };
const B = { ch: ['Em', 'C', 'G', 'D', 'Em', 'C', 'D', 'G'], mel: [
  'E5:1 G5:1 B5:1 E6:2 B5:1', 'C6:1 B5:1 A5:1 G5:2 E5:1', 'D5:1 G5:1 B5:1 D6:2 B5:1', 'A5:1 B5:1 A5:1 F#5:2 D5:1',
  'G5:1 F#5:1 E5:1 B5:2 G5:1', 'E6:2 D6:1 C6:2 A5:1', 'B5:1 A5:1 G5:1 F#5:1 E5:1 F#5:1', 'G5:3 D5:3'] };

const SECTIONS = [
  { ch: ['G', 'D'], leads: [] },
  { ...A, leads: ['whistle'] },
  { ...A, leads: ['fiddle'] },
  { ...B, leads: ['fiddle', 'whistle'] },
  { ...A, leads: ['whistle', 'fiddle'] },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0;
for (const sec of SECTIONS) {
  sec.ch.forEach((c, bi) => {
    const b = (bar + bi) * 6, { r, t, f } = chord(c);
    // boom-chick in two dotted quarters: bass on the beat, chords on the off-eighths
    ev('bass', b, 2, r - 12, 0.9); ev('bass', b + 3, 2, r - 12 + f, 0.75);
    for (const s of [1, 2, 4, 5]) [12, 12 + t, 12 + f].forEach(iv => ev('accord', b + s, 0.8, r + iv, s % 3 === 1 ? 0.85 : 0.65));
    for (const s of [0, 3]) [0, f, 12, 12 + t].forEach(iv => ev('guitar', b + s, 1.5, r + iv, 0.8));
    ev('drum', b, 1, 0, 0.95); ev('drum', b + 3, 1, 0, 0.75); ev('drum', b + 5, 1, 0, 0.5);
    ev('tamb', b + 2, 1, 0, 0.8); ev('tamb', b + 5, 1, 0, 0.8);
    if (sec.mel) sec.leads.forEach((l, i) => melody(events, l, b, sec.mel[bi], i ? 0.7 : 0.9, { gap: 0.12, shift: i && l === 'fiddle' ? -12 : 0 }));
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'tavern-jig.wav', stepSec: STEP, steps: bar * 6, instruments, events,
  echo: { delay: 60 / BPM / 2, feedback: 0.2, wet: 0.12 } });
