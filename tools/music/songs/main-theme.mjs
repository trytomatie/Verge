// "Main Theme": the campaign's theme. A solo piano ballad (flowing left-hand arpeggios, a wistful melody)
// in a high register with a celesta sparkle; strings, cello, harp and a flute join, swelling in the middle
// and falling back to the piano alone.
// E minor, 72 BPM. Style inspired by JRPG piano themes; original melody.
import { render, chord, melody } from '../engine.mjs';

const BPM = 72;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar

const instruments = {
  piano:   { prog: 0, gain: 3.6, pan: 0.05 },            // melody
  pianoL:  { prog: 0, gain: 0.85, pan: -0.15 },           // left-hand arpeggios
  violins: { prog: 48, gain: 0.75, pan: 0.2, vib: [5.5, 0.004, 0.3] },
  strings: { prog: 49, gain: 0.3, pan: -0.1 },
  cello:   { prog: 42, gain: 0.25, pan: 0.15 },
  celesta: { prog: 8, gain: 1.8, pan: -0.3 },          // sparkle an octave over the melody
  harp:    { prog: 46, gain: 0.7, pan: 0.35 },
  flute:   { prog: 73, gain: 0.55, pan: -0.25, vib: [5, 0.004, 0.3] },
  timp:    { prog: 47, gain: 0.35 },
  cymbal:  { bank: 128, prog: 48, key: 49, gain: 0.18, pan: 0.3 },
};

// "D/F#" = D chord over an F# bass
// phrases end high (on a rising note), not dropping low
const A = { ch: ['Em', 'C', 'G', 'D/F#', 'Em', 'Am', 'C', 'B'], mel: [
  'B4:3 E5:1 F#5:2 G5:2', 'E5:3 D5:1 G5:4', 'D5:3 B4:1 D5:2 G5:2', 'F#5:2 E5:2 A5:4',
  'B4:3 E5:1 G5:2 B5:2', 'A5:3 G5:1 E5:2 A5:2', 'G5:3 F#5:1 E5:2 G5:2', 'F#5:4 D#5:2 B5:2'] };
const B = { ch: ['C', 'D', 'Bm', 'Em', 'Am', 'D', 'G', 'B'], mel: [
  'G5:2 E5:2 C6:3 B5:1', 'A5:4 F#5:2 A5:2', 'F#5:2 B5:2 D6:3 C#6:1', 'B5:6 G5:1 A5:1',
  'C6:3 B5:1 A5:2 C6:2', 'F#5:2 A5:2 D6:2 C6:2', 'B5:3 A5:1 G5:2 B5:2', 'D#5:2 F#5:2 B5:4'] };
const FLUTE_B = ['E6:8', 'F#6:8', 'D6:8', 'E6:4 G6:4', 'E6:8', 'F#6:4 A6:4', 'G6:4 D6:4', 'F#6:8'];

const SECTIONS = [
  { ch: ['Em', 'C'], parts: [] },
  { ...A, lead: 'piano', parts: [] },
  { ...A, lead: 'piano', also: 'celesta', parts: ['strings', 'cello'] },
  { ...B, lead: 'violins', parts: ['strings', 'cello', 'harp', 'flute', 'timp'] },
  { ...A, lead: 'piano', soft: true, parts: ['strings'] },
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
    // left hand: the bass held, then flowing 16ths up past two octaves and back, ending high
    ev('pianoL', b, 15, bass, arp - 0.1);
    [f, 12, 12 + t, 19, 24, 19, 12 + t, 19, 24, 24 + t, 24 + f, 24 + t, 24, 19, 24]
      .forEach((iv, k) => ev('pianoL', b + 1 + k, 3, r + iv, (k % 4 === 3 ? arp : arp - 0.08)));
    if (has('strings')) [12, 12 + t, 12 + f].forEach(iv => ev('strings', b, 15.8, r + 12 + iv, 0.6));
    if (has('cello')) { ev('cello', b, 7.8, bass, 0.75); ev('cello', b + 8, 7.8, bass + (over ? 0 : f), 0.65); }
    if (has('harp')) [0, f, 12, 12 + t, 12 + f, 24].forEach((iv, k) => ev('harp', b + k, 6, r + 12 + iv, 0.6));
    if (has('flute')) melody(events, 'flute', b, FLUTE_B[bi], 0.6, { scale: 2, gap: 0.2 });
    if (has('timp') && bi % 4 === 0) ev('timp', b, 8, 40 + ((r - 40) % 12 + 12) % 12, 0.7);
    if (has('timp') && bi === 0) ev('cymbal', b, 16, 0, 0.8);
    if (sec.lead) melody(events, sec.lead, b, sec.mel[bi], sec.soft ? 0.7 : 0.85, { scale: 2, gap: 0.15, shift: 12 });
    if (sec.also) melody(events, sec.also, b, sec.mel[bi], 0.5, { scale: 2, gap: 0.15, shift: 24 });
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'main-theme.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.4, wet: 0.28 } });
