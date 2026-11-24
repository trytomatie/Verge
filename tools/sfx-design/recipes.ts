// The recipes: how every game cue is layered. Each recipe gets the variant number and a seeded random source and
// returns a Design (design.ts): transient + body + weight + sweetener + short tail, per the BG3-style brief.
// Variants rotate their ingredients (rot) and jitter pitch and timing, so repeats never sound the same.
// Loudness targets are max momentary LUFS of the file; the engine's own cue gain (cues.ts specOf) comes on top.
import * as D from './dsp.ts';
import { onsetsMs, type Design, type Layer } from './design.ts';
import type { CueName, Element, Surface } from '../../client/src/audio/cues.ts';

type R = D.Rng;
type Recipe = (v: number, r: R) => Design;

/** Loudness per category: max K-weighted LUFS over 200 ms (design.ts `win`). Hits and impacts are the reference;
 *  the engine's cue gains (cues.ts) already put steps and UI far below them, so these differ only by a few dB. */
export const TARGET = {
  hit: -15, crit: -14, impact: -17, bigImpact: -16, swing: -18.5, miss: -19.5, bow: -18, charge: -18.5,
  step: -16.5, dice: -18.5, sting: -17, turn: -18.5, turnStart: -20.5, door: -17, coin: -18, down: -16, death: -16, heal: -17.5, ui: -18,
};

const rot = <T>(xs: readonly T[], v: number, off = 0): T => xs[(v + off) % xs.length];
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/* --------------------------------------------------------- synth layers */

/** The sub thump under hits: sine from f0 down to f1, decaying in `dec` s. */
const sub = (f0: number, f1: number, dec: number, gain: number, at = 0, drop = 0.06): Layer => ({ syn: D.thump(f0, f1, dec, drop), gain, at });

/** The crack in the first ms: high-passed noise. */
const crack = (r: R, gain: number, lenMs = 4, hpHz = 2500, at = 0): Layer => ({ syn: D.click(r, lenMs, hpHz), gain, at });

/** A swept band of noise whose level swells in and out (peak at `peakAt` of its length). */
function whoosh(r: R, sec: number, f0: number, f1: number, q: number, gain: number, at = 0, peakAt = 0.6, pinkish = false): Layer {
  const env = (t: number) => {
    const x = t / sec;
    return x < peakAt ? (x / peakAt) ** 2 : Math.max(0, 1 - (x - peakAt) / (1 - peakAt)) ** 1.5;
  };
  return { syn: D.noiseBand(sec, r, 'bandpass', D.glide(f0, f1, sec), q, env, pinkish), gain, at };
}

/** A riser for spell charges: level grows to the end, then a quick release. */
const rising = (sec: number, pow = 2, rel = 0.05) => (t: number) => (t < sec - rel ? (t / (sec - rel)) ** pow : Math.max(0, 1 - (t - (sec - rel)) / rel));

/** A decaying noise burst through a low-pass that closes (a roar, a blast). */
const roar = (r: R, sec: number, f0: number, f1: number, gain: number, at = 0): Layer =>
  ({ syn: D.noiseBand(sec, r, 'lowpass', D.glide(f0, f1, sec), 0.8, D.ad(0.004, sec), true), gain, at });

/** A soft warm bell note. */
const chime = (f: number, dec: number, gain: number, at = 0, ratios = [1, 2, 3, 4.2], amps = [1, 0.35, 0.15, 0.08]): Layer => ({ syn: D.bell(f, dec, ratios, amps, 0.003), gain, at });

/** Little high pings (ice tinkles, sparkles): tiny sine bells at random pitches. */
function pings(r: R, count: number, span: number, fLo: number, fHi: number, dec = 0.12): D.Buf {
  let o = D.zeros((span + dec + 0.05) * D.SR);
  for (let i = 0; i < count; i++) {
    const t = span * r() ** 1.4;
    o = D.mixInto(o, D.bell(r.range(fLo, fHi), r.range(dec * 0.5, dec), [1, 2.4], [1, 0.3], 0.001), t * D.SR, r.range(0.3, 1) * (1 - (t / span) * 0.6));
  }
  return o;
}

/** A wood block (UI clicks, dice thunks): a short two-partial knock. */
const woodblock = (f: number, dec: number, gain: number, at = 0): Layer => ({ syn: D.bell(f, dec, [1, 2.76, 5.4], [1, 0.25, 0.08], 0.0005), gain, at });

/* ----------------------------------------------------------------- melee */

const LIGHT_SWINGS = ['swing/dd-high15', 'swing/gm-knife', 'swing/sb-whip', 'swing/hk-227', 'swing/hk-115', 'swing/k-knife'];
const HEAVY_SWINGS = ['swing/dd-low31', 'swing/dd-large03', 'swing/sb-rod', 'swing/dd-normal39', 'swing/hk-spin'];

const swingLight: Recipe = (v, r) => ({
  layers: [
    { src: rot(LIGHT_SWINGS, v), semi: r.range(-1.5, 1.5), hp: 250, gain: 0, cut: 380, fadeOut: 120 },
    whoosh(r, r.range(0.16, 0.22), r.range(700, 1000), r.range(2600, 3600), 1.4, -7, r.range(0, 20)),
    { syn: D.noiseBand(0.12, r, 'highpass', 6500, 0.7, D.ad(0.05, 0.08)), gain: -16, at: 40 },
  ],
  hp: 160, lp: 14000, comp: { thr: -16, ratio: 2.5, att: 10, rel: 80 }, len: 400, fadeOut: 100, target: TARGET.swing,
});

