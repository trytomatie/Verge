// The sound-design toolkit: mono float buffers at 48 kHz, decoded and encoded through ffmpeg, and the DSP the
// recipes use (filters, varispeed pitch, saturation, compressor, limiter, a short designed tail) plus the
// synth layers (sub thumps, clicks, filtered noise, bells, pads, crackle, bubbles). Pure JS apart from ffmpeg.
import { spawnSync } from 'node:child_process';

export const SR = 48000;
export type Buf = Float32Array;

/* ---------------------------------------------------------------- random */

/** A seeded random number generator (mulberry32): recipes stay reproducible. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Object.assign(next, {
    range: (lo: number, hi: number) => lo + next() * (hi - lo),
    int: (lo: number, hi: number) => Math.floor(lo + next() * (hi - lo + 1)),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length) % xs.length],
  });
}
export type Rng = ReturnType<typeof rng>;

/** A stable 32-bit hash of a string (seeds per cue and variant). */
export function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/* --------------------------------------------------------------- file I/O */

/** Any audio file -> mono float at 48 kHz (channels summed). */
export function decode(file: string): Buf {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg decode ${file}: ${r.stderr}`);
  const b = r.stdout as Buffer;
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}

function encode(buf: Buf, args: string[]) {
  const input = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', '-', ...args], { input, maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg encode ${args.at(-1)}: ${r.stderr}`);
}
export const writeOgg = (buf: Buf, file: string, q = 6) => encode(buf, ['-c:a', 'libvorbis', '-q:a', String(q), '-fflags', '+bitexact', '-flags:a', '+bitexact', file]); // bitexact: a fixed stream serial, so a re-render changes only what changed
export const writeWav = (buf: Buf, file: string) => encode(buf, ['-c:a', 'pcm_s16le', file]);
export const writeFlac = (buf: Buf, file: string) => encode(buf, ['-c:a', 'flac', '-sample_fmt', 's16', '-compression_level', '12', file]);

/* ------------------------------------------------------------ basic tools */

export const db = (x: number) => 20 * Math.log10(Math.max(1e-12, x));
export const undb = (d: number) => 10 ** (d / 20);
export const ms = (t: number) => Math.round((t / 1000) * SR);
export const zeros = (n: number): Buf => new Float32Array(Math.max(0, Math.round(n)));

export function peakOf(b: Buf) {
  let p = 0, at = 0;
  for (let i = 0; i < b.length; i++) {
    const v = Math.abs(b[i]);
    if (v > p) (p = v), (at = i);
  }
  return { peak: p, at };
}

export function scale(b: Buf, g: number): Buf {
  const o = new Float32Array(b.length);
  for (let i = 0; i < b.length; i++) o[i] = b[i] * g;
  return o;
}

export function slice(b: Buf, start: number, len?: number): Buf {
  const s = Math.max(0, Math.round(start));
  return b.slice(s, len == null ? b.length : Math.min(b.length, s + Math.round(len)));
}

export const reverse = (b: Buf) => b.slice().reverse();

/** First sample louder than `rel` dB under the peak (the onset). */
export function onsetOf(b: Buf, rel = -30) {
  const th = peakOf(b).peak * undb(rel);
  for (let i = 0; i < b.length; i++) if (Math.abs(b[i]) >= th) return i;
  return 0;
}

/** Cuts the silence in front: starts `pre` samples before the onset, with a tiny fade-in so it never clicks. */
export function trimStart(b: Buf, rel = -36, pre = 24): Buf {
  const o = slice(b, Math.max(0, onsetOf(b, rel) - pre));
  for (let i = 0; i < Math.min(pre, o.length); i++) o[i] *= i / pre;
  return o;
}

/** Cuts the tail once it stays under `rel` dB below the peak (looked at in 5 ms windows). */
export function trimEnd(b: Buf, rel = -60): Buf {
  const th = peakOf(b).peak * undb(rel), w = ms(5);
  let end = b.length;
  while (end > w) {
    let m = 0;
    for (let i = end - w; i < end; i++) m = Math.max(m, Math.abs(b[i]));
    if (m >= th) break;
    end -= w;
  }
  return b.slice(0, end);
}

/** Linear fade-in and an exponential-ish (squared) fade-out over the last `outMs`. */
export function fade(b: Buf, inMs = 0, outMs = 0): Buf {
  const o = b.slice(), fi = Math.min(o.length, ms(inMs)), fo = Math.min(o.length, ms(outMs));
  for (let i = 0; i < fi; i++) o[i] *= i / fi;
  for (let i = 0; i < fo; i++) {
    const k = i / fo;
    o[o.length - 1 - i] *= k * k;
  }
  return o;
}

