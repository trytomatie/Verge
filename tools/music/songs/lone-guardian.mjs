// "Lone Guardian": a stoic, battle-worn warrior: cool, calm, unhurried. A guitar song over a swung drum break:
// a clean electric guitar fingerpicks the m7/maj7 chords, an overdriven lead guitar plays a short stoic call
// (with grace notes) and a muted guitar answers in the gap; palm-muted chugs and a shaker build the second pass;
// before the chorus the bass and kick drop out and one note echoes alone; the chorus adds distorted power
// chords, the ride and strings; then an 8-bar guitar solo. D minor, 92 BPM. Original melody and patterns.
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
  cgtr:    { prog: 27, gain: 0.85, pan: -0.2, release: 0.15 },          // clean electric guitar, fingerpicked
  crunch:  { prog: 30, gain: 0.65, pan: 0.35, release: 0.05 },          // distortion guitar, power chords
  bass:    { prog: 33, gain: 0.35, release: 0.05 },
  strings: { prog: 49, gain: 0.3, pan: 0.15 },
  kick:    { bank: 128, prog: 0, key: 36, gain: 0.42 },
  snare:   { bank: 128, prog: 0, key: 38, gain: 0.38, pan: 0.05 },
  hat:     { bank: 128, prog: 0, key: 42, gain: 0.9, pan: 0.3 },
  ohat:    { bank: 128, prog: 0, key: 46, gain: 1.0, pan: 0.3 },
  ride:    { bank: 128, prog: 0, key: 51, gain: 1.6, pan: 0.3 },
  shaker:  { bank: 128, prog: 0, key: 70, gain: 1.6, pan: -0.45 },     // maracas
  crash:   { bank: 128, prog: 0, key: 49, gain: 0.3, pan: -0.3 },
};

// a short stoic call (two quick notes, one held), moved up each time; the muted guitar answers in the gap
const A = { ch: ['Dm7', 'Dm7', 'Bbmaj7', 'C', 'Dm7', 'Dm7', 'Gm7', 'A7'], mel: [
  'A5:2 C6:2 D6:8 r:4', 'A5:2 C6:2 F6:8 r:4', 'Bb6:2 A6:2 Bb6:8 r:4', 'C6:2 E6:2 G6:8 r:4',
  'A5:2 C6:2 D6:8 r:4', 'A5:2 C6:2 F6:8 r:4', 'G6:2 F6:2 G6:8 r:4', 'C#6:2 E6:2 A6:8 r:4'] };
const B = { ch: ['Bbmaj7', 'C', 'Am7', 'Dm7', 'Bbmaj7', 'C', 'Gm7|A7', 'A7'], mel: [
  'F6:8 D6:4 F6:4', 'G6:8 E6:4 G6:4', 'A6:6 G6:2 E6:4 C6:4', 'D6:4 F6:4 A6:8',
  'Bb6:8 A6:4 F6:4', 'G6:8 C7:8', 'Bb6:6 G6:2 A6:8', 'C#6:2 D6:2 E6:4 A6:8'] };

// the guitar solo over the verse chords: bent held notes, a climb, a 16th-note run, landing on a held A
const SOLO = { ch: A.ch, mel: [
  'D4:2 F4:2 G4:2 A4:10', 'C5:3 A4:1 C5:2 D5:10', 'F5:2 D5:2 C5:2 A4:2 Bb4:8', 'C5:2 D5:2 E5:2 G5:10',
  'A4:1 C5:1 D5:1 F5:1 A5:1 F5:1 D5:1 C5:1 A4:1 C5:1 D5:1 F5:1 A5:1 C6:1 A5:1 F5:1', 'G5:2 A5:2 C6:2 D6:10',
  'D5:1 F5:1 G5:1 A5:1 Bb5:1 A5:1 G5:1 A5:1 Bb5:1 C6:1 D6:1 C6:1 Bb5:2 G5:2', 'A5:16'] };

