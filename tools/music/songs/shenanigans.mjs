// "Shenanigans": silly mischief outside a fight: sneaking about, a prank, a heist going wrong. A bouncy,
// cartoonish bassoon hook over oom-pah tuba and pizzicato strings; a clarinet and xylophone answer; a tiptoeing
// sneaky middle part in D minor that creeps up chromatically and bursts back into the hook with a cymbal.
// F major, 132 BPM. Original melody.
import { render, chord, melody } from '../engine.mjs';

const BPM = 132;
const STEP = 60 / BPM / 4;  // one step = a 16th note, 16 per bar

const instruments = {
  bassoon:  { prog: 70, gain: 1.0, pan: -0.1 },
  clarinet: { prog: 71, gain: 1.0, pan: 0.2 },
  xylo:     { prog: 13, gain: 1.4, pan: 0.3 },
  glock:    { prog: 9, gain: 1.0, pan: 0.35 },
  pizz:     { prog: 45, gain: 0.45, pan: -0.25 },
  tuba:     { prog: 58, gain: 0.7 },
  wood:     { prog: 115, key: 76, gain: 1.5, pan: 0.4 },
  brush:    { bank: 128, prog: 40, key: 38, gain: 1.2, pan: 0.1 },
  kick:     { bank: 128, prog: 40, key: 36, gain: 0.45 },
  crash:    { bank: 128, prog: 48, key: 49, gain: 0.35, pan: -0.3 },
};

// staccato hook (bounce bounce, rest, up), repeated and moved; the B part tiptoes
const A = { ch: ['F', 'C7', 'F', 'C7', 'F', 'Bb', 'C7', 'F'], mel: [
  'C5:1 C5:1 r:1 A4:1 C5:1 r:1 F5:2', 'E5:1 E5:1 r:1 C5:1 E5:1 r:1 G5:2', 'A5:1 G#5:1 A5:1 r:1 F5:1 r:1 C5:2', 'Bb4:1 B4:1 C5:1 r:1 G5:2 r:2',
  'C5:1 C5:1 r:1 A4:1 C5:1 r:1 F5:2', 'D5:1 D5:1 r:1 Bb4:1 D5:1 r:1 F5:2', 'E5:1 F5:1 G5:1 r:1 Bb5:1 r:1 G5:2', 'A5:1 r:1 C6:1 r:1 F6:2 r:2'] };
const B = { ch: ['Dm', 'A7', 'Dm', 'A7', 'Gm', 'Dm', 'E7', 'A7'], mel: [
  'D5:1 r:1 E5:1 r:1 F5:1 r:1 A5:2', 'C#5:1 r:1 E5:1 r:1 G5:1 r:1 A5:2', 'F5:1 r:1 E5:1 r:1 D5:1 r:1 A5:2', 'C#5:1 D5:1 E5:1 F5:1 G5:1 r:1 A5:2',
  'G5:1 r:1 Bb5:1 r:1 D6:2 r:2', 'A5:1 r:1 F5:1 r:1 D5:2 r:2', 'G#5:1 r:1 B5:1 r:1 D6:2 r:2', 'C#6:1 D6:1 D#6:1 E6:1 r:4'] };

const SECTIONS = [
  { ch: ['F', 'C7'], kind: 'intro' },
  { ...A, lead: 'bassoon', parts: ['oompah'] },
  { ...A, lead: 'clarinet', echo: 'xylo', parts: ['oompah', 'drums'] },
  { ...B, lead: 'clarinet', parts: ['tiptoe'] },
  { ...A, lead: 'bassoon', also: 'clarinet', echo: 'xylo', parts: ['oompah', 'drums'], burst: true },
];

const events = [];
const ev = (inst, at, len, midi, vel) => events.push({ inst, at, len, midi, vel });
let bar = 0;
for (const sec of SECTIONS) {
  const has = p => sec.parts?.includes(p);
  sec.ch.forEach((c, bi) => {
    const b = (bar + bi) * 16, { r, t, f } = chord(c), last = bi === sec.ch.length - 1;
    if (sec.kind === 'intro' || has('oompah')) {
      // oom-pah: tuba on 1 and 3 (root, fifth), pizzicato chord on 2 and 4
      ev('tuba', b, 3, r - 12, 0.9); ev('tuba', b + 8, 3, r + f - 24, 0.8);  // the fifth below
      [4, 12].forEach(s => [12, 12 + t, 12 + f].forEach(iv => ev('pizz', b + s, 1.5, r + iv - 12, 0.75)));
    }
    if (has('tiptoe')) {
      // pizzicato tiptoe in 8ths (bass on the beat, chord on the offbeat), woodblock ticks
      for (let s = 0; s < 16; s += 2) {
        if (s % 4 === 0) ev('pizz', b + s, 1, r - 12 + (s % 8 ? f : 0), 0.8);
        else [t, f].forEach(iv => ev('pizz', b + s, 1, r + iv, 0.55));
        ev('wood', b + s, 1, 0, s % 4 ? 0.45 : 0.7);
      }
      if (bi === 0) ev('tuba', b, 4, r - 12, 0.7);
    }
    if (has('drums')) {
      [0, 8].forEach(s => ev('kick', b + s, 1, 0, 0.85));
      [4, 12].forEach(s => ev('brush', b + s, 1, 0, 0.8));
      if (bi === 0 && sec.burst) ev('crash', b, 8, 0, 0.9);
    }
    if (sec.mel) {
      melody(events, sec.lead, b, sec.mel[bi], 0.9, { scale: 2, gap: 0.5 });  // short, staccato
      if (sec.also) melody(events, sec.also, b, sec.mel[bi], 0.7, { scale: 2, gap: 0.5, shift: 12 });
      if (sec.echo && bi % 2 === 1) [12, 12 + t, 12 + f, 24].forEach((iv, k) => ev(sec.echo, b + 12 + k, 1, r + iv, 0.7));
      if (last && !has('tiptoe')) ev('glock', b + 8, 6, r + 36, 0.8);  // ta-da sparkle
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'shenanigans.wav', stepSec: STEP, steps: bar * 16, instruments, events,
  echo: { delay: 60 / BPM * 0.75, feedback: 0.2, wet: 0.12 } });
