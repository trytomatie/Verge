// "Battle March": orchestral battle. E minor, 152 BPM, galloping strings, horn/trumpet melody, timpani, choir.
// How it is built:
// - A: a heroic motif (E G B E, up the chord) answered by falling steps; restated an octave up; the bass
//   walks the chords, each half ends on B7 (sus4 first), which pulls back to E minor. Phrases end high.
// - B: lyrical strings in the relative major G on the "royal road" (Cmaj7 D Bm7 Em), rising to the one
//   highest note (bar 7, G) and turning back through B7sus4 - B7.
// - Choir, horn pad and brass hits are voice-led (each chord moves to the nearest notes).
import { render, chord, melody, voice } from '../engine.mjs';

const BPM = 152;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 steps per bar

const instruments = {
  ostinato: { prog: 48, gain: 0.55, pan: -0.25, release: 0.08 },  // fast strings, short notes
  lowstr:   { prog: 43, gain: 0.5, pan: 0.1, release: 0.15 },     // contrabass
  horns:    { prog: 60, gain: 1.15, pan: 0.2 },
  trumpet:  { prog: 56, gain: 0.9, pan: -0.1, vib: [5.5, 0.003, 0.3] },
  brass:    { prog: 61, gain: 0.3, pan: 0.0, release: 0.15 },
  histr:    { prog: 48, gain: 0.9, pan: 0.25 },                   // strings melody in the B part
  choir:    { prog: 52, gain: 0.35, pan: 0.0 },
  timp:     { prog: 47, gain: 0.55, pan: -0.1 },
  bd:       { bank: 128, prog: 48, key: 36, gain: 0.4 },
  sn:       { bank: 128, prog: 48, key: 38, gain: 0.5, pan: 0.1 },
  crash:    { bank: 128, prog: 48, key: 49, gain: 0.45, pan: 0.3 },
};

// "crazy" version: same notes, odd instruments (node battle.mjs out.wav crazy)
if (process.argv[3] === 'crazy') Object.assign(instruments, {
  ostinato: { prog: 30, gain: 1.0, pan: -0.3, release: 0.05 },          // distortion guitar
  lowstr:   { bank: 8, prog: 38, gain: 0.65, pan: 0.0, release: 0.1 },   // acid bass
  horns:    { prog: 106, gain: 2.0, pan: 0.25 },                         // shamisen
  trumpet:  { prog: 109, gain: 0.6, pan: -0.1 },                         // bagpipes
  brass:    { prog: 55, gain: 0.22, pan: 0.0 },                           // orchestra hit
  histr:    { bank: 11, prog: 78, gain: 0.57, pan: 0.2 },                 // whistling
  choir:    { bank: 1, prog: 52, gain: 0.5, pan: 0.0, warp: -24 },       // choir two octaves down
  timp:     { prog: 116, gain: 0.42, pan: -0.1 },                         // taiko
  crash:    { bank: 3, prog: 127, key: 60, gain: 0.7, pan: 0.0 },        // explosion
});

const A = { ch: ['Em', 'C', 'D', 'B7sus4|B7', 'Em', 'C', 'Am|D', 'B7'], mel: [
  'E4:2 G4:1 B4:1 E5:4', 'E5:2 D5:1 C5:1 E5:2 G5:2', 'F#5:2 E5:1 D5:1 F#5:2 A5:2', 'E5:2 F#5:2 A5:2 B5:2',
  'E5:2 G5:1 B5:1 E6:4', 'E6:2 D6:1 C6:1 E6:2 G5:2', 'A5:2 C6:2 D6:2 F#6:2', 'B5:2 D#6:2 F#6:4'] };
const B = { ch: ['Cmaj7', 'D', 'Bm7', 'Em', 'Am7', 'D', 'G', 'B7sus4|B7'], mel: [
  'G5:4 E5:2 B5:2', 'A5:4 F#5:2 D6:2', 'D6:3 A5:1 F#5:2 A5:2', 'G5:4 B5:4',
  'C6:4 E6:4', 'D6:2 E6:2 F#6:4', 'G6:6 F#6:2', 'E6:4 D#6:4'] };