const swingHeavy: Recipe = (v, r) => ({
  layers: [
    { src: rot(HEAVY_SWINGS, v), semi: r.range(-2.5, 0), hp: 70, gain: 0, cut: 560, fadeOut: 180 },
    whoosh(r, r.range(0.26, 0.34), r.range(250, 350), r.range(800, 1100), 0.9, -6, 0, 0.6, true),
    { syn: D.osc(0.3, D.glide(75, 52, 0.3), t => Math.sin(Math.PI * Math.min(1, t / 0.3))), gain: -14, at: 20 },
  ],
  hp: 50, lp: 12000, comp: { thr: -16, ratio: 2.5, att: 10, rel: 90 }, len: 600, fadeOut: 150, target: TARGET.swing,
});

const FLESH_BODY = ['hit/leo-flesh', 'hit/gm-gritwet', 'hit/k-punch0', 'hit/ca-punch', 'hit/sf-heavy', 'hit/gm-body'];
const CRACKS = ['hit/hk-21', 'hit/hk-115', 'hit/hk-227', 'hit/ca-slap', 'hit/hk-1152'];
const WET = ['hit/leo-wet', 'hit/leo-claw', 'poison/crab', 'hit/leo-wet', 'hit/leo-claw'];

const hitFlesh: Recipe = (v, r) => ({
  layers: [
    crack(r, -6, r.range(3, 5), 2500),
    { src: rot(CRACKS, v), hp: 1200, cut: 70, fadeOut: 40, gain: -7, peak: true, at: 2 },
    { src: rot(FLESH_BODY, v), semi: r.range(-1.5, 1), hp: 90, lp: 6000, eq: [[300, 2, 1.2]], gain: 0, peak: true, at: 5, cut: 420, fadeOut: 200 },
    { src: rot(WET, v), hp: 700, lp: 9000, cut: 200, fadeOut: 120, gain: -10, at: 3 },
    v % 2 ? { src: 'hit/dd-slash', from: 120, hp: 1500, cut: 160, gain: -12, peak: true, at: 4 } : { src: 'hit/leo-slash', from: 90, hp: 1800, cut: 160, gain: -13, peak: true, at: 4 },
    sub(r.range(95, 120), r.range(42, 50), r.range(0.14, 0.2), -7),
  ],
  hp: 30, sat: 1.6, comp: { thr: -16, ratio: 3, att: 5, rel: 70 }, tail: { sec: 0.12, mix: 0.08 }, len: 460, fadeOut: 140, target: TARGET.hit,
});

const METAL = ['metal/sm-sword', 'metal/w-sabre-norse', 'metal/w-dagger-katana', 'metal/w-seax-spear', 'metal/w-spear-katana', 'metal/k-plate0'];
const ARMOR_BODY = ['metal/dt-plate', 'metal/dt-chain', 'metal/dt-parry', 'metal/k-plate2', 'metal/sm-slam'];

const hitArmor: Recipe = (v, r) => ({
  layers: [
    crack(r, -4, 3, 4000),
    { src: rot(METAL, v), semi: r.range(-1, 1), hp: 450, gain: 0, peak: true, at: 3, cut: 520, fadeOut: 300 },
    { src: rot(ARMOR_BODY, v), hp: 150, lp: 3500, gain: -3, peak: true, at: 4, cut: 450, fadeOut: 250 },
    { src: rot(['hit/gm-body', 'hit/sf-heavy', 'hit/k-punch2'], v), lp: 2500, gain: -7, peak: true, at: 5, cut: 250 },
    chime(r.range(2400, 3400), 0.35, -17, 3, [1, 2.76, 5.4], [1, 0.4, 0.2]),
    sub(r.range(100, 120), 50, 0.14, -11),
  ],
  hp: 35, sat: 1.4, comp: { thr: -15, ratio: 4, att: 3, rel: 70 }, tail: { sec: 0.18, mix: 0.1, damp: 0.3 }, len: 720, fadeOut: 250, target: TARGET.hit,
});

const miss: Recipe = (v, r) => ({
  layers: [
    { src: rot(['swing/leo-miss', 'swing/sb-cloth', 'swing/hk-spin', 'swing/dd-normal39', 'swing/leo-attack'], v), semi: r.range(1, 3), hp: 300, gain: 0, cut: 400, fadeOut: 150 },
    whoosh(r, 0.26, r.range(2200, 2800), r.range(600, 800), 1.6, -5, 10, 0.4),
    { src: 'ui/k-cloth2', hp: 500, gain: -13, at: r.range(20, 60), cut: 200 },
  ],
  hp: 200, lp: 12000, comp: { thr: -16, ratio: 2, att: 10, rel: 80 }, len: 430, fadeOut: 140, target: TARGET.miss,
});

const crit: Recipe = (v, r) => {
  const swellAt = 70, swellLen = 380;
  return {
    layers: [
      crack(r, -2, 6, 2000),
      { src: rot(['metal/sm-sword', 'metal/w-axe-sabre', 'metal/w-mace-norse', 'metal/sm-sword', 'metal/w-seax-spear'], v), hp: 1800, cut: 140, fadeOut: 80, gain: -8, peak: true, at: 2 },
      { src: rot(['hit/gm-huge', 'boom/sm-dark', 'hit/sf-heavy', 'hit/gm-gritwet', 'hit/gm-huge'], v), lp: 6500, hp: 40, gain: 0, peak: true, at: 6, cut: 600, fadeOut: 300 },
      { src: rot(['hit/leo-flesh', 'hit/k-punch2', 'hit/ca-punch', 'hit/leo-flesh', 'hit/gm-gritwet'], v), hp: 150, gain: -5, peak: true, at: 4, cut: 350 },
      sub(r.range(80, 95), r.range(30, 36), 0.45, -4, 0, 0.12),
      { src: rot(['boom/baxter-drum', 'boom/344-038', 'boom/bottle-dist'], v), lp: 220, cut: 900, fadeOut: 500, gain: -9, peak: true, at: 8 },
      { ...chime(r.range(1900, 2600), 0.75, -15, 4, [1, 2.76, 5.4, 8.9], [1, 0.5, 0.25, 0.1]), hp: 1500 },
      // the "time-stop": a reversed-cymbal hiss and an air swell rising after the blow, then the world thumps back in
      { syn: D.noiseBand(swellLen / 1000, r, 'highpass', 2500, 0.7, t => (t / (swellLen / 1000)) ** 3), gain: -16, at: swellAt, fadeOut: 10 },
      whoosh(r, swellLen / 1000, 300, 2400, 0.8, -15, swellAt, 0.97, true),
      sub(70, 42, 0.3, -10, swellAt + swellLen),
    ],
    hp: 25, sat: 1.8, comp: { thr: -18, ratio: 4, att: 5, rel: 90 }, tail: { sec: 0.22, mix: 0.12 }, len: 1300, fadeOut: 350, target: TARGET.crit,
  };
};

