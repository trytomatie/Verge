// "Sea Breeze": a carefree, sunny theme for the young hero: a seaside town, a bright morning, a laugh before the
// journey turns serious. Light acoustic pop: a fingerpicked steel guitar and soft piano, a round bass and easy
// drums; a clean electric guitar sings the tune, then strings and a flute lift the chorus. One steady rhythm
// (long, short, two even notes, then a held note), every phrase landing by step on a plain chord tone.
// D major, 96 BPM. Inspired by the mood of a JRPG hero's theme; original melody.
import { render, chord, melody, voice } from '../engine.mjs';

const BPM = 96;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
const hum = s => s + rnd() * 0.1;
const v = x => Math.max(0.05, Math.min(1, x + rnd() * 0.1));

const instruments = {
  lead:    { prog: 27, gain: 0.9, pan: 0.1, vib: [5, 0.003, 0.3] },  // clean electric guitar
  flute:   { prog: 73, gain: 0.55, pan: 0.25, vib: [5, 0.004, 0.3] },
  strings: { prog: 49, gain: 0.45, pan: -0.1 },
  gtr:     { prog: 25, gain: 0.95, pan: -0.3 },                       // steel guitar, fingerpicked
  piano:   { prog: 0, gain: 0.45, pan: 0.2 },
  bass:    { prog: 33, gain: 0.3, release: 0.06 },                  // finger bass
  kick:    { bank: 128, prog: 0, key: 36, gain: 0.3 },
  snare:   { bank: 128, prog: 0, key: 38, gain: 0.22, pan: 0.05 },
  stick:   { bank: 128, prog: 0, key: 37, gain: 0.4, pan: 0.05 },
  hat:     { bank: 128, prog: 0, key: 42, gain: 0.9, pan: 0.3 },
  ohat:    { bank: 128, prog: 0, key: 46, gain: 0.6, pan: 0.3 },
  shaker:  { bank: 128, prog: 0, key: 82, gain: 0.45, pan: -0.4 },
  crash:   { bank: 128, prog: 0, key: 49, gain: 0.3, pan: -0.3 },
  tom:     { bank: 128, prog: 0, gain: 0.4, pan: -0.15 },
};

// written an octave above where the guitar plays it
const A = { ch: ['D', 'A/C#', 'Bm', 'G', 'D', 'A/C#', 'G', 'A'], mel: [
  'F#5:6 E5:2 D5:4 E5:4', 'E5:16', 'F#5:6 G5:2 A5:4 B5:4', 'B5:16',
  'A5:6 G5:2 F#5:4 D5:4', 'C#5:16', 'D5:6 E5:2 F#5:4 G5:4', 'A5:16'] };
const B = { ch: ['G', 'A', 'F#m', 'Bm', 'G', 'A', 'D', 'D'], mel: [
  'D6:6 C#6:2 B5:4 D6:4', 'C#6:16', 'C#6:6 B5:2 A5:4 C#6:4', 'D6:16',
  'D6:6 C#6:2 B5:4 D6:4', 'E6:16', 'F#6:6 E6:2 D6:4 E6:4', 'D6:16'] };

const SECTIONS = [
  { ch: ['D', 'A/C#', 'Bm', 'G'], parts: ['gtr'] },
  { ...A, parts: ['gtr', 'piano', 'bass', 'light'] },
  { ...B, parts: ['gtr', 'piano', 'bass', 'drums', 'strings'], crash: true },
  { ...A, parts: ['gtr', 'piano', 'bass', 'drums', 'shaker'], drop: true },
  { ...B, parts: ['gtr', 'piano', 'bass', 'drums', 'shaker', 'strings', 'stack', 'flute'], crash: true },
];

// fingerpicking: bass, then the chord rolling up and back in 8ths
const PICK = [0, 2, 1, 3, 2, 1, 3, 2];
// bass: root, a push, the fifth, the octave walking back
const BASS = [[0, 0, 5.5], [6, 0, 1.6], [8, 7, 3.5], [12, 12, 1.6], [14, 7, 1.6]];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0, gv = null, pv = null, sv = null;
for (const sec of SECTIONS) {
  const has = p => sec.parts.includes(p);
  sec.ch.forEach((name, bi) => {
    const b = (bar + bi) * 16, last = bi === sec.ch.length - 1, dropped = sec.drop && last, c = chord(name);
    const low = 38 + ((c.bass - 38) % 12 + 12) % 12;  // D2-C#3 (slash bass included)
    gv = voice(c.r, c.tones.slice(0, 3), gv, 55, 71);
    const pick = [low + 12, ...gv];
    if (has('gtr')) PICK.forEach((k, s) => ev('gtr', b + hum(s * 2), s ? 2.6 : 7.5, pick[k], v(s ? 0.5 : 0.7)));
    pv = voice(c.r, c.tones, pv, 60, 76);
    if (has('piano')) [0, 6, 10].forEach(s => pv.forEach(m => ev('piano', b + hum(s), s ? 3.5 : 5.5, m, v(s ? 0.4 : 0.5))));
    if (has('bass') && !dropped) BASS.forEach(([s, iv, len]) => ev('bass', b + hum(s), len, low - 12 + iv, v(s % 8 ? 0.65 : 0.85)));
    sv = voice(c.r, c.tones.slice(0, 3), sv, 57, 72);
    if (has('strings')) sv.forEach(m => ev('strings', b, 15.8, m, 0.55));
    if (has('light')) {  // the verse: side stick and hats only
      [0, 8].forEach(s => ev('kick', b + hum(s), 1, 0, v(0.6)));
      [4, 12].forEach(s => ev('stick', b + hum(s), 1, 0, v(0.6)));
      for (let s = 0; s < 16; s += 2) ev('hat', b + hum(s), 1, 0, v(s % 4 ? 0.35 : 0.5));
    }
    if (has('drums') && !dropped) {
      [0, 8, 10].forEach(s => ev('kick', b + hum(s), 1, 0, v(s === 10 ? 0.6 : 0.85)));
      [4, 12].forEach(s => ev('snare', b + hum(s), 1, 0, v(0.85)));
      for (let s = 0; s < 16; s += 2) if (s !== 14) ev('hat', b + hum(s), 1, 0, v(s % 4 ? 0.4 : 0.6));
      ev('ohat', b + 14, 2, 0, v(0.45));
    }
    if (has('shaker') && !dropped) for (let s = 0; s < 16; s++) ev('shaker', b + hum(s), 0.5, 0, v(s % 2 ? 0.3 : 0.5));
    if (dropped) [[8, 50], [10, 48], [12, 47], [13, 45], [14, 43], [15, 41]].forEach(([s, k], i) => ev('tom', b + s, 1, k, 0.5 + i * 0.06));
    if (sec.crash && bi % 4 === 0) ev('crash', b, 8, 0, 0.7);
    if (sec.mel) {
      const lift = 0.88 + 0.12 * (bi % 4) / 3;
      melody(events, 'lead', b, sec.mel[bi], 0.85 * lift, { expr: true, shift: -12 });
      if (has('stack')) melody(events, 'strings', b, sec.mel[bi], 0.6 * lift, { expr: true, shift: -12 });
      if (has('flute')) melody(events, 'flute', b, sec.mel[bi], 0.6 * lift, { expr: true });
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'sea-breeze.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.25, wet: 0.15 } });
