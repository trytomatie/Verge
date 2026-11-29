// "After Hours": a stylish fight: cool, cocky, a heist gone loud, a battle with swagger. Acid-jazz funk rock: slap
// bass with octave pops, muted funk guitar scratching 16ths, electric-piano stabs on the off-beats, brass hits,
// tight drums with ghost notes and open hats. The tune is the Main Theme itself (the leitmotif): the bright
// piano hammers its A in octaves while the brass fills the theme's rests, then strings and piano play its B.
// E minor, 132 BPM. Inspired by the style of stylish JRPG battle themes; original melody and patterns.
import { render, chord, melody, voice } from '../engine.mjs';

const BPM = 132;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar
let seed = 31;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
const hum = s => s + rnd() * 0.07;
const v = x => Math.max(0.05, Math.min(1, x + rnd() * 0.1));

const instruments = {
  piano:   { prog: 1, gain: 1.4, pan: 0.05, release: 0.1 },            // bright piano, punchy, in octaves
  strings: { prog: 48, gain: 0.8, pan: 0.2, vib: [5.5, 0.004, 0.3] },
  brass:   { prog: 61, gain: 0.55, pan: -0.15, release: 0.08 },
  epiano:  { prog: 4, gain: 0.55, pan: -0.25, release: 0.08 },
  funk:    { prog: 28, gain: 0.5, pan: 0.35, release: 0.03 },          // muted guitar
  bass:    { prog: 36, gain: 0.65, release: 0.05 },                     // slap bass
  kick:    { bank: 128, prog: 0, key: 36, gain: 0.33 },
  snare:   { bank: 128, prog: 0, key: 38, gain: 0.29, pan: 0.05 },
  hat:     { bank: 128, prog: 0, key: 42, gain: 1.0, pan: 0.3 },
  ohat:    { bank: 128, prog: 0, key: 46, gain: 0.8, pan: 0.3 },
  crash:   { bank: 128, prog: 0, key: 49, gain: 0.3, pan: -0.3 },
  tom:     { bank: 128, prog: 0, gain: 0.45, pan: -0.15 },
};

// the Main Theme, note for note (written an octave under where it sounds, one unit = an 8th, as there), on the
// theme's own chords with jazzy 7ths. Verse = the theme's A (the brass fills its two rests), chorus = its B.
const A = { ch: ['Emadd9', 'Em7/D', 'Cmaj7', 'B7sus4|B7', 'Em7', 'Am7', 'Cmaj7|D', 'B7sus4|B7'], mel: [
  'B4:3 E5:1 F#5:2 G5:2', 'E5:3 r:5', 'E5:3 A5:1 B5:2 C6:2', 'B5:4 r:4',
  'B4:3 E5:1 F#5:2 G5:2', 'C6:1.5 B5:1.5 A5:3 G5:2', 'E5:2 B5:2 A5:2 D6:2', 'B5:6 A5:1 B5:1'] };
const B = { ch: ['Cmaj7', 'D', 'Bm7', 'Em7', 'Cmaj7', 'D', 'G', 'B7sus4|B7'], mel: [
  'E5:2 G5:2 B5:4', 'A5:8', 'F#5:3 A5:1 B5:4', 'G5:8',
  'C6:3 B5:1 G5:2 B5:2', 'F#5:2 A5:2 D6:2 A5:2', 'B5:6 G5:2', 'A5:2 B5:2 D#6:4'] };

const SECTIONS = [
  { ch: ['Em7', 'A7', 'Em7', 'A7'], parts: ['drums', 'bass', 'funk'], intro: true },
  { ...A, parts: ['drums', 'bass', 'funk', 'epiano', 'answer'] },
  { ...B, parts: ['drums', 'bass', 'funk', 'epiano', 'pad'], lead: 'strings', crash: true },
  { ...A, parts: ['drums', 'bass', 'funk', 'epiano', 'answer', 'pad', 'runs'] },
  { ...B, parts: ['drums', 'bass', 'funk', 'epiano', 'pad', 'brassmel'], lead: 'strings', crash: true },
];

