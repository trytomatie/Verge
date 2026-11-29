// "Frostlight Grove": an ethereal glowing forest: crystal trees, frozen light, a still, enchanted place.
// A slow, haunting E minor piece: a harp ripples broken chords in 8ths under a warm pad. A music box sings the
// hook (two steps up into a half note, then one note held a whole bar), moved a step higher and answered; a
// flute takes it the second time with the music box shimmering an octave over it and a bowed-glass pad. Then
// the middle part rises (C G Am Em, Am D Cmaj7 B) under a soft voice pad, the flute and music box together,
// laddering up to the one highest note (E over C) and holding D# over B, which falls back into E minor at the
// loop. One celesta glimmer every 8 bars. 76 BPM, 4/4. Mood inspired by JRPG crystal-forest themes; original.
import { render, chord, melody, voice } from '../engine.mjs';

const BPM = 76;
const STEP = 60 / BPM / 2;  // one step = an 8th note, 8 per bar
let seed = 53;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
const hum = s => s + (rnd() + 0.5) * 0.06;  // never earlier than written: nothing starts before the loop point
const v = x => Math.max(0.05, Math.min(1, x + rnd() * 0.08));

const instruments = {
  musicbox: { prog: 10, gain: 1.6, pan: 0.1 },
  flute:    { prog: 73, gain: 0.45, pan: -0.1, vib: [5, 0.004, 0.35] },
  harp:     { prog: 46, gain: 0.8, pan: 0.3 },
  pad:      { prog: 89, gain: 0.35, pan: -0.2 },   // warm pad
  glass:    { prog: 92, gain: 1.0, pan: 0.25 },    // bowed glass
  voices:   { prog: 91, gain: 0.9, pan: -0.05 },   // space voice pad
  celesta:  { prog: 8, gain: 1.2, pan: 0.4 },
};

// the hook: two steps up into a half note, then a held note a step away; phrases end on plain chord tones
const A = { ch: ['Em', 'D', 'Cmaj7', 'Am', 'Em', 'Bm', 'Cmaj7', 'B'], mel: [
  'E5:2 F#5:2 G5:4', 'F#5:8', 'G5:2 A5:2 E6:2 D6:2', 'C6:8',
  'E5:2 F#5:2 G5:2 E5:2', 'F#5:8', 'A5:2 B5:2 C6:2 A5:2', 'B5:6 r:2'] };
const B = { ch: ['Cmaj7', 'G', 'Am', 'Em', 'Am', 'D', 'Cmaj7', 'B'], mel: [
  'E5:2 G5:2 C6:4', 'B5:8', 'C6:2 B5:2 A5:2 C6:2', 'B5:8',
  'E5:2 G5:2 C6:4', 'B5:2 A5:2 B5:2 C6:2', 'D6:4 E6:4', 'D#6:8'] };

const SECTIONS = [
  { ch: ['Em', 'Cmaj7'], parts: ['harp', 'pad'] },
  { ...A, lead: 'musicbox', parts: ['harp', 'pad'] },
  { ...A, lead: 'flute', also: 'musicbox', alsoShift: 12, parts: ['harp', 'pad', 'glass'] },
  { ...B, lead: 'flute', also: 'musicbox', alsoShift: 0, parts: ['harp', 'pad', 'glass', 'voices'] },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0, pad = null, hp = null;
for (const sec of SECTIONS) {
  const has = p => sec.parts.includes(p);
  sec.ch.forEach((name, bi) => {
    const b = (bar + bi) * 8, c = chord(name);
    const bass = 40 + ((c.r - 40) % 12 + 12) % 12;  // E2..D#3
    // harp: the bass, then the voice-led chord rippling up and back down
    hp = voice(c.r, c.tones.slice(0, 3), hp, 55, 67);
    const up = [bass, hp[0], hp[1], hp[2], hp[0] + 12, hp[2], hp[1], hp[0]];
    if (has('harp')) up.forEach((m, k) => ev('harp', hum(b + k), k ? 3 : 7.8, m, v(k ? (k === 4 ? 0.55 : 0.45) : 0.6)));
    pad = voice(c.r, c.tones, pad, 57, 72);
    if (has('pad')) { pad.forEach(m => ev('pad', b, 7.95, m, 0.55)); ev('pad', b, 7.95, bass, 0.45); }
    if (has('glass')) pad.forEach(m => ev('glass', b, 7.95, m + 12, 0.45));
    if (has('voices')) pad.slice(0, 3).forEach(m => ev('voices', b, 7.95, m, 0.5));
    // one glimmer every 8 bars: a high chord tone on the celesta, echoed by hand
    if ((bar + bi) % 8 === 0) [[0, 0.55], [3, 0.33], [6, 0.2]].forEach(([s, g]) => ev('celesta', b + 0.5 + s, 4, pad.at(-1) + 24, g));
    if (!sec.mel) return;
    melody(events, sec.lead, b, sec.mel[bi], 0.85, { gap: 0.1, expr: true });
    if (sec.also) melody(events, sec.also, b, sec.mel[bi], 0.55, { gap: 0.1, shift: sec.alsoShift, expr: true });
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'crystal-woods.wav', stepSec: STEP, steps: bar * 8, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.45, wet: 0.33 } });
