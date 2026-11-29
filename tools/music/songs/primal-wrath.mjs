// "Wrath of the Summoned": an epic fight against a god-like being: a summoned titan, an angry deity, a world-ending boss.
// A huge choir, heavy guitars, orchestra and taiko: galloping distortion guitar, racing low strings, taiko and
// rock drums under a chanting choir open it; horns and trombones play the verse tune (four even notes a bar,
// a held note every 4th bar), then the full choir sings the chorus in long notes (sopranos with the men and
// the brass an octave under) over orchestra hits and timpani, climbing to a held B over G; the verse comes
// back with a trumpet on top and the choir behind it, then a fast guitar solo over the chorus chords falls back into the
// start. C minor, 144 BPM. Original melody, chords and patterns.
import { render, chord, melody, voice } from '../engine.mjs';

const BPM = 144;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar
let seed = 77;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
const hum = s => s + rnd() * 0.08;
const v = x => Math.max(0.05, Math.min(1, x + rnd() * 0.12));

const instruments = {
  sopranos: { bank: 1, prog: 52, gain: 0.8, pan: 0.1 },          // choir: the chorus tune
  men:      { bank: 1, prog: 52, gain: 0.7, pan: -0.1 },         // choir: the tune an octave down
  chant:    { bank: 1, prog: 52, gain: 0.45, pan: 0.0 },         // choir: held chords
  horns:    { prog: 60, gain: 2.2, pan: -0.15, vib: [5, 0.003, 0.35] },
  bones:    { prog: 57, gain: 1.3, pan: 0.15 },
  trumpet:  { prog: 56, gain: 0.9, pan: 0.05, vib: [5.5, 0.003, 0.3] },
  ost:      { prog: 48, gain: 0.8, pan: 0.3, release: 0.05 },    // strings, 16th ostinato
  lead:     { prog: 29, gain: 0.95, pan: 0.1, vib: [6, 0.006, 0.25], release: 0.06 },  // overdriven solo guitar
  guitar:   { prog: 30, gain: 0.5, pan: -0.35, release: 0.04 },  // distortion guitar, galloping power chords
  bass:     { prog: 33, gain: 0.22, release: 0.05 },
  taiko:    { prog: 116, gain: 0.23, pan: -0.1 },
  timp:     { prog: 47, gain: 0.6, pan: 0.15 },
  hit:      { prog: 55, gain: 0.35 },
  kick:     { bank: 128, prog: 16, key: 36, gain: 0.22 },
  snare:    { bank: 128, prog: 16, key: 38, gain: 0.22, pan: 0.05 },
  hat:      { bank: 128, prog: 16, key: 42, gain: 0.8, pan: 0.3 },
  crash:    { bank: 128, prog: 16, key: 49, gain: 0.35, pan: -0.3 },
  tom:      { bank: 128, prog: 16, gain: 0.45, pan: -0.15 },
};

// verse: four even notes a bar, a held note every 4th bar; phrases settle by step on the chord's 3rd, then
// climb to the dominant's root
const A = { ch: ['Cm', 'Cm', 'Fm', 'Bb', 'Cm', 'Cm', 'Ab', 'G'], mel: [
  'G4:4 C5:4 Bb4:4 C5:4', 'Eb5:4 D5:4 C5:4 Eb5:4', 'F5:4 Eb5:4 C5:4 Eb5:4', 'D5:16',
  'G4:4 C5:4 Bb4:4 C5:4', 'Eb5:4 D5:4 C5:4 Eb5:4', 'C5:4 Eb5:4 F5:4 Ab5:4', 'G5:16'] };
