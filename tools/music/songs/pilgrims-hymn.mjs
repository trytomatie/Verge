// "Pilgrim's Vigil": a sacred temple or shrine: pilgrims at prayer, a solemn rite, a holy place of the old faith.
// A slow modal chant in D dorian over a church-organ drone (D and A held the whole way). Two bars of drone and
// humming voices, then the men chant the hook in unison: four even notes and one held note, moved a step at a
// time (F E F A, then E D E G), with soft "ooh" voices holding the chords. Then the women take it higher in two-part
// harmony (an alto a third under, settling on chord tones on the held notes), the men hold the chord roots, and a
// tubular bell marks each phrase. Every phrase ends on a held chord tone; both halves ladder up to a held E over
// A minor, which falls back into D minor at the loop. 60 BPM, 4/4. Mood inspired by JRPG temple hymns; original.
import { render, chord, melody, voice } from '../engine.mjs';

const BPM = 60;
const STEP = 60 / BPM / 2;  // one step = an 8th note, 8 per bar
let seed = 41;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
const hum = s => s + (rnd() + 0.5) * 0.06;  // never earlier than written: nothing starts before the loop point
const v = x => Math.max(0.05, Math.min(1, x + rnd() * 0.06));

const instruments = {
  men:    { prog: 52, gain: 1.0, pan: -0.15 },   // choir aahs: the chant, then the held roots
  women:  { prog: 52, gain: 1.2, pan: 0.15 },
  alto:   { prog: 52, gain: 0.35, pan: -0.05 },
  oohs:   { prog: 53, gain: 0.35, pan: 0.05 },   // voice oohs hold the chords
  organ:  { prog: 19, gain: 0.22, pan: 0.0 },    // church organ drone
  bell:   { prog: 14, gain: 0.9, pan: 0.3 },    // tubular bell
};

// the hook: n, a step down, n, a leap up, then a held note a step away (always a plain chord tone)
const A = { ch: ['Dm', 'G', 'C', 'F', 'Dm', 'Em', 'Dm7', 'Am'], mel: [
  'F4:2 E4:2 F4:2 A4:2', 'G4:8', 'E4:2 D4:2 E4:2 G4:2', 'F4:8',
  'A4:2 G4:2 A4:2 C5:2', 'B4:8', 'A4:2 B4:2 C5:2 D5:2', 'E5:8'] };
const B = { ch: ['C', 'G', 'Dm', 'Am', 'C', 'F', 'Dm7', 'Am'], mel: [
  'C5:2 B4:2 C5:2 E5:2', 'D5:8', 'D5:2 C5:2 D5:2 F5:2', 'E5:8',
  'E5:2 D5:2 E5:2 G5:2', 'F5:8', 'A4:2 B4:2 C5:2 D5:2', 'E5:8'] };

const SECTIONS = [
  { ch: ['Dm', 'G'], parts: ['oohs'] },
  { ...A, lead: 'men', shift: -12, parts: ['oohs'] },
  { ...B, lead: 'women', shift: 0, parts: ['oohs', 'alto', 'roots', 'bell'] },
];

// D dorian, for the alto's diatonic third under the melody
const SCALE = [2, 4, 5, 7, 9, 11, 0];
const thirdUnder = m => {
  for (let d = 3; d <= 4; d++) if (SCALE.includes(((m - d) % 12 + 12) % 12)) return m - d;
  return m - 3;
};
const midi = n => { const x = n.match(/^([A-G])(#|b)?(\d)$/); const pc = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[x[1]];
  return pc + (x[2] === '#' ? 1 : x[2] === 'b' ? -1 : 0) + 12 * (+x[3] + 1); };

const events = [];
const ev = (inst, at, len, m, vel) => events.push({ inst, at, len, midi: m, vel });
let bar = 0, pad = null;
for (const sec of SECTIONS) {
  const has = p => sec.parts.includes(p);
  sec.ch.forEach((name, bi) => {
    const b = (bar + bi) * 8, c = chord(name);
    // the drone: D2 and A2 on the organ, re-struck every two bars
    if ((bar + bi) % 2 === 0) [38, 45, 50].forEach(m => ev('organ', b, 15.9, m, 0.7));
    pad = voice(c.r, c.tones.slice(0, 3), pad, 55, 67);
    if (has('oohs')) pad.forEach((m, k) => ev('oohs', hum(b) + k * 0.03, 7.9, m, v(sec.mel ? 0.55 : 0.65)));
    if (has('roots')) ev('men', hum(b), 7.9, 48 + ((c.r - 48) % 12 + 12) % 12 - (c.r % 12 > 5 ? 12 : 0), v(0.4));
    if (has('bell') && bi % 2 === 0) ev('bell', b, 8, 62 + ((c.r - 62) % 12 + 12) % 12, v(0.5));
    if (!sec.mel) return;
    const line = sec.mel[bi];
    melody(events, sec.lead, b, line, 0.85, { gap: 0.1, shift: sec.shift, expr: true });
    if (has('alto')) {
      // a third under on the moving notes; on a held note the nearest chord tone at least a third under
      let at = b;
      for (const tok of line.split(' ')) {
        const [n, l] = tok.split(':'), m = midi(n);
        let a = thirdUnder(m);
        if (+l >= 8) for (a = m - 3; !c.tones.some(iv => ((a - c.r - iv) % 12 + 12) % 12 === 0); a--);
        ev('alto', hum(at), +l + (+l >= 8 ? -0.1 : 0.1), a, v(+l >= 8 ? 0.7 : 0.62));
        at += +l;
      }
    }
  });
  bar += sec.ch.length;
}

render({ out: process.argv[2] || 'pilgrims-hymn.wav', stepSec: STEP, steps: bar * 8, instruments, events,
  echo: { delay: 0.5, feedback: 0.45, wet: 0.35 } });
