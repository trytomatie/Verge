// "Radiant Edge": a fast, heroic fight with hope in it: the party pushing back, a turning point. Violin-led
// orchestral rock: full-orchestra chord stabs and timpani open it, then rock drums, a syncopated synth bass,
// rippling piano and staccato strings drive under an expressive violin; lush chords (add9, maj7, sus4); string runs race up at phrase ends; one verse, a dropped bar, the chorus, a quiet piano breakdown,
// then the chorus again with horns, choir and timpani. Inspired by the style of a JRPG battle theme; original
// melody. A minor, 160 BPM.
import { render, chord, melody, voice } from '../engine.mjs';

const BPM = 160;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar
let seed = 5;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
const hum = s => s + rnd() * 0.08;
const v = x => Math.max(0.05, Math.min(1, x + rnd() * 0.12));

const instruments = {
  violin:  { prog: 40, gain: 1.0, pan: 0.1, vib: [5.5, 0.005, 0.2] },
  violins: { prog: 48, gain: 0.7, pan: 0.25 },
  piano:   { prog: 0, gain: 0.6, pan: -0.25 },
  stacc:   { prog: 48, gain: 0.55, pan: 0.35, release: 0.05 },  // staccato strings and runs
  stab:    { prog: 48, gain: 0.6, pan: -0.05, release: 0.08 },  // orchestra stabs: strings...
  bstab:   { prog: 61, gain: 0.5, pan: 0.1, release: 0.08 },    // ...and brass together
  bass:    { prog: 38, gain: 0.32, release: 0.04 },             // synth bass
  pad:     { prog: 49, gain: 0.35, pan: -0.1 },
  horns:   { prog: 60, gain: 0.8, pan: -0.1 },
  choir:   { prog: 52, gain: 0.7 },
  timp:    { prog: 47, gain: 0.6, pan: -0.15 },
  kick:    { bank: 128, prog: 16, key: 36, gain: 0.26 },
  snare:   { bank: 128, prog: 16, key: 38, gain: 0.24, pan: 0.05 },
  hat:     { bank: 128, prog: 16, key: 42, gain: 1.4, pan: 0.3 },
  ohat:    { bank: 128, prog: 16, key: 46, gain: 0.8, pan: 0.3 },
  ride:    { bank: 128, prog: 16, key: 51, gain: 1.2, pan: 0.3 },
  crash:   { bank: 128, prog: 16, key: 49, gain: 0.35, pan: -0.3 },
  tom:     { bank: 128, prog: 16, gain: 0.45, pan: -0.15 },
};

// one rhythm, every two bars: four even notes, then one long note; each phrase lands by step on a plain chord
// tone (root, 3rd or 5th) and holds it, with no extra note after it
const A = { ch: ['Amadd9', 'Fmaj7', 'G', 'C', 'Amadd9', 'Fmaj7', 'G', 'E'], mel: [
  'E6:4 D6:4 C6:4 B5:4', 'A5:16', 'G6:4 F6:4 E6:4 D6:4', 'E6:16',
  'E6:4 D6:4 C6:4 B5:4', 'C6:16', 'B6:4 A6:4 G6:4 A6:4', 'B6:16'] };
const B = { ch: ['Fmaj7', 'G', 'Em7', 'Am', 'Fmaj7', 'G', 'E7sus4|E7', 'E'], mel: [
  'C7:4 B6:4 A6:4 C7:4', 'D7:16', 'B6:4 A6:4 G6:4 B6:4', 'C7:16',
  'C7:4 B6:4 A6:4 C7:4', 'D7:16', 'D7:4 C7:4 B6:4 G#6:4', 'B6:16'] };
const BREAK = { ch: ['Fmaj7', 'G', 'Em7', 'E'], mel: B.mel.slice(0, 3).concat('B6:16') };

const SECTIONS = [
  { ch: ['Am', 'Am'], parts: ['stabs'], intro: true },
  { ch: ['Amadd9', 'E'], parts: ['piano', 'drums', 'bass'] },
  { ...A, parts: ['piano', 'stacc', 'bass', 'drums', 'runs'], drop: true },
  { ...B, parts: ['piano', 'stacc', 'bass', 'drums', 'ride', 'stack', 'runs'], crash: true },
  { ...BREAK, parts: ['piano', 'pad', 'kick'], soft: true },
  { ...B, parts: ['piano', 'stacc', 'bass', 'drums', 'ride', 'stack', 'horns', 'choir', 'timp', 'runs'], crash: true },
];

