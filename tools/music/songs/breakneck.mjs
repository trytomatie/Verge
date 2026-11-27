// "Breakneck": a fast, high-energy fight: a chase, a desperate charge, the party on the back foot. Orchestral
// drum and bass: a break with ghost notes starts alone, then a pumping synth bass and racing 16th strings; heroic
// brass plays a steady tune (four even notes a bar); it drops out for a bar while the strings run up; the
// chorus (played twice, the second time with a choir and shaker) puts the violins on top with the brass an
// octave under, a ride, orchestra hits and crashes. G minor, 172 BPM. Original melody and patterns.
import { render, chord, melody } from '../engine.mjs';

const BPM = 172;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar
let seed = 11;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
const hum = s => s + rnd() * 0.08;
const v = x => Math.max(0.05, Math.min(1, x + rnd() * 0.12));

const instruments = {
  brass:   { prog: 61, gain: 0.75, pan: -0.1 },                       // brass section
  violins: { prog: 48, gain: 1.1, pan: 0.2, vib: [6, 0.005, 0.15] },
  ost:     { prog: 48, gain: 0.8, pan: 0.3, release: 0.05 },         // strings, 16th ostinato
  choir:   { prog: 52, gain: 0.5 },
  bass:    { prog: 39, gain: 0.5, release: 0.05 },                   // synth bass 2
  timp:    { prog: 47, gain: 0.6, pan: -0.15 },
  hit:     { prog: 55, gain: 0.35 },
  kick:    { bank: 128, prog: 16, key: 36, gain: 0.25 },
  snare:   { bank: 128, prog: 16, key: 38, gain: 0.22, pan: 0.05 },
  hat:     { bank: 128, prog: 16, key: 42, gain: 0.8, pan: 0.3 },
  ohat:    { bank: 128, prog: 16, key: 46, gain: 0.8, pan: 0.3 },
  ride:    { bank: 128, prog: 16, key: 51, gain: 1.2, pan: 0.3 },
  shaker:  { bank: 128, prog: 0, key: 82, gain: 0.6, pan: -0.45 },
  crash:   { bank: 128, prog: 16, key: 49, gain: 0.35, pan: -0.3 },
};

// the verse: four even notes per bar, mostly steps; two long notes rising to a high end every 4th bar
const A = { ch: ['Gm', 'Eb', 'F', 'D', 'Gm', 'Eb', 'F', 'D'], mel: [
  'G5:4 Bb5:4 A5:4 G5:4', 'G5:4 Bb5:4 C6:4 Bb5:4', 'A5:4 C6:4 D6:4 C6:4', 'A5:8 D6:8',
  'G5:4 Bb5:4 A5:4 G5:4', 'G5:4 Bb5:4 C6:4 Eb6:4', 'F6:4 Eb6:4 D6:4 C6:4', 'D6:8 F#6:8'] };
// the chorus: the same rhythm every bar (four even notes, mostly steps), a long held note every 4th bar
const B = { ch: ['Eb', 'F', 'Gm', 'Gm', 'Eb', 'F', 'D', 'D'], mel: [
  'G6:4 F6:4 G6:4 Bb6:4', 'A6:4 G6:4 A6:4 C7:4', 'Bb6:4 A6:4 G6:4 F6:4', 'G6:16',
  'G6:4 F6:4 G6:4 Bb6:4', 'A6:4 G6:4 A6:4 C7:4', 'D7:4 C7:4 A6:4 F#6:4', 'D7:16'] };

const SECTIONS = [
  { ch: ['Gm', 'Gm', 'Eb', 'D'], parts: ['drums'], intro: true },
  { ...A, lead: 'brass', parts: ['drums', 'bass', 'ost', 'timp'], drop: true },
  { ...B, lead: 'violins', under: 'brass', parts: ['drums', 'bass', 'ost', 'timp', 'hits', 'ride'], crash: true },
  { ...B, lead: 'violins', under: 'brass', parts: ['drums', 'bass', 'ost', 'pad', 'timp', 'hits', 'ride', 'shaker'], crash: true },
];

