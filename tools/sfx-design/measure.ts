// Measuring a rendered sound, since nobody listens while it is made: loudness (ITU BS.1770 K-weighting; the
// max momentary 400 ms value, which is what a short game sound is levelled by, and the max short-term 3 s
// value), true-ish sample peak, crest factor, attack time, and the energy per band (sub / low / mid / presence /
// air) plus the narrowest spike in 2-5 kHz (harsh UI ring).
import { type Buf, SR, db, peakOf } from './dsp.ts';

function kweight(b: Buf): Buf {
  const st = (x: Buf, bb: number[], aa: number[]) => {
    const o = new Float32Array(x.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const y = bb[0] * x[i] + bb[1] * x1 + bb[2] * x2 - aa[1] * y1 - aa[2] * y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = y;
      o[i] = y;
    }
    return o;
  };
  const s1 = st(b, [1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585]);
  return st(s1, [1, -2, 1], [1, -1.99004745483398, 0.99007225036621]);
}

/** Max loudness over a sliding window of `win` s (hop 10 ms), the sound padded with silence to fill a window. */
function maxWindowLufs(k: Buf, win: number) {
  const w = Math.round(win * SR), hop = Math.round(0.01 * SR), sq = new Float64Array(k.length + 1);
  for (let i = 0; i < k.length; i++) sq[i + 1] = sq[i] + k[i] * k[i];
  let best = 0;
  for (let s = -w + hop; s < k.length; s += hop) {
    const a = Math.max(0, s), e = Math.min(k.length, s + w);
    if (e > a) best = Math.max(best, (sq[e] - sq[a]) / w);
  }
  return -0.691 + 10 * Math.log10(Math.max(1e-12, best));
}

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ar = re[i + j], ai = im[i + j], br = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci, bi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
        re[i + j] = ar + br; im[i + j] = ai + bi; re[i + j + len / 2] = ar - br; im[i + j + len / 2] = ai - bi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

/** Average power spectrum (Welch, 4096-point Hann frames, 50 % overlap): power per bin, bin width SR/4096. */
export function spectrum(b: Buf) {
  const N = 4096, P = new Float64Array(N / 2), win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  let frames = 0;
  for (let s = 0; s === 0 || s + N <= b.length; s += N / 2) {
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = (b[s + i] ?? 0) * win[i];
    fft(re, im);
    for (let i = 0; i < N / 2; i++) P[i] += re[i] * re[i] + im[i] * im[i];
    frames++;
  }
  for (let i = 0; i < P.length; i++) P[i] /= frames;
  return { P, hz: SR / N };
}

export const BANDS: [string, number, number][] = [['sub', 20, 120], ['low', 120, 500], ['mid', 500, 2000], ['pres', 2000, 5000], ['air', 5000, 20000]];

export interface Measure {
  dur: number; peakDb: number; peakMs: number; onsetMs: number; attackMs: number; lufsM: number; lufsS: number;
  crest: number; bands: Record<string, number>; centroid: number; spike: number;
}

export function measure(b: Buf): Measure {
  const { peak, at } = peakOf(b), k = kweight(b);
  let onset = 0;
  for (let i = 0; i < b.length; i++) if (Math.abs(b[i]) >= peak * 0.1) { onset = i; break; } // -20 dB
  // crest over the loud part: peak / RMS of the samples within 30 dB of the peak (envelope gated by 10 ms blocks)
  let s = 0, n = 0;
  const blk = Math.round(0.01 * SR);
  for (let i = 0; i < b.length; i += blk) {
    let e = 0, m = 0;
    for (let j = i; j < Math.min(b.length, i + blk); j++) (e += b[j] * b[j]), (m = Math.max(m, Math.abs(b[j])));
    if (m > peak * 0.03) (s += e), (n += Math.min(blk, b.length - i));
  }
  const rms = Math.sqrt(s / Math.max(1, n));
  const { P, hz } = spectrum(b);
  const bands: Record<string, number> = {};
  let tot = 0, cen = 0;
  for (let i = 1; i < P.length; i++) (tot += P[i]), (cen += P[i] * i * hz);
  for (const [name, lo, hi] of BANDS) {
    let e = 0;
    for (let i = Math.ceil(lo / hz); i < Math.min(P.length, hi / hz); i++) e += P[i];
    bands[name] = Math.round((e / Math.max(1e-20, tot)) * 1000) / 10;
  }
  // the sharpest narrow peak in 2-5 kHz: a bin's power over the median of its +-1/3 octave neighbourhood (dB)
  let spike = 0;
  for (let i = Math.round(2000 / hz); i < 5000 / hz; i++) {
    const lo = Math.round(i / 1.26), hi = Math.round(i * 1.26), nb: number[] = [];
    for (let j = lo; j <= hi; j++) nb.push(P[j]);
    nb.sort((x, y) => x - y);
    const med = nb[nb.length >> 1];
    if (P[i] > tot * 1e-4) spike = Math.max(spike, 10 * Math.log10(P[i] / Math.max(1e-20, med)));
  }
  return {
    dur: b.length / SR, peakDb: db(peak), peakMs: (at / SR) * 1000, onsetMs: (onset / SR) * 1000, attackMs: ((at - onset) / SR) * 1000,
    lufsM: maxWindowLufs(k, 0.4), lufsS: maxWindowLufs(k, 3), crest: db(peak / Math.max(1e-12, rms)), bands, centroid: cen / Math.max(1e-20, tot), spike,
  };
}

/** A coarse loudness envelope: peak dB per `stepMs` window (to see the shape of a sound in text). */
export function envelope(b: Buf, stepMs = 25, count = 24) {
  const w = Math.round((stepMs / 1000) * SR), out: number[] = [];
  for (let s = 0; s < b.length && out.length < count; s += w) {
    let m = 0;
    for (let i = s; i < Math.min(b.length, s + w); i++) m = Math.max(m, Math.abs(b[i]));
    out.push(Math.round(db(m)));
  }
  return out;
}

/** Max K-weighted loudness (LUFS) over a sliding window of `win` s: what the designs are levelled by. */
export const loudness = (b: Buf, win = 0.2) => maxWindowLufs(kweight(b), win);
