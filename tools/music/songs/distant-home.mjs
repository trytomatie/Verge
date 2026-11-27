// "Distant Home": a deeply emotional solo piano piece (a death, a farewell, a memory, the end of a journey).
// Flowing triplet arpeggios under a high, singing melody; in the middle it swells into octaves with soft
// strings, then falls back to the piano alone. F# minor, 60 BPM in 12/8. Style inspired by solo-piano JRPG
// ballads; original melody. Phrases end high.
import { render, chord, melody } from '../engine.mjs';

const BPM = 60;
const STEP = 60 / BPM / 3;  // one step = an 8th-note triplet, 12 per bar

const instruments = {
  piano:   { prog: 0, gain: 3.2, pan: 0.05 },             // melody
  octave:  { prog: 0, gain: 1.6, pan: 0.0 },              // the melody an octave down, in the swell
  pianoL:  { prog: 0, gain: 0.9, pan: -0.15 },            // left-hand triplets
  strings: { prog: 49, gain: 0.28, pan: -0.1 },
  violins: { prog: 48, gain: 0.5, pan: 0.2, vib: [5.5, 0.004, 0.3] },
  cello:   { prog: 42, gain: 0.3, pan: 0.15 },
};

// melody units: one = a triplet 8th, 3 = a beat, 12 = a bar
const A = { ch: ['F#m', 'D', 'A', 'E', 'F#m', 'Bm', 'D', 'E'], mel: [
  'C#5:3 F#5:3 G#5:3 A5:3', 'F#5:6 E5:3 A5:3', 'E5:3 A5:3 B5:3 C#6:3', 'B5:6 G#5:3 B5:3',
  'C#6:3 B5:3 A5:3 C#6:3', 'D6:6 C#6:3 F#6:3', 'E6:3 D6:3 C#6:3 D6:3', 'B5:6 E6:6'] };
const B = { ch: ['D', 'E', 'C#m', 'F#m', 'Bm', 'E', 'A', 'C#'], mel: [
  'F#6:6 E6:3 D6:3', 'E6:6 B5:3 E6:3', 'E6:3 C#6:3 E6:3 G#6:3', 'F#6:3 A6:9',
  'D6:3 B5:3 D6:3 F#6:3', 'E6:3 G#6:3 B6:6', 'A6:6 G#6:3 A6:3', 'E#6:3 G#6:3 C#7:6'] };

const SECTIONS = [
  { ch: ['F#m', 'D'], parts: [] },
  { ...A, parts: [] },
  { ...A, parts: ['strings'] },
  { ...B, parts: ['strings', 'violins', 'cello', 'octave', 'big'] },
  { ...A, soft: true, parts: [] },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0;
for (const sec of SECTIONS) {
  sec.ch.forEach((name, bi) => {
    const b = (bar + bi) * 12, has = p => sec.parts.includes(p), { r, t, f } = chord(name);
    const arp = sec.soft ? 0.4 : has('big') ? 0.6 : 0.5;
    // left hand: the bass, then triplets rising to a high note in each half bar
    ev('pianoL', b, 11.5, r - 12, arp + 0.1);
    if (has('big')) ev('pianoL', b, 11.5, r - 24, arp);  // bass octave in the swell
    [f, 12, 12 + t, 19, 12 + t, f, 12, 12 + t, 19, 24, 19]
      .forEach((iv, k) => ev('pianoL', b + 1 + k, 3, r - 12 + iv, k === 5 ? arp + 0.05 : arp - 0.05));
    if (has('strings')) [12, 12 + t, 12 + f].forEach(iv => ev('strings', b, 11.8, r + iv, has('big') ? 0.7 : 0.5));
    if (has('cello')) ev('cello', b, 11.8, r - 12, 0.7);
    if (sec.mel) {
      const vel = sec.soft ? 0.65 : has('big') ? 0.9 : 0.8;
      melody(events, 'piano', b, sec.mel[bi], vel, { gap: 0.1 });
      if (has('octave')) melody(events, 'octave', b, sec.mel[bi], 0.7, { gap: 0.1, shift: -12 });
      if (has('violins')) melody(events, 'violins', b, sec.mel[bi], 0.6, { gap: 0.05, shift: -12 });
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'distant-home.wav', stepSec: STEP, steps: bar * 12, instruments, events,
  echo: { delay: 60 / BPM * 0.5, feedback: 0.42, wet: 0.3 } });
