// "Violin Rush": modern JRPG battle style (violin lead over an electronic beat, piano 16ths, synth bass,
// strings, brass hits). D minor, 160 BPM. Original melody.
// How it is built:
// - Verse: one motif (D E F A: two steps up, a leap) moved up by sequence on each chord; phrases end high.
// - Chorus: the "royal road" (Bbmaj7 C Am7 Dm = IV V iii vi of F) with long violin notes, climbing to the one
//   highest note (bar 7, A over A7sus4) and landing on A7, which pulls back to D minor.
// - Bridge: quieter, the violin low; the bass walks down G F Eb D C Bb under slash chords, then A7.
// - Piano, strings and brass hits are voice-led (each chord moves to the nearest notes).
import { render, chord, melody, voice } from '../engine.mjs';

const BPM = 160;
const STEP = 60 / BPM / 4;  // 16th note

const instruments = {
  violin:  { prog: 40, gain: 0.5, pan: 0.1, vib: [5.8, 0.005, 0.15] },
  piano:   { prog: 0, gain: 0.6, pan: -0.3, release: 0.2 },
  bass:    { bank: 1, prog: 38, gain: 0.55, release: 0.06 },          // synth bass
  strings: { prog: 49, gain: 0.3, pan: 0.2 },
  stab:    { prog: 61, gain: 0.3, release: 0.12 },                   // brass section hits
  kick:    { bank: 128, prog: 24, key: 36, gain: 0.39 },
  snare:   { bank: 128, prog: 24, key: 38, gain: 0.57, pan: 0.05 },
  clap:    { bank: 128, prog: 24, key: 39, gain: 0.48, pan: -0.1 },
  hat:     { bank: 128, prog: 24, key: 42, gain: 0.9, pan: 0.35 },
  ohat:    { bank: 128, prog: 24, key: 46, gain: 0.8, pan: 0.35 },
  crash:   { bank: 128, prog: 24, key: 49, gain: 0.35, pan: -0.3 },
};

const SECTIONS = [
  { name: 'intro', ch: ['Dm', 'Dm', 'Bbmaj7', 'A7sus4|A7'] },
  { name: 'verse', ch: ['Dm', 'Bb', 'F', 'C7', 'Gm7', 'Bbmaj7', 'A7sus4|A7', 'A7'], mel: [
    'D5:3 E5:1 F5:2 A5:2', 'Bb5:3 A5:1 F5:2 D5:2', 'F5:3 G5:1 A5:2 C6:2', 'E5:3 F5:1 G5:2 C6:2',
    'G5:3 A5:1 Bb5:2 D6:2', 'C6:3 Bb5:1 A5:2 F5:2', 'D6:4 C#6:2 E6:2', 'A5:2 C#6:2 E6:4'] },
  { name: 'chorus', ch: ['Bbmaj7', 'C', 'Am7', 'Dm', 'Gm7', 'C', 'A7sus4|A7', 'A7'], mel: [
    'F5:6 D6:2', 'C6:4 D6:2 E6:2', 'E6:6 C6:2', 'A5:2 D6:2 F6:4',
    'F6:6 D6:2', 'E6:3 F6:1 G6:4', 'A6:4 G6:2 E6:2', 'C#6:4 E6:4'] },
  { name: 'bridge', ch: ['Gm', 'Dm/F', 'Ebmaj7', 'Bb/D', 'Cm7', 'Gm/Bb', 'Eb', 'A7'], mel: [
    'G4:4 Bb4:4', 'A4:4 F4:2 A4:2', 'D5:4 Bb4:2 G4:2', 'F4:2 Bb4:2 D5:4',
    'Eb5:4 D5:2 C5:2', 'D5:3 Bb4:1 G5:4', 'G5:4 F5:2 Eb5:2', 'C#5:2 E5:2 G5:2 A5:2'] },
  { name: 'chorus' },  // filled below
];
Object.assign(SECTIONS[4], SECTIONS[2]);

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
const lowBass = m => 33 + ((m - 33) % 12 + 12) % 12;  // synth bass in A1..G#2
let bar = 0, pv = null, pad = null;
for (const sec of SECTIONS) {
  sec.ch.forEach((names, bi) => {
    const b = (bar + bi) * 16, last = bi === sec.ch.length - 1;
    const intro = sec.name === 'intro', bridge = sec.name === 'bridge', chorus = sec.name === 'chorus';
    const halves = names.split('|'), span = 16 / halves.length;
    halves.forEach((name, hi) => {
      const h = b + hi * span, c = chord(name), bass = lowBass(c.bass);
      // piano: the voice-led chord broken in 16ths (low, top, middle, top...)
      pv = voice(c.r, c.tones, pv, 62, 77);
      const P = pv.length > 3 ? pv : [...pv, pv[0] + 12];
      const pat = [0, 2, 1, 2, 3, 2, 1, 2];
      for (let s = 0; s < span; s++) ev('piano', h + s, 1, P[pat[s % 8]], s % 4 === 0 ? 0.8 : 0.55);
      if (intro && bi < 2) return;
      // synth bass: octave bounce in 8ths on the chord's bass note
      if (!bridge || bi >= 4) for (let s = 0; s < span; s += 2) ev('bass', h + s, 1.4, bass + (s % 4 === 2 ? 12 : 0), s % 4 ? 0.7 : 0.9);
      if (bridge && bi < 4) ev('bass', h, span - 0.5, bass, 0.75);
      pad = voice(c.r, c.tones, pad, 60, 76);
      if (chorus || bridge) pad.forEach(m => ev('strings', h, span - 0.5, m, 0.7));
      if (chorus) [0, 6].filter(s => s < span).forEach(s => pad.slice(-3).forEach(m => ev('stab', h + s, 1.5, m, 0.95)));
    });
    if (intro && bi < 2) return;
    // drums
    if (bridge && bi < 4) { ev('kick', b, 1, 0, 0.9); ev('snare', b + 8, 1, 0, 0.8); }
    else {
      [0, 7, 10].forEach(s => ev('kick', b + s, 1, 0, 0.95));
      if (last && !intro) for (let s = 8; s < 16; s++) ev('snare', b + s, 1, 0, 0.45 + 0.07 * (s - 8));
      else [4, 12].forEach(s => { ev('snare', b + s, 1, 0, 0.9); ev('clap', b + s, 1, 0, 0.8); });
      for (let s = 0; s < 16; s += chorus ? 1 : 2) if (s !== 14) ev('hat', b + s, 1, 0, s % 4 === 2 ? 0.9 : 0.6);
      ev('ohat', b + 14, 2, 0, 0.8);
    }
    if (bi === 0 && !intro) ev('crash', b, 8, 0, 0.9);
    if (sec.mel) melody(events, 'violin', b, sec.mel[bi], chorus && bi === 6 ? 1 : 0.9, { scale: 2, gap: 0.15 });
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'violin-rush.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.3, wet: 0.18 } });
