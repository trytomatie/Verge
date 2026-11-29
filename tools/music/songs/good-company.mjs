// "Good Company": a friendly moment: old friends catching up, banter over a meal, a warm, easygoing break with good people.
// Swing big band: a walking acoustic bass, a ride cymbal with the hi-hat on 2 and 4, piano comping the
// Charleston rhythm; an alto sax sings the verse over soft tenor-sax backgrounds, the brass answers in its rests;
// in the chorus the trumpets take the tune with the trombones a tenth under, the saxes answering. No claps.
// One steady melody rhythm everywhere: a quarter, a swung pair, two quarters, then a held note and a breath;
// every phrase lands by step on a plain chord tone, the chorus ladders up to its one high E6 over C7.
// F major, 126 BPM, swung 8ths. Original melody and patterns.
// Build: intro (rhythm section) - verse - chorus - verse (trumpet joins the sax) - chorus (crash, fuller comp),
// ending on C7 so it falls back into the intro's Fmaj7.
import { render, chord, melody, voice, midiOf } from '../engine.mjs';

const BPM = 126;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar
const SW = 2.67;            // the swung off-8th inside a beat
let seed = 23;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
const hum = s => s + rnd() * 0.1;
const v = x => Math.max(0.05, Math.min(1, x + rnd() * 0.1));

const instruments = {
  sax:     { prog: 65, gain: 0.6, pan: 0.05, vib: [5, 0.004, 0.3] },  // alto sax
  trumpet: { prog: 56, gain: 1.4, pan: 0.15, vib: [5, 0.004, 0.3] },
  bone:    { prog: 57, gain: 0.7, pan: -0.2 },                       // trombones
  tenor:   { prog: 66, gain: 0.35, pan: -0.3 },                       // tenor saxes, backgrounds
  piano:   { prog: 0, gain: 0.45, pan: 0.3 },
  bass:    { prog: 32, gain: 0.32, release: 0.08 },                    // acoustic bass, walking
  ride:    { bank: 128, prog: 0, key: 51, gain: 0.8, pan: 0.35 },
  hatp:    { bank: 128, prog: 0, key: 44, gain: 0.5, pan: 0.3 },
  kick:    { bank: 128, prog: 0, key: 36, gain: 0.3 },
  snare:   { bank: 128, prog: 0, key: 38, gain: 0.2, pan: 0.05 },
  crash:   { bank: 128, prog: 0, key: 49, gain: 0.25, pan: -0.3 },
};

// one rhythm: quarter, swung pair, quarter, quarter | held note and a breath (the answer plays in the breath)
const sw = (a, b, c, d, e) => `${a}:4 ${b}:${SW} ${c}:${(4 - SW).toFixed(2)} ${d}:4 ${e}:4`;
const A = { ch: ['Fmaj7', 'Dm7', 'Gm7', 'C7', 'Am7', 'Dm7', 'Gm7', 'C7'], mel: [
  sw('A4', 'C5', 'D5', 'F5', 'G5'), 'A5:12 r:4', sw('Bb5', 'A5', 'G5', 'D5', 'F5'), 'E5:12 r:4',
  sw('C5', 'E5', 'G5', 'A5', 'G5'), 'F5:12 r:4', sw('G4', 'Bb4', 'C5', 'D5', 'F5'), 'G5:12 r:4'] };
const B = { ch: ['Bbmaj7', 'C7', 'Am7', 'Dm7', 'Gm7', 'Am7', 'Bbmaj7', 'C7'], mel: [
  sw('D5', 'F5', 'G5', 'A5', 'F5'), 'G5:12 r:4', sw('C5', 'E5', 'F5', 'G5', 'E5'), 'F5:12 r:4',
  sw('D5', 'F5', 'G5', 'Bb5', 'D6'), 'C6:4 Eb6:3 D6:7 r:2', sw('F5', 'G5', 'A5', 'Bb5', 'D6'), 'E6:12 r:4'] };
// the trombones under the user's bluesy turn (C, Eb, D) in chorus bar 6
const BONE = { 5: 'A5:4 B5:3 Bb5:7 r:2' };

const SECTIONS = [
  { ch: ['Fmaj7', 'Dm7', 'Gm7', 'C7'], parts: [] },
  { ...A, parts: ['bg'] },
  { ...B, parts: ['pad'], chorus: true, crash: true },
  { ...A, parts: ['bg', 'soli'] },
  { ...B, parts: ['pad', 'push'], chorus: true, crash: true },
];

