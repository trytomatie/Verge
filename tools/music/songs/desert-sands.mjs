// "Saffron Road": a sun-baked desert and its trade roads: a caravan in the heat, a bazaar town, dunes at noon.
// E phrygian dominant (E F G# A B C D: the half step and the wide step give the desert colour), 100 BPM.
// A sitar plucks a 3-3-2 pattern over the chord, a nylon guitar rolls 8ths under it like an oud, an upright bass
// and hand drums (low conga "dum", muted conga "tek", ghost bongos) keep a walking pace; a tambourine and low
// strings join in B. An oboe sings A (E - F - E - F - Dm - Am - E), a shanai takes B (Am - Dm - F - E) a little
// louder; the last A brings the oboe back with the sitar doubling it.
// One steady rhythm (long, short, two even notes, then a whole held note), each phrase landing by step on a plain
// chord tone; A walks down a staircase onto G# over E, which leads back to the start.
// Inspired by the mood of a JRPG desert region theme; original melody.
import { render, chord, melody, voice } from '../engine.mjs';

const BPM = 100;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar
let seed = 23;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
const hum = s => s + rnd() * 0.1;
const v = x => Math.max(0.05, Math.min(1, x + rnd() * 0.1));

const instruments = {
  oboe:    { prog: 68, gain: 0.55, pan: 0.1, vib: [5.5, 0.004, 0.25] },
  shanai:  { prog: 111, gain: 0.95, pan: 0.1, vib: [6, 0.005, 0.2] },
  sitar:   { prog: 104, gain: 0.6, pan: -0.3 },
  sitarM:  { prog: 104, gain: 0.6, pan: 0.2 },                // the sitar doubling the tune
  oud:     { prog: 24, gain: 0.7, pan: 0.3 },                 // nylon guitar played like an oud
  bass:    { prog: 32, gain: 0.45, release: 0.08 },
  strings: { prog: 49, gain: 0.3, pan: -0.1 },
  dum:     { bank: 128, prog: 0, key: 64, gain: 0.55, pan: -0.1 },  // low conga
  tek:     { bank: 128, prog: 0, key: 62, gain: 1.1, pan: 0.15 },   // muted high conga
  bongo:   { bank: 128, prog: 0, key: 60, gain: 0.9, pan: 0.3 },
  bongoL:  { bank: 128, prog: 0, key: 61, gain: 0.9, pan: 0.2 },
  tamb:    { bank: 128, prog: 0, key: 54, gain: 6.0, pan: -0.4 },
};

const A = { ch: ['E', 'F', 'E', 'F', 'Dm', 'Am', 'E', 'E'], mel: [
  'E5:6 F5:2 G#5:4 B5:4', 'A5:16', 'G#5:6 A5:2 B5:4 D6:4', 'C6:16',
  'F5:6 A5:2 C6:4 D6:4', 'E6:16', 'D6:6 C6:2 B5:4 A5:4', 'G#5:16'] };
const B = { ch: ['Am', 'Dm', 'F', 'E', 'Am', 'Dm', 'F', 'E'], mel: [
  'A5:6 B5:2 C6:4 E6:4', 'D6:16', 'C6:6 D6:2 E6:4 F6:4', 'E6:16',
  'A5:6 B5:2 C6:4 E6:4', 'F6:16', 'E6:6 D6:2 C6:4 A5:4', 'B5:16'] };

const SECTIONS = [
  { ch: ['E', 'F'], parts: [] },
  { ...A, lead: 'oboe', parts: ['oud', 'bass'] },
  { ...B, lead: 'shanai', parts: ['oud', 'bass', 'strings', 'tamb'] },
  { ch: ['E', 'F', 'E', 'F', 'E', 'E'], parts: ['bass', 'solo'] },
  { ...A, lead: 'oboe', parts: ['oud', 'bass', 'double'] },
];

// sitar: 3-3-2 + 3-3-2 picks over the bar (chord tone index, 0 = the root low)
const SITAR = [[0, 0], [3, 2], [6, 1], [8, 3], [11, 2], [14, 1]];
const BASS = [[0, 0, 5], [6, 0, 3], [10, 7, 5]];

// the bongo solo, a bar per line in 16ths: H/h high bongo loud/soft, L/l low bongo, . rest. A call, its
// answer, each pair busier than the last, then a roll into the last A.
const SOLO = [
  'H..h.L..H.h.L...', 'H.hhL...H.hhL.l.', 'H..hH.L.h.hL.lL.', 'HhhLHhhLH.L.HhLl',
  'HhLhHhLhHhLlHhLl', 'HhHhLlLlHhHhLLLL'];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0, gv = null, sv = null;
for (const sec of SECTIONS) {
  const has = p => sec.parts.includes(p);
  sec.ch.forEach((name, bi) => {
    const b = (bar + bi) * 16, c = chord(name);
    const low = 40 + ((c.bass - 40) % 12 + 12) % 12;  // E2..D#3
    gv = voice(c.r, c.tones.slice(0, 3), gv, 55, 69);
    const pick = [low + 12, ...gv];
    SITAR.forEach(([s, k]) => ev('sitar', hum(b + s), s === 0 ? 6 : 3, pick[k], v(s === 0 ? 0.65 : s === 8 ? 0.55 : 0.45)));
    if (has('oud')) [0, 2, 4, 6, 8, 10, 12, 14].forEach((s, i) => ev('oud', hum(b + s), 2.2, pick[[0, 1, 2, 3, 2, 1, 3, 2][i]], v(i % 4 ? 0.4 : 0.55)));
    if (has('bass')) BASS.forEach(([s, iv, len]) => ev('bass', hum(b + s), len, low - 12 + iv, v(s ? 0.65 : 0.85)));
    sv = voice(c.r, c.tones.slice(0, 3), sv, 52, 67);
    if (has('strings')) sv.forEach(m => ev('strings', b, 15.8, m, 0.5));
    if (has('solo')) {
      // under the solo only the dum on 1 and 3 keeps time
      [0, 8].forEach(s => ev('dum', hum(b + s), 2, 0, v(0.7)));
      [...SOLO[bi]].forEach((x, s) => {
        if (x === '.') return;
        const loud = x === 'H' || x === 'L', grow = 0.85 + 0.15 * bi / 5;
        ev(x.toLowerCase() === 'h' ? 'bongo' : 'bongoL', hum(b + s), 1, 0, v((loud ? 0.75 : 0.42) * grow));
      });
    } else {
    // hand drums: dum on 1, the and of 2, and 3's tail; tek on the backbeats; ghost bongos between
    [0, 6, 10].forEach(s => ev('dum', hum(b + s), 2, 0, v(s ? 0.65 : 0.8)));
    [4, 12, 14].forEach(s => ev('tek', hum(b + s), 1, 0, v(s === 14 ? 0.45 : 0.65)));
    [2, 7, 9, 13, 15].forEach(s => ev('bongo', hum(b + s), 1, 0, v(0.3)));
    if (has('tamb')) [2, 6, 10, 14].forEach(s => ev('tamb', hum(b + s), 1, 0, v(0.45)));
    }
    if (sec.mel) {
      const lift = 0.88 + 0.12 * (bi % 4) / 3, line = sec.mel[bi];
      if (sec.lead === 'oboe') melody(events, 'oboe', b, line, 0.85 * lift, { expr: true });
      else melody(events, 'shanai', b, line, 0.85 * lift, { expr: true, shift: -12 });
      if (has('double')) melody(events, 'sitarM', b, line, 0.5 * lift, { shift: -12, gap: 0.3 });
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'desert-sands.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.3, wet: 0.2 } });
