// "Lone Guardian": a stoic, battle-worn warrior: cool, calm, unhurried, a swordsman walking into danger.
// Dark and cool: a low men's choir chants the chords, a deep syncopated bass riff and a heavy straight beat
// carry it, a shakuhachi plays a sparse, steady tune; in the chorus the men's choir sings the tune with it over
// distorted power-chord hits, strings and taiko; a breakdown leaves the chant over bass and kick. D minor,
// 84 BPM. Inspired by the mood of a JRPG swordsman's theme; original melody and patterns.
// The tune: one rhythm per two bars (four even notes, then a held note), every phrase landing by step on a
// chord tone, the chorus laddering up to a held high A.
import { render, chord, melody, voice } from '../engine.mjs';

const BPM = 84;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar
let seed = 13;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
const hum = s => s + rnd() * 0.08;
const v = x => Math.max(0.05, Math.min(1, x + rnd() * 0.1));

const instruments = {
  flute:   { prog: 77, gain: 1.1, pan: 0.1, vib: [5, 0.006, 0.35] },   // shakuhachi
  choir:   { prog: 52, gain: 0.42, pan: -0.05 },                        // men's choir: the chant (chords)
  sing:    { prog: 52, gain: 0.8, pan: 0.05 },                         // men's choir singing the tune (chorus)
  bass:    { prog: 33, gain: 0.36, release: 0.06 },
  gtr:     { prog: 30, gain: 0.7, pan: -0.3, release: 0.05 },         // distortion guitar, power-chord hits
  strings: { prog: 49, gain: 0.35, pan: 0.2 },
  taiko:   { prog: 116, gain: 0.55, pan: -0.15 },
  kick:    { bank: 128, prog: 0, key: 36, gain: 0.45 },
  snare:   { bank: 128, prog: 0, key: 38, gain: 0.36, pan: 0.05 },
  hat:     { bank: 128, prog: 0, key: 42, gain: 0.9, pan: 0.3 },
  ohat:    { bank: 128, prog: 0, key: 46, gain: 0.8, pan: 0.3 },
  crash:   { bank: 128, prog: 0, key: 49, gain: 0.3, pan: -0.3 },
};

const A = { ch: ['Dm', 'Dm', 'Bb', 'C', 'Dm', 'Dm', 'Gm', 'A'], mel: [
  'D5:4 E5:4 F5:4 A5:4', 'G5:4 A5:12', 'F5:4 D5:4 F5:4 Bb5:4', 'C6:16',
  'A5:4 C6:4 A5:4 C6:4', 'D6:16', 'Bb5:4 A5:4 G5:4 Bb5:4', 'A5:4 C#6:4 E6:8'] };
const B = { ch: ['Bb', 'C', 'Am', 'Dm', 'Bb', 'C', 'Gm', 'A'], mel: [
  'F6:4 D6:4 F6:4 G6:4', 'E6:4 G6:12', 'E6:4 C6:4 E6:4 G6:4', 'F6:16',
  'D6:4 F6:4 Bb6:4 A6:4', 'G6:16', 'Bb5:4 D6:4 F6:4 G6:4', 'A6:16'] };

const SECTIONS = [
  { ch: ['Dm', 'Dm', 'Bb', 'A'], parts: ['choir', 'taiko'], intro: true },
  { ...A, parts: ['choir', 'bass', 'drums'] },
  { ...A, parts: ['choir', 'bass', 'drums', 'strings'], drop: true },
  { ...B, parts: ['choir', 'bass', 'drums', 'strings', 'gtr', 'taiko', 'sing'], crash: true },
  { ch: ['Dm', 'Dm', 'Bb', 'A'], parts: ['choir', 'bass', 'kick'], breakdown: true },
];

// the bass riff (step, interval over the root, length): long root, a push, the fifth, the seventh, the octave
const RIFF = [[0, 0, 2.5], [3, 0, 1], [6, 7, 1.5], [8, 0, 2.5], [11, 10, 1], [12, 12, 1], [14, 7, 1.5]];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0, cv = null, sv = null;
for (const sec of SECTIONS) {
  const has = p => sec.parts.includes(p);
  sec.ch.forEach((name, bi) => {
    const b = (bar + bi) * 16, c = chord(name), last = bi === sec.ch.length - 1, dropped = sec.drop && last;
    const root = 38 + ((c.r - 38) % 12 + 12) % 12;  // D2-C#3
    // the chant: low men's voices hold the voice-led chord
    cv = voice(c.r, c.tones, cv, 45, 60);
    if (has('choir')) cv.forEach(m => ev('choir', b, 15.8, m, sec.intro || sec.breakdown ? 0.75 : 0.6));
    sv = voice(c.r, c.tones, sv, 60, 76);
    if (has('strings') && !dropped) sv.forEach(m => ev('strings', b, 15.8, m, 0.55));
    if ((has('bass') && !dropped) || (sec.intro && bi >= 2))
      RIFF.forEach(([s, iv, len]) => ev('bass', b + hum(s), len, root - 12 + iv, v(s % 8 ? 0.7 : 0.95)));
    if (has('taiko')) { ev('taiko', b, 4, 45, 0.9); ev('taiko', b + 10, 4, 45, 0.6); if (sec.intro && last) [12, 13, 14, 15].forEach((s, k) => ev('taiko', b + s, 1, 45, 0.5 + k * 0.12)); }
    if (has('drums') && !dropped) {
      [0, 7, 10].forEach(s => ev('kick', b + hum(s), 1, 0, v(s ? 0.75 : 0.95)));
      [4, 12].forEach(s => ev('snare', b + hum(s) + 0.05, 1, 0, v(0.95)));
      [9, 15].forEach(s => ev('snare', b + hum(s), 1, 0, v(0.22)));
      for (let s = 0; s < 16; s += 2) if (s !== 14) ev('hat', b + hum(s), 1, 0, v(s % 4 ? 0.45 : 0.7));
      ev('ohat', b + 14, 2, 0, v(0.5));
    }
    if (dropped) for (let s = 8; s < 16; s++) ev('snare', b + s, 1, 0, 0.35 + (s - 8) * 0.08);  // a roll into the chorus
    if (has('kick')) { ev('kick', b, 1, 0, 0.8); ev('kick', b + 8, 1, 0, 0.6); }
    if (sec.breakdown && last) for (let s = 8; s < 16; s++) ev('snare', b + s, 1, 0, 0.3 + (s - 8) * 0.08);
    // power-chord hits on the accents of the riff
    if (has('gtr')) [[0, 2.5, 0.9], [6, 1.5, 0.7], [10, 3, 0.8]].forEach(([s, len, x]) =>
      [0, 7, 12].forEach(iv => ev('gtr', b + hum(s), len, root + iv, v(x))));
    if (sec.crash && bi % 4 === 0) ev('crash', b, 8, 0, 0.8);
    if (sec.mel) {
      const lift = 0.85 + 0.1 * (bi % 4) / 3;
      melody(events, 'flute', b, sec.mel[bi], 0.9 * lift, { expr: true });
      if (has('sing')) melody(events, 'sing', b, sec.mel[bi], 0.8 * lift, { expr: true, shift: -24 });
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'lone-guardian.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.3, wet: 0.2 } });
