// Synthesized fallbacks for every game-event cue (audio/cues.ts), played until recorded samples are dropped into
// assets/sfx/<cue>/. Each is layered the way a recorded hit is: a short transient (the click that makes it
// punchy), a body (the thump or tone that gives it weight) and a tail (the ring, crackle or rumble after).
// Recipes take k.p, a pitch factor (the random spread per play), and write into k.out from k.at (audio time).
import type { CueName, Element, Surface } from './cues.ts';
import { noise } from './ctx.ts';

export interface K { a: AudioContext; out: AudioNode; at: number; p: number; n?: number }
type Recipe = (k: K) => void;
const rnd = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const Z = 0.0001;

/** A gain envelope into `to`: up to peak in att s, down to silence by len s (exponential, like real decay). */
function env(k: K, to: AudioNode, at: number, peak: number, att: number, len: number) {
  const g = k.a.createGain();
  g.gain.setValueAtTime(Z, at);
  g.gain.exponentialRampToValueAtTime(Math.max(Z * 2, peak), at + Math.max(0.001, att));
  g.gain.exponentialRampToValueAtTime(Z, at + Math.max(att + 0.005, len));
  g.connect(to);
  return g;
}

type Osc = { type?: OscillatorType; f: number; f2?: number; at?: number; peak: number; att?: number; len: number; to?: AudioNode; detune?: number };
/** A tone, gliding from f to f2 (exponential), pitched by k.p. */
function osc(k: K, o: Osc) {
  const at = k.at + (o.at || 0), x = k.a.createOscillator();
  x.type = o.type || 'sine';
  x.frequency.setValueAtTime(o.f * k.p, at);
  if (o.f2) x.frequency.exponentialRampToValueAtTime(o.f2 * k.p, at + o.len);
  if (o.detune) x.detune.value = o.detune;
  x.connect(env(k, o.to || k.out, at, o.peak, o.att ?? 0.003, o.len));
  x.start(at);
  x.stop(at + o.len + 0.05);
  return x;
}

type Nz = { type?: BiquadFilterType; f: number; f2?: number; q?: number; at?: number; peak: number; att?: number; len: number; to?: AudioNode };
/** Filtered noise, the filter sweeping f -> f2. */
function nz(k: K, o: Nz) {
  const at = k.at + (o.at || 0), n = noise(k.a), bq = k.a.createBiquadFilter();
  bq.type = o.type || 'bandpass';
  bq.frequency.setValueAtTime(o.f * k.p, at);
  if (o.f2) bq.frequency.exponentialRampToValueAtTime(o.f2 * k.p, at + o.len);
  bq.Q.value = o.q ?? 0.8;
  n.connect(bq).connect(env(k, o.to || k.out, at, o.peak, o.att ?? 0.002, o.len));
  n.start(at, Math.random() * 1.5);
  n.stop(at + o.len + 0.05);
}

