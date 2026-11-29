// "Whiplash": an unhinged fight that keeps changing speed: a crazed foe, a collapsing arena, a battle that lurches
// between frenzy and crushing weight. Orchestral rock with a tempo map: heavy half-time stabs at 110 BPM wind up
// into a frantic verse at 190, slam down to a short 120 BPM brass-and-choir stomp, wind up again into a 200 BPM chorus, a guitar solo and the
// chorus again,
// and the last bar brakes back down to 110, where the loop begins. Strummed overdriven guitar chords, racing strings, synth
// bass, timpani. E minor. Original melody; the tempo swings are part of the writing, not an effect.
import { render, chord, melody, voice } from '../engine.mjs';

let seed = 23;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
const hum = s => s + rnd() * 0.08;
const v = x => Math.max(0.05, Math.min(1, x + rnd() * 0.1));

const instruments = {
  violins: { prog: 48, gain: 1.0, pan: 0.2, vib: [6, 0.005, 0.15] },
  brass:   { prog: 61, gain: 0.55, pan: -0.1 },
  choir:   { prog: 52, gain: 0.6 },
  solo:    { prog: 29, gain: 0.65, pan: 0.15, vib: [5.5, 0.008, 0.15] },  // overdriven lead guitar
  ost:     { prog: 48, gain: 0.45, pan: 0.3, release: 0.05 },
  gtr:     { prog: 29, gain: 0.3, pan: -0.3, release: 0.04 },   // overdriven guitar, strummed full chords
  bass:    { prog: 38, gain: 0.3, release: 0.04 },
  timp:    { prog: 47, gain: 0.65, pan: -0.15 },
  hit:     { prog: 55, gain: 0.35 },
  kick:    { bank: 128, prog: 16, key: 36, gain: 0.27 },
  snare:   { bank: 128, prog: 16, key: 38, gain: 0.23, pan: 0.05 },
  hat:     { bank: 128, prog: 16, key: 42, gain: 1.2, pan: 0.3 },
  ride:    { bank: 128, prog: 16, key: 51, gain: 1.1, pan: 0.3 },
  crash:   { bank: 128, prog: 16, key: 49, gain: 0.35, pan: -0.3 },
  tom:     { bank: 128, prog: 16, gain: 0.45, pan: -0.15 },
};

// fast verse: four even notes, then a held note; each phrase lands by step on a plain chord tone
const A = { ch: ['Em', 'C', 'D', 'B', 'Em', 'C', 'Am', 'B'], mel: [
  'E6:4 F#6:4 G6:4 B6:4', 'A6:8 G6:8', 'A6:4 G6:4 F#6:4 E6:4', 'D#6:16',
  'E6:4 F#6:4 G6:4 B6:4', 'C7:16', 'C7:4 B6:4 A6:4 C7:4', 'B6:16'] };
// the slow stomp: broad brass, two notes then a held one
const H = { ch: ['Em', 'B'], mel: ['G5:8 A5:8', 'B5:16'] };
// the guitar solo over the verse chords: it bursts in with 16th-note arpeggio runs, lands on a bent D#, then a
// bent call and answer, and a last run climbing to a held high B (written an octave up)
const SOLO = { ch: A.ch, mel: [
  'B5:1 E6:1 G6:1 B6:1 A6:1 G6:1 E6:1 G6:1 B5:1 E6:1 G6:1 B6:1 A6:1 G6:1 E6:1 G6:1',
  'C6:1 E6:1 G6:1 C7:1 B6:1 G6:1 E6:1 G6:1 C6:1 E6:1 G6:1 C7:1 D7:1 C7:1 B6:1 G6:1',
  'A5:1 D6:1 F#6:1 A6:1 G6:1 F#6:1 D6:1 F#6:1 A5:1 D6:1 F#6:1 A6:1 B6:1 A6:1 F#6:1 E6:1', 'D#6:16',
  'E5:2 G5:2 A5:2 B5:10', 'D6:2 C6:2 B5:2 G5:2 E6:8',
  'A5:1 C6:1 E6:1 A6:1 G6:1 E6:1 C6:1 E6:1 A6:1 B6:1 C7:1 D7:1 E7:1 D7:1 C7:1 A6:1', 'B6:16'] };
