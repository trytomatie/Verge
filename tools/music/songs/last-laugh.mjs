// "Last Laugh": a fight against a smug, deadly trickster or a secret boss: dark but grinning. One short
// riff repeated over a bass walking down D C Bb A (each bar), square lead doubled by piano, octave-pumping
// bass, rock drums, a synth-string pad; the chorus climbs on long notes with fast runs. Inspired by the style
// of an indie RPG boss theme (tempo, form, colours), original melody. D minor, 120 BPM.
import { render, chord, melody } from '../engine.mjs';

const BPM = 120;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar

const instruments = {
  lead:  { prog: 80, gain: 0.8, pan: 0.1 },            // square lead
  piano: { prog: 1, gain: 0.6, pan: -0.15 },            // bright piano, an octave under
  bass:  { prog: 38, gain: 0.3, release: 0.04 },        // synth bass
  pad:   { prog: 50, gain: 0.6, pan: 0.2 },            // synth strings
  hit:   { prog: 55, gain: 0.5 },                      // orchestra hit
  kick:  { bank: 128, prog: 16, key: 36, gain: 0.4 },
  snare: { bank: 128, prog: 16, key: 38, gain: 0.36, pan: 0.05 },
  hat:   { bank: 128, prog: 16, key: 42, gain: 1.0, pan: 0.3 },
  crash: { bank: 128, prog: 16, key: 49, gain: 0.35, pan: -0.3 },
};

// the riff: a repeated note, up a third and a fourth, then down by step and back up; the 4th bar turns it
const RIFF = 'A5:2 A5:1 C6:2 A5:1 D6:2 r:1 C6:1 A5:1 G5:1 A5:2 C6:2';
const TURN = 'A5:2 A5:1 C#6:2 A5:1 E6:2 r:1 D6:1 C#6:1 D6:1 E6:2 A6:2';
const UP = 'A5:2 A5:1 C#6:2 A5:1 E6:2 r:1 E6:1 F6:1 F#6:1 G6:2 G#6:2';
const A = { ch: ['Dm', 'C', 'Bb', 'A', 'Dm', 'C', 'Bb', 'A'], mel: [RIFF, RIFF, RIFF, TURN, RIFF, RIFF, RIFF, UP] };
const B = { ch: ['Bb', 'C', 'Dm', 'Dm', 'Bb', 'C', 'A', 'A'], mel: [
  'F6:6 D6:2 Bb5:4 D6:4', 'E6:6 G6:2 E6:4 C6:4', 'D6:4 E6:2 F6:2 A6:8', 'A6:2 G6:1 F6:1 E6:1 D6:1 C#6:1 D6:1 F6:4 A6:4',
  'F6:6 D6:2 Bb5:4 D6:4', 'E6:4 G6:4 C7:8', 'A6:6 E6:2 C#6:4 E6:4', 'E6:1 F6:1 F#6:1 G6:1 G#6:4 A6:8'] };

const SECTIONS = [
  { ch: ['Dm', 'C', 'Bb', 'A'], mel: [RIFF, RIFF, RIFF, TURN], lead: 'piano', parts: ['bass', 'hat'] },
  { ...A, parts: ['bass', 'drums'] },
  { ...A, parts: ['bass', 'drums', 'pad'], double: true },
  { ...B, parts: ['bass', 'drums', 'pad', 'hits'], double: true },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
const low = n => { let x = n - 24; while (x < 33) x += 12; while (x > 44) x -= 12; return x; };  // bass A1-G#2
let bar = 0;
for (const sec of SECTIONS) {
  const has = p => sec.parts.includes(p);
  sec.ch.forEach((name, bi) => {
    const b = (bar + bi) * 16, { r, t, f } = chord(name), first = bi === 0, last = bi === sec.ch.length - 1;
    // bass: 8ths pumping between the root and its octave
    if (has('bass')) for (let s = 0; s < 16; s += 2) ev('bass', b + s, 1.6, low(r) + (s % 4 ? 12 : 0), s % 4 ? 0.7 : 0.95);
    if (has('pad')) [12, 12 + t, 12 + f].forEach(iv => ev('pad', b, 15.8, r + iv + (r < 55 ? 12 : 0), 0.6));
    if (has('hits') && bi % 2 === 0) ev('hit', b, 4, r + 12, 0.8);
    if (has('hat') || has('drums')) for (let s = 0; s < 16; s += 2) ev('hat', b + s, 1, 0, s % 4 ? 0.55 : 0.8);
    if (has('drums')) {
      [0, 6, 8, 10].forEach(s => ev('kick', b + s, 1, 0, s % 8 ? 0.75 : 0.95));
      if (last) for (let s = 8; s < 16; s++) ev('snare', b + s, 1, 0, 0.5 + (s - 8) * 0.06);
      else [4, 12].forEach(s => ev('snare', b + s, 1, 0, 0.95));
      if (first) ev('crash', b, 8, 0, 0.9);
    }
    const lead = sec.lead || 'lead';
    melody(events, lead, b, sec.mel[bi], 0.9, { gap: 0.15, shift: lead === 'piano' ? -12 : 0 });
    if (lead === 'lead') melody(events, 'piano', b, sec.mel[bi], 0.7, { gap: 0.15, shift: -12 });
    if (sec.double) melody(events, 'pad', b, sec.mel[bi], 0.5, { gap: 0.15, shift: -12 });
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'last-laugh.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.2, wet: 0.12 } });
