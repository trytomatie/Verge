// "Main Theme": the campaign's theme and leitmotif (Final Boss is built on it). A piano ballad: flowing
// left-hand 16ths under a high, singing melody; a celesta sparkle on the second pass; then violins sing the
// middle part over strings, harp and flute, and it falls back to the piano. E minor, 72 BPM. Style inspired
// by JRPG piano themes; original melody.
// How it is built:
// - One motif: B E F# G (a fourth up, then steps), answered by one held note and silence (the user's edits:
//   room to breathe after bars 2 and 4). A states it, moves it up a fourth by sequence (E A B C
//   over Cmaj7) and brings it back to start the second phrase. Phrases end high.
// - A: the bass walks down E D C B (i - i/b7 - VImaj7 - V7sus4 - V7), then i - iv7 - VI - VII - V: each
//   half ends on B7, which pulls back to E minor.
// - B: the relative major G on the "royal road" (IV - V - iii - vi, here Cmaj7 D Bm7 Em), twice; the
//   second time reaches the one highest note (bar 6, over D), drops to A and settles back up on a held B
//   over G (a leap, then the gap filled: the user's shape; D leads to G), then B7sus4 - B7 turn back to
//   E minor, the melody laddering up to a held high D#.
// - Chords are voice-led (each moves to the nearest notes), the left hand stays under the melody.
// Final Boss copies A and B: change them there too.
import { render, chord, melody, voice } from '../engine.mjs';

const BPM = 72;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar

const instruments = {
  piano:   { prog: 0, gain: 5.0, pan: 0.05 },            // melody
  pianoL:  { prog: 0, gain: 0.7, pan: -0.15 },          // left hand
  violins: { prog: 48, gain: 0.75, pan: 0.2, vib: [5.5, 0.004, 0.3] },
  strings: { prog: 49, gain: 0.25, pan: -0.1 },
  cello:   { prog: 42, gain: 0.25, pan: 0.15 },
  celesta: { prog: 8, gain: 1.8, pan: -0.3 },            // sparkle over the melody
  harp:    { prog: 46, gain: 1.2, pan: 0.35 },
  flute:   { prog: 73, gain: 0.25, pan: -0.25, vib: [5, 0.004, 0.3] },
  timp:    { prog: 47, gain: 0.35 },
  cymbal:  { bank: 128, prog: 48, key: 49, gain: 0.18, pan: 0.3 },
};

// melodies are written an octave under where they sound (one unit = an 8th, 8 per bar); "X|Y" = two chords
const A = { ch: ['Emadd9', 'Em/D', 'Cmaj7', 'B7sus4|B7', 'Em', 'Am7', 'Cmaj7|D', 'B7sus4|B7'], mel: [
  'B4:3 E5:1 F#5:2 G5:2', 'E5:3 r:5', 'E5:3 A5:1 B5:2 C6:2', 'B5:4 r:4',
  'B4:3 E5:1 F#5:2 G5:2', 'C6:1.5 B5:1.5 A5:3 G5:2', 'E5:2 B5:2 A5:2 D6:2', 'B5:6 A5:1 B5:1'] };
const B = { ch: ['Cmaj7', 'D', 'Bm7', 'Em', 'Cmaj7', 'D', 'G', 'B7sus4|B7'], mel: [
  'E5:2 G5:2 B5:4', 'A5:8', 'F#5:3 A5:1 B5:4', 'G5:8',
  'C6:3 B5:1 G5:2 B5:2', 'F#5:2 A5:2 D6:2 A5:2', 'B5:6 G5:2', 'A5:2 B5:2 D#6:4'],
  swell: [0.8, 0.82, 0.84, 0.86, 0.88, 0.95, 0.85, 0.8] };

const SECTIONS = [
  { ch: ['Emadd9', 'Cmaj7'], parts: [] },
  { ...A, lead: 'piano', parts: [] },
  { ...A, lead: 'piano', also: 'celesta', parts: ['strings', 'cello'] },
  { ...B, lead: 'violins', parts: ['strings', 'cello', 'harp', 'flute', 'timp'] },
  { ...A, lead: 'piano', soft: true, parts: ['strings'] },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
const lowBass = m => 35 + ((m - 35) % 12 + 12) % 12;  // bass in B1..A#2: E D C B walks down
let bar = 0, lh = null, pad = null;
for (const sec of SECTIONS) {
  sec.ch.forEach((names, bi) => {
    const b = (bar + bi) * 16, has = p => sec.parts.includes(p);
    const halves = names.split('|'), span = 16 / halves.length;
    const arp = sec.soft ? 0.42 : 0.55;
    halves.forEach((name, hi) => {
      const h = b + hi * span, c = chord(name), bass = lowBass(c.bass);
      // left hand: the bass held, then 16ths rolling up through the voice-led chord and back, under the melody
      lh = voice(c.r, c.tones, lh, 47, 62);
      const L = [...lh, ...lh.map(m => m + 12)].filter(m => m <= 77);
      ev('pianoL', h, span - 1, bass, arp - 0.05);
      const wave = [0, 1, 2, 3, 4, 3, 2, 3, 4, 5, 6, 5, 4, 5, 6].slice(0, span - 1);
      wave.forEach((i, k) => ev('pianoL', h + 1 + k, 3, L[Math.min(i, L.length - 1)], k % 4 === 3 ? arp : arp - 0.08));
      pad = voice(c.r, c.tones, pad, 59, 76);
      if (has('strings')) pad.forEach(m => ev('strings', h, span - 0.2, m, 0.6));
      if (has('cello')) ev('cello', h, span - 0.2, bass + 12, 0.7);
      if (has('harp')) pad.forEach((m, k) => ev('harp', h + k * 2, 6, m + 12, 0.6));
      if (has('flute')) ev('flute', h, span - 0.5, pad.at(-1) + 12, 0.6);  // the pad's top line, up high
    });
    if (has('timp') && bi % 4 === 0) ev('timp', b, 8, 40 + ((chord(halves[0]).r - 40) % 12 + 12) % 12, 0.7);
    if (has('timp') && bi === 0) ev('cymbal', b, 16, 0, 0.8);
    const vel = sec.soft ? 0.7 : sec.swell ? sec.swell[bi] : 0.85;
    if (sec.lead) melody(events, sec.lead, b, sec.mel[bi], vel, { scale: 2, gap: 0.15, shift: 12 });
    if (sec.also) melody(events, sec.also, b, sec.mel[bi], 0.5, { scale: 2, gap: 0.15, shift: 24 });
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'main-theme.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.4, wet: 0.28 } });