/** Cuts to `lenMs` and fades the last `fadeMs` of it. */
export function cut(b: Buf, lenMs: number, fadeMs = 30): Buf {
  return fade(slice(b, 0, ms(lenMs)), 0, Math.min(fadeMs, lenMs));
}

/** Adds `src` into `dst` at sample `at` (grows dst as needed); returns the (maybe new) dst. */
export function mixInto(dst: Buf, src: Buf, at: number, g = 1): Buf {
  const start = Math.round(at);
  let out = dst;
  if (start + src.length > dst.length) {
    out = new Float32Array(start + src.length);
    out.set(dst);
  }
  for (let i = 0; i < src.length; i++) {
    const j = start + i;
    if (j >= 0) out[j] += src[i] * g;
  }
  return out;
}

/** Multiplies by an envelope function of time in seconds. */
export function shape(b: Buf, env: (t: number) => number): Buf {
  const o = new Float32Array(b.length);
  for (let i = 0; i < b.length; i++) o[i] = b[i] * env(i / SR);
  return o;
}

/** Attack-decay envelope: rises linearly in `att` s, then decays exponentially by 60 dB over `dec` s. */
export const ad = (att: number, dec: number, curve = 1) => (t: number) =>
  t < att ? t / Math.max(1e-6, att) : Math.exp(-6.9 * ((t - att) / Math.max(1e-6, dec)) ** curve);

/* ---------------------------------------------------------------- filters */

export type FilterType = 'lowpass' | 'highpass' | 'bandpass' | 'peak' | 'lowshelf' | 'highshelf' | 'notch';

function coeffs(type: FilterType, f: number, q: number, gainDb: number) {
  const w = (2 * Math.PI * Math.min(f, SR * 0.49)) / SR, cw = Math.cos(w), sw = Math.sin(w), alpha = sw / (2 * q);
  const A = 10 ** (gainDb / 40);
  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
  switch (type) {
    case 'lowpass': b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; break;
    case 'highpass': b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; break;
    case 'bandpass': b0 = alpha; b1 = 0; b2 = -alpha; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; break;
    case 'notch': b0 = 1; b1 = -2 * cw; b2 = 1; a0 = 1 + alpha; a1 = -2 * cw; a2 = 1 - alpha; break;
    case 'peak': b0 = 1 + alpha * A; b1 = -2 * cw; b2 = 1 - alpha * A; a0 = 1 + alpha / A; a1 = -2 * cw; a2 = 1 - alpha / A; break;
    case 'lowshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - (A - 1) * cw + s); b1 = 2 * A * (A - 1 - (A + 1) * cw); b2 = A * (A + 1 - (A - 1) * cw - s);
      a0 = A + 1 + (A - 1) * cw + s; a1 = -2 * (A - 1 + (A + 1) * cw); a2 = A + 1 + (A - 1) * cw - s;
      break;
    }
    case 'highshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cw + s); b1 = -2 * A * (A - 1 + (A + 1) * cw); b2 = A * (A + 1 + (A - 1) * cw - s);
      a0 = A + 1 - (A - 1) * cw + s; a1 = 2 * (A - 1 - (A + 1) * cw); a2 = A + 1 - (A - 1) * cw - s;
      break;
    }
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

/** A biquad (RBJ cookbook). `f` may be a function of time (s) for sweeps; coefficients update every 32 samples. */
export function biquad(b: Buf, type: FilterType, f: number | ((t: number) => number), q = 0.707, gainDb = 0): Buf {
  const o = new Float32Array(b.length);
  let [b0, b1, b2, a1, a2] = coeffs(type, typeof f === 'number' ? f : f(0), q, gainDb);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < b.length; i++) {
    if (typeof f !== 'number' && i % 32 === 0) [b0, b1, b2, a1, a2] = coeffs(type, Math.max(20, f(i / SR)), q, gainDb);
    const x = b[i], y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    o[i] = y;
  }
  return o;
}
export const hp = (b: Buf, f: number, q = 0.707) => biquad(b, 'highpass', f, q);
export const lp = (b: Buf, f: number | ((t: number) => number), q = 0.707) => biquad(b, 'lowpass', f, q);
export const bp = (b: Buf, f: number | ((t: number) => number), q = 1) => biquad(b, 'bandpass', f, q);
export const peq = (b: Buf, f: number, gainDb: number, q = 1) => biquad(b, 'peak', f, q, gainDb);
export const lowshelf = (b: Buf, f: number, gainDb: number) => biquad(b, 'lowshelf', f, 0.707, gainDb);
export const highshelf = (b: Buf, f: number, gainDb: number) => biquad(b, 'highshelf', f, 0.707, gainDb);

