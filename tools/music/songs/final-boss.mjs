// "Final Boss": the last fight. Built on the Main Theme's melody as the leitmotif: a celesta plays its first
// notes over a demon choir, then brass state it broad over galloping strings, rock drums and distortion guitar;
// a violin takes it high and fast, the full choir and brass shout it, and a bridge brings back the theme's
// flowing piano before it all starts again. E minor, 150 BPM. Original (the theme is ours).
// "crazy" version (node final-boss.mjs out.wav crazy): faster, steel drums play the theme, gunshot snare, a helicopter,
// birds, a telephone, screams and car crashes.
import { render, chord, melody } from '../engine.mjs';

const CRAZY = process.argv[3] === 'crazy';
const BPM = CRAZY ? 172 : 150;  // the crazy one runs faster
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar

const instruments = {
  ostinato: { prog: 48, gain: 1.1, pan: -0.25, release: 0.06 },   // galloping strings
  lowstr:   { prog: 43, gain: 0.45, pan: 0.1, release: 0.12 },    // contrabass
  horns:    { prog: 60, gain: 1.1, pan: 0.2 },
  trumpet:  { prog: 56, gain: 0.8, pan: -0.15, vib: [5.5, 0.003, 0.3] },
  bones:    { prog: 57, gain: 0.45, pan: 0.1, release: 0.12 },
  violin:   { prog: 40, gain: 0.7, pan: 0.15, vib: [6, 0.005, 0.15] },  // solo violin lead
  violins:  { prog: 48, gain: 0.5, pan: 0.25 },
  choir:    { bank: 1, prog: 52, gain: 0.55, pan: 0.0 },
  demon:    { bank: 1, prog: 52, gain: 0.35, warp: -24 },
  organ:    { prog: 19, gain: 0.3, pan: -0.05 },
  guitar:   { prog: 30, gain: 0.6, pan: -0.35, release: 0.05 },  // distortion guitar power chords
  bass:     { prog: 33, gain: 0.4, release: 0.06 },
  piano:    { prog: 0, gain: 0.9, pan: 0.1 },
  celesta:  { prog: 8, gain: 1.6, pan: 0.25 },
  timp:     { prog: 47, gain: 0.55, pan: -0.1 },
  kick:     { bank: 128, prog: 16, key: 36, gain: 0.45 },
  snare:    { bank: 128, prog: 16, key: 38, gain: 0.4, pan: 0.1 },
  hat:      { bank: 128, prog: 16, key: 42, gain: 0.9, pan: 0.35 },
  tom:      { bank: 128, prog: 16, gain: 0.5, pan: -0.2 },
  crash:    { bank: 128, prog: 16, key: 49, gain: 0.4, pan: 0.3 },
};

if (CRAZY) Object.assign(instruments, {
  ostinato: { prog: 105, gain: 0.36, pan: -0.25, release: 0.06 },     // banjo
  lowstr:   { prog: 58, gain: 0.47, pan: 0.1, release: 0.1 },         // tuba
  horns:    { prog: 114, gain: 0.75, pan: 0.2 },                      // steel drums play the theme
  trumpet:  { prog: 22, gain: 0.8, pan: -0.15 },                      // harmonica
  bones:    { prog: 55, gain: 0.2, pan: 0.0 },                        // orchestra hit
  violin:   { prog: 80, gain: 0.95, pan: 0.15, warp: 12 },            // 8-bit square lead, squeaky high
  violins:  { prog: 123, gain: 0.8, pan: 0.25 },                      // birds sing along
  choir:    { bank: 1, prog: 52, gain: 0.55, warp: 19 },              // chipmunk choir
  demon:    { prog: 125, gain: 0.95, warp: -12 },                      // helicopter
  organ:    { prog: 21, gain: 0.42, pan: -0.05 },                     // accordion
  guitar:   { prog: 104, gain: 0.27, pan: -0.35, release: 0.05 },     // sitar chops
  piano:    { prog: 3, gain: 1.5, pan: 0.1, warp: 12 },               // honky-tonk piano, an octave up
  celesta:  { prog: 124, gain: 2.0, pan: 0.25 },                      // a telephone rings the theme
  timp:     { prog: 116, gain: 0.33, pan: -0.1 },                     // taiko
  snare:    { prog: 127, key: 60, gain: 0.8, pan: 0.1 },             // gunshot backbeat
  hat:      { bank: 8, prog: 115, key: 72, gain: 1.7, pan: 0.35 },    // castanets
  tom:      { bank: 8, prog: 118, gain: 0.5, pan: -0.2 },             // 808 toms
  crash:    { bank: 3, prog: 127, key: 60, gain: 0.35 },              // explosion
  mgun:     { bank: 1, prog: 127, key: 60, gain: 0.75, pan: -0.2 },    // machine gun fills
  scream:   { bank: 2, prog: 126, key: 60, gain: 0.6 },
  laugh:    { bank: 1, prog: 126, key: 60, gain: 0.6, pan: 0.3 },
  carcrash: { bank: 4, prog: 125, key: 60, gain: 0.4 },
  laser:    { bank: 2, prog: 127, gain: 0.4, pan: 0.4 },
});