// the opening stabs: a syncopated hit pattern over two bars (step, length); the last one on E
const STABS = [[0, 2], [3, 1], [6, 2], [10, 1], [12, 3], [16, 2], [19, 1], [22, 1], [24, 1], [26, 1], [28, 4]];
// synth bass: syncopated 8ths and 16ths, octave pops on the off-beats
const BASS = [[0, 0, 1.6], [3, 0, 0.8], [4, 12, 0.8], [6, 0, 1.6], [8, 0, 1.6], [10, 12, 0.8], [11, 0, 0.8], [14, 12, 1.5]];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0, pv = null, hv = null;
for (const sec of SECTIONS) {
  const has = p => sec.parts.includes(p);
  sec.ch.forEach((names, bi) => {
    const b = (bar + bi) * 16, last = bi === sec.ch.length - 1, dropped = sec.drop && last;
    const halves = names.split('|');
    if (has('stabs') && bi === 0) {
      const am = voice(57, chord('Am').tones, null, 57, 76), e = voice(52, chord('E').tones, am, 57, 76);
      STABS.forEach(([s, len], k) => {
        (k === STABS.length - 1 ? e : am).forEach(m => { ev('stab', b + s, len, m, 0.9); ev('bstab', b + s, len, m - 12, 0.85); });
        ev('timp', b + s, len, k === STABS.length - 1 ? 40 : 45, k % 2 ? 0.6 : 0.85);
      });
      [[28, 50], [29, 48], [30, 45], [31, 43]].forEach(([s, k]) => ev('tom', b + s, 1, k, 0.85));
    }
    halves.forEach((name, hi) => {
      const span = 16 / halves.length, h = b + hi * span, c = chord(name);
      const lowR = 33 + ((c.bass - 33) % 12 + 12) % 12;  // the bass note (slash bass included), A1-G#2
      pv = voice(c.r, c.tones.slice(0, 4), pv, 57, 72);
      // rippling piano, up and back like a hand
      if (has('piano')) [pv[0], pv[1], pv[2], pv[0] + 12, pv[1] + 12, pv[2] + 12, pv[0] + 12, pv[2]].forEach((m, k) => {
        for (const half of [0, 8].filter(x => x < span)) ev('piano', h + half + hum(k), 1.2, m, v((sec.soft ? 0.8 : 1) * [0.75, 0.5, 0.55, 0.62, 0.68, 0.6, 0.52, 0.45][k]));
      });
      if (has('stacc') && !dropped) for (let s = 0; s < span; s += 2) pv.slice(0, 3).forEach(m => ev('stacc', h + s, 1, m - 12, v(s % 4 ? 0.55 : 0.8)));
      if (has('bass') && !dropped) BASS.filter(([s]) => s < span).forEach(([s, iv, len]) => ev('bass', h + hum(s), len, lowR + iv, v(s % 4 ? 0.7 : 0.95)));
      if (has('pad')) voice(c.r, c.tones, null, 60, 76).forEach(m => ev('pad', h, span - 0.2, m, 0.6));
      hv = voice(c.r, c.tones.slice(0, 3), hv, 53, 67);
      if (has('horns')) hv.forEach(m => ev('horns', h, span - 0.2, m, 0.7));
      if (has('choir')) hv.forEach(m => ev('choir', h, span - 0.2, m + 12, 0.6));
      if (has('timp') && hi === 0) { ev('timp', b, 3, lowR + 12, 0.85); ev('timp', b + 8, 3, lowR + 12, 0.6); }
    });
    if (has('drums') && !dropped) {
      [0, 7, 8, 10].forEach(s => ev('kick', b + hum(s), 1, 0, v(s % 8 ? 0.75 : 0.95)));
      [4, 12].forEach(s => ev('snare', b + hum(s), 1, 0, v(0.95)));
      [9, 15].forEach(s => ev('snare', b + hum(s), 1, 0, v(0.25)));
      const top = has('ride') ? 'ride' : 'hat';
      for (let s = 0; s < 16; s += 2) if (top === 'ride' || s !== 14) ev(top, b + hum(s), 1, 0, v(s % 4 ? 0.55 : 0.8));
      if (top === 'hat') ev('ohat', b + 14, 2, 0, v(0.6));
      if (bi % 4 === 3 && !last) [[12, 50], [13, 48], [14, 45], [15, 43]].forEach(([s, k]) => ev('tom', b + s, 1, k, 0.75));
    }
    if (has('kick')) { ev('kick', b, 1, 0, 0.7); ev('kick', b + 8, 1, 0, 0.55); }
    // a string run racing up into the next phrase (the last two beats of every 4th bar)
    if (has('runs') && bi % 4 === 3 && !dropped) {
      const r = chord(halves.at(-1)).r, base = 57 + ((r - 57) % 12 + 12) % 12;
      [0, 2, 4, 5, 7, 9, 11, 12].forEach((iv, k) => ev('stacc', b + 8 + k, 0.9, base + iv, 0.5 + k * 0.05));
    }
    if (dropped) [[8, 50], [10, 48], [12, 47], [13, 45], [14, 43], [15, 41]].forEach(([s, k], i) => ev('tom', b + s, 1, k, 0.6 + i * 0.07));
    if (sec.crash && bi % 4 === 0) ev('crash', b, 8, 0, 0.85);
    if (sec.mel) {
      const lift = (sec.soft ? 0.75 : 0.9) + 0.1 * (bi % 4) / 3;  // each 4-bar phrase grows a little
      melody(events, 'violin', b, sec.mel[bi], 0.9 * lift, { expr: true, shift: -12 });  // written an octave up
      if (has('stack')) melody(events, 'violins', b, sec.mel[bi], 0.65 * lift, { expr: true, shift: -24 });
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'radiant-edge.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.2, wet: 0.12 } });
