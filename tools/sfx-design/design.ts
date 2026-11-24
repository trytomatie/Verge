// How a designed sound is built from its recipe: every layer is cut from a source (or synthesized), trimmed to
// its onset, pitched, filtered into its own band, saturated, enveloped and placed in time (its start or its peak
// on a mark); the layers are summed, the bus is filtered, saturated, compressed and given its short tail; then
// the silence is trimmed, the end faded, and the level set to the cue's loudness under a peak ceiling.
import path from 'node:path';
import fs from 'node:fs';
import * as D from './dsp.ts';
import { loudness } from './measure.ts';
import { SRC } from './sources.ts';

type Buf = D.Buf;
export type Eq = [f: number, gainDb: number, q?: number];

export interface Layer {
  /** a source key (tools/sfx-design/sources/<key>.flac, listed in sources.ts) ... */
  src?: string;
  /** ... or a synthesized buffer */
  syn?: Buf;
  /** take the n-th hit of a recording of several (footstep loops, splashes): starts 8 ms before that onset */
  hit?: number;
  /** ms into the source to start from, and how much of it (before the onset trim) */
  from?: number;
  len?: number;
  /** onset trim threshold in dB under the layer's peak (default -36); false keeps the front as it is */
  trim?: number | false;
  rev?: boolean;
  /** varispeed in semitones (pitch and length together, like a sampler) */
  semi?: number;
  /** level in dB; each layer is first normalized to a 0 dBFS peak, so this is its level in the mix */
  gain?: number;
  /** ms on the timeline where the layer starts, or where its peak lands with `peak` */
  at?: number;
  peak?: boolean;
  /** let a peak-aligned layer's lead-in sound before the mark (a whoosh-in); otherwise it is cut at 0 */
  pre?: boolean;
  hp?: number;
  lp?: number;
  eq?: Eq[];
  sat?: number;
  fadeIn?: number;
  fadeOut?: number;
  /** cut the layer to this many ms (faded by fadeOut or 30 ms) */
  cut?: number;
  env?: (t: number) => number;
}

export interface Design {
  layers: Layer[];
  hp?: number;
  lp?: number;
  eq?: Eq[];
  sat?: number;
  /** bus compressor (defaults: fast punch after the transient); false for none */
  comp?: D.Comp | false;
  tail?: { sec: number; mix: number; damp?: number };
  /** max length in ms, and the fade at the end */
  len?: number;
  fadeOut?: number;
  /** loudness target: the max K-weighted loudness (LUFS) over a `win` s window (default 0.2 s: short game sounds
   *  are levelled by their loudest fifth of a second, so a 0.25 s hit and a 1 s boom match by ear) */
  target: number;
  win?: number;
  /** sample-peak ceiling in dBFS (the limiter), default -2 so the encoded file stays under -1 */
  ceiling?: number;
  /** the most dB the limiter may take off the peaks to reach the target (default 4); past it the sound stays quieter */
  maxLimit?: number;
}

const SOURCES = path.resolve(import.meta.dirname, 'sources');
const cache = new Map<string, Buf>();
/** The source keys read since it was last cleared (render.ts: which ingredients a cue used, for the credits). */
export const used = new Set<string>();

export function source(key: string): Buf {
  used.add(key);
  let b = cache.get(key);
  if (!b) {
    if (!SRC[key]) throw new Error(`unknown source ${key} (add it to sources.ts)`);
    const f = path.join(SOURCES, `${key}.flac`);
    if (!fs.existsSync(f)) throw new Error(`missing ${f}: run node tools/sfx-design/collect.ts <scratch root>`);
    b = D.decode(f);
    cache.set(key, b);
  }
  return b;
}

/** The onsets (ms) of a source as a layer sees it after its front trim: where the hits in a dice roll land. */
export function onsetsMs(key: string, rel = -24, gapMs = 60): number[] {
  const b = D.trimStart(source(key), -36);
  return D.onsets(b, rel, gapMs).map(s => (s / D.SR) * 1000);
}

