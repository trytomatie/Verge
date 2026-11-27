// "Violin Rush": modern JRPG battle style (violin lead over an electronic beat, piano 16ths,
// synth bass, strings). D minor, 160 BPM. Original melody.
import { render, chord, melody } from '../engine.mjs';

const BPM = 160;
const STEP = 60 / BPM / 4;  // 16th note

const instruments = {
  violin:  { prog: 40, gain: 0.5, pan: 0.1, vib: [5.8, 0.005, 0.15] },
  piano:   { prog: 0, gain: 0.6, pan: -0.3, release: 0.2 },
  bass:    { bank: 1, prog: 38, gain: 0.68, release: 0.06 },          // synth bass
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
  { name: 'intro', ch: ['Dm', 'Dm', 'Bb', 'C'] },
  { name: 'verse', ch: ['Dm', 'Bb', 'F', 'C', 'Gm', 'Bb', 'A', 'A'], mel: [
    'D5:3 E5:1 F5:2 A5:2', 'G5:3 F5:1 D5:4', 'C5:2 F5:2 A5:2 C6:2', 'Bb5:3 A5:1 G5:2 E5:2',
    'D5:2 G5:2 Bb5:3 A5:1', 'G5:2 F5:2 D5:2 F5:2', 'E5:4 C#5:2 E5:2', 'A5:6 r:2'] },
  { name: 'chorus', ch: ['Bb', 'C', 'Dm', 'Dm', 'Gm', 'C', 'A', 'A'], mel: [
    'F5:6 D6:2', 'C6:4 Bb5:2 A5:2', 'A5:6 F5:2', 'D6:4 C6:2 A5:2',
    'Bb5:6 G5:2', 'C6:3 Bb5:1 A5:2 G5:2', 'A5:4 E5:2 C#6:2', 'E6:8'] },
  { name: 'bridge', ch: ['Gm', 'Dm', 'Bb', 'F', 'Gm', 'Dm', 'Eb', 'A'], mel: [
    'G4:4 Bb4:4', 'A4:4 F4:4', 'D5:4 C5:2 Bb4:2', 'A4:8',
    'G4:2 A4:2 Bb4:2 D5:2', 'F5:4 E5:2 D5:2', 'Eb5:4 D5:2 Bb4:2', 'C#5:4 E5:4'] },
  { name: 'chorus', ch: ['Bb', 'C', 'Dm', 'Dm', 'Gm', 'C', 'A', 'A'], mel: null },  // filled below
];
SECTIONS[4].mel = SECTIONS[2].mel;

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0;
for (const sec of SECTIONS) {
  sec.ch.forEach((c, bi) => {
    const b = (bar + bi) * 16, { r, t, f } = chord(c), last = bi === sec.ch.length - 1;
    const intro = sec.name === 'intro', bridge = sec.name === 'bridge', chorus = sec.name === 'chorus';
    // piano: broken chord 16ths an octave up
    const pat = [0, f, 12, f, 12 + t, f, 12, f];
    for (let s = 0; s < 16; s++) ev('piano', b + s, 1, r + 12 + pat[s % 8], s % 4 === 0 ? 0.8 : 0.55);
    if (intro && bi < 2) return;
    // synth bass: octave bounce in 8ths, offbeat push
    if (!bridge || bi >= 4) for (let s = 0; s < 16; s += 2) ev('bass', b + s, 1.4, r - 12 + (s % 4 === 2 ? 12 : 0), s % 4 ? 0.7 : 0.9);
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
    // strings pad and brass hits
    if (chorus || bridge) [12, 12 + t, 12 + f].forEach(iv => ev('strings', b, 15.5, r + iv, 0.7));
    if (chorus) [0, 6].forEach(s => [12, 12 + t, 12 + f].forEach(iv => ev('stab', b + s, 1.5, r + iv, 0.95)));
    if (sec.mel) melody(events, 'violin', b, sec.mel[bi], 0.9, { scale: 2, gap: 0.15 });
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'violin-rush.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.3, wet: 0.18 } });