/** The transient: a few ms of bright noise. */
const click = (k: K, peak: number, f = 3000, at = 0, len = 0.012) => nz(k, { type: 'highpass', f, peak, att: 0.0008, len, at });
/** A low sine thump dropping in pitch (the weight of a hit). */
const thump = (k: K, f: number, f2: number, peak: number, len: number, at = 0, to?: AudioNode) => osc(k, { f, f2, peak, att: 0.002, len, at, to });
/** Inharmonic partials: metal, glass, coins. Higher partials die faster. */
function ring(k: K, base: number, ratios: number[], peak: number, len: number, at = 0, type: OscillatorType = 'sine') {
  ratios.forEach((r, i) => osc(k, { type, f: base * r, peak: peak / (1 + i * 0.4), att: 0.001, len: len / (1 + i * 0.35), at }));
}
/** Soft clipping into out: thicker, louder-sounding thuds without peaks. */
function grit(k: K, amount = 2.5) {
  const w = k.a.createWaveShaper(), c = new Float32Array(1024);
  for (let i = 0; i < c.length; i++) {
    const x = (i / (c.length - 1)) * 2 - 1;
    c[i] = Math.tanh(x * amount) / Math.tanh(amount);
  }
  w.curve = c;
  w.connect(k.out);
  return w;
}
/** Tiny random ticks spread over `span` s (crackle, clatter, sparkle). */
function crackle(k: K, count: number, span: number, f: [number, number], peak: [number, number], at = 0, fade = true) {
  for (let i = 0; i < count; i++) {
    const t = Math.random() * span, d = fade ? 1 - t / span : 1;
    nz(k, { f: rnd(f[0], f[1]), q: 4, peak: rnd(peak[0], peak[1]) * (0.3 + 0.7 * d), att: 0.0008, len: rnd(0.006, 0.025), at: at + t });
  }
}
/** Rising sine blips (bubbles). */
function bubbles(k: K, count: number, span: number, f: [number, number], peak: number, at = 0) {
  for (let i = 0; i < count; i++) {
    const g = rnd(f[0], f[1]);
    osc(k, { f: g, f2: g * rnd(1.5, 2.2), peak: peak * rnd(0.5, 1), att: 0.004, len: rnd(0.03, 0.07), at: at + Math.random() * span });
  }
}
/** A tone with vibrato (LFO on its pitch). */
function warble(k: K, f: number, f2: number, rate: number, depth: number, peak: number, att: number, len: number, at = 0, type: OscillatorType = 'sine') {
  const t = k.at + at, x = osc(k, { type, f, f2, peak, att, len, at }), l = k.a.createOscillator(), d = k.a.createGain();
  l.frequency.value = rate;
  d.gain.value = depth * k.p;
  l.connect(d).connect(x.frequency);
  l.start(t);
  l.stop(t + len + 0.05);
}
/** A low-passed saw (dark, buzzy bodies). */
function saw(k: K, f: number, f2: number, cutoff: number, peak: number, att: number, len: number, at = 0, detune = 0) {
  const bq = k.a.createBiquadFilter();
  bq.type = 'lowpass';
  bq.frequency.value = cutoff * k.p;
  bq.connect(k.out);
  osc(k, { type: 'sawtooth', f, f2, peak, att, len, at, to: bq, detune });
}

/* ------------------------------------------------------------------ weapons */

const WEAPONS: Partial<Record<CueName, Recipe>> = {
  'swing.light': k => {
    nz(k, { f: 900, f2: 3400, q: 2.2, peak: 0.6, att: 0.07, len: 0.22 });
    nz(k, { type: 'highpass', f: 5000, peak: 0.12, att: 0.06, len: 0.16 });
  },
  'swing.heavy': k => {
    nz(k, { f: 380, f2: 1600, q: 1.6, peak: 0.75, att: 0.12, len: 0.38 });
    nz(k, { type: 'lowpass', f: 300, peak: 0.3, att: 0.1, len: 0.34 });
  },
  'hit.flesh': k => {
    const g = grit(k, 3);
    click(k, 0.45, 2500);
    thump(k, 150, 48, 0.85, 0.17, 0, g);
    nz(k, { type: 'lowpass', f: 1000, f2: 280, peak: 0.6, len: 0.12, to: g });
    nz(k, { f: 520, q: 3, peak: 0.22, att: 0.01, len: 0.18, at: 0.012 }); // the wet part
  },
  'hit.armor': k => {
    click(k, 0.55, 4000);
    thump(k, 190, 90, 0.5, 0.09);
    nz(k, { type: 'highpass', f: 3500, peak: 0.35, len: 0.1 });
    ring(k, rnd(1100, 1400), [1, 1.47, 2.09, 2.76, 3.41, 4.17], 0.13, 0.55, 0, 'triangle');
  },
  miss: k => {
    nz(k, { f: 2600, f2: 650, q: 1.4, peak: 0.45, att: 0.035, len: 0.26 });
    nz(k, { type: 'highpass', f: 6000, peak: 0.08, att: 0.03, len: 0.15 });
  },
  crit: k => {
    const g = grit(k, 4);
    click(k, 0.9, 1800, 0, 0.02);
    thump(k, 115, 30, 1, 0.55, 0, g);
    nz(k, { type: 'lowpass', f: 2600, f2: 140, peak: 0.85, len: 0.38, to: g });
    ring(k, rnd(850, 950), [1, 1.5, 2.24, 3.1], 0.09, 0.9);
    nz(k, { type: 'highpass', f: 6500, peak: 0.25, att: 0.005, len: 0.45 });
  },
  'bow.release': k => {
    click(k, 0.3, 2000);
    osc(k, { type: 'triangle', f: 170, f2: 135, peak: 0.45, att: 0.002, len: 0.18 });
    saw(k, 168, 120, 1400, 0.18, 0.002, 0.1);
    nz(k, { f: 3600, f2: 1900, q: 2, peak: 0.22, att: 0.02, len: 0.16, at: 0.02 });
  },
  'arrow.hit': k => {
    click(k, 0.5, 3000);
    nz(k, { f: 1400, q: 4, peak: 0.5, len: 0.07 });
    thump(k, 270, 110, 0.55, 0.09);
    osc(k, { type: 'triangle', f: 540, f2: 450, peak: 0.08, att: 0.002, len: 0.16, at: 0.01 });
  },
};

