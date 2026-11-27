// "Lone Guardian": a stoic, battle-worn warrior: cool, calm, unhurried. Built like a sample-based beat: a swung
// drum break with ghost notes alone at first, a syncopated octave bassline, a strummed electric-piano loop in
// m7/maj7 colours; an overdriven guitar plays a short stoic call (with grace notes) and a muted guitar answers
// in the gap; a shaker joins the second pass; before the chorus the bass and kick drop out and one note echoes
// alone; the chorus moves to the ride with brass stabs, muted-guitar ghosts and strings. D minor, 92 BPM.
// Original melody and patterns.
import { render, chord, melody, voice, midiOf } from '../engine.mjs';

const BPM = 92;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar
const sw = s => s + (s % 2 ? 0.18 : 0);  // swing: the off 16ths come a little late
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;  // -0.5..0.5, the same every render
const hum = (s, amt = 0.1) => s + rnd() * amt;  // humanize: up to +-0.05 step

const instruments = {
  lead:    { prog: 29, gain: 0.75, pan: 0.1, vib: [5.5, 0.008, 0.25] },  // overdrive guitar
  mute:    { prog: 28, gain: 0.8, pan: -0.35, release: 0.04 },          // muted guitar: answers and ghosts
  keys:    { prog: 4, gain: 0.7, pan: -0.15, release: 0.1 },            // electric piano
  bass:    { prog: 33, gain: 0.35, release: 0.05 },
  brass:   { prog: 61, gain: 0.3, pan: 0.25, release: 0.06 },
  organ:   { prog: 17, gain: 0.55, pan: -0.2 },
  strings: { prog: 49, gain: 0.3, pan: 0.15 },
  kick:    { bank: 128, prog: 0, key: 36, gain: 0.42 },
  snare:   { bank: 128, prog: 0, key: 38, gain: 0.38, pan: 0.05 },
  hat:     { bank: 128, prog: 0, key: 42, gain: 0.9, pan: 0.3 },
  ohat:    { bank: 128, prog: 0, key: 46, gain: 1.0, pan: 0.3 },
  ride:    { bank: 128, prog: 0, key: 51, gain: 1.6, pan: 0.3 },
  shaker:  { bank: 128, prog: 0, key: 70, gain: 1.6, pan: -0.45 },     // maracas
  bongo:   { bank: 128, prog: 0, gain: 0.7, pan: -0.35 },
  crash:   { bank: 128, prog: 0, key: 49, gain: 0.3, pan: -0.3 },
};

// a short stoic call (two quick notes, one held), moved up each time; the muted guitar answers in the gap
const A = { ch: ['Dm7', 'Dm7', 'Bbmaj7', 'C', 'Dm7', 'Dm7', 'Gm7', 'A7'], mel: [
  'A5:2 C6:2 D6:8 r:4', 'A5:2 C6:2 F6:8 r:4', 'F6:2 E6:2 F6:8 r:4', 'C6:2 E6:2 G6:8 r:4',
  'A5:2 C6:2 D6:8 r:4', 'A5:2 C6:2 F6:8 r:4', 'G6:2 F6:2 G6:8 r:4', 'C#6:2 E6:2 A6:8 r:4'] };
const B = { ch: ['Bbmaj7', 'C', 'Am7', 'Dm7', 'Bbmaj7', 'C', 'Gm7|A7', 'A7'], mel: [
  'F6:8 D6:4 F6:4', 'G6:8 E6:4 G6:4', 'A6:6 G6:2 E6:4 C6:4', 'D6:4 F6:4 A6:8',
  'Bb6:8 A6:4 F6:4', 'G6:8 C7:8', 'Bb6:6 G6:2 A6:8', 'C#6:2 D6:2 E6:4 A6:8'] };

const SECTIONS = [
  { ch: ['Dm7', 'Dm7', 'Dm7', 'Dm7'], parts: ['drums'], intro: true },
  { ...A, parts: ['drums', 'bass', 'keys', 'answer'], grace: 'step' },
  { ...A, parts: ['drums', 'bass', 'keys', 'answer', 'bongo', 'organ', 'shaker'], grace: 'step', drop: true },
  { ...B, parts: ['drums', 'bass', 'keys', 'bongo', 'brass', 'strings', 'ghosts', 'ride'], grace: 'octave', crash: true },
];