// the Main Theme's phrases (written as there, one unit = an 8th of a theme bar); phrases end high. Where the
// theme's piano rests after bars 2 and 4, the brass and choir hold instead
// one chord per bar here (the theme's half-bar sus/passing chords merged), fine under rock power chords
const THEME_A = { ch: ['Em', 'Em/D', 'C', 'B7', 'Em', 'Am', 'C', 'B7'], mel: [
  'B4:3 E5:1 F#5:2 G5:2', 'E5:8', 'E5:3 A5:1 B5:2 C6:2', 'B5:8',
  'B4:3 E5:1 F#5:2 G5:2', 'C6:1.5 B5:1.5 A5:3 G5:2', 'E5:2 B5:2 A5:2 D6:2', 'B5:6 A5:1 B5:1'] };
const THEME_B = { ch: ['C', 'D', 'Bm', 'Em', 'C', 'D', 'G', 'B7'], mel: [
  'E5:2 G5:2 B5:4', 'A5:8', 'F#5:3 A5:1 B5:4', 'G5:8',
  'C6:3 B5:1 G5:2 B5:2', 'F#5:2 A5:2 D6:2 A5:2', 'B5:6 G5:2', 'A5:2 B5:2 D#6:4'] };

// each section: bars (chord names), the melody (theme bars), how many boss bars one theme bar takes
const twice = a => a.flatMap(x => [x, x]);
const SECTIONS = [
  { ch: ['Em', 'Em', 'C', 'B'], kind: 'intro' },
  { ch: twice(THEME_A.ch), mel: THEME_A.mel, span: 2, lead: ['horns', 'trumpet'], parts: ['ostinato', 'lowstr', 'drums', 'guitar', 'bass', 'timp', 'demon'] },
  { ch: THEME_B.ch, mel: THEME_B.mel, span: 1, lead: ['violin', 'violins'], shift: 12, parts: ['ostinato', 'lowstr', 'drums', 'fast', 'bass', 'choirpad', 'organ'] },
  { ch: THEME_A.ch, mel: THEME_A.mel, span: 1, lead: ['choir', 'trumpet', 'horns'], parts: ['ostinato', 'lowstr', 'drums', 'guitar', 'bass', 'timp', 'bones', 'organ'] },
  { ch: ['C', 'Am', 'B', 'B'], kind: 'bridge' },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
const drum = n => 40 + ((n - 40) % 12 + 12) % 12;  // timpani pitch in E2..D#3
let bar = 0;
for (const sec of SECTIONS) {
  const has = p => sec.parts?.includes(p);
  sec.ch.forEach((name, bi) => {
    const b = (bar + bi) * 16, [c, over] = name.split('/'), { r, t, f } = chord(c);
    const bass = over ? chord(over).r - 12 : r - 12;
    const first = bi === 0, last = bi === sec.ch.length - 1;

    if (sec.kind === 'intro') {
      // demon choir and organ hold the chord; the celesta whispers the theme's first notes; timpani heartbeat
      [0, 12 + t, 12 + f].forEach(iv => ev('demon', b, 15.8, r + iv, 0.8));
      [0, t, f].forEach(iv => ev('organ', b, 15.8, r + 12 + iv, 0.6));
      ev('timp', b, 2, drum(r), 0.8); ev('timp', b + 3, 2, drum(r), 0.55);
      if (bi === 0) melody(events, 'celesta', b, 'B5:3 E6:1 F#6:2 G6:2', 0.7, { scale: 2 });
      if (bi === 1) melody(events, 'celesta', b, 'E6:3 G6:1 B6:4', 0.7, { scale: 2 });
      if (bi >= 2) for (let k = 0; k < 16; k += 2) ev('ostinato', b + k, 1.6, r + (k % 4 ? 12 : 0), 0.4 + bi * 0.12);
      if (last) for (let k = 8; k < 16; k++) ev('snare', b + k, 1, 0, 0.4 + (k - 8) * 0.07);
      return;
    }
    if (sec.kind === 'bridge') {
      // the theme's flowing piano, fast, over the choir; toms build back into the intro
      ev('lowstr', b, 15.8, bass, 0.7);
      [0, t, f].forEach(iv => ev('choir', b, 15.8, r + 12 + iv, 0.6));
      [0, f, 12, 12 + t, 19, 24, 19, 12 + t, 19, 24, 24 + t, 24 + f, 24 + t, 24, 19, 24]
        .forEach((iv, k) => ev('piano', b + k, 2, r + iv, k % 4 === 0 ? 0.8 : 0.6));
      ev('timp', b, 4, drum(r), 0.7);
      if (bi >= 2) [0, 4, 8, 12].forEach(s => ev('tom', b + s, 2, bi === 3 && s >= 8 ? 50 : 45, 0.7));
      if (last) [12, 13, 14, 15].forEach(s => ev('tom', b + s, 1, 47, 0.8));
      if (CRAZY && last) ev('scream', b + 8, 8, 0, 0.9);
      return;
    }

    if (has('ostinato')) for (let k = 0; k < 16; k++) {
      const gallop = [1, 0, 1, 1][k % 4];  // da-da-dum
      if (gallop) ev('ostinato', b + k, 0.9, r + (k % 8 === 7 ? f : 0), k % 4 === 0 ? 0.85 : 0.6);
    }
    if (has('lowstr')) { ev('lowstr', b, 7.8, bass, 0.8); ev('lowstr', b + 8, 7.8, bass, 0.7); }
    if (has('bass')) for (let k = 0; k < 16; k += 2) ev('bass', b + k, 1.6, bass + (k === 14 ? 12 : 0), k % 4 ? 0.65 : 0.85);
    if (has('guitar')) for (let k = 0; k < 16; k += 2) [0, 7, 12].forEach(iv => ev('guitar', b + k, 1.4, r - 12 + iv, k % 4 ? 0.6 : 0.8));
    if (has('fast')) for (let k = 0; k < 16; k += 2) [0, 7, 12].forEach(iv => ev('guitar', b + k, 0.8, r - 12 + iv, 0.55));
    if (has('choirpad')) [0, t, f].forEach(iv => ev('choir', b, 15.8, r + 12 + iv, 0.55));
    if (has('organ')) [0, t, f, 12].forEach(iv => ev('organ', b, 15.8, r + iv, 0.6));
    if (has('demon') && bi % 2 === 0) [0, t, f].forEach(iv => ev('demon', b, 31.6, r + 12 + iv, 0.7));
    if (has('bones') && bi % 2 === 0) [0, t, f].forEach(iv => ev('bones', b, 3.5, r + iv, 0.8));
    if (has('timp')) { ev('timp', b, 2, drum(r), 0.85); ev('timp', b + 8, 2, drum(r), 0.6); }
    if (has('drums')) {
      for (const k of [0, 6, 8, 10]) ev('kick', b + k, 1, 0, k ? 0.75 : 0.95);
      for (const k of [4, 12]) ev('snare', b + k, 1, 0, 0.9);
      for (let k = 0; k < 16; k += 2) ev('hat', b + k, 1, 0, k % 4 ? 0.5 : 0.75);
      if (first) ev('crash', b, 8, 0, 0.9);
      if (CRAZY && first) ev(bar === 20 ? 'carcrash' : 'laugh', b, 16, 0, 0.9);
      if (CRAZY && bi % 4 === 3) for (const k of [3, 7, 11]) ev('laser', b + k, 1, 84 - k * 2, 0.8);
      if (last) for (const k of [12, 13, 14, 15]) ev(CRAZY ? 'mgun' : 'snare', b + k, 1, 0, 0.6 + (k - 12) * 0.1);
    }
    // the leitmotif: one theme bar every `span` boss bars
    if (sec.mel && bi % sec.span === 0) {
      const line = sec.mel[bi / sec.span], scale = 2 * sec.span;
      sec.lead.forEach((inst, li) => melody(events, inst, b, line, li ? 0.7 : 0.9,
        { scale, gap: 0.2, shift: (sec.shift ?? 0) + (inst === 'horns' ? -12 : 0) }));
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'final-boss.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.3, wet: 0.2 } });