/* ------------------------------------------------------------------- spells */

const CHARGE: Record<Element, Recipe> = {
  fire: k => {
    nz(k, { f: 300, f2: 1900, q: 1, peak: 0.5, att: 0.2, len: 0.4 });
    thump(k, 60, 70, 0.2, 0.4);
    crackle(k, 12, 0.35, [2000, 5200], [0.08, 0.25], 0.05, false);
  },
  cold: k => {
    for (let i = 0; i < 5; i++) warble(k, rnd(2000, 4000), 0, rnd(9, 15), 25, 0.045, 0.2, 0.4, i * 0.04);
    nz(k, { type: 'highpass', f: 6000, peak: 0.1, att: 0.2, len: 0.4 });
    osc(k, { f: 1500, f2: 3000, peak: 0.05, att: 0.2, len: 0.4 });
  },
  lightning: k => {
    saw(k, 60, 110, 1300, 0.22, 0.2, 0.4);
    saw(k, 61, 112, 1300, 0.16, 0.2, 0.4, 0, 30);
    crackle(k, 14, 0.35, [3000, 7000], [0.08, 0.22], 0.05, false);
  },
  thunder: k => {
    nz(k, { type: 'lowpass', f: 120, f2: 320, peak: 0.6, att: 0.2, len: 0.4 });
    thump(k, 45, 50, 0.35, 0.4);
  },
  acid: k => {
    bubbles(k, 12, 0.35, [300, 900], 0.12);
    nz(k, { type: 'highpass', f: 3000, peak: 0.08, att: 0.2, len: 0.4 });
  },
  poison: k => {
    nz(k, { f: 2500, q: 0.7, peak: 0.2, att: 0.2, len: 0.4 });
    bubbles(k, 8, 0.35, [200, 500], 0.1);
  },
  necrotic: k => {
    saw(k, 110, 82, 500, 0.15, 0.2, 0.4);
    saw(k, 113, 80, 500, 0.12, 0.2, 0.4);
    nz(k, { f: 1200, f2: 600, q: 4, peak: 0.15, att: 0.2, len: 0.4 });
  },
  radiant: k => {
    [523, 659, 784, 1047].forEach(f => osc(k, { f, peak: 0.06, att: 0.2, len: 0.4 }));
    osc(k, { type: 'triangle', f: 2093, peak: 0.02, att: 0.2, len: 0.4 });
    nz(k, { type: 'highpass', f: 7000, peak: 0.06, att: 0.2, len: 0.4 });
  },
  force: k => {
    osc(k, { f: 200, f2: 800, peak: 0.22, att: 0.2, len: 0.4 });
    nz(k, { f: 400, f2: 2000, q: 8, peak: 0.3, att: 0.2, len: 0.4 });
  },
  psychic: k => {
    warble(k, 440, 660, 7, 60, 0.13, 0.2, 0.4);
    osc(k, { f: 445, f2: 668, peak: 0.08, att: 0.2, len: 0.4 });
    nz(k, { f: 1500, q: 2, peak: 0.15, att: 0.2, len: 0.4 });
  },
  healing: k => {
    [523, 659, 784].forEach((f, i) => osc(k, { f, peak: 0.08, att: 0.05, len: 0.4, at: i * 0.12 }));
    osc(k, { f: 392, peak: 0.05, att: 0.2, len: 0.4 });
  },
};

