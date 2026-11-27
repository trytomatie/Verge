// "Cathedral Boss": gothic boss fight. Pipe organ, harpsichord ostinato, chanting choir, a choir pitched two
// octaves down, trombones, taiko, church bells. C minor, 126 BPM. Original melody.
// How it is built:
// - A: the choir's motif is a rising leap (G up to C), answered by the same leap a step higher (Eb up to Ab);
//   the Neapolitan Db and the diminished B darken the second half; both halves end on G7 (sus4 first), pulling
//   back to C minor, and rise at the end.
// - B: the organ in the relative major Eb on the "royal road" (Ab Bb Gm Cm), climbing to the one highest note
//   (bar 6, Bb), then Db and G7 back to C minor.
// - Pads (organ, choir, demon choir) and the harpsichord are voice-led (each chord moves to the nearest notes).
import { render, chord, melody, voice } from '../engine.mjs';

const BPM = 126;
const STEP = 60 / BPM / 4;

const instruments = {
  organ:   { prog: 19, gain: 0.87, pan: 0.0 },
  organpad:{ prog: 19, gain: 0.3, pan: 0.0 },
  harpsi:  { prog: 6, gain: 0.68, pan: -0.35, release: 0.1 },
  choir:   { bank: 1, prog: 52, gain: 0.7, pan: 0.15 },
  demon:   { bank: 1, prog: 52, gain: 0.25, warp: -24 },
  bones:   { prog: 57, gain: 0.38, pan: 0.2, release: 0.12 },
  taiko:   { prog: 116, gain: 0.37, pan: -0.1 },
  timp:    { prog: 47, gain: 0.5, pan: 0.1 },
  bell:    { bank: 8, prog: 14, gain: 0.8, pan: 0.25 },
  crash:   { bank: 128, prog: 48, key: 49, gain: 0.4, pan: 0.3 },
};

const A = { ch: ['Cm', 'Ab', 'Fm', 'G7sus4|G7', 'Cm', 'Db', 'Bdim', 'G7'], mel: [
  'G4:4 C5:4', 'Eb5:4 Ab5:4', 'Ab5:4 G5:2 F5:2', 'F5:4 D5:2 G5:2',
  'Eb5:4 G5:4', 'Ab5:4 F5:4', 'B4:2 D5:2 F5:4', 'D5:2 F5:2 G5:4'] };
const B = { ch: ['Ab', 'Bb', 'Gm', 'Cm', 'Fm7', 'Bb', 'Db', 'G7'], mel: [
  'Eb5:2 Ab5:2 C6:4', 'D6:3 C6:1 Bb5:2 F6:2', 'Bb5:4 G5:2 D6:2', 'Eb6:4 C6:2 G6:2',
  'Ab6:4 F6:2 Eb6:2', 'F6:2 D6:2 Bb6:4', 'Ab6:4 F6:2 Db6:2', 'B5:2 D6:2 F6:2 G6:2'] };

const SECTIONS = [
  { ch: ['Cm', 'Ab', 'Db', 'G7'], parts: ['bell', 'organpad', 'demon'] },
  { ...A, lead: 'choir', parts: ['harpsi', 'bones', 'demon', 'timp'] },
  { ...B, lead: 'organ', parts: ['harpsi', 'bones', 'taiko', 'choirpad', 'demon'] },
  { ...A, lead: 'choir', also: 'organ', parts: ['harpsi', 'bones', 'taiko', 'demon', 'organpad', 'bell'] },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0, ov = null, cv = null, dv = null, hv = null;
for (const sec of SECTIONS) {
  sec.ch.forEach((names, bi) => {
    const b = (bar + bi) * 16, has = p => sec.parts.includes(p), last = bi === sec.ch.length - 1;
    const halves = names.split('|'), span = 16 / halves.length;
    if (has('bell') && (bi % 2 === 0 || !sec.mel)) ev('bell', b, 8, 72, 0.9);
    halves.forEach((name, hi) => {
      const h = b + hi * span, { r, f, tones } = chord(name);
      ov = voice(r, tones, ov, 55, 72);
      if (has('organpad')) ov.forEach(m => ev('organpad', h, span - 0.2, m, 0.8));
      dv = voice(r, tones.slice(0, 3), dv, 62, 76);
      if (has('demon')) [dv[0], dv.at(-1)].forEach(m => ev('demon', h, span - 0.2, m, 0.85));
      cv = voice(r, tones, cv, 60, 76);
      if (has('choirpad')) cv.forEach(m => ev('choir', h, span - 0.2, m, 0.55));
      if (has('harpsi')) {  // baroque pedal: the voice-led chord, alternating with a high root
        hv = voice(r, tones.slice(0, 3), hv, 60, 75);
        const seq = [hv[0], hv[1], hv[2], hv[1]], top = r + 24;
        for (let s = 0; s < span; s++) ev('harpsi', h + s, 1, s % 2 ? top : seq[(s >> 1) % 4], s % 4 === 0 ? 0.9 : 0.65);
      }
      if (has('bones')) [[0, 2.6, 1], [3, 2.6, 0.8], [6, 1.6, 0.85], [8, 7.5, 0.95]].filter(([s]) => s < span).forEach(([s, l, v]) => {
        ev('bones', h + s, Math.min(l, span - s - 0.2), r - 12, v); ev('bones', h + s, Math.min(l, span - s - 0.2), r - 12 + f, v * 0.8);
      });
      if (has('timp')) { ev('timp', h, 4, 36 + (r % 12), 0.9); if (span === 16) ev('timp', h + 8, 4, 36 + ((r + f) % 12), 0.7); }
    });
    if (has('taiko')) [0, 3, 6, 8, 11, 14].forEach(s => ev('taiko', b + s, 2, 48, s === 0 || s === 8 ? 0.95 : 0.7));
    if (last && sec.mel) for (let s = 0; s < 16; s++) ev('timp', b + s, 1, 36, 0.35 + 0.04 * s);  // roll into the next part
    if (bi === 0 && sec.mel) ev('crash', b, 8, 0, 0.9);
    if (sec.mel) {
      melody(events, sec.lead, b, sec.mel[bi], 0.9, { scale: 2, gap: 0.2 });
      if (sec.also) melody(events, sec.also, b, sec.mel[bi], 0.8, { scale: 2, gap: 0.2 });
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'cathedral-boss.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM, feedback: 0.42, wet: 0.3 } });
