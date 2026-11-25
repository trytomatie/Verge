// Interface juice sounds, synthesized with WebAudio (no files, so they stay out of the recorded cue list in
// audio/cues.ts): the dice landing clack, the soft "denied" tick of the action bar, an item landing in the
// bag and the level-up fanfare. They go through the sound-effects bus (this viewer's volume and mute).
import { audio, noise, sfxVolume } from '../audio/ctx.ts';
import { sfxInput } from '../audio/bank.ts';

export type JuiceSound = 'clack' | 'denied' | 'pickup' | 'fanfare';
const Z = 0.0001;
const last = new Map<JuiceSound, number>();
const COOLDOWN: Record<JuiceSound, number> = { clack: 60, denied: 120, pickup: 70, fanfare: 2000 };

function env(a: AudioContext, to: AudioNode, at: number, peak: number, att: number, len: number) {
  const g = a.createGain();
  g.gain.setValueAtTime(Z, at);
  g.gain.exponentialRampToValueAtTime(peak, at + att);
  g.gain.exponentialRampToValueAtTime(Z, at + len);
  g.connect(to);
  return g;
}

function tone(a: AudioContext, to: AudioNode, type: OscillatorType, f: number, at: number, peak: number, att: number, len: number, f2?: number) {
  const o = a.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f, at);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, at + len);
  o.connect(env(a, to, at, peak, att, len));
  o.start(at);
  o.stop(at + len + 0.05);
}

function hiss(a: AudioContext, to: AudioNode, type: BiquadFilterType, f: number, q: number, at: number, peak: number, len: number) {
  const n = noise(a), bq = a.createBiquadFilter();
  bq.type = type;
  bq.frequency.value = f;
  bq.Q.value = q;
  n.connect(bq).connect(env(a, to, at, peak, 0.001, len));
  n.start(at, Math.random());
  n.stop(at + len + 0.05);
}

const RECIPES: Record<JuiceSound, (a: AudioContext, out: AudioNode, at: number) => void> = {
  // a die settling on wood: a bright knock, a hollow body, a tiny second tap
  clack(a, out, at) {
    const p = 0.94 + Math.random() * 0.12;
    hiss(a, out, 'bandpass', 3200 * p, 3, at, 0.5, 0.025);
    tone(a, out, 'triangle', 820 * p, at, 0.22, 0.001, 0.06, 600 * p);
    tone(a, out, 'sine', 210 * p, at, 0.25, 0.002, 0.08, 150 * p);
    hiss(a, out, 'bandpass', 2600 * p, 4, at + 0.055, 0.18, 0.018);
  },
  // a soft, low double tick: "no"
  denied(a, out, at) {
    tone(a, out, 'square', 220, at, 0.07, 0.002, 0.05, 180);
    tone(a, out, 'square', 175, at + 0.07, 0.07, 0.002, 0.07, 140);
    hiss(a, out, 'lowpass', 900, 0.7, at, 0.08, 0.03);
  },
  // something dropped in the bag: a soft leather thump and a rising blip
  pickup(a, out, at) {
    hiss(a, out, 'lowpass', 700, 0.8, at, 0.25, 0.07);
    tone(a, out, 'sine', 140, at, 0.25, 0.002, 0.09, 90);
    tone(a, out, 'triangle', 660, at + 0.02, 0.12, 0.003, 0.12, 990);
  },
  // a short brass-like fanfare: a rising arpeggio, then a held major chord with a shimmer
  fanfare(a, out, at) {
    const lp = a.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1400, at);
    lp.frequency.linearRampToValueAtTime(3200, at + 0.5);
    lp.connect(out);
    [392, 523, 659].forEach((f, i) => {
      tone(a, lp, 'sawtooth', f, at + i * 0.11, 0.12, 0.01, 0.16);
      tone(a, out, 'triangle', f * 2, at + i * 0.11, 0.05, 0.005, 0.14);
    });
    const c = at + 0.36;
    [523, 659, 784, 1047].forEach(f => {
      tone(a, lp, 'sawtooth', f, c, 0.09, 0.02, 1.3);
      tone(a, lp, 'sawtooth', f * 1.004, c, 0.06, 0.02, 1.3);
    });
    tone(a, out, 'sine', 131, c, 0.18, 0.02, 1.2);
    for (let i = 0; i < 10; i++) tone(a, out, 'sine', 2093 * (1 + Math.random() * 1.5), c + 0.05 + Math.random() * 0.7, 0.03, 0.003, 0.25);
  },
};

/** Plays a juice sound now (or `delay` ms later). Muted viewers and repeats inside the cooldown skip it. */
export function juiceSound(name: JuiceSound, o: { gain?: number; delay?: number } = {}) {
  const vol = sfxVolume();
  if (!vol) return;
  const now = performance.now() + (o.delay || 0);
  if (now - (last.get(name) ?? -Infinity) < COOLDOWN[name]) return;
  last.set(name, now);
  (globalThis as { __vergeSfx?: string[] }).__vergeSfx?.push(`juice.${name}`); // the browser tests' ear
  try {
    const a = audio(), out = a.createGain();
    out.gain.value = o.gain ?? 1;
    out.connect(sfxInput());
    RECIPES[name](a, out, a.currentTime + 0.005 + (o.delay || 0) / 1000);
    setTimeout(() => out.disconnect(), (o.delay || 0) + 3000);
  } catch (e) {
    console.warn('[juice]', name, e);
  }
}