const SECTIONS = [
  { ch: ['Em', 'Em'], intro: true, parts: ['ostinato', 'timp'] },
  { ...A, lead: 'horns', parts: ['ostinato', 'lowstr', 'timp', 'drums'] },
  { ...A, lead: 'trumpet', double: 'horns', parts: ['ostinato', 'lowstr', 'timp', 'drums', 'choir', 'brass'] },
  { ...B, lead: 'histr', parts: ['ostinato', 'lowstr', 'timp', 'drums', 'choir', 'hornpad'] },
  { ...A, lead: 'trumpet', double: 'horns', parts: ['ostinato', 'lowstr', 'timp', 'drums', 'brass'] },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
const drum = n => 40 + ((n - 40) % 12 + 12) % 12;  // timpani pitch in E2..D#3
let bar = 0, cv = null, hv = null;
for (const sec of SECTIONS) {
  sec.ch.forEach((names, bi) => {
    const b = (bar + bi) * 16, has = p => sec.parts.includes(p);
    const lastBar = bi === sec.ch.length - 1, halves = names.split('|'), span = 16 / halves.length;
    halves.forEach((name, hi) => {
      const h = b + hi * span, { r, f, tones, bass } = chord(name);
      if (has('ostinato')) {
        // gallop per beat (8th + two 16ths); beat 3 on the fifth, beat 4 jumps to the octave
        for (let beat = 0; beat < span / 4; beat++) {
          const k4 = hi * span / 4 + beat, n = k4 === 3 ? r + 12 : k4 === 2 ? r + f : r;
          [0, 2, 3].forEach((s, k) => ev('ostinato', h + beat * 4 + s, k === 0 ? 1.6 : 0.8, n, k === 0 ? 0.95 : 0.75));
        }
      }
      if (has('lowstr')) {
        if (span === 16) { ev('lowstr', h, 6, bass, 0.9); ev('lowstr', h + 6, 2, bass, 0.7); ev('lowstr', h + 8, 7, bass + f, 0.85); }
        else { ev('lowstr', h, 6, bass, 0.9); ev('lowstr', h + 6, 1.8, bass, 0.7); }
      }
      cv = voice(r, tones, cv, 60, 76);
      if (has('choir')) cv.forEach(m => ev('choir', h, span - 0.5, m, 0.75));
      hv = voice(r, tones, hv, 52, 67);
      if (has('hornpad')) hv.forEach(m => ev('horns', h, span - 0.5, m, 0.6));
      if (has('brass') && hi === 0) cv.slice(-3).forEach(m => ev('brass', h, 2, m, 1));
      if (has('timp') && !sec.intro) { ev('timp', h, 4, drum(r), 0.9); if (span === 16) ev('timp', h + 8, 4, drum(r + f), 0.7); }
    });
    if (has('timp') && sec.intro) {
      if (bi === 1) for (let s = 0; s < 16; s++) ev('timp', b + s, 1, 40, 0.4 + 0.5 * s / 16);  // roll, crescendo
      else { ev('timp', b, 4, 40, 0.9); ev('timp', b + 8, 4, 47, 0.7); }
    }
    if (has('drums')) {
      [0, 6, 8].forEach(s => ev('bd', b + s, 1, 0, s === 6 ? 0.7 : 0.9));
      if (lastBar) for (let s = 8; s < 16; s++) ev('sn', b + s, 1, 0, 0.5 + 0.06 * (s - 8));  // fill into the next part
      else [4, 12].forEach(s => ev('sn', b + s, 1, 0, 0.85));
      if (bi === 0) ev('crash', b, 8, 0, 0.9);
    }
    if (sec.mel) {
      melody(events, sec.lead, b, sec.mel[bi], 0.95, { scale: 2, gap: 0.2 });
      if (sec.double) melody(events, sec.double, b, sec.mel[bi], 0.8, { scale: 2, gap: 0.2, shift: -12 });
    }
  });
  bar += sec.ch.length;
}

render({
  out: process.argv[2] || 'battle-march.wav',
  stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.25, wet: 0.15 },
});