const bowRelease: Recipe = (v, r) => ({
  layers: [
    { syn: D.lp(D.pluck(r.range(95, 140), 0.3, r, 0.25, 0.992), 2600), gain: -2, fadeOut: 120 },
    { syn: D.osc(0.06, D.glide(r.range(800, 1000), r.range(220, 280), 0.04), D.ad(0.001, 0.05)), gain: -8 },
    crack(r, -6, 3, 2000),
    { src: rot(['swing/gm-knife', 'swing/sb-whip', 'swing/k-knife2', 'swing/hk-227', 'swing/k-knife'], v), semi: r.range(3, 5), hp: 1500, gain: -9, at: 15, cut: 300, fadeOut: 150 },
    { src: 'arrow/k-wood4', lp: 1500, gain: -14, cut: 80 },
  ],
  hp: 60, comp: { thr: -16, ratio: 2.5, att: 4, rel: 60 }, len: 450, fadeOut: 150, target: TARGET.bow,
});

const arrowHit: Recipe = (v, r) => ({
  layers: [
    crack(r, -6, 3, 3000),
    v % 2 === 0 ? { src: 'arrow/sm-hit', gain: 0, peak: true, at: 3, cut: 420, fadeOut: 200, semi: r.range(-1, 1) } : { src: rot(['arrow/k-wood0', 'arrow/k-wood2', 'arrow/dd-wood'], v), gain: -1, peak: true, at: 3, cut: 350 },
    { src: rot(['hit/leo-flesh', 'hit/gm-gritwet', 'hit/k-punch0'], v), hp: 120, gain: -6, peak: true, at: 4, cut: 300 },
    // the shaft quivering after it sticks
    { syn: D.osc(0.3, r.range(160, 210), t => D.ad(0.005, 0.28)(t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 24 * t)), 'tri'), gain: -18, at: 20, lp: 1200 },
    sub(r.range(95, 110), 55, 0.1, -10),
  ],
  hp: 40, sat: 1.4, comp: { thr: -16, ratio: 3.5, att: 4, rel: 60 }, tail: { sec: 0.1, mix: 0.07 }, len: 460, fadeOut: 150, target: TARGET.hit,
});

/* ---------------------------------------------------------------- spells */