const IMPACT: Record<Element, Recipe> = {
  fire: k => {
    const g = grit(k, 3);
    thump(k, 80, 34, 0.9, 0.5, 0, g);
    nz(k, { type: 'lowpass', f: 2600, f2: 200, peak: 0.9, att: 0.004, len: 0.6, to: g });
    nz(k, { f: 600, q: 0.8, peak: 0.3, att: 0.02, len: 0.9 });
    crackle(k, 22, 0.9, [1500, 5000], [0.08, 0.3], 0.05);
  },
  cold: k => {
    click(k, 0.8, 5000);
    nz(k, { type: 'highpass', f: 4000, peak: 0.5, len: 0.25 });
    thump(k, 140, 70, 0.3, 0.1);
    for (let i = 0; i < 8; i++) osc(k, { f: rnd(2500, 7000), peak: rnd(0.03, 0.06), att: 0.001, len: rnd(0.2, 0.7), at: Math.random() * 0.08 });
  },
  lightning: k => {
    const g = grit(k, 5);
    nz(k, { type: 'highpass', f: 1500, peak: 1, att: 0.001, len: 0.06 });
    saw(k, 90, 40, 2000, 0.35, 0.002, 0.35, 0);
    warble(k, 80, 45, 50, 30, 0.25, 0.002, 0.3, 0, 'square');
    nz(k, { f: 3000, peak: 0.5, len: 0.05, at: 0.05, to: g });
    nz(k, { type: 'lowpass', f: 200, peak: 0.3, att: 0.02, len: 0.6 });
  },
  thunder: k => {
    const g = grit(k, 3);
    nz(k, { type: 'highpass', f: 2000, peak: 0.6, len: 0.05 });
    thump(k, 60, 28, 1, 0.9, 0, g);
    nz(k, { type: 'lowpass', f: 420, f2: 60, peak: 0.9, att: 0.01, len: 2, to: g });
    nz(k, { type: 'lowpass', f: 220, f2: 50, peak: 0.5, att: 0.1, len: 1.5, at: 0.4 });
  },
  acid: k => {
    nz(k, { f: 1200, f2: 600, q: 1.2, peak: 0.6, len: 0.2 });
    nz(k, { type: 'highpass', f: 3500, peak: 0.3, att: 0.02, len: 0.8 });
    crackle(k, 16, 0.8, [3500, 8000], [0.05, 0.15], 0.05);
    bubbles(k, 6, 0.4, [400, 900], 0.08, 0.05);
  },
  poison: k => {
    nz(k, { type: 'lowpass', f: 900, f2: 300, peak: 0.5, att: 0.02, len: 0.4 });
    bubbles(k, 10, 0.6, [250, 600], 0.1);
    nz(k, { f: 3000, peak: 0.15, att: 0.05, len: 0.5 });
  },
  necrotic: k => {
    thump(k, 70, 30, 0.7, 0.4);
    nz(k, { type: 'lowpass', f: 400, peak: 0.4, len: 0.3 });
    saw(k, 220, 70, 600, 0.15, 0.005, 0.8);
    saw(k, 226, 68, 600, 0.12, 0.005, 0.8);
  },
  radiant: k => {
    click(k, 0.3, 3000);
    thump(k, 110, 60, 0.4, 0.15);
    [784, 988, 1175, 1568, 2349].forEach((f, i) => (osc(k, { f, peak: 0.1, att: 0.002, len: 1.2, at: i * 0.012 }), osc(k, { f: f * 2.76, peak: 0.015, att: 0.002, len: 0.3, at: i * 0.012 })));
    nz(k, { type: 'highpass', f: 5000, peak: 0.2, len: 0.3 });
  },
  force: k => {
    const g = grit(k, 3.5);
    thump(k, 120, 45, 1, 0.25, 0, g);
    nz(k, { type: 'lowpass', f: 1800, f2: 300, peak: 0.6, len: 0.15, to: g });
    osc(k, { f: 220, f2: 110, peak: 0.3, att: 0.003, len: 0.4 });
    nz(k, { f: 800, q: 10, peak: 0.3, len: 0.3 });
  },
  psychic: k => {
    click(k, 0.4, 2000);
    thump(k, 100, 50, 0.5, 0.2);
    warble(k, 880, 440, 13, 120, 0.15, 0.005, 0.6);
    osc(k, { f: 660, peak: 0.08, att: 0.01, len: 0.7 });
    osc(k, { f: 670, peak: 0.08, att: 0.01, len: 0.7 });
  },
  healing: k => {
    [1047, 1319, 1568, 2093].forEach((f, i) => (osc(k, { type: 'triangle', f, peak: 0.15, att: 0.003, len: 0.9, at: i * 0.05 }), osc(k, { f: f * 2, peak: 0.04, att: 0.003, len: 0.6, at: i * 0.05 })));
    nz(k, { type: 'highpass', f: 6000, peak: 0.06, att: 0.1, len: 0.8 });
  },
};