/* -------------------------------------------------------------- pitch, time */

/** Varispeed: plays the buffer `semis` semitones higher (and shorter), 4-point Hermite interpolation. */
export function pitch(b: Buf, semis: number): Buf {
  if (!semis) return b.slice();
  return resample(b, 2 ** (semis / 12));
}

/** Plays at `rate` (2 = twice as fast, an octave up). `rate` may vary with output time (s) for pitch bends. */
export function resample(b: Buf, rate: number | ((t: number) => number)): Buf {
  const out: number[] = [];
  let pos = 0, i = 0;
  const at = (k: number) => (k < 0 || k >= b.length ? 0 : b[k]);
  while (pos < b.length - 1) {
    const k = Math.floor(pos), f = pos - k;
    const y0 = at(k - 1), y1 = at(k), y2 = at(k + 1), y3 = at(k + 2);
    const c1 = 0.5 * (y2 - y0), c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3, c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    out.push(((c3 * f + c2) * f + c1) * f + y1);
    pos += typeof rate === 'number' ? rate : Math.max(0.05, rate(i / SR));
    i++;
  }
  return Float32Array.from(out);
}

/* ------------------------------------------------------------- dynamics */

/** Soft saturation (tanh), level-compensated so a quiet signal keeps its level. `drive` 1 = gentle, 4 = gritty. */
export function saturate(b: Buf, drive = 1.5): Buf {
  const o = new Float32Array(b.length), k = Math.tanh(drive);
  for (let i = 0; i < b.length; i++) o[i] = Math.tanh(b[i] * drive) / k;
  return o;
}

export interface Comp { thr: number; ratio: number; att: number; rel: number; knee?: number; makeup?: number }

/** A feed-forward peak compressor (dB domain, soft knee). att / rel in ms. */
export function compress(b: Buf, c: Comp): Buf {
  const o = new Float32Array(b.length), ka = Math.exp(-1 / ((c.att / 1000) * SR)), kr = Math.exp(-1 / ((c.rel / 1000) * SR));
  const knee = c.knee ?? 6, mk = undb(c.makeup ?? 0);
  let env = 0;
  for (let i = 0; i < b.length; i++) {
    const x = Math.abs(b[i]);
    env = x > env ? ka * env + (1 - ka) * x : kr * env + (1 - kr) * x;
    const lv = db(env), over = lv - c.thr;
    let red = 0;
    if (over > knee / 2) red = over * (1 - 1 / c.ratio);
    else if (over > -knee / 2) red = ((over + knee / 2) ** 2 / (2 * knee)) * (1 - 1 / c.ratio);
    o[i] = b[i] * undb(-red) * mk;
  }
  return o;
}

/** A look-ahead brickwall limiter: nothing passes `ceilingDb`. */
export function limit(b: Buf, ceilingDb = -1, releaseMs = 40): Buf {
  const look = ms(1.5), c = undb(ceilingDb), kr = Math.exp(-1 / ((releaseMs / 1000) * SR));
  const n = b.length, need = new Float32Array(n + look);
  for (let i = 0; i < n; i++) need[i] = Math.abs(b[i]) > c ? c / Math.abs(b[i]) : 1;
  // the gain at i is the smallest need over the next `look` samples, released smoothly
  const o = new Float32Array(n);
  let g = 1;
  for (let i = 0; i < n; i++) {
    let m = 1;
    for (let j = i; j < Math.min(n, i + look); j++) m = Math.min(m, need[j]);
    g = m < g ? m : kr * g + (1 - kr) * m;
    o[i] = b[i] * Math.min(g, need[i]);
  }
  return o;
}

/* -------------------------------------------------------- the short tail */

/** A short designed tail (a small dense room or plate): comb filters into all-passes. `sec` is roughly the
 *  RT60, `damp` 0..1 dulls it, `mix` is the wet level. Kept short on purpose: the game adds the real room. */