function charge(el: Element): Recipe {
  return (v, r) => {
    const sec = r.range(0.42, 0.56), ms = sec * 1000;
    const env = rising(sec, 2);
    const L: Layer[] = [];
    const tex = (src: string, gain: number, o: Partial<Layer> = {}): Layer => ({ src, gain, cut: ms, fadeIn: ms * 0.7, fadeOut: 50, ...o });
    switch (el) {
      case 'fire':
        L.push({ syn: D.noiseBand(sec, r, 'bandpass', D.glide(450, 2200, sec), 0.7, env, true), gain: 0 });
        L.push({ syn: D.shape(D.crackle(r, 60, sec, 1500, 7000, 3, [2, 8], 0.55), env), gain: -2 });
        L.push(tex(rot(['fire/whoosh', 'fire/flamer'], v), -5, { from: 100, hp: 250 }));
        break;
      case 'cold':
        L.push({ syn: D.osc(sec, D.glide(r.range(1100, 1300), r.range(2300, 2600), sec), env), gain: -10 });
        L.push({ syn: D.shape(pings(r, 26, sec, 3000, 8000, 0.1), t => 0.3 + 0.7 * env(t)), gain: -6 });
        L.push({ syn: D.noiseBand(sec, r, 'bandpass', D.glide(3000, 7000, sec), 1.2, env), gain: -6 });
        L.push(tex(rot(['cold/dd-cast', 'cold/ss-buff'], v), -3));
        break;
      case 'lightning':
        L.push({ syn: D.bp(D.osc(sec, D.glide(55, 110, sec), env, 'saw'), 1800, 0.8), gain: -4 });
        L.push({ syn: D.shape(D.crackle(r, 70, sec, 2000, 9000, 2, [1, 4], 0.5), env), gain: -3 });
        L.push(tex(rot(['light/dd-cast', 'light/zap'], v), -5));
        break;
      case 'thunder':
        L.push({ syn: D.noiseBand(sec, r, 'lowpass', D.glide(90, 380, sec), 0.9, env, true), gain: 0 });
        L.push({ syn: D.osc(sec, D.glide(38, 70, sec), env), gain: -3 });
        L.push(tex('boom/thunder-roll', -5, { from: 200 }));
        L.push({ syn: D.noiseBand(sec, r, 'highpass', 5000, 0.7, env), gain: -18 });
        break;
      case 'acid':
        L.push({ syn: D.noiseBand(sec, r, 'bandpass', D.glide(3500, 8000, sec), 0.9, env), gain: -4 });
        L.push({ syn: D.shape(D.bubbles(r, 24, sec, 500, 1400), t => 0.2 + 0.8 * env(t)), gain: -3 });
        L.push(tex('acid/sizzle', -4));
        break;
      case 'poison':
        L.push({ syn: D.shape(D.bubbles(r, 22, sec, 180, 520), t => 0.2 + 0.8 * env(t)), gain: 0 });
        L.push({ syn: D.warp(D.lp(D.osc(sec, D.glide(85, 140, sec), env, 'tri'), 900), 7, 2, 0.4), gain: -6 });
        L.push(tex('poison/leo', -5, { rev: true, trim: false }));
        L.push({ syn: D.noiseBand(sec, r, 'bandpass', D.glide(1500, 3500, sec), 1, env), gain: -14 });
        break;
      case 'necrotic':
        L.push(tex(rot(['dark/summon', 'dark/rw-energy'], v), 0, { rev: true, trim: false, lp: 3000 }));
        L.push({ syn: D.lp(D.osc(sec, D.glide(55, 82, sec), env, 'saw'), 700), gain: -4 });
        L.push({ syn: D.noiseBand(sec, r, 'bandpass', D.glide(900, 1600, sec), 5, env), gain: -9 });
        break;
      case 'radiant':
        L.push({ syn: D.shape(D.choir(hz(rot([69, 71, 72, 74, 67], v)), sec, r, sec * 0.6), env), gain: -2 });
        L.push({ syn: D.osc(sec, D.glide(880, 1760, sec), env), gain: -12 });
        L.push(tex('light-holy/harp', -4));
        L.push({ syn: D.shape(pings(r, 16, sec, 4000, 9000, 0.15), env), gain: -10 });
        break;
      case 'force':
        L.push(tex('force/push', 0, { rev: true, trim: false }));
        L.push({ syn: D.osc(sec, D.glide(110, 360, sec), env), gain: -4 });
        L.push({ syn: D.noiseBand(sec, r, 'bandpass', D.glide(400, 2600, sec), 1, env), gain: -6 });
        break;
      case 'psychic':
        L.push(tex('psy/shimmer', -2, { lp: 9000 }));
        L.push({ syn: D.warp(D.osc(sec, D.glide(600, 1250, sec), env), 6, 2.5, 0.5), gain: -6 });
        L.push({ syn: D.ringmod(D.osc(sec, D.glide(300, 640, sec), env, 'tri'), 37, 0.8), gain: -10 });
        break;
      case 'healing':
        L.push(tex('light-holy/harp', -2, { semi: 2 }));
        L.push({ syn: D.shape(D.choir(hz(rot([60, 62, 64, 65, 67], v)), sec, r, sec * 0.6, [[600, 1], [1000, 0.5], [2600, 0.2]]), env), gain: -4 });
        L.push({ syn: D.shape(pings(r, 12, sec, 2500, 6000, 0.2), env), gain: -10 });
        break;
    }
    return { layers: L, hp: el === 'thunder' ? 35 : 90, lp: 15000, comp: { thr: -18, ratio: 2.5, att: 15, rel: 100 }, len: ms + 60, fadeOut: 50, target: TARGET.charge };
  };
}