// chorus: two long notes a bar, a held whole bar every 4th; the second phrase ladders up to C and holds B
// (bar 3: a leap and fill: up to the high Bb, down to F, then the G between them held over C minor)
const B = { ch: ['Ab', 'Eb', 'Bb', 'Cm', 'Ab', 'Eb', 'Fm', 'G'], mel: [
  'C5:8 Eb5:8', 'G5:8 Eb5:8', 'D5:4 F5:4 Bb5:4 F5:4', 'G5:16',
  'C5:8 Eb5:8', 'G5:8 Bb5:8', 'Ab5:8 C6:8', 'B5:16'] };

// the ending: a fast guitar solo over the chorus chords in place of the last chorus, nothing but 16ths: runs
// ladder up through each chord, the second half climbs higher to a peak on high Ab, then the last bar winds
// around G and falls back into the start. Bar 7 climbs in double stops (two notes at once, a third apart) to the
// high Ab, and bar 8 holds a high G over the band, singing with vibrato, into the loop.
const SOLO = [
  'Ab4 C5 Eb5 Ab5 C5 Eb5 Ab5 Bb5 C6 Eb5 Ab5 C6 Eb6 C6 Ab5 C6',
  'Bb4 Eb5 G5 Bb5 G5 Bb5 C6 D6 Eb6 Bb5 G5 Bb5 Eb6 G6 Eb6 Bb5',
  'F5 Bb5 D6 Bb5 F5 Bb5 D6 Bb5 F5 Bb5 D6 Bb5 F5 Bb5 D6 F6',
  'G5 C6 Eb6 C6 G5 C6 Eb6 C6 G5 C6 Eb6 C6 G5 C6 Eb6 G6',
  'C6 Eb6 C6 Ab5 C6 Eb6 F6 Eb6 C6 Eb6 Ab6 Eb6 C6 Eb6 F6 Eb6',
  'Bb5 Eb6 G6 Eb6 Bb5 Eb6 G6 Eb6 Bb5 Eb6 G6 Eb6 Bb5 Eb6 F6 G6',
  'F5 G5 Ab5 Bb5 C6 D6 Eb6 F6 G6 Ab6 G6 F6 Eb6 F6 G6 Ab6',
  'G6 D6 B5 G5 B5 D6 F6 G6 B5 D6 F6 G6 F6 D6 B5 G5',
].map(l => l.split(' ').map(n => n + ':1').join(' '));
// bar 7 in double stops: a climb in 8ths, each top note with the scale note a third under it
SOLO[6] = 'F5:2 Ab5:2 Bb5:2 C6:2 Eb6:2 F6:2 G6:2 Ab6:2';
const SOLO_LOW = 'C5:2 F5:2 G5:2 Ab5:2 C6:2 D6:2 Eb6:2 F6:2';
// bar 8: the big moment, one high G held the whole bar
SOLO[7] = 'G6:16';

const SECTIONS = [
  { ch: ['Cm', 'Cm', 'Ab', 'G'], parts: ['guitar', 'bass', 'ost', 'taiko', 'drums', 'chant'], crash: true },
  { ...A, lead: ['horns'], parts: ['guitar', 'bass', 'ost', 'taiko', 'drums'], crash: true },
  { ...B, choir: true, parts: ['guitar', 'bass', 'ost', 'taiko', 'drums', 'timp', 'hits'], crash: true },
  { ...A, lead: ['horns', 'trumpet'], parts: ['guitar', 'bass', 'ost', 'taiko', 'drums', 'chant'], crash: true },
  { ch: B.ch, solo: SOLO, parts: ['guitar', 'bass', 'ost', 'taiko', 'drums', 'timp', 'hits', 'double'], crash: true },
];