// the break: kick 1 and the "and" of 3, snare 2 and 4, ghost snares; every 4th bar a busier variation
const BREAK = { kick: [0, 2, 10], snare: [4, 12], ghost: [7, 9, 14] };
const BREAK2 = { kick: [0, 2, 10, 11], snare: [4, 12, 14], ghost: [6, 9, 15] };
// bass: a long root, a push, the octave pop, a pickup; each note ends before the next
const BASS = [[0, 0, 5.5], [6, 0, 1.8], [8, 12, 1], [10, 0, 3.5], [14, 7, 1.5]];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0;
for (const sec of SECTIONS) {
  const has = p => sec.parts.includes(p);
  sec.ch.forEach((name, bi) => {
    const b = (bar + bi) * 16, last = bi === sec.ch.length - 1, { r, t, f } = chord(name);
    const dropped = sec.drop && last;
    const lowR = 31 + ((r - 31) % 12 + 12) % 12;  // G1-F#2
    const midR = 55 + ((r - 55) % 12 + 12) % 12;  // G3-F#4
    if (has('drums') && !dropped) {
      const p = bi % 4 === 3 ? BREAK2 : BREAK;
      p.kick.forEach(s => ev('kick', b + hum(s), 1, 0, v(s % 8 ? 0.75 : 0.95)));
      p.snare.forEach(s => ev('snare', b + hum(s), 1, 0, v(s === 14 ? 0.7 : 0.95)));
      p.ghost.forEach(s => ev('snare', b + hum(s), 1, 0, v(0.28)));
      const top = has('ride') ? 'ride' : 'hat';
      for (let s = 0; s < 16; s += 2) if (top === 'ride' || s !== 6) ev(top, b + hum(s), 1, 0, v(s % 4 ? 0.55 : 0.8));
      if (top === 'hat') ev('ohat', b + 6, 2, 0, v(0.6));  // cut by the closed hat on 8
    }
    if (dropped) for (let s = 0; s < 16; s++) ev('snare', b + s, 1, 0, 0.3 + s * 0.04);  // a rising roll in the gap
    if (has('shaker') && !dropped) for (let s = 0; s < 16; s++) ev('shaker', b + hum(s), 0.5, 0, v(s % 2 ? 0.35 : 0.6));
    if (sec.crash && bi % 4 === 0) ev('crash', b, 8, 0, 0.85);
    if (has('timp') && !dropped) { ev('timp', b, 3, lowR + 12, 0.85); if (bi % 2) ev('timp', b + 10, 2, lowR + 12, 0.6); }
    if (has('hits') && bi % 2 === 0) [12, 12 + t, 12 + f].forEach(iv => ev('hit', b, 3, midR + iv - 12, 0.8));
    // the bass joins the intro for its last two bars
    if ((has('bass') && !dropped) || (sec.intro && bi >= 2)) BASS.forEach(([s, iv, len]) => ev('bass', b + hum(s), len, lowR + iv, v(s % 8 ? 0.75 : 0.95)));
    // racing strings: root, octave, fifth, octave on every beat; in the dropped bar a run up two octaves
    if (has('ost') && !dropped) for (let s = 0; s < 16; s++) ev('ost', b + s, 0.8, midR + [0, 12, 7, 12][s % 4], v(s % 4 ? 0.6 : 0.85));
    if (sec.intro && bi >= 2) for (let s = 0; s < 16; s++) ev('ost', b + s, 0.8, midR + [0, 12, 7, 12][s % 4], v(s % 4 ? 0.55 : 0.75));
    if (dropped) [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24, 26].forEach((iv, s) => ev('ost', b + s, 0.9, 55 + iv, 0.5 + s * 0.03));
    if (has('pad') && !dropped) [12, 12 + t, 12 + f].forEach(iv => ev('choir', b, 15.8, midR + iv - 12, 0.55));
    if (sec.mel) {
      melody(events, sec.lead, b, sec.mel[bi], 0.9, { gap: 0.2 });
      if (sec.under) melody(events, sec.under, b, sec.mel[bi], 0.7, { gap: 0.2, shift: -12 });
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'breakneck.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.2, wet: 0.1 } });