function impact(el: Element): Recipe {
  return (v, r) => {
    const L: Layer[] = [];
    let target = TARGET.impact, len = 1100, tail: Design['tail'] = { sec: 0.18, mix: 0.1 };
    switch (el) {
      case 'fire':
        L.push(crack(r, -5, 5, 2000));
        L.push({ src: rot(['fire/leo-explosion', 'fire/lent-1', 'fire/lent-3', 'fire/lent-5', 'fire/oga-6'], v), gain: 0, peak: true, at: 25, cut: 900, fadeOut: 400, hp: 40 });
        L.push(roar(r, 0.6, 2400, 280, -4, 2));
        L.push({ syn: D.crackle(r, 34, 0.75, 1500, 6000, 3, [2, 10], 1.6), gain: -8, at: 40 });
        L.push(sub(r.range(75, 90), 36, 0.4, -5, 0, 0.1));
        break;
      case 'cold':
        L.push(crack(r, -4, 3, 4000));
        L.push({ src: rot(['cold/shatter', 'cold/crystal', 'cold/leo-explosion', 'cold/lent-1', 'cold/lent-5'], v), gain: 0, peak: true, at: 6, cut: 800, fadeOut: 350, hp: 200 });
        L.push({ src: rot(['cold/dd-impact', 'cold/leo-explosion', 'cold/crystal'], v + 1), gain: -6, at: 0, cut: 700, hp: 300 });
        L.push({ syn: pings(r, 30, 0.6, 2800, 9000, 0.14), gain: -7, at: 30 });
        L.push({ syn: D.noiseBand(0.4, r, 'highpass', 5000, 0.7, D.ad(0.003, 0.35)), gain: -16 });
        L.push(sub(95, 46, 0.18, -8));
        break;
      case 'lightning':
        L.push(crack(r, 0, 2, 1500));
        L.push({ syn: D.noiseBand(0.04, r, 'highpass', 800, 0.7, D.ad(0.0005, 0.035)), gain: -3 });
        L.push({ src: rot(['light/dd-impact', 'light/gm-surge', 'light/lent-1', 'light/dd-impact', 'light/lent-4'], v), gain: -2, hp: 150, eq: [[3000, 3, 0.8]], peak: true, at: 4, cut: 900, fadeOut: 400 });
        L.push({ syn: D.crackle(r, 110, 0.6, 2000, 10000, 2, [1, 4], 1.3), gain: -2, at: 15 });
        L.push({ src: 'light/zap', hp: 1500, gain: -5, at: 25, cut: 600 });
        L.push(sub(70, 34, 0.3, -7));
        target = TARGET.bigImpact;
        break;
      case 'thunder':
        L.push(crack(r, -2, 4, 1500));
        L.push({ src: 'thunder/leo', gain: -2, peak: true, at: 30, cut: 1800, fadeOut: 900 });
        L.push({ src: rot(['boom/bottle-dist', 'boom/baxter-drum', 'boom/344-038'], v), lp: 400, gain: 0, peak: true, at: 10, cut: 1800, fadeOut: 1000 });
        L.push(sub(r.range(52, 60), 26, 1.2, -3, 0, 0.2));
        L.push({ syn: D.noiseBand(1.6, r, 'lowpass', 220, 0.8, D.ad(0.02, 1.5), true), gain: -6 });
        target = TARGET.bigImpact;
        len = 2100;
        tail = { sec: 0.3, mix: 0.12, damp: 0.6 };
        break;
      case 'acid':
        L.push(crack(r, -9, 3, 3000));
        L.push({ src: rot(['acid/splash', 'acid/water-low'], v), gain: 0, peak: true, at: 10, cut: 600, fadeOut: 300, hp: 120 });
        L.push({ src: rot(['acid/sizzle', 'acid/pan'], v), gain: -3, at: 30, cut: 900, fadeOut: 500, hp: 1500 });
        L.push({ syn: D.bubbles(r, 26, 0.7, 400, 1500), gain: -6, at: 40 });
        L.push(sub(120, 60, 0.1, -8));
        break;
      case 'poison':
        L.push({ src: rot(['poison/slime1', 'poison/slime3', 'poison/crab', 'hit/leo-wet', 'poison/slime1'], v), gain: 0, peak: true, at: 8, cut: 500, fadeOut: 250, hp: 120 });
        L.push({ src: 'poison/leo', gain: -3, at: 0, cut: 900, fadeOut: 450, semi: r.range(-2, 1) });
        L.push({ syn: D.bubbles(r, 18, 0.6, 160, 450), gain: -5, at: 30 });
        L.push({ syn: D.noiseBand(0.7, r, 'bandpass', 2800, 0.7, D.ad(0.05, 0.6)), gain: -14, at: 20 });
        L.push(sub(110, 55, 0.12, -7));
        break;
      case 'necrotic': {
        const suck = r.range(110, 150);
        L.push({ src: rot(['dark/rw-energy', 'dark/summon', 'dark/lifetap'], v), rev: true, trim: false, lp: 2500, cut: suck, fadeOut: 8, gain: -6 });
        L.push(sub(r.range(66, 76), 38, 0.38, -3, suck, 0.08));
        L.push({ src: 'boom/dd-creation', eq: [[320, 6, 2.5]], lp: 900, gain: -3, peak: true, at: suck + 4, cut: 700, fadeOut: 350 });
        L.push({ src: rot(['dark/lifetap', 'dark/leo-debuff', 'dark/rw-energy'], v + 1), lp: 3500, hp: 150, gain: -8, at: suck + 10, cut: 800, fadeOut: 500 });
        L.push({ syn: D.lp(D.osc(0.9, D.glide(62, 48, 0.9), D.ad(0.05, 0.8), 'saw'), 400), gain: -12, at: suck });
        break;
      }
      case 'radiant': {
        const root = hz(rot([81, 83, 84, 86, 79], v));
        L.push(crack(r, -12, 3, 5000));
        L.push(chime(root, 0.9, -2, 0, [1, 2, 3, 4.2, 5.4], [1, 0.4, 0.2, 0.1, 0.05]));
        L.push(chime(root * 1.5, 0.7, -8, 18));
        L.push({ src: 'light-holy/bells', gain: -6, at: 10, cut: 900, fadeOut: 500, hp: 400 });
        L.push({ syn: D.choir(root / 2, 1.0, r, 0.06), gain: -6, at: 5 });
        L.push({ syn: D.choir((root / 2) * 1.26, 1.0, r, 0.08), gain: -10, at: 5 });
        L.push({ syn: pings(r, 18, 0.6, 5000, 11000, 0.15), gain: -12, at: 20 });
        L.push(sub(90, 50, 0.25, -10));
        tail = { sec: 0.25, mix: 0.12, damp: 0.25 };
        break;
      }
      case 'force':
        L.push(crack(r, -3, 4, 2000));
        L.push({ src: rot(['boom/sm-dark', 'hit/gm-huge', 'boom/dd-explosion', 'boom/sm-dark', 'hit/gm-huge'], v), gain: 0, peak: true, at: 6, cut: 650, fadeOut: 300, lp: 7000 });
        L.push(sub(r.range(130, 150), 40, 0.26, -5, 0, 0.05));
        L.push({ syn: D.noiseBand(0.09, r, 'lowpass', 2200, 0.7, D.ad(0.001, 0.08)), gain: -6 });
        L.push({ src: 'force/doppler', gain: -12, at: 10, cut: 500, hp: 300 });
        target = TARGET.bigImpact;
        len = 800;
        break;
      case 'psychic': {
        const f = r.range(700, 900);
        L.push(crack(r, -12, 3, 4000));
        L.push({ src: 'psy/shimmer', gain: -2, cut: 900, fadeOut: 500, fadeIn: 10 });
        L.push({ syn: D.warp(D.mixInto(D.bell(f, 0.8), D.bell(f * 1.031, 0.8), 0, 0.8), 5.5, 3, 0.5), gain: -3 });
        L.push({ src: rot(['psy/teleport', 'psy/leo-absorb'], v), gain: -7, at: 10, cut: 800, fadeOut: 400 });
        L.push({ syn: D.ringmod(D.bell(f / 2, 0.6, [1, 1.5, 2.3]), 31), gain: -10 });
        L.push(sub(100, 52, 0.18, -10));
        break;
      }
      case 'healing':
        return heal(v + 2, r);
    }
    return { layers: L, hp: 25, sat: 1.3, comp: { thr: -17, ratio: 3, att: 5, rel: 90 }, tail, len, fadeOut: len * 0.35, target };
  };
}