/* ---------------------------------------------------------------- footsteps */

const STEPS: Record<Surface, Recipe> = {
  stone: k => {
    click(k, 0.35, 3500, 0, 0.015);
    nz(k, { f: 1800, q: 2, peak: 0.25, len: 0.04 });
    thump(k, 110, 70, 0.25, 0.05);
  },
  wood: k => {
    nz(k, { f: 700, q: 3, peak: 0.35, len: 0.06 });
    osc(k, { f: 200, f2: 150, peak: 0.3, att: 0.002, len: 0.07 });
    click(k, 0.15, 2000);
  },
  dirt: k => {
    nz(k, { type: 'lowpass', f: 900, f2: 400, peak: 0.45, att: 0.004, len: 0.07 });
    nz(k, { f: 2500, q: 1, peak: 0.08, len: 0.05 });
  },
  grass: k => {
    nz(k, { type: 'highpass', f: 2500, peak: 0.25, att: 0.015, len: 0.1 });
    nz(k, { f: 1200, q: 0.8, peak: 0.1, len: 0.08 });
  },
  water: k => {
    nz(k, { f: 900, f2: 1600, q: 2, peak: 0.4, att: 0.005, len: 0.12 });
    osc(k, { f: 600, f2: 1300, peak: 0.08, att: 0.003, len: 0.05, at: 0.03 });
    nz(k, { type: 'lowpass', f: 500, peak: 0.2, len: 0.1 });
  },
};

/* -------------------------------------------------------------- table, UI */

