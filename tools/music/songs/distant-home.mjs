// "Distant Home": a deeply emotional solo piano piece (a death, a farewell, a memory, the end of a journey).
// F# minor, 58 BPM in 12/8. Style inspired by solo-piano JRPG ballads; original melody.
// How it is built:
// Shaped like the Main Theme (its sibling): a held note and silence after the motif, held notes in B, the peak
// dropping and settling on the 3rd of the major chord (E7 to A, like D to G there), a ladder up into the return.
// - A: a lament bass falling by half steps (F# E# E D# D C#) under i - V6 - i/7 - IV6 (the raised, hopeful
//   B major) - iv6 (back to the sad B minor) - i64 - sus4 - V7. The melody is one rising motif (C# F# G# A),
//   moved up by sequence, each phrase ending high.
// - A' ends on E (the dominant of A major) to lead into B.
// - B: the relative major A, on the "royal road" (IV - V - iii - vi), twice; the second time climbs to the
//   one highest note (bar 6, over E7), drops to B and settles on C# over A, then C#7sus4 - C#7 turn back to
//   F# minor, the melody laddering up to a held high E#.
// - Chords are voice-led (each chord moves to the nearest notes); the left hand rolls triplets up from the bass.
// - Piano alone, strings come in on A', octaves and cello in the swell, then piano alone again into the loop.
import { render, chord, melody, voice } from '../engine.mjs';

const BPM = 58;
const STEP = 60 / BPM / 3;  // one step = an 8th-note triplet, 12 per bar

const instruments = {
  piano:   { prog: 0, gain: 3.2, pan: 0.05 },             // melody
  octave:  { prog: 0, gain: 1.5, pan: 0.0 },              // the melody an octave down, in the swell
  pianoL:  { prog: 0, gain: 0.9, pan: -0.15 },            // left hand
  strings: { prog: 49, gain: 0.28, pan: -0.1 },
  violins: { prog: 48, gain: 0.7, pan: 0.2, vib: [5.5, 0.004, 0.3] },
  cello:   { prog: 42, gain: 0.32, pan: 0.15 },
};

// one unit = a triplet 8th, 3 = a beat, 12 = a bar; "X|Y" = two chords in a bar
const A = { ch: ['F#madd9', 'C#/E#', 'F#m/E', 'B/D#', 'Bm/D', 'F#m/C#', 'Dmaj7|C#7sus4', 'C#7'], mel: [
  'C#5:3 F#5:3 G#5:2 A5:4', 'G#5:6 r:6', 'A5:3 C#6:3 B5:2 A5:4', 'F#5:3 B5:3 C#6:2 D#6:4',
  'D6:6 C#6:3 B5:3', 'A5:3 C#6:3 F#6:6', 'F#6:3 E6:3 F#6:6', 'E#6:3 G#6:3 B6:4 r:2'] };
const A2 = { ch: [...A.ch.slice(0, 6), 'Dmaj7|E', 'Esus4|E7'], mel: [...A.mel.slice(0, 6), 'F#6:3 E6:3 G#6:6', 'A6:6 G#6:3 B6:3'] };
const B = { ch: ['Dmaj7', 'E', 'C#m7', 'F#m', 'Dmaj7', 'E7', 'A', 'C#7sus4|C#7'], mel: [
  'A6:6 F#6:3 E6:3', 'G#6:12', 'B6:6 G#6:3 E6:3', 'F#6:12',
  'A6:3 F#6:3 A6:3 C#7:3', 'E7:6 B6:6', 'C#7:9 A6:3', 'B6:3 C#7:3 E#7:6'],
  swell: [0.8, 0.82, 0.85, 0.88, 0.92, 1.0, 0.88, 0.8] };

const SECTIONS = [
  { ch: ['F#madd9', 'Dmaj7'], parts: [] },
  { ...A, parts: [] },
  { ...A2, parts: ['strings'] },
  { ...B, parts: ['strings', 'violins', 'cello', 'octave', 'big'] },
  { ...A, soft: true, parts: [] },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
const lowBass = m => 36 + ((m - 36) % 12 + 12) % 12;  // the bass in C2..B2: the lament line steps down
let bar = 0, lh = null, pad = null;
for (const sec of SECTIONS) {
  sec.ch.forEach((names, bi) => {
    const b = (bar + bi) * 12, has = p => sec.parts.includes(p);
    const halves = names.split('|'), span = 12 / halves.length;
    const arp = sec.soft ? 0.4 : has('big') ? 0.58 : 0.5;
    halves.forEach((name, hi) => {
      const h = b + hi * span, c = chord(name), bass = lowBass(c.bass);
      lh = voice(c.r, c.tones, lh, 50, 66);
      const L = [...lh, ...lh.map(m => m + 12)];
      ev('pianoL', h, span - 0.5, bass, arp + 0.1);
      if (has('big')) ev('pianoL', h, span - 0.5, bass - 12, arp);
      // triplets rolling up from the bass, turning, and ending high
      const idx = span === 12 ? [0, 1, 2, 3, 2, 1, 2, 3, 4, 5, 4] : [0, 1, 2, 3, 2];
      idx.forEach((i, k) => ev('pianoL', h + 1 + k, 3, L[Math.min(i, L.length - 1)], k === 5 ? arp + 0.05 : arp - 0.05));
      pad = voice(c.r, c.tones, pad, 60, 77);
      if (has('strings')) pad.forEach(m => ev('strings', h, span - 0.2, m, has('big') ? 0.7 : 0.5));
      if (has('violins')) ev('violins', h, span - 0.2, pad.at(-1) + 12, 0.55);  // the pad's top line, up high
      if (has('cello')) ev('cello', h, span - 0.2, bass + 12, 0.7);
    });
    if (sec.mel) {
      const vel = sec.soft ? 0.65 : sec.swell ? sec.swell[bi] : 0.8;
      melody(events, 'piano', b, sec.mel[bi], vel, { gap: 0.1 });
      if (has('octave')) melody(events, 'octave', b, sec.mel[bi], vel * 0.8, { gap: 0.1, shift: -12 });
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'distant-home.wav', stepSec: STEP, steps: bar * 12, instruments, events,
  echo: { delay: 60 / BPM * 0.5, feedback: 0.42, wet: 0.3 } });