/** The heal: a warm rising chime arpeggio with a soft shimmer, no sub. */
const heal: Recipe = (v, r) => {
  const root = rot([72, 74, 76, 77, 79], v), steps = rot([[0, 4, 7, 12], [0, 7, 12, 16], [0, 4, 9, 12], [0, 5, 9, 12], [0, 4, 7, 11]], v);
  const gap = r.range(55, 75);
  return {
    layers: [
      ...steps.map((s, i) => chime(hz(root + s), 0.9 - i * 0.1, -3 - i * 0.5, i * gap)),
      { src: rot(['heal/lent-2', 'heal/lent-6', 'heal/lent-8', 'heal/lent-13', 'heal/leo-heal'], v), gain: -6, at: 15, cut: 1000, fadeOut: 500, hp: 300 },
      { syn: D.choir(hz(root - 12), 1.0, r, 0.25, [[600, 1], [1000, 0.5], [2600, 0.2]]), gain: -10 },
      { syn: D.osc(0.5, D.glide(hz(root), hz(root + 12), 0.5), rising(0.5, 1.5, 0.1)), gain: -16 },
    ],
    hp: 120, lp: 14000, comp: { thr: -18, ratio: 2, att: 15, rel: 120 }, tail: { sec: 0.25, mix: 0.12, damp: 0.25 }, len: 1300, fadeOut: 500, target: TARGET.heal,
  };
};

/* -------------------------------------------------------------- footsteps */

function step(s: Surface): Recipe {
  return (v, r) => {
    const L: Layer[] = [];
    let len = 240, tail: Design['tail'];
    switch (s) {
      case 'stone':
        L.push({ src: rot(['step/k-concrete1', 'step/leo-rock', 'step/k-concrete2', 'step/k-rpg2', 'step/k-concrete3'], v), hp: 80, gain: 0, semi: r.range(-1, 1) });
        L.push(crack(r, -9, 2, 2500, 1));
        L.push({ syn: D.noiseBand(0.05, r, 'bandpass', 3200, 1.5, D.ad(0.002, 0.045)), gain: -16, at: 4 });
        L.push({ syn: D.crackle(r, 8, 0.05, 2500, 6000, 3, [1, 3]), gain: -15, at: 6 });
        L.push(sub(160, 90, 0.05, -12));
        tail = { sec: 0.15, mix: 0.12, damp: 0.3 };
        break;
      case 'wood':
        L.push({ src: rot(['step/leo-wood', 'step/woodcrouch3', 'step/k-rpg0', 'step/woodcrouch5', 'step/k-rpg8'], v), hp: 70, eq: [[220, 4, 2.5]], gain: 0, semi: r.range(-1, 1) });
        L.push(woodblock(r.range(240, 330), 0.08, -7, 1));
        L.push(crack(r, -16, 2, 3000));
        len = 260;
        break;
      case 'dirt':
        L.push(v % 2 ? { src: rot(['step/ground3', 'step/ground5'], v), hp: 70, gain: 0 } : { src: 'step/gravel', hit: v * 2 + 1, len: 260, hp: 70, gain: 0 });
        L.push({ syn: D.crackle(r, 14, 0.07, 1500, 5000, 3, [1, 4]), gain: -13, at: 3 });
        L.push(sub(130, 75, 0.06, -12));
        len = 250;
        break;
      case 'grass':
        L.push({ src: rot(['step/k-grass0', 'step/leo-grass', 'step/k-grass1', 'step/grass-ryk', 'step/k-grass3'], v), hp: 90, gain: 0 });
        L.push({ src: 'step/leaves', hit: v * 3 + 2, len: 200, hp: 1500, gain: -10 });
        L.push({ syn: D.noiseBand(0.09, r, 'highpass', 3000, 0.7, D.ad(0.01, 0.08)), gain: -18 });
        L.push(sub(120, 70, 0.05, -14));
        len = 280;
        break;
      case 'water':
        L.push(v % 2 ? { src: 'step/leo-water', hp: 100, gain: 0, semi: r.range(-1.5, 1.5) } : { src: 'step/puddle', hit: v + 1, len: 380, hp: 100, gain: 0 });
        L.push({ syn: D.noiseBand(0.2, r, 'bandpass', D.glide(1800, 700, 0.2), 1.2, D.ad(0.005, 0.18)), gain: -10 });
        L.push({ syn: D.bubbles(r, 4, 0.12, 900, 1800), gain: -14, at: 30 });
        L.push(sub(110, 60, 0.06, -12));
        len = 380;
        break;
    }
    return { layers: L, hp: 50, lp: 11000, comp: { thr: -18, ratio: 2.5, att: 3, rel: 50 }, tail, len, fadeOut: len * 0.4, target: TARGET.step, win: 0.1 };
  };
}

/* ------------------------------------------------------------------ table */

const DICE_ROLLS = ['dice/1d20', 'dice/2d20', 'dice/wood2', 'dice/1d6', 'dice/cb-board', 'dice/1d12', 'dice/2d6', 'dice/gk-9', 'dice/1d8', 'dice/1d10'];