const B = { ch: ['C', 'D', 'Em', 'Em', 'C', 'D', 'B', 'B'], mel: [
  'G6:4 A6:4 B6:4 G6:4', 'A6:16', 'B6:4 A6:4 G6:4 A6:4', 'B6:16',
  'C7:4 B6:4 A6:4 G6:4', 'F#6:16', 'G6:4 A6:4 B6:4 C7:4', 'B6:16'] };

// tempo per bar: [BPM at the start, BPM at the end] (a linear ramp inside the bar)
// the chorus (both times): one figure per bar (a step down, back up, a leap up), a staircase down onto a held
// low E, the figure again a step higher, then two long notes climbing out (shaped by the user in the editor)
const B1 = { ch: B.ch, mel: [
  'E6:4 D6:4 E6:4 G6:4', 'F#6:4 E6:4 F#6:4 A6:4', 'G6:4 F#6:4 E6:4 D6:4', 'E6:16',
  'G6:4 F#6:4 G6:4 C7:4', 'A6:4 G6:4 A6:4 D7:4', 'D#7:12 r:4', 'F#7:12 r:4'] };

const SECTIONS = [
  { ch: ['Em', 'Em', 'B'], heavy: true, intro: true, tempo: [[110, 110], [110, 110], [110, 190]] },
  { ...A, lead: 'violins', fast: true, tempo: Array(8).fill([190, 190]) },
  { ...H, lead: 'brass', heavy: true, tempo: [[120, 120], [120, 200]] },
  { ...B1, lead: 'violins', under: 'brass', fast: true, big: true, tempo: Array(8).fill([200, 200]) },
  { ...SOLO, lead: 'solo', fast: true, tempo: Array(8).fill([200, 200]) },
  { ...B1, lead: 'violins', under: 'brass', fast: true, big: true, tempo: [...Array(7).fill([200, 200]), [200, 110]] },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
// a strummed full chord (root, 5th, octave, 3rd, 5th), string by string; up-strokes catch only the top three strings
const strum = (at, len, low, c, vel, up = false) => {
  const all = [low + 12, low + 12 + c.f, low + 24, low + 24 + c.t, low + 24 + c.f], hit = up ? all.slice(2).reverse() : all;
  hit.forEach((m, k) => ev('gtr', at + k * 0.18, len - k * 0.18, m, vel * (up ? 0.75 : 1) * (1 - k * 0.04)));
};
const tempo = [];
let bar = 0, pv = null;
for (const sec of SECTIONS) {
  tempo.push(...sec.tempo);
  sec.ch.forEach((name, bi) => {
    const b = (bar + bi) * 16, last = bi === sec.ch.length - 1, c = chord(name);
    const [t0, t1] = sec.tempo[bi], ramp = t0 !== t1;
    const low = 28 + ((c.r - 28) % 12 + 12) % 12;  // E1-D#2
    const mid = 52 + ((c.r - 52) % 12 + 12) % 12;  // E3-D#4
    pv = voice(c.r, c.tones, pv, 55, 72);
    if (sec.heavy && !ramp) {
      // half time: stabs on 1 and the "and" of 2, a kick under, snare on 3, timpani and crash
      [[0, 5], [6, 2], [10, 6]].forEach(([s, len]) => {
        pv.forEach(m => { ev('brass', b + s, len, m - 12, 0.8); ev('ost', b + s, len, m, 0.75); });
        strum(b + s, len, low, c, 0.85);
        ev('bass', b + s, len, low + 12, 0.9);
        ev('kick', b + s, 1, 0, 0.95);
      });
      ev('snare', b + 8, 1, 0, 0.95);
      ev('timp', b, 4, low + 12, 0.9); ev('timp', b + 10, 4, low + 12, 0.7);
      if (bi % 2 === 0) ev('crash', b, 12, 0, 0.8);
      for (let s = 0; s < 16; s += 4) ev('ride', b + hum(s), 1, 0, v(0.6));
      if (!sec.intro) [12, 12 + c.t, 12 + c.f].forEach(iv => ev('choir', b, 15.8, mid + iv - 12, 0.7));
    }
    if (ramp) {
      // the wind-up (or brake): a snare roll that follows the tempo, the strings racing, toms at the end
      for (let s = 0; s < 16; s++) ev('snare', b + s, 1, 0, t1 > t0 ? 0.3 + s * 0.04 : 0.9 - s * 0.03);
      if (t1 > t0) [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24, 26].forEach((iv, s) => ev('ost', b + s, 0.9, 52 + iv, 0.5 + s * 0.03));
      else { pv.forEach(m => ev('brass', b, 15.5, m - 12, 0.8)); ev('timp', b, 8, low + 12, 0.9); ev('crash', b, 12, 0, 0.8); }
      [[12, 50], [13, 48], [14, 45], [15, 43]].forEach(([s, k]) => ev('tom', b + s, 1, k, 0.8));
      strum(b, 15.5, low, c, 0.75);
      ev('bass', b, 15.5, low + 12, 0.8);
    }
    if (sec.fast && !ramp) {
      [0, 6, 8, 10].forEach(s => ev('kick', b + hum(s), 1, 0, v(s % 8 ? 0.75 : 0.95)));
      [4, 12].forEach(s => ev('snare', b + hum(s), 1, 0, v(0.95)));
      for (let s = 0; s < 16; s += 2) ev(sec.big ? 'ride' : 'hat', b + hum(s), 1, 0, v(s % 4 ? 0.55 : 0.8));
      if (sec.big && bi % 4 === 0) ev('crash', b, 8, 0, 0.85);
      // guitar chugs in 8ths with accents, bass doubling, strings racing in 16ths
      for (let s = 0; s < 16; s += 2) strum(b + hum(s), 1.8, low, c, v([0, 6, 10].includes(s) ? 0.9 : 0.6), s % 4 === 2);
      for (let s = 0; s < 16; s += 2) ev('bass', b + hum(s), 1.6, low + (s === 6 || s === 14 ? 12 : 0), v(s % 4 ? 0.7 : 0.9));
      for (let s = 0; s < 16; s++) ev('ost', b + s, 0.8, mid + [0, 12, 7, 12][s % 4], v(s % 4 ? 0.55 : 0.8));
      ev('timp', b, 3, low + 12, 0.8);
      if (sec.big && bi % 2 === 0) [12, 12 + c.t, 12 + c.f].forEach(iv => ev('hit', b, 3, mid + iv - 12, 0.8));
      if (sec.big) [12, 12 + c.t, 12 + c.f].forEach(iv => ev('choir', b, 15.8, mid + iv - 12, 0.55));
    }
    if (sec.mel) {
      melody(events, sec.lead, b, sec.mel[bi], 0.9, { expr: true, shift: -12 });
      if (sec.under) melody(events, sec.under, b, sec.mel[bi], 0.7, { expr: true, shift: -24 });
      if (sec.heavy) melody(events, 'violins', b, sec.mel[bi], 0.6, { expr: true });
    }
  });
  bar += sec.ch.length;
}

// the tempo map: musical steps -> seconds (integrated finely, so ramps are smooth)
const RES = 16, total = bar * 16, secAt = [0];
for (let i = 0; i < total * RES; i++) {
  const p = i / RES, [s, e] = tempo[Math.floor(p / 16)], bpm = s + (e - s) * (p % 16) / 16;
  secAt.push(secAt[i] + 60 / bpm / 4 / RES);
}
const T = secAt[total * RES];
const toSec = p => {
  const q = ((p % total) + total) % total, i = Math.floor(q * RES), f = q * RES - i;
  return Math.floor(p / total) * T + secAt[i] + (secAt[i + 1] - secAt[i]) * f;
};
for (const e of events) { const a = toSec(e.at); e.len = toSec(e.at + e.len) - a; e.at = a; }

render({ out: process.argv[2] || 'whiplash.wav', stepSec: 1, steps: T, instruments, events,
  echo: { delay: 0.28, feedback: 0.15, wet: 0.08 } });