// slap bass: root thumbs, octave pops, the seventh and the fifth
const BASS = [[0, 0, 1], [3, 12, 0.5], [4, 0, 0.5], [6, 0, 1], [7, 12, 0.5], [10, 10, 1], [11, 12, 0.5], [14, 7, 1]];
const KICK = [[0, 0.95], [6, 0.7], [10, 0.85]];
const SNARE = [[4, 0.95], [7, 0.22], [12, 0.95], [15, 0.25]];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0, kv = null, pv = null;
for (const sec of SECTIONS) {
  const has = p => sec.parts.includes(p);
  sec.ch.forEach((names, bi) => {
    const b = (bar + bi) * 16, last = bi === sec.ch.length - 1, halves = names.split('|');
    if (has('drums')) {
      KICK.forEach(([s, x]) => ev('kick', b + hum(s), 1, 0, v(x)));
      SNARE.forEach(([s, x]) => ev('snare', b + hum(s), 1, 0, v(x)));
      for (let s = 0; s < 16; s++) if (s !== 14 && s !== 15) ev('hat', b + hum(s), 0.5, 0, v(s % 4 === 0 ? 0.8 : s % 2 ? 0.35 : 0.6));
      ev('ohat', b + 14, 2, 0, v(0.6));
      if (last) [[12, 50], [13, 48], [14, 45], [15, 43]].forEach(([s, k]) => ev('tom', b + s, 1, k, 0.8));
    }
    if (sec.crash && bi % 4 === 0) ev('crash', b, 8, 0, 0.85);
    halves.forEach((name, hi) => {
      const span = 16 / halves.length, h = b + hi * span, c = chord(name);
      const root = 28 + ((c.bass - 28) % 12 + 12) % 12;  // E1-D#2, slash basses included (E to D walks down)
      if (has('bass')) BASS.filter(([s]) => s < span).forEach(([s, iv, len]) => ev('bass', h + hum(s), len, root + 12 + iv, v(iv ? 0.7 : 0.95)));
      kv = voice(c.r, c.tones.slice(0, 4), kv, 55, 70);
      // muted funk guitar: 16th scratches on the chord's top notes, accents on the off-beats
      if (has('funk')) for (let s = 0; s < span; s++) kv.slice(-2).forEach(m => ev('funk', h + hum(s), 0.4, m, v([2, 6, 10, 14].includes(s) ? 0.75 : 0.35)));
      // electric-piano stabs on the pushed off-beats
      if (has('epiano')) [[3, 0.8], [6, 1.5], [11, 0.8], [14, 1.5]].filter(([s]) => s < span).forEach(([s, len]) => kv.forEach(m => ev('epiano', h + hum(s), len, m, v(0.65))));
      pv = voice(c.r, c.tones, pv, 60, 76);
      if (has('pad')) pv.forEach(m => ev('strings', h, span - 0.2, m - 12, 0.4));
    });
    // the brass answers the piano in the empty verse bars: a pushed three-hit figure on the chord
    if (has('answer') && (bi === 1 || bi === 3)) [[6, 1], [8, 1.5], [11, 3]].forEach(([s, len]) => kv.slice(0, 3).forEach(m => ev('brass', b + hum(s), len, m, v(0.85))));
    // a string run racing up into the chorus
    if (has('runs') && last) [0, 2, 3, 5, 7, 8, 10, 12].forEach((iv, k) => ev('strings', b + 8 + k, 0.9, 59 + iv, 0.5 + k * 0.05));
    if (sec.mel) {
      const line = sec.mel[bi], lift = 0.88 + 0.1 * (bi % 4) / 3;
      if (sec.lead) {
        melody(events, 'strings', b, line, 0.85 * lift, { expr: true, scale: 2 });
        melody(events, 'piano', b, line, 0.85, { gap: 1.1, scale: 2, shift: 12 });
        melody(events, 'piano', b, line, 0.7, { gap: 1.1, scale: 2 });
        if (has('brassmel')) melody(events, 'brass', b, line, 0.7 * lift, { expr: true, scale: 2, shift: -12 });
      } else {
        // the verse line hammered in octaves, the pushed notes short and the held note ringing
        melody(events, 'piano', b, line, 0.95, { gap: 1.1, scale: 2, shift: 12 });
        melody(events, 'piano', b, line, 0.8, { gap: 1.1, scale: 2 });
      }
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'after-hours.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.22, wet: 0.13 } });