const diceRoll: Recipe = (v, r) => {
  const main = rot(DICE_ROLLS, v), second = rot(DICE_ROLLS, v, 5);
  const hits = onsetsMs(main), land = Math.min(700, hits.at(-1) ?? 0);
  return {
    layers: [
      { src: main, hp: 150, gain: 0, cut: 900, fadeOut: 250 },
      { src: second, hp: 200, gain: -8, at: r.range(30, 90), cut: 700, fadeOut: 250 },
      woodblock(r.range(170, 230), 0.07, -10, land),
      sub(150, 90, 0.07, -14, land),
    ],
    hp: 80, comp: { thr: -20, ratio: 2.5, att: 3, rel: 60 }, len: 950, fadeOut: 250, target: TARGET.dice, maxLimit: 6,
  };
};

const nat20: Recipe = (v, r) => {
  const root = rot([72, 74, 76, 71, 73], v), gap = r.range(60, 80);
  const arp = [0, 4, 7, 12, 16];
  return {
    layers: [
      { src: rot(['dice/gk-9', 'dice/cb-board', 'dice/wood2'], v), cut: 120, hp: 300, gain: -6 },
      ...arp.map((s, i) => chime(hz(root + s), 1.1, -2 - i * 0.4, 30 + i * gap, [1, 2, 3, 4.2, 5.4], [1, 0.4, 0.2, 0.1, 0.05])),
      { syn: D.choir(hz(root - 12), 1.3, r, 0.12), gain: -7, at: 30 + 3 * gap },
      { syn: D.choir(hz(root - 5), 1.3, r, 0.12), gain: -10, at: 30 + 3 * gap },
      { syn: pings(r, 20, 0.8, 5000, 11000, 0.15), gain: -12, at: 30 + 2 * gap },
      { src: 'light-holy/harp', gain: -10, at: 20, cut: 700, fadeOut: 300, semi: root - 72 },
      sub(80, 45, 0.6, -9, 30 + 3 * gap, 0.1),
    ],
    hp: 60, comp: { thr: -18, ratio: 2, att: 15, rel: 150 }, tail: { sec: 0.3, mix: 0.12, damp: 0.2 }, len: 1550, fadeOut: 600, target: TARGET.sting,
  };
};

const nat1: Recipe = (v, r) => {
  const a = hz(rot([55, 54, 56, 53, 55], v)), wobble = r.range(4, 6);
  const tone = (f0: number, f1: number, sec: number) =>
    D.lp(D.osc(sec, t => D.glide(f0, f1, sec)(t) * (1 + 0.012 * Math.sin(2 * Math.PI * wobble * t)), D.ad(0.02, sec), 'saw'), t => 1400 - 900 * Math.min(1, t / sec));
  return {
    layers: [
      { src: rot(['arrow/k-wood2', 'arrow/k-wood0', 'dice/gk-9'], v), lp: 900, cut: 150, gain: -3 },
      sub(140, 70, 0.15, -5),
      { syn: tone(a, a * 0.94, 0.28), gain: -4, at: 60 },
      { syn: tone(a * 0.84, a * 0.62, 0.8), gain: -4, at: 360 },
      sub(90, 45, 0.3, -9, 360),
    ],
    hp: 50, comp: { thr: -18, ratio: 2, att: 10, rel: 120 }, tail: { sec: 0.2, mix: 0.08 }, len: 1300, fadeOut: 450, target: TARGET.sting - 1,
  };
};

const turnMine: Recipe = (v, r) => {
  const root = hz(rot([79, 77, 81, 76, 78], v));
  return {
    layers: [
      chime(root, 1.1, 0),
      chime(root * 1.5, 1.0, -2, r.range(110, 140)),
      { syn: D.choir(root / 4, 1.2, r, 0.2), gain: -16, at: 20 },
      { syn: D.noiseBand(0.6, r, 'highpass', 7000, 0.7, D.ad(0.1, 0.5)), gain: -24 },
    ],
    hp: 150, comp: { thr: -18, ratio: 2, att: 10, rel: 150 }, tail: { sec: 0.3, mix: 0.12, damp: 0.25 }, len: 1300, fadeOut: 500, target: TARGET.turn,
  };
};

const turnStart: Recipe = (v, r) => {
  const root = hz(rot([74, 72, 76, 73, 75], v));
  return {
    layers: [chime(root, 0.7, 0), chime(root * 2, 0.4, -14, 2), { syn: D.choir(root / 2, 0.5, r, 0.05), gain: -20 }],
    hp: 200, comp: false, tail: { sec: 0.25, mix: 0.1, damp: 0.3 }, len: 750, fadeOut: 300, target: TARGET.turnStart,
  };
};

const door: Recipe = (v, r) => {
  const thudAt = r.range(380, 520);
  return {
    layers: [
      { src: rot(['door/k-creak1', 'door/k-open1', 'door/k-creak2', 'door/k-open2', 'door/k-creak3'], v), hp: 200, gain: -2, cut: thudAt + 60, fadeOut: 80, semi: r.range(-1.5, 0.5) },
      { src: rot(['door/k-latch', 'door/handle'], v), hp: 400, gain: -10, cut: 200 },
      { src: rot(['door/k-close2', 'door/k-close4', 'arrow/k-wood0'], v), gain: 0, peak: true, at: thudAt, cut: 450, fadeOut: 250 },
      sub(95, 50, 0.16, -6, thudAt),
    ],
    hp: 40, sat: 1.2, comp: { thr: -17, ratio: 3, att: 5, rel: 80 }, tail: { sec: 0.18, mix: 0.1 }, len: 1000, fadeOut: 300, target: TARGET.door,
  };
};