const SECTIONS = [
  { ch: ['Dm7', 'Dm7', 'Dm7', 'Dm7'], parts: ['drums', 'cgtr'], intro: true },
  { ...A, parts: ['drums', 'bass', 'cgtr', 'answer'], grace: 'step' },
  { ...A, parts: ['drums', 'bass', 'cgtr', 'answer', 'chug', 'shaker'], grace: 'step', drop: true },
  { ...B, parts: ['drums', 'bass', 'cgtr', 'crunch', 'strings', 'ghosts', 'ride'], grace: 'octave', crash: true },
  { ...SOLO, parts: ['drums', 'bass', 'cgtr', 'crunch', 'ride'], grace: 'step', crash: true },
];

// the break: kick, snare on 2 and 4 with ghost notes; hats loud on the beat, softer on 8ths, softest on 16ths
const KICK = [[0, 0.95], [7, 0.7], [10, 0.85]];
const SNARE = [[4, 0.95], [6, 0.25], [9, 0.3], [12, 0.95], [15, 0.3]];
// fingerpicking: the bass note, then the chord rolling up and back in swung 8ths (indexes into [bass, ...chord])
const PICK = [[0, 0, 0.8], [2, 2, 0.5], [4, 3, 0.55], [6, 4, 0.5], [8, 1, 0.65], [10, 3, 0.5], [12, 4, 0.55], [14, 2, 0.5]];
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
    if (sec.crash && bi % 4 === 0) ev('crash', b, 8, 0, 0.8);
    halves.forEach((name, hi) => {
      const span = 16 / halves.length, h = b + hi * span, c = chord(name);
      const root = 38 + ((c.r - 38) % 12 + 12) % 12;  // D2-C#3
      if ((has('bass') && !dropped) || (sec.intro && bi >= 2)) BASS.filter(([s]) => s < span).forEach(([s, iv, len]) =>
        ev('bass', h + hum(sw(s)), len, root - 12 + iv, v(s % 4 ? 0.7 : 0.95)));
      // the clean guitar fingerpicks the voice-led chord over its bass note; in the dropped bar one strummed chord rings
      kv = voice(c.r, c.tones.slice(0, 4), kv, 55, 70);
      const strings6 = [root + 12, ...kv];
      if (has('cgtr')) {
        if (dropped) strings6.forEach((m, k) => ev('cgtr', h + k * 0.12, 15.5 - k * 0.12, m, 0.6));
        else PICK.filter(([s]) => s < span).forEach(([s, k, x]) => ev('cgtr', h + hum(sw(s)), s ? 3 : 6, strings6[Math.min(k, strings6.length - 1)], v(x)));
      }
      // palm-muted chugs (second verse) and distorted power chords (chorus, solo): root, fifth, octave
      const power = [root, root + 7, root + 12];
      if (has('chug') && !dropped) [0, 2, 3, 6, 8, 10, 11, 14].filter(s => s < span).forEach(s => power.slice(0, 2).forEach(m => ev('mute', h + hum(sw(s)), 0.5, m, v(s % 4 ? 0.35 : 0.55))));
      if (has('crunch')) [[0, 2.8, 0.9], [3, 0.8, 0.6], [6, 1.8, 0.75], [10, 2.8, 0.85], [14, 1.6, 0.6]].filter(([s]) => s < span)
        .forEach(([s, len, x]) => power.forEach((m, k) => ev('crunch', h + hum(sw(s)) + k * 0.04, len, m, v(x))));
      // chicka: barely-there muted-guitar ghosts between the stabs
      if (has('ghosts')) [2, 3, 5, 11, 13].filter(s => s < span).forEach(s =>
        kv.slice(0, 2).forEach(m => ev('mute', h + hum(sw(s)), 0.25, m, v(0.4))));
      sv = voice(c.r, c.tones, sv, 60, 76);
      if (has('strings')) sv.forEach(m => ev('strings', h, span - 0.2, m, 0.6));
    });
    // before the 4-bar loop restarts: the next chord a half step low, very short (a slide in)
    if (has('cgtr') && bi % 4 === 3 && !dropped) kv.forEach(m => ev('cgtr', b + 15.5, 0.5, m - 1, 0.4));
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