// taiko: a heavy pattern (step, velocity); every 2nd bar it adds a pickup at the end
const TAIKO = [[0, 1], [6, 0.7], [8, 0.9], [11, 0.65]], TAIKO2 = [[14, 0.7], [15, 0.8]];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at: Math.max(0, at), len, midi, vel });  // nothing before the loop start
let bar = 0, pv = null;
for (const sec of SECTIONS) {
  const has = p => sec.parts.includes(p);
  sec.ch.forEach((name, bi) => {
    const b = (bar + bi) * 16, c = chord(name);
    const fill = bi === sec.ch.length - 1;
    const lowR = 40 + ((c.r - 40) % 12 + 12) % 12;  // E2-D#3
    const midR = 48 + ((c.r - 48) % 12 + 12) % 12;  // C3-B3
    if (has('drums')) {
      // kick: on the beats with pushes; in the last chorus it doubles to 8ths
      (has('double') ? [0, 2, 4, 6, 8, 10, 12, 14] : [0, 6, 8, 10]).forEach(s => ev('kick', b + hum(s), 1, 0, v(s % 8 ? 0.75 : 0.95)));
      ev('snare', b + hum(4), 1, 0, v(0.92));
      if (!fill) ev('snare', b + hum(12), 1, 0, v(0.92));
      else [[12, 50], [13, 47], [14, 45], [15, 41]].forEach(([s, k]) => ev('tom', b + hum(s), 1, k, v(0.85)));
      for (let s = 0; s < (fill ? 12 : 16); s += 2) ev('hat', b + hum(s), 1, 0, v(s % 4 ? 0.5 : 0.75));
    }
    if (sec.crash && bi % 4 === 0) ev('crash', b, 8, 0, 0.85);
    if (has('taiko')) [...TAIKO, ...(bi % 2 ? TAIKO2 : [])].forEach(([s, vel]) => ev('taiko', b + hum(s), 2, 48, v(vel)));
    if (has('timp')) { const tk = lowR < 43 ? lowR + 12 : lowR; ev('timp', b + hum(0), 4, tk, v(0.9)); }
    if (has('hits') && bi % 2 === 0) [0, c.t, c.f].forEach(iv => ev('hit', b, 3, midR + iv, 0.8));
    // galloping power chords (an 8th and two 16ths per beat); the bass doubles the root
    if (has('guitar')) for (const beat of [0, 4, 8, 12]) [0, 2, 3].forEach(o => {
      const s = beat + o;
      [0, 7, 12].forEach(iv => ev('guitar', b + hum(s) + iv * 0.002, o ? 0.8 : 1.6, lowR + iv, v(o ? 0.62 : 0.88)));
      if (has('bass')) ev('bass', b + hum(s), o ? 0.8 : 1.7, lowR - 12, v(o ? 0.6 : 0.85));
    });
    // racing strings: octave, root, fifth, root, octave, root, third, root
    if (has('ost')) for (let s = 0; s < 16; s++) ev('ost', b + hum(s), 0.8, midR + [12, 0, c.f, 0, 12, 0, c.t, 0][s % 8], v(s % 4 ? 0.58 : 0.82));
    if (has('chant')) { pv = voice(c.r, c.tones.slice(0, 3), pv, 55, 70); pv.forEach(m => ev('chant', b, 16.1, m, v(0.65))); }
    if (sec.lead) {
      melody(events, 'horns', b, sec.mel[bi], 0.9, { expr: true });
      melody(events, 'bones', b, sec.mel[bi], 0.75, { expr: true, shift: -12 });
      if (sec.lead.includes('trumpet')) melody(events, 'trumpet', b, sec.mel[bi], 0.8, { expr: true });
    }
    if (sec.solo) {
      melody(events, 'lead', b, sec.solo[bi], 0.9, { gap: fill ? 0.05 : 0.15 });
      if (bi === 6) melody(events, 'lead', b, SOLO_LOW, 0.75, { gap: 0.15 });
      if (fill) ev('crash', b, 8, 0, 0.9);
    }
    if (sec.choir) {
      melody(events, 'sopranos', b, sec.mel[bi], 0.9, { expr: true });
      melody(events, 'men', b, sec.mel[bi], 0.85, { expr: true, shift: -12 });
      melody(events, 'horns', b, sec.mel[bi], 0.7, { expr: true, shift: -12 });
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'primal-wrath.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.25, wet: 0.14 } });