const coin: Recipe = (v, r) => ({
  layers: [
    { src: rot(['coin/cb-9', 'coin/cb-falling', 'coin/k-handle', 'coin/oga-1', 'coin/oga-3'], v), hp: 600, gain: 0, cut: 650, fadeOut: 250 },
    { src: rot(['coin/cb-many', 'coin/cb-handling', 'coin/ew-jingle', 'coin/k-handle2'], v), hp: 1500, gain: -6, at: r.range(10, 50), cut: 500, fadeOut: 250 },
    chime(r.range(3000, 3400), 0.25, -13, 5, [1, 2.76], [1, 0.3]),
    chime(r.range(4000, 4400), 0.2, -15, r.range(50, 90), [1, 2.76], [1, 0.3]),
  ],
  hp: 300, lp: 15000, comp: { thr: -18, ratio: 2.5, att: 3, rel: 60 }, len: 700, fadeOut: 250, target: TARGET.coin,
});

const BODY = ['body/sm-drop', 'hit/ca-slam', 'hit/k-soft0', 'body/sm-drop', 'hit/k-soft3'];

function bodyFall(v: number, r: R, at = 0): Layer[] {
  return [
    { src: rot(BODY, v), gain: 0, at, cut: 700, fadeOut: 350, lp: 6000 },
    { src: 'metal/gear', gain: -9, at: at + r.range(10, 30), cut: 500, hp: 300 },
    sub(r.range(75, 85), 36, 0.32, -2, at, 0.08),
    { src: rot(['hit/k-soft3', 'body/k-drop', 'hit/k-soft0'], v + 1), gain: -11, at: at + r.range(120, 180), cut: 250, lp: 4000 },
  ];
}

const down: Recipe = (v, r) => ({ layers: bodyFall(v, r), hp: 30, sat: 1.4, comp: { thr: -17, ratio: 3, att: 5, rel: 90 }, tail: { sec: 0.15, mix: 0.08 }, len: 1100, fadeOut: 400, target: TARGET.down });

const death: Recipe = (v, r) => {
  const fall = r.range(260, 360);
  return {
    layers: [
      { src: rot(['voice/human3', 'voice/human6', 'voice/human7', 'voice/grunt4', 'voice/orc-injured'], v), gain: -2, lp: 7000, hp: 90, cut: fall + 250, fadeOut: 200 },
      ...bodyFall(v, r, fall),
      { syn: D.lp(D.mixInto(D.osc(1.1, 48, () => 1), D.pink(1.1, r), 0, 0.6), 160), env: t => Math.sin(Math.PI * Math.min(1, t / 1.1)) ** 2, gain: -21, at: fall },
    ],
    hp: 30, sat: 1.3, comp: { thr: -17, ratio: 3, att: 5, rel: 100 }, tail: { sec: 0.2, mix: 0.1 }, len: 2000, fadeOut: 700, target: TARGET.death,
  };
};

/* --------------------------------------------------------------------- UI */

const uiClick: Recipe = (v, r) => ({
  layers: [
    { src: rot(['ui/backgammon', 'ui/placing', 'ui/k-click1', 'ui/k-click3', 'ui/k-select2'], v), hp: 250, lp: 5000, gain: -2, cut: 80, fadeOut: 40 },
    { syn: D.bell(r.range(650, 950), 0.04, [1, 2.76], [1, 0.12], 0.0005), gain: -3 },
    sub(320, 200, 0.03, -12),
  ],
  hp: 150, lp: 6000, eq: [[3000, -6, 0.8]], comp: false, len: 100, fadeOut: 40, target: TARGET.ui, ceiling: -3, maxLimit: 0,
});

function uiPanel(open: boolean): Recipe {
  return (v, r) => {
    const f = r.range(520, 700), hi = f * 1.335;
    return {
      layers: [
        woodblock(open ? f : hi, 0.05, -2),
        woodblock(open ? hi : f, 0.06, -3, r.range(40, 55)),
        { src: open ? rot(['ui/k-bookopen', 'ui/page', 'ui/k-bookflip1', 'ui/k-cloth2'], v) : rot(['ui/k-bookclose', 'ui/k-cloth2', 'ui/page'], v), hp: 300, lp: 6000, gain: -8, cut: 220, fadeOut: 120 },
        whoosh(r, 0.15, open ? 800 : 2400, open ? 2400 : 800, 1, -16, 0, open ? 0.7 : 0.3),
      ],
      hp: 150, lp: 7000, eq: [[3200, -3, 1]], comp: false, len: 260, fadeOut: 100, target: TARGET.ui, ceiling: -3, maxLimit: 0,
    };
  };
}

/* ---------------------------------------------------------------- the list */

const SPELLS = Object.fromEntries(
  (['fire', 'cold', 'lightning', 'thunder', 'acid', 'poison', 'necrotic', 'radiant', 'force', 'psychic', 'healing'] as Element[]).flatMap(e => [
    [`spell.charge.${e}`, charge(e)],
    [`spell.impact.${e}`, impact(e)],
  ]),
);
const STEPS = Object.fromEntries((['stone', 'wood', 'dirt', 'grass', 'water'] as Surface[]).map(s => [`step.${s}`, step(s)]));

export const RECIPES: Record<CueName, Recipe> = {
  'swing.light': swingLight, 'swing.heavy': swingHeavy, 'hit.flesh': hitFlesh, 'hit.armor': hitArmor, miss, crit,
  'bow.release': bowRelease, 'arrow.hit': arrowHit,
  ...(SPELLS as Record<`spell.${'charge' | 'impact'}.${Element}`, Recipe>),
  ...(STEPS as Record<`step.${Surface}`, Recipe>),
  'dice.roll': diceRoll, 'dice.nat20': nat20, 'dice.nat1': nat1, 'turn.mine': turnMine, 'turn.start': turnStart,
  down, death, door, coin, heal, 'ui.click': uiClick, 'ui.open': uiPanel(true), 'ui.close': uiPanel(false),
};

/** Variants rendered per cue. */
export const VARIANTS = 5;