export function tail(b: Buf, sec = 0.25, mix = 0.2, damp = 0.4, pre = 4): Buf {
  const combs = [1116, 1188, 1277, 1356].map(d => Math.round((d * SR) / 44100 * 0.6));
  const aps = [556, 441].map(d => Math.round((d * SR) / 44100 * 0.6));
  const extra = ms(sec * 1000 * 1.2), n = b.length + extra, wet = new Float32Array(n), off = ms(pre);
  for (const d of combs) {
    const fb = 10 ** ((-3 * d) / (sec * SR)), buf = new Float32Array(d);
    let p = 0, lpz = 0;
    for (let i = 0; i < n; i++) {
      const x = i - off >= 0 && i - off < b.length ? b[i - off] : 0, y = buf[p];
      lpz = y * (1 - damp) + lpz * damp;
      buf[p] = x + lpz * fb;
      wet[i] += y / combs.length;
      p = (p + 1) % d;
    }
  }
  let cur = wet;
  for (const d of aps) {
    const buf = new Float32Array(d), o = new Float32Array(n);
    let p = 0;
    for (let i = 0; i < n; i++) {
      const bo = buf[p], x = cur[i];
      o[i] = -x + bo;
      buf[p] = x + bo * 0.5;
      p = (p + 1) % d;
    }
    cur = o;
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (i < b.length ? b[i] : 0) + cur[i] * mix;
  return out;
}

/* ------------------------------------------------------------------ synth */

/** White noise, `sec` long. */
export function noise(sec: number, r: Rng): Buf {
  const o = zeros(sec * SR);
  for (let i = 0; i < o.length; i++) o[i] = r() * 2 - 1;
  return o;
}

/** Pink-ish noise (Paul Kellet's filter). */
export function pink(sec: number, r: Rng): Buf {
  const o = zeros(sec * SR);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < o.length; i++) {
    const w = r() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
    o[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }
  return o;
}

export type Wave = 'sine' | 'tri' | 'saw' | 'square';

/** An oscillator whose frequency follows `f(t)` (Hz), shaped by `env(t)`. */
export function osc(sec: number, f: number | ((t: number) => number), env: (t: number) => number = () => 1, wave: Wave = 'sine', phase0 = 0): Buf {
  const o = zeros(sec * SR);
  let ph = phase0;
  for (let i = 0; i < o.length; i++) {
    const t = i / SR, fr = typeof f === 'number' ? f : f(t);
    ph += fr / SR;
    ph -= Math.floor(ph);
    let v: number;
    if (wave === 'sine') v = Math.sin(2 * Math.PI * ph);
    else if (wave === 'tri') v = 1 - 4 * Math.abs(ph - 0.5);
    else if (wave === 'saw') v = 2 * ph - 1;
    else v = ph < 0.5 ? 1 : -1;
    o[i] = v * env(t);
  }
  return o;
}

/** An exponential glide from f0 to f1 over `sec` seconds (then held). */
export const glide = (f0: number, f1: number, sec: number) => (t: number) => f0 * (f1 / f0) ** Math.min(1, t / sec);

/** The sub thump under hits: a sine falling from f0 to f1, a fast attack and an exponential decay, a little grit. */
export function thump(f0: number, f1: number, dec: number, drop = 0.06): Buf {
  return saturate(osc(dec + 0.02, glide(f0, f1, drop), ad(0.0015, dec)), 1.2);
}

/** A transient click: a few ms of high-passed noise. */
export function click(r: Rng, lenMs = 6, hpHz = 2500, lpHz = 12000): Buf {
  const n = noise(lenMs / 1000 + 0.004, r);
  return lp(hp(shape(n, ad(0.0003, lenMs / 1000)), hpHz), lpHz);
}

/** Filtered noise: `type` filter whose cutoff follows `f(t)`, shaped by `env`. A whoosh, a hiss, a roar. */
export function noiseBand(sec: number, r: Rng, type: FilterType, f: number | ((t: number) => number), q: number, env: (t: number) => number, pinkish = false): Buf {
  const n = pinkish ? pink(sec, r) : noise(sec, r);
  return shape(biquad(n, type, f, q), env);
}

/** A bell: inharmonic partials, each decaying on its own (higher ones faster). */
export function bell(f: number, dec: number, ratios = [1, 2.0, 2.76, 4.07, 5.43], amps = [1, 0.5, 0.35, 0.2, 0.12], att = 0.002): Buf {
  let o = zeros((dec + 0.05) * SR);
  ratios.forEach((r, i) => {
    o = mixInto(o, osc(dec + 0.05, f * r, ad(att, dec / (1 + i * 0.6)), 'sine', i * 0.13), 0, amps[i] ?? 0.1);
  });
  return o;
}

/** A soft pad: detuned saws through vowel formants (an "ah" choir), slow swell. */
export function choir(f: number, sec: number, r: Rng, att = 0.15, formants: [number, number][] = [[800, 1], [1150, 0.6], [2900, 0.25]]): Buf {
  let src = zeros(sec * SR);
  for (const d of [-9, -3, 0, 4, 8]) {
    const vib = r.range(4.5, 6), depth = r.range(0.002, 0.004);
    src = mixInto(src, osc(sec, t => f * 2 ** (d / 1200) * (1 + depth * Math.sin(2 * Math.PI * vib * t)), () => 1, 'saw', r()), 0, 0.2);
  }
  let o = zeros(src.length);
  for (const [ff, a] of formants) o = mixInto(o, bp(src, ff, 6), 0, a);
  const rel = Math.min(0.3, sec * 0.4);
  return shape(o, t => Math.min(1, t / att) * Math.min(1, Math.max(0, (sec - t) / rel)));
}

/** Crackle: `count` tiny band-passed noise ticks over `span` seconds, thinning out (fire, sparks, ice tinkles). */
export function crackle(r: Rng, count: number, span: number, fLo: number, fHi: number, q = 3, lenMs: [number, number] = [2, 12], thin = 1.5): Buf {
  let o = zeros((span + 0.05) * SR);
  for (let i = 0; i < count; i++) {
    const t = span * r() ** thin, len = r.range(lenMs[0], lenMs[1]) / 1000;
    const tick = bp(shape(noise(len + 0.01, r), ad(0.0003, len)), r.range(fLo, fHi), q);
    o = mixInto(o, tick, t * SR, r.range(0.3, 1) * (1 - (t / span) * 0.7));
  }
  return o;
}

/** Bubbles: short rising sine blips (acid, potions). */
export function bubbles(r: Rng, count: number, span: number, fLo: number, fHi: number): Buf {
  let o = zeros((span + 0.1) * SR);
  for (let i = 0; i < count; i++) {
    const f = r.range(fLo, fHi), len = r.range(0.025, 0.07);
    const blip = osc(len, glide(f, f * r.range(1.6, 2.4), len), ad(0.003, len));
    o = mixInto(o, blip, r() * span * SR, r.range(0.4, 1));
  }
  return o;
}

/** Tremolo and vibrato through a short modulated delay (a warped, wobbly shimmer). */
export function warp(b: Buf, rateHz: number, depthMs: number, trem = 0.3): Buf {
  const o = new Float32Array(b.length + ms(depthMs * 2 + 2)), dmax = ms(depthMs);
  for (let i = 0; i < o.length; i++) {
    const t = i / SR, lfo = 0.5 + 0.5 * Math.sin(2 * Math.PI * rateHz * t);
    const pos = i - 1 - lfo * dmax, k = Math.floor(pos), f = pos - k;
    const a = k >= 0 && k < b.length ? b[k] : 0, c = k + 1 >= 0 && k + 1 < b.length ? b[k + 1] : 0;
    o[i] = (a + (c - a) * f) * (1 - trem + trem * Math.sin(2 * Math.PI * rateHz * 1.37 * t + 1) * 0.5 + trem * 0.5);
  }
  return o;
}

/** A plucked string (Karplus-Strong): a noise burst in a damped delay line. `bright` 0..1. */
export function pluck(f: number, sec: number, r: Rng, bright = 0.5, decay = 0.996): Buf {
  const n = Math.max(2, Math.round(SR / f)), line = new Float32Array(n), o = zeros(sec * SR);
  for (let i = 0; i < n; i++) line[i] = r() * 2 - 1;
  let p = 0;
  for (let i = 0; i < o.length; i++) {
    const cur = line[p], nx = line[(p + 1) % n];
    o[i] = cur;
    line[p] = decay * (bright * cur + (1 - bright) * 0.5 * (cur + nx));
    p = (p + 1) % n;
  }
  return o;
}

/** Onsets in a recording of several hits (footsteps, dice): sample positions where the 5 ms peak envelope jumps
 *  above `rel` dB under the overall peak after a quieter stretch, at least `gapMs` apart. */
export function onsets(b: Buf, rel = -24, gapMs = 120): number[] {
  const w = ms(5), th = peakOf(b).peak * undb(rel), out: number[] = [];
  let quiet = true;
  for (let s = 0; s < b.length; s += w) {
    let m = 0;
    for (let i = s; i < Math.min(b.length, s + w); i++) m = Math.max(m, Math.abs(b[i]));
    if (m >= th && quiet && (!out.length || s - out[out.length - 1] >= ms(gapMs))) {
      out.push(s);
      quiet = false;
    } else if (m < th * 0.3) quiet = true;
  }
  return out;
}

/** Ring modulation with a sine (metallic, inharmonic colour). */
export function ringmod(b: Buf, f: number, mix = 1): Buf {
  const o = new Float32Array(b.length);
  for (let i = 0; i < b.length; i++) o[i] = b[i] * (1 - mix + mix * Math.sin((2 * Math.PI * f * i) / SR));
  return o;
}