/** One layer, processed and normalized, with the sample offset it lands at. */
export function layerOf(l: Layer): { buf: Buf; at: number } {
  let b: Buf = l.syn ? l.syn.slice() : source(l.src!);
  if (l.hit != null) {
    const on = D.onsets(b);
    b = D.slice(b, Math.max(0, (on[l.hit % Math.max(1, on.length)] ?? 0) - D.ms(8)));
  }
  if (l.from || l.len) b = D.slice(b, D.ms(l.from ?? 0), l.len ? D.ms(l.len) : undefined);
  if (l.rev) b = D.reverse(b);
  if (l.trim !== false && !l.syn) b = D.trimStart(b, l.trim ?? -36);
  if (l.semi) b = D.pitch(b, l.semi);
  if (l.hp) b = D.hp(D.hp(b, l.hp), l.hp);
  if (l.lp) b = D.lp(D.lp(b, l.lp), l.lp);
  for (const [f, g, q] of l.eq ?? []) b = D.peq(b, f, g, q ?? 1);
  if (l.sat) b = D.saturate(b, l.sat);
  if (l.env) b = D.shape(b, l.env);
  if (l.cut) b = D.cut(b, l.cut, l.fadeOut ?? 30);
  else if (l.fadeOut) b = D.fade(b, 0, l.fadeOut);
  if (l.fadeIn) b = D.fade(b, l.fadeIn, 0);
  const pk = D.peakOf(b);
  if (pk.peak > 0) b = D.scale(b, D.undb(l.gain ?? 0) / pk.peak);
  const mark = D.ms(l.at ?? 0);
  let at = l.peak ? mark - pk.at : mark;
  if (at < 0 && !l.pre) {
    // a peak-aligned layer would start before the sound does: its lead-in is cut (hits start at once)
    b = D.fade(D.slice(b, -at), 1, 0);
    at = 0;
  }
  return { buf: b, at };
}

const PUNCH: D.Comp = { thr: -14, ratio: 3, att: 6, rel: 70, knee: 6 };

/** Renders a design to a finished mono buffer; `info` says how hard the limiter worked. */
export function render(d: Design): { buf: Buf; limitDb: number } {
  const parts = d.layers.map(layerOf);
  const shift = Math.max(0, -Math.min(...parts.map(p => p.at)));
  let mix = D.zeros(1);
  for (const p of parts) mix = D.mixInto(mix, p.buf, p.at + shift);
  // the bus
  let b = D.scale(mix, 0.5 / Math.max(1e-9, D.peakOf(mix).peak));
  if (d.hp) b = D.hp(D.hp(b, d.hp), d.hp);
  if (d.lp) b = D.lp(b, d.lp);
  for (const [f, g, q] of d.eq ?? []) b = D.peq(b, f, g, q ?? 1);
  if (d.sat) b = D.saturate(b, d.sat);
  if (d.comp !== false) b = D.compress(b, d.comp ?? PUNCH);
  if (d.tail) b = D.tail(b, d.tail.sec, d.tail.mix, d.tail.damp ?? 0.4);
  b = D.trimStart(b, -40, 12);
  b = D.trimEnd(b, -62);
  if (d.len && b.length > D.ms(d.len)) b = D.slice(b, 0, D.ms(d.len));
  b = D.fade(b, 0, Math.min(d.fadeOut ?? 40, (b.length / D.SR) * 1000 * 0.5));
  // level: to the loudness target, then the ceiling (twice, the limiter costs a little loudness)
  const ceiling = d.ceiling ?? -2;
  let limitDb = 0;
  for (let pass = 0; pass < 2; pass++) {
    const l = loudness(b, d.win ?? 0.2);
    b = D.scale(b, D.undb(d.target - l));
    let over = D.db(D.peakOf(b).peak) - ceiling;
    const cap = d.maxLimit ?? 4;
    if (over > cap) {
      b = D.scale(b, D.undb(cap - over));
      over = cap;
    }
    if (over > 0) {
      limitDb = Math.max(limitDb, over);
      b = D.limit(b, ceiling, 30);
    }
  }
  const pk = D.peakOf(b).peak;
  if (D.db(pk) > ceiling) b = D.scale(b, D.undb(ceiling) / pk); // never over, whatever the limiter left
  return { buf: b, limitDb };
}
