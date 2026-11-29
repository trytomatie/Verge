// "Sunken Temple": an ancient, mysterious dungeon: a temple under water, a trial of old stones, glowing glyphs.
// Ambient and eerie, no lead tune: a pulsing synth bass in 8ths, an airy pad, a celesta arpeggio shimmering in
// the echo; the phrygian Bb (a half step above A) gives the unease. The second pass adds a soft choir, low taiko, side-stick clicks and reverse-cymbal swells; a short
// bridge of bells and pad leads back. A minor, 90 BPM. Inspired by the mood of JRPG temple dungeons; original.
import { render, chord, voice } from '../engine.mjs';

const BPM = 90;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar
let seed = 29;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
const hum = s => s + rnd() * 0.06;
const v = x => Math.max(0.05, Math.min(1, x + rnd() * 0.08));

const instruments = {
  celesta: { prog: 8, gain: 1.3, pan: 0.35 },
  pad:     { prog: 89, gain: 0.45, pan: -0.15 },                       // warm pad
  choir:   { prog: 53, gain: 0.75, pan: 0.0 },                          // voice oohs
  pulse:   { prog: 38, gain: 0.32, release: 0.05 },                    // synth bass
  taiko:   { prog: 116, gain: 0.5, pan: -0.15 },
  stick:   { bank: 128, prog: 0, key: 37, gain: 1.0, pan: 0.25 },
  swell:   { prog: 119, gain: 0.8, pan: -0.2 },                       // reverse cymbal
};

const A = { ch: ['Am', 'Bb', 'Am', 'G', 'Am', 'Bb', 'F', 'E'] };

const SECTIONS = [
  { ch: ['Am', 'Bb', 'Am', 'E'], parts: ['pulse', 'pad', 'bells'] },
  { ...A, parts: ['pulse', 'pad', 'bells'] },
  { ...A, parts: ['pulse', 'pad', 'bells', 'choir', 'perc'], swells: true },
  { ch: ['F', 'Bb', 'Am', 'E'], parts: ['pad', 'bells'], bridge: true },
];

// the celesta: chord tones rising in a broken pattern (step, index into the voiced chord + octave)
const ARP = [[0, 0], [3, 1], [6, 2], [8, 3], [11, 2], [14, 1]];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0, pv = null;
for (const sec of SECTIONS) {
  const has = p => sec.parts.includes(p);
  sec.ch.forEach((name, bi) => {
    const b = (bar + bi) * 16, c = chord(name), last = bi === sec.ch.length - 1;
    const root = 33 + ((c.r - 33) % 12 + 12) % 12;  // A1-G#2
    pv = voice(c.r, c.tones, pv, 57, 72);
    if (has('pad')) pv.forEach(m => ev('pad', b, 15.9, m, 0.6));
    if (has('choir')) pv.forEach(m => ev('choir', b, 15.9, m + 12, 0.5));
    // the pulse: steady 8ths on the root, every 4th one up an octave
    if (has('pulse')) for (let s = 0; s < 16; s += 2) ev('pulse', b + s, 1.5, root + (s % 8 === 6 ? 12 : 0), v(s % 4 ? 0.55 : 0.75));
    if (has('bells')) {
      const tones = [...pv.map(m => m + 12), pv[0] + 24];
      ARP.forEach(([s, k]) => ev('celesta', b + hum(s), 3, tones[Math.min(k, tones.length - 1)], v(sec.bridge ? 0.6 : 0.45)));
    }
    if (has('perc')) {
      ev('taiko', b, 4, 45, v(0.8)); if (bi % 2) ev('taiko', b + 10, 3, 45, v(0.5));
      [4, 12].forEach(s => ev('stick', b + hum(s), 1, 0, v(0.6)));
      if (bi % 4 === 3) [13, 14, 15].forEach((s, k) => ev('stick', b + s, 1, 0, 0.35 + k * 0.1));
    }
    // reverse cymbal swelling into each 4-bar phrase
    if (sec.swells && bi % 4 === 3) ev('swell', b + 8, 8, 60, 0.7);
    if (sec.bridge && last) ev('swell', b + 8, 8, 60, 0.6);
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'sunken-temple.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.45, wet: 0.32 } });