// the break: kick, snare on 2 and 4 with ghost notes; hats loud on the beat, softer on 8ths, softest on 16ths
const KICK = [[0, 0.95], [7, 0.7], [10, 0.85]];
const SNARE = [[4, 0.95], [6, 0.25], [9, 0.3], [12, 0.95], [15, 0.3]];
const BONGO = [[0, 61, 0.8], [2, 60, 0.5], [3, 60, 0.6], [6, 61, 0.7], [8, 60, 0.8], [10, 61, 0.6], [11, 60, 0.5], [14, 60, 0.7]];
// the bassline: root on one, octave pops, the seventh and the fifth; each note ends before the next starts
const BASS = [[0, 0, 2], [3, 0, 1], [4, 12, 0.8], [6, 10, 1], [8, 0, 1.5], [10, 7, 1], [11, 10, 0.8], [13, 12, 0.8], [14, 0, 1.5]];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel: Math.max(0.05, Math.min(1, vel)) });
const v = x => x + rnd() * 0.12;  // velocity +-0.06
let bar = 0, kv = null, sv = null;
for (const sec of SECTIONS) {
  const has = p => sec.parts.includes(p);
  sec.ch.forEach((names, bi) => {
    const b = (bar + bi) * 16, last = bi === sec.ch.length - 1, halves = names.split('|');
    const dropped = sec.drop && last;  // the bar before the chorus: no bass, no kick, the note echoes alone
    if (has('drums') && !dropped) {
      KICK.forEach(([s, x]) => ev('kick', b + hum(sw(s)), 1, 0, v(x)));
      SNARE.forEach(([s, x]) => ev('snare', b + hum(sw(s)) + (x > 0.5 ? 0.06 : 0), 1, 0, v(x)));  // backbeat a hair late
      const top = has('ride') ? 'ride' : 'hat';
      for (let s = 0; s < 16; s++) if (s !== 14 || top === 'ride')
        ev(top, b + hum(sw(s)), 0.5, 0, v(s % 4 === 0 ? 0.8 : s % 2 ? 0.35 : 0.6));
      if (top === 'hat') ev('ohat', b + 14, 2, 0, v(0.6));  // cut by the next closed hat on step 0
      if (last) [12, 13, 14, 15].forEach((s, k) => ev('snare', b + sw(s), 1, 0, [0.5, 0.6, 0.72, 0.9][k]));
    }
    if (has('shaker') && !dropped) for (let s = 0; s < 16; s++) ev('shaker', b + hum(sw(s)), 0.5, 0, v(s % 2 ? 0.35 : 0.55));
    if (has('bongo') && !dropped) BONGO.forEach(([s, k, x]) => ev('bongo', b + hum(sw(s)), 1, k, v(x)));
    if (sec.crash && bi % 4 === 0) ev('crash', b, 8, 0, 0.8);
    halves.forEach((name, hi) => {
      const span = 16 / halves.length, h = b + hi * span, c = chord(name);
      const root = 38 + ((c.r - 38) % 12 + 12) % 12;  // D2-C#3
      if ((has('bass') && !dropped) || (sec.intro && bi >= 2)) BASS.filter(([s]) => s < span).forEach(([s, iv, len]) =>
        ev('bass', h + hum(sw(s)), len, root - 12 + iv, v(s % 4 ? 0.7 : 0.95)));
      // the electric piano loop, strummed (each note a touch later): a stab, a short one, a held one
      kv = voice(c.r, c.tones.slice(0, 4), kv, 55, 70);
      const strum = (at, len, x) => kv.forEach((m, k) => ev('keys', at + k * 0.07, len, m, v(x)));
      if (has('keys')) {
        if (dropped) strum(h, 15.5, 0.6);
        else [[0, 2.5, 0.85], [3, 0.8, 0.55], [10, 3, 0.7]].filter(([s]) => s < span).forEach(([s, len, x]) => strum(h + hum(sw(s)), len, x));
      }
      if (has('brass')) [[0, 1.5], [7, 1]].filter(([s]) => s < span).forEach(([s, len]) =>
        kv.slice(0, 3).forEach(m => ev('brass', h + sw(s), len, m, 0.85)));
      // chicka: barely-there muted-guitar ghosts between the stabs
      if (has('ghosts')) [2, 3, 5, 11, 13].filter(s => s < span).forEach(s =>
        kv.slice(0, 2).forEach(m => ev('mute', h + hum(sw(s)), 0.25, m, v(0.4))));
      if (has('organ')) kv.forEach(m => ev('organ', h, span - 0.2, m, 0.55));
      sv = voice(c.r, c.tones, sv, 60, 76);
      if (has('strings')) sv.forEach(m => ev('strings', h, span - 0.2, m, 0.6));
    });
    // before the 4-bar loop restarts: the next chord a half step low, very short (a jazzy slide in)
    if (has('keys') && bi % 4 === 3 && !dropped) kv.forEach(m => ev('keys', b + 15.5, 0.5, m - 1, 0.45));
    if (sec.mel) {
      melody(events, 'lead', b, sec.mel[bi], 0.9, { gap: 0.1 });
      // grace notes: a quiet note a step below (or an octave below in the chorus) just before each held note
      let at = 0;
      for (const tok of sec.mel[bi].split(' ')) {
        const [n, l] = tok.split(':');
        if (n !== 'r' && +l >= 6) ev('lead', b + at - 0.5, 0.45, midiOf(n) - (sec.grace === 'octave' ? 12 : 2), 0.4);
        at += +l;
      }
      // the answer: a muted-guitar lick in the call's gap; in the dropped bar, the held note echoes instead
      const r = chord(halves[0]).r, low = 50 + ((r - 50) % 12 + 12) % 12;
      if (dropped) [[12, 0.5], [15, 0.28]].forEach(([s, x]) => ev('lead', b + s, 0.9, midiOf('A6'), x));
      else if (has('answer')) [[12, 0], [13, 3], [14, 5], [15, 7]].forEach(([s, iv]) => ev('mute', b + hum(sw(s)), 0.8, low + iv, v(0.75)));
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'lone-guardian.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.25, wet: 0.15 } });
