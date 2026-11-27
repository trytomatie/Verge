// "Main Theme": the campaign's theme. A solo piano ballad (flowing left-hand arpeggios, a wistful melody)
// in a high register with a celesta sparkle. Then an East Asian colour: koto pentatonic runs answer the
// phrases, a breathy shakuhachi floats over the middle, an erhu-like solo violin sings the melody there over
// taiko and a gong; strings and cello swell, then it falls back to the piano alone.
// E minor, 64 BPM. Style inspired by JRPG piano themes and Asian-flavoured animated-series scores;
// original melody.
import { render, chord, melody } from '../engine.mjs';

const BPM = 64;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar

const instruments = {
  piano:   { prog: 0, gain: 3.6, pan: 0.05 },            // melody
  pianoL:  { prog: 0, gain: 0.85, pan: -0.15 },           // left-hand arpeggios
  erhu:    { prog: 40, gain: 0.45, pan: 0.15, vib: [6.5, 0.009, 0.12] },  // solo violin, wide fast vibrato
  violins: { prog: 48, gain: 0.35, pan: 0.25 },
  strings: { prog: 49, gain: 0.3, pan: -0.1 },
  cello:   { prog: 42, gain: 0.25, pan: 0.15 },
  celesta: { prog: 8, gain: 1.8, pan: -0.3 },           // sparkle an octave over the melody
  koto:    { prog: 107, gain: 0.6, pan: 0.35 },
  shaku:   { prog: 77, gain: 1.0, pan: -0.25, vib: [4.5, 0.006, 0.35] },  // shakuhachi
  taiko:   { prog: 116, gain: 0.5, pan: -0.05 },
  gong:    { bank: 128, prog: 0, key: 52, gain: 0.6, pan: 0.2 },        // Chinese cymbal
};

// E minor pentatonic (E G A B D): the koto runs stay on it
const PENT = [4, 7, 9, 11, 2];
const pentBelow = (top, n) => {
  const out = [];
  for (let m = top; out.length < n; m--) if (PENT.includes(m % 12)) out.unshift(m);
  return out;
};

// "D/F#" = D chord over an F# bass
// phrases end high (on a rising note), not dropping low
const A = { ch: ['Em', 'C', 'G', 'D/F#', 'Em', 'Am', 'C', 'B'], mel: [
  'B4:3 E5:1 F#5:2 G5:2', 'E5:3 D5:1 G5:4', 'D5:3 B4:1 D5:2 G5:2', 'F#5:2 E5:2 A5:4',
  'B4:3 E5:1 G5:2 B5:2', 'A5:3 G5:1 E5:2 A5:2', 'G5:3 F#5:1 E5:2 G5:2', 'F#5:4 D#5:2 B5:2'] };
const B = { ch: ['C', 'D', 'Bm', 'Em', 'Am', 'D', 'G', 'B'], mel: [
  'G5:2 E5:2 C6:3 B5:1', 'A5:4 F#5:2 A5:2', 'F#5:2 B5:2 D6:3 C#6:1', 'B5:6 G5:1 A5:1',
  'C6:3 B5:1 A5:2 C6:2', 'F#5:2 A5:2 D6:2 C6:2', 'B5:3 A5:1 G5:2 B5:2', 'D#5:2 F#5:2 B5:4'] };
// shakuhachi over the middle: long pentatonic notes, rising
const SHAKU_B = ['E6:6 G6:2', 'A6:8', 'D6:6 E6:2', 'G6:4 B6:4', 'E6:6 G6:2', 'A6:4 D6:2 E6:2', 'G6:4 A6:4', 'B6:8'];

const SECTIONS = [
  { ch: ['Em', 'C'], parts: ['koto'] },
  { ...A, lead: 'piano', parts: [] },
  { ...A, lead: 'piano', also: 'celesta', parts: ['strings', 'cello', 'koto'] },
  { ...B, lead: 'erhu', parts: ['violins', 'strings', 'cello', 'koto', 'shaku', 'taiko'] },
  { ...A, lead: 'piano', soft: true, parts: ['strings', 'koto'] },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0;
for (const sec of SECTIONS) {
  sec.ch.forEach((name, bi) => {
    const b = (bar + bi) * 16, has = p => sec.parts.includes(p);
    const [c, over] = name.split('/'), { r, t, f } = chord(c);
    const bass = over ? chord(over).r - 12 : r - 12;
    const arp = sec.soft ? 0.42 : 0.55;
    // left hand: bass, then fifth up to two octaves and back to the tenth in 8ths, the bass held
    ev('pianoL', b, 15, bass, arp - 0.1);
    [f, 12, 12 + t, 19, 24, 19, 12 + t].forEach((iv, k) => ev('pianoL', b + 2 + k * 2, 4, r + iv, arp));
    if (has('strings')) [12, 12 + t, 12 + f].forEach(iv => ev('strings', b, 15.8, r + 12 + iv, 0.6));
    if (has('cello')) { ev('cello', b, 7.8, bass, 0.75); ev('cello', b + 8, 7.8, bass + (over ? 0 : f), 0.65); }
    // koto: a quick rising pentatonic run answering every second bar, up to the chord's root
    if (has('koto') && bi % 2 === 1) pentBelow(r + 24, 5).forEach((m, k) => ev('koto', b + 11 + k, 5 - k, m, 0.55 + k * 0.07));
    // in the middle the koto also plucks the chord on the beat
    if (has('koto') && sec.lead === 'erhu') [0, 4, 8].forEach(s => ev('koto', b + s, 3, r + 12 + (s === 4 ? f : s === 8 ? 12 : 0), 0.5));
    if (has('violins')) melody(events, 'violins', b, sec.mel[bi], 0.6, { scale: 2, gap: 0.1 });
    if (has('shaku')) melody(events, 'shaku', b, SHAKU_B[bi], 0.6, { scale: 2, gap: 0.3, shift: -12 });
    if (has('taiko')) { ev('taiko', b, 2, 60, 0.85); ev('taiko', b + 6, 2, 60, 0.55); ev('taiko', b + 10, 2, 60, 0.7); }
    if (has('taiko') && bi % 4 === 0) ev('gong', b, 16, 0, 0.8);
    if (sec.lead) melody(events, sec.lead, b, sec.mel[bi], sec.soft ? 0.7 : 0.85, { scale: 2, gap: sec.lead === 'erhu' ? 0.05 : 0.15, shift: 12 });
    if (sec.also) melody(events, sec.also, b, sec.mel[bi], 0.5, { scale: 2, gap: 0.15, shift: 24 });
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'main-theme.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.4, wet: 0.28 } });