const TABLE: Partial<Record<CueName, Recipe>> = {
  'dice.roll': k => {
    const n = Math.max(1, Math.min(8, k.n || 1));
    thump(k, 180, 120, 0.2, 0.05);
    for (let d = 0; d < n; d++) {
      let t = d * 0.03 + Math.random() * 0.04, gap = rnd(0.07, 0.1), lvl = rnd(0.3, 0.45);
      const body = rnd(900, 1400);
      for (let b = 0, bounces = 3 + Math.floor(Math.random() * 3); b < bounces; b++) {
        nz(k, { f: rnd(2500, 4500), q: 6, peak: lvl / Math.sqrt(n), att: 0.0008, len: 0.025, at: t });
        osc(k, { f: body, peak: (lvl * 0.15) / Math.sqrt(n), att: 0.001, len: 0.03, at: t });
        t += gap;
        gap *= rnd(0.55, 0.75);
        lvl *= 0.65;
      }
    }
  },
  'dice.nat20': k => {
    [523, 659, 784, 1047].forEach((f, i) => (osc(k, { type: 'triangle', f, peak: 0.25, att: 0.004, len: 0.6, at: i * 0.07 }), osc(k, { f: f * 2, peak: 0.07, att: 0.004, len: 0.4, at: i * 0.07 })));
    [1568, 2093].forEach(f => osc(k, { f, peak: 0.08, att: 0.01, len: 1, at: 0.28 }));
    crackle(k, 14, 0.6, [3000, 7000], [0.05, 0.12], 0.28);
  },
  'dice.nat1': k => {
    const bq = k.a.createBiquadFilter();
    bq.type = 'lowpass';
    bq.frequency.value = 900;
    bq.connect(k.out);
    osc(k, { type: 'square', f: 392, f2: 370, peak: 0.15, att: 0.01, len: 0.35, to: bq });
    osc(k, { type: 'square', f: 330, f2: 262, peak: 0.15, att: 0.01, len: 0.7, at: 0.32, to: bq });
    thump(k, 98, 90, 0.2, 0.5, 0.32);
  },
  'turn.mine': k => {
    [784, 1175].forEach((f, i) => {
      const at = i * 0.12;
      osc(k, { f, peak: 0.3, att: 0.002, len: 1, at });
      osc(k, { type: 'triangle', f: f * 2, peak: 0.05, att: 0.002, len: 0.5, at });
      osc(k, { f: f * 2.76, peak: 0.04, att: 0.001, len: 0.3, at });
      click(k, 0.1, 4000, at);
    });
  },
  'turn.start': k => {
    osc(k, { f: 523, peak: 0.2, att: 0.002, len: 0.5 });
    osc(k, { f: 1046, peak: 0.04, att: 0.002, len: 0.3 });
    nz(k, { f: 1500, q: 5, peak: 0.1, len: 0.03 });
  },
  down: k => {
    const g = grit(k, 2.5);
    thump(k, 90, 40, 0.9, 0.35, 0, g);
    nz(k, { type: 'lowpass', f: 600, f2: 120, peak: 0.6, len: 0.4, to: g });
    nz(k, { f: 2500, q: 3, peak: 0.15, len: 0.15, at: 0.05 });
    thump(k, 70, 35, 0.5, 0.25, 0.18);
  },
  death: k => {
    TABLE.down!(k);
    saw(k, 220, 110, 700, 0.12, 0.05, 1.4, 0.1);
    saw(k, 223, 109, 700, 0.1, 0.05, 1.4, 0.1);
    osc(k, { f: 55, peak: 0.2, att: 0.1, len: 1.5, at: 0.1 });
  },
  door: k => {
    click(k, 0.4, 2500);
    osc(k, { type: 'square', f: 1800, peak: 0.05, att: 0.001, len: 0.02 });
    const bq = k.a.createBiquadFilter();
    bq.type = 'bandpass';
    bq.frequency.value = 900 * k.p;
    bq.Q.value = 6;
    bq.connect(k.out);
    const x = osc(k, { type: 'sawtooth', f: 110, f2: 160, peak: 0.25, att: 0.1, len: 0.45, at: 0.05, to: bq });
    const l = k.a.createOscillator(), d = k.a.createGain();
    l.frequency.value = 23;
    d.gain.value = 18;
    l.connect(d).connect(x.frequency);
    l.start(k.at + 0.05);
    l.stop(k.at + 0.55);
    thump(k, 75, 40, 0.6, 0.25, 0.5);
    nz(k, { type: 'lowpass', f: 300, peak: 0.5, len: 0.25, at: 0.5 });
  },
  coin: k => {
    ring(k, rnd(2100, 2300), [1, 2.76, 5.4, 8.9], 0.12, 0.35);
    ring(k, rnd(2500, 2700), [1, 2.76, 5.4, 8.9], 0.1, 0.35, 0.09);
  },
  heal: k => {
    [784, 988, 1175, 1568, 1976].forEach((f, i) => (osc(k, { f, peak: 0.15, att: 0.004, len: 0.7, at: i * 0.06 }), osc(k, { type: 'triangle', f: f * 2, peak: 0.03, att: 0.004, len: 0.4, at: i * 0.06 })));
    [392, 494, 587].forEach(f => osc(k, { f, peak: 0.06, att: 0.15, len: 1 }));
    nz(k, { type: 'highpass', f: 6000, peak: 0.04, att: 0.2, len: 0.8 });
  },
  'ui.click': k => {
    osc(k, { f: 1900, f2: 1500, peak: 0.5, att: 0.001, len: 0.03 });
    click(k, 0.2, 4000, 0, 0.006);
  },
  'ui.open': k => {
    osc(k, { f: 600, f2: 900, peak: 0.4, att: 0.005, len: 0.09 });
    osc(k, { f: 900, f2: 1300, peak: 0.3, att: 0.005, len: 0.09, at: 0.05 });
    nz(k, { type: 'highpass', f: 4000, peak: 0.1, att: 0.01, len: 0.08 });
  },
  'ui.close': k => {
    osc(k, { f: 1100, f2: 750, peak: 0.35, att: 0.005, len: 0.09 });
    osc(k, { f: 750, f2: 500, peak: 0.3, att: 0.005, len: 0.09, at: 0.05 });
    nz(k, { type: 'highpass', f: 4000, peak: 0.08, att: 0.01, len: 0.08 });
  },
};

