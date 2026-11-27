// "Eve of Battle": the night before the big fight. Quiet, tense, with resolve: a solo horn over a low string
// drone, harp, a distant snare roll and a timpani heartbeat; a flute takes the tune with the horn underneath;
// then strings and a humming choir swell into a hopeful major part (Bb C Am Dm) that rises to its end and
// falls back to the drone. D minor, 66 BPM. Original melody.
import { render, chord, melody, voice } from '../engine.mjs';

const BPM = 66;
const STEP = 60 / BPM / 2;  // one step = an 8th note, 8 per bar

const instruments = {
  horn:    { prog: 60, gain: 2.2, pan: -0.1, vib: [5, 0.003, 0.4] },
  flute:   { prog: 73, gain: 0.35, pan: 0.2, vib: [5, 0.004, 0.3] },
  strings: { prog: 49, gain: 0.3, pan: 0.1 },
  violins: { prog: 48, gain: 0.6, pan: 0.2, vib: [5.5, 0.004, 0.3] },
  drone:   { prog: 43, gain: 0.22 },                                  // contrabass
  harp:    { prog: 46, gain: 1.0, pan: -0.3 },
  hum:     { prog: 53, gain: 0.35 },                                  // voice oohs
  snare:   { bank: 128, prog: 48, key: 38, gain: 0.35, pan: 0.3 },    // far-off orchestral snare
  timp:    { prog: 47, gain: 0.6, pan: -0.1 },
};

// a simple hook (A D E, then a long note), repeated; the B part climbs to its end
const A = { ch: ['Dm', 'Bb', 'F', 'C', 'Dm', 'Gm', 'Bb', 'A'], mel: [
  'A4:4 D5:2 E5:2', 'F5:6 D5:2', 'C5:4 F5:2 G5:2', 'E5:4 G5:4',
  'A4:4 D5:2 E5:2', 'Bb5:6 A5:1 G5:1', 'F5:4 D5:2 F5:2', 'C#5:2 E5:2 A5:4'] };
const B = { ch: ['Bb', 'C', 'Am', 'Dm', 'Gm', 'C', 'A7sus4|A7', 'A7'], mel: [
  'D5:4 F5:2 Bb5:2', 'G5:4 C6:4', 'E5:4 A5:2 C6:2', 'D6:8',
  'D6:4 Bb5:2 G5:2', 'C6:4 E6:4', 'D6:4 C#6:4', 'E6:8'] };

const SECTIONS = [
  { ch: ['Dm', 'Dm'], parts: ['drone', 'roll'] },
  { ...A, lead: 'horn', parts: ['drone', 'harp', 'strings', 'heart'] },
  { ...A, lead: 'flute', under: 'horn', parts: ['drone', 'harp', 'strings', 'heart', 'march'] },
  { ...B, lead: 'violins', under: 'horn', parts: ['harp', 'strings', 'hum', 'heart', 'march', 'big'] },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0, pad = null, hv = null;
for (const sec of SECTIONS) {
  const has = p => sec.parts.includes(p);
  sec.ch.forEach((names, bi) => {
    const b = (bar + bi) * 8, last = bi === sec.ch.length - 1;
    const halves = names.split('|'), span = 8 / halves.length;
    halves.forEach((name, hi) => {
      const h = b + hi * span, c = chord(name);
      if (has('drone') && hi === 0) ev('drone', b, 7.9, 38, 0.8);              // D, always: a pedal under the chords
      if (has('big')) ev('drone', h, span - 0.1, 36 + ((c.r - 36) % 12), 0.8);  // the swell follows the chords
      pad = voice(c.r, c.tones, pad, 57, 74);
      if (has('strings')) pad.forEach(m => ev('strings', h, span - 0.1, m, has('big') ? 0.75 : 0.55));
      hv = voice(c.r, c.tones.slice(0, 3), hv, 55, 69);
      if (has('hum')) hv.forEach(m => ev('hum', h, span - 0.1, m, 0.7));
      if (has('harp')) pad.forEach((m, k) => ev('harp', h + k, 4, m + 12, 0.55));
    });
    // a far-off snare: a soft swelling roll in the intro, a quiet march rhythm later
    if (has('roll')) for (let s = 0; s < 8; s += 0.25) ev('snare', b + s, 0.25, 0, 0.25 + (bi * 8 + s) / 16 * 0.35);
    if (has('march')) [[0, 0.6], [1.5, 0.35], [2, 0.5], [4, 0.6], [5.5, 0.35], [6, 0.5], [6.5, 0.35], [7, 0.45]].forEach(([s, v]) => ev('snare', b + s, 0.5, 0, v));
    if (has('heart')) { ev('timp', b, 2, 38, 0.7); ev('timp', b + 1, 2, 38, 0.5); }   // a heartbeat on D
    if (last && sec === SECTIONS.at(-1)) for (let s = 4; s < 8; s += 0.25) ev('snare', b + s, 0.25, 0, 0.3 + (s - 4) * 0.08);
    if (sec.mel) {
      melody(events, sec.lead, b, sec.mel[bi], has('big') ? 0.85 : 0.8, { gap: 0.1 });
      if (sec.under) melody(events, sec.under, b, sec.mel[bi], 0.55, { gap: 0.1, shift: -12 });
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'eve-of-battle.wav', stepSec: STEP, steps: bar * 8, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.4, wet: 0.28 } });
