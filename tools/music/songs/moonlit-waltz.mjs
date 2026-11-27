// "Moonlit Waltz": a romantic moment: a dance, a confession, two people alone under the stars. A gentle waltz
// in D major: the piano sings the hook over a flowing left hand and harp; a solo violin takes it with a cello
// two octaves under; then strings swell into a rising part (G A F#m Bm) that reaches its highest note, aches for
// a moment on a borrowed G minor and rises back to A. 3/4, 76 BPM. Original melody.
import { render, chord, melody, voice } from '../engine.mjs';

const BPM = 76;
const STEP = 60 / BPM / 2;  // one step = an 8th note, 6 per bar (3/4)

const instruments = {
  piano:   { prog: 0, gain: 1.6, pan: -0.05 },
  pianoL:  { prog: 0, gain: 0.6, pan: -0.15 },
  violin:  { prog: 40, gain: 0.8, pan: 0.15, vib: [5.5, 0.005, 0.25] },
  cello:   { prog: 42, gain: 0.6, pan: -0.2, vib: [5, 0.004, 0.3] },
  flute:   { prog: 73, gain: 0.45, pan: 0.25, vib: [5, 0.004, 0.3] },
  strings: { prog: 49, gain: 0.3, pan: 0.1 },
  harp:    { prog: 46, gain: 0.6, pan: 0.3 },
};

// a rising hook (long-short-long, up), repeated a step higher; every phrase ends on a high note
const A = { ch: ['Dmaj7', 'Bm7', 'Gmaj7', 'A', 'Dmaj7', 'F#m', 'Gmaj7', 'A'], mel: [
  'F#5:3 G5:1 A5:2', 'B5:4 A5:2', 'G5:3 A5:1 B5:2', 'A5:2 B5:1 C#6:3',
  'F#5:3 G5:1 A5:2', 'C#6:4 A5:2', 'B5:3 C#6:1 D6:2', 'E6:6'] };
const B = { ch: ['Gmaj7', 'A', 'F#m', 'Bm', 'Gmaj7', 'A7', 'Gm', 'A'], mel: [
  'D6:4 B5:2', 'C#6:4 A5:2', 'A5:3 B5:1 C#6:2', 'B5:3 C#6:1 D6:2',
  'D6:3 E6:1 F#6:2', 'G6:4 E6:2', 'Bb5:3 A5:1 G5:2', 'A5:2 C#6:2 E6:2'] };

const SECTIONS = [
  { ch: ['Dmaj7', 'Bm7', 'Gmaj7', 'A'], parts: ['left', 'harp'] },
  { ...A, lead: 'piano', parts: ['left'] },
  { ...A, lead: 'violin', under: 'cello', parts: ['left', 'harp', 'strings'] },
  { ...B, lead: 'violin', also: 'flute', under: 'cello', parts: ['left', 'harp', 'strings', 'big'] },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0, pad = null, lh = null;
for (const sec of SECTIONS) {
  const has = p => sec.parts.includes(p);
  sec.ch.forEach((name, bi) => {
    const b = (bar + bi) * 6, c = chord(name);
    // waltz left hand: bass on one, then the chord flows up and back in 8ths
    lh = voice(c.r, c.tones.slice(0, 4), lh, 50, 66);
    const bass = 38 + ((c.r - 38) % 12 + 12) % 12;
    if (has('left')) [bass, lh[0], lh[1], lh[2], lh.at(-1), lh[1]].forEach((m, s) =>
      ev('pianoL', b + s, s ? 1.6 : 5.8, m, s ? 0.5 : 0.75));
    pad = voice(c.r, c.tones, pad, 57, 74);
    if (has('strings')) {
      pad.forEach(m => ev('strings', b, 5.9, m, has('big') ? 0.75 : 0.55));
      if (has('big')) ev('strings', b, 5.9, bass - 12, 0.6);
    }
    if (has('harp')) [...pad, pad[0] + 12].forEach((m, k) => ev('harp', b + k * 0.5 + 2, 4, m + 12, 0.5));
    if (sec.mel) {
      melody(events, sec.lead, b, sec.mel[bi], has('big') ? 0.85 : 0.8, { gap: 0.1 });
      if (sec.also) melody(events, sec.also, b, sec.mel[bi], 0.6, { gap: 0.1, shift: 12 });
      if (sec.under) melody(events, sec.under, b, sec.mel[bi], 0.55, { gap: 0.1, shift: -24 });
    }
  });
  // a harp glissando up into the swell
  if (sec.lead === 'violin' && !has('big')) for (let k = 0; k < 12; k++) ev('harp', bar * 6 + 46 + k / 6 * 1.0, 3, [62, 64, 66, 67, 69, 71][k % 6] + 12 * Math.floor(k / 6), 0.45 + k * 0.03);
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'moonlit-waltz.wav', stepSec: STEP, steps: bar * 6, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.35, wet: 0.25 } });