// Level match between the recipes (each rendered offline and measured: narrow noise layers come out quiet), so
// the cue specs' gains (cues.ts) mean the same for every cue.
const TRIM: Partial<Record<CueName, number>> = {
  'swing.light': 4, 'swing.heavy': 3.5, miss: 3.5, 'hit.armor': 1.4, 'hit.flesh': 0.8, crit: 0.8,
  'spell.charge.fire': 2, 'spell.charge.cold': 3, 'spell.charge.lightning': 3, 'spell.charge.acid': 3, 'spell.charge.poison': 3,
  'spell.charge.necrotic': 3, 'spell.charge.radiant': 3, 'spell.charge.force': 1.8, 'spell.charge.psychic': 3, 'spell.charge.healing': 3,
  'spell.impact.poison': 3, 'spell.impact.acid': 1.6, 'spell.impact.thunder': 0.75,
  'step.dirt': 3, 'step.water': 2.5, 'step.grass': 1.4, 'dice.roll': 2.5, coin: 1.8,
};

/** Plays the synthesized version of a cue. */
export function synth(cue: CueName, k: K) {
  const trim = TRIM[cue];
  if (trim) {
    const g = k.a.createGain();
    g.gain.value = trim;
    g.connect(k.out);
    k = { ...k, out: g };
  }
  if (cue.startsWith('spell.charge.')) return CHARGE[cue.slice(13) as Element]?.(k);
  if (cue.startsWith('spell.impact.')) return IMPACT[cue.slice(13) as Element]?.(k);
  if (cue.startsWith('step.')) return STEPS[cue.slice(5) as Surface]?.(k);
  (WEAPONS[cue] || TABLE[cue])?.(k);
}