// F major, for the trombones' diatonic third under the trumpets
const SCALE = [0, 2, 4, 5, 7, 9, 10].map(x => (x + 5) % 12);
const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const thirdUnder = line => line.split(/\s+/).map(tok => {
  const [n, l] = tok.split(':');
  if (n === 'r') return tok;
  let m = midiOf(n) - 1;
  while (!SCALE.includes(m % 12)) m--;
  m--; while (!SCALE.includes(m % 12)) m--;
  return `${NAMES[m % 12]}${Math.floor(m / 12) - 1}:${l}`;
}).join(' ');

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
const rootOf = name => { const c = chord(name); return 33 + ((c.bass - 33) % 12 + 12) % 12; };  // A1-G#2
const allChords = SECTIONS.flatMap(s => s.ch);
let bar = 0, pv = null, bg = null, hv = null;
for (const sec of SECTIONS) {
  const has = p => sec.parts.includes(p);
  sec.ch.forEach((name, bi) => {
    const b = (bar + bi) * 16, gi = bar + bi, c = chord(name), last = bi === sec.ch.length - 1;
    // walking bass: root, third, fifth, a half step into the next chord's root
    const r = rootOf(name), next = rootOf(allChords[(gi + 1) % allChords.length]);
    const nx = Math.abs(next - (r + 7)) <= 6 ? next : next + (next < r + 7 ? 12 : -12);
    const walk = [r, r + c.t, r + 7, nx > r + 7 ? nx - 1 : nx + 1];
    walk.forEach((m, k) => ev('bass', b + hum(k * 4), 3.6, m, v(k ? 0.7 : 0.85)));
    // drums: swung ride, hi-hat foot on 2 and 4, a feathered kick, a ghost snare
    [[0, 0.65], [4, 0.8], [4 + SW, 0.5], [8, 0.65], [12, 0.8], [12 + SW, 0.5]].forEach(([s, x]) => ev('ride', b + hum(s), 3, 0, v(x)));
    [4, 12].forEach(s => ev('hatp', b + hum(s), 1, 0, v(0.6)));
    [0, 4, 8, 12].forEach(s => ev('kick', b + hum(s), 1, 0, v(0.4)));
    ev('snare', b + hum(8 + SW), 1, 0, v(0.25));
    if (last && !sec.mel) [12, 12 + SW].forEach(s => ev('snare', b + hum(s), 1, 0, v(0.55)));
    if (sec.crash && bi % 4 === 0) ev('crash', b, 8, 0, 0.7);
    // piano: the Charleston (on 1, on the swung "and" of 2), plus a push into the next bar in the last chorus
    pv = voice(c.r, c.tones, pv, 57, 72);
    const comp = [[0, 1.6, 0.6], [4 + SW, 2.2, 0.5]];
    if (has('push')) comp.push([12 + SW, 1, 0.45]);
    comp.forEach(([s, len, x]) => pv.forEach((m, i) => ev('piano', b + hum(s) + i * 0.04, len, m, v(x))));
    // saxes: soft held backgrounds under the verse, a fuller pad under the chorus
    bg = voice(c.r, c.tones.slice(1), bg, 53, 67);
    if (has('bg')) bg.forEach(m => ev('tenor', b + 0.1, 15.6, m, 0.45));
    if (has('pad')) bg.forEach(m => ev('tenor', b + 0.1, 11.6, m, 0.55));
    // the answer in the melody's breath: two swung hits on the chord (brass in the verse, saxes in the chorus)
    hv = voice(c.r, c.tones, hv, 58, 74);
    if (sec.mel && bi % 2 === 1) [[12, 1.2, 0.7], [12 + SW, 1.1, 0.8]].forEach(([s, len, x]) => {
      if (sec.chorus) hv.forEach(m => ev('tenor', b + hum(s), len, m - 5 > 52 ? m - 5 : m, v(x + 0.15)));
      else { hv.slice(1).forEach(m => ev('trumpet', b + hum(s), len, m, v(x - 0.25))); ev('bone', b + hum(s), len, hv[0] - 12, v(x)); }
    });
    if (sec.mel) {
      const line = sec.mel[bi], lift = 0.88 + 0.12 * (bi % 4) / 3;
      if (sec.chorus) {
        melody(events, 'trumpet', b, line, 0.85 * lift, { expr: true });
        melody(events, 'bone', b, BONE[bi] || thirdUnder(line), 0.7 * lift, { expr: true, shift: -12 });
      } else {
        melody(events, 'sax', b, line, 0.88 * lift, { expr: true });
        if (has('soli')) melody(events, 'trumpet', b, line, 0.42 * lift, { expr: true });
      }
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'good-company.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.2, wet: 0.12 } });
