// "Dungeon Depths": dark, slow, uneasy. Low string drone, celesta melody, a choir pitched an octave and a half
// down, soft timpani heartbeat, water drops, long echo. D phrygian, 72 BPM. Original melody.
import { render, chord, melody } from '../engine.mjs';

const BPM = 72;
const STEP = 60 / BPM / 2;  // 8th note, 8 per bar

const instruments = {
  celesta: { prog: 8, gain: 1.6, pan: 0.2 },
  musicbox:{ prog: 10, gain: 1.27, pan: -0.3 },
  drone:   { prog: 43, gain: 0.31 },                                  // contrabass
  strings: { prog: 49, gain: 0.32, pan: -0.1 },
  ghosts:  { prog: 53, gain: 0.32, warp: -19, pan: 0.1 },            // voice oohs, pitched far down
  timp:    { prog: 47, gain: 0.45 },
  drops:   { prog: 102, gain: 0.53, pan: 0.5 },                      // echo drops
};

// "crazy" version (node dungeon-depths.mjs out.wav crazy): same notes, a funhouse: theremin, calliope, tuba, accordion, goblins, telephone drops
if (process.argv[3] === 'crazy') Object.assign(instruments, {
  celesta: { prog: 81, gain: 0.93, pan: 0.2, vib: [6, 0.012, 0.1] },  // saw lead with a wide wobble, a theremin
  musicbox:{ prog: 82, gain: 0.88, pan: -0.3 },                  // calliope
  drone:   { prog: 58, gain: 0.5 },                             // tuba
  strings: { prog: 21, gain: 0.44, pan: -0.1 },                  // accordion
  ghosts:  { prog: 101, gain: 0.37, warp: -12, pan: 0.1 },       // goblins
  timp:    { prog: 117, gain: 0.8 },                            // melodic tom
  drops:   { prog: 124, gain: 1.29, pan: 0.5 },                  // telephone
});

const A = { ch: ['Dm', 'Eb', 'Dm', 'C', 'Dm', 'Bb', 'A', 'A'], mel: [
  'A5:4 r:2 F5:2', 'G5:2 Eb5:2 D5:4', 'r:2 A5:2 D6:2 C6:2', 'Bb5:4 G5:4',
  'A5:3 F5:1 D5:4', 'r:2 Bb5:2 D6:2 F6:2', 'E6:4 C#6:2 A5:2', 'A5:8'] };
const B = { ch: ['Bb', 'Eb', 'Dm', 'Dm', 'Gm', 'Eb', 'A', 'A'], mel: [
  'F6:4 D6:2 Bb5:2', 'G5:4 Eb6:4', 'D6:2 A5:2 F5:2 D5:2', 'r:8',
  'G5:2 Bb5:2 D6:3 C6:1', 'Bb5:2 G5:2 Eb5:4', 'C#6:3 E6:1 A5:4', 'r:8'] };

const SECTIONS = [
  { ch: ['Dm', 'Eb', 'Dm', 'Dm'], lead: null, parts: ['drone', 'ghosts'] },
  { ...A, lead: 'celesta', parts: ['drone', 'timp', 'ghosts'] },
  { ...B, lead: 'musicbox', parts: ['drone', 'timp', 'strings'] },
  { ...A, lead: 'celesta', parts: ['drone', 'timp', 'strings', 'ghosts'] },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0;
for (const sec of SECTIONS) {
  sec.ch.forEach((c, bi) => {
    const b = (bar + bi) * 8, { r, t, f } = chord(c), has = p => sec.parts.includes(p);
    if (has('drone')) ev('drone', b, 7.9, 38, 0.8);                       // D2 under everything
    if (has('ghosts')) [19, 19 + t].forEach(iv => ev('ghosts', b, 7.9, r + iv, 0.7));
    if (has('strings')) [12, 12 + t, 12 + f].forEach(iv => ev('strings', b, 7.9, r + iv, 0.6));
    if (has('timp')) { ev('timp', b, 1, 38, 0.6); ev('timp', b + 1, 1, 38, 0.4); }  // heartbeat
    if ((bar + bi) % 3 === 1) ev('drops', b + 5, 2, 84 + ((bar + bi) % 5), 0.6);
    if (sec.lead) melody(events, sec.lead, b, sec.mel[bi], 0.75, { gap: 0.1 });
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'dungeon-depths.wav', stepSec: STEP, steps: bar * 8, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.5, wet: 0.35 } });
