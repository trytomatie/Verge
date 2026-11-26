// The table's music and ambience on this client: state.audio (set by the DM / AI) played through three
// buses (voices, music, ambience) whose volumes each viewer sets for themselves (localStorage). Loops are
// either synthesized here (`proc:<id>`, layered generators, no files), a built-in track (`track:<id>`,
// assets/music) or an uploaded track (/c/audio/...);
// changes crossfade.
import { trackUrl, type AudioState, type Proc, type Track } from '../../../shared/audio.ts';
import { noiseHit, tone } from '../sfx.tsx';
import { audio, duckNode, noise } from './ctx.ts';

export type Channel = 'voices' | 'music' | 'ambience';
const DEFAULT: Record<Channel, number> = { voices: 0.7, music: 0.5, ambience: 0.6 };
const key = (ch: Channel) => `verge.vol.${ch}`;
function read(ch: Channel) {
  try {
    const v = localStorage.getItem(key(ch));
    return v === null ? DEFAULT[ch] : Number(v);
  } catch {
    return DEFAULT[ch];
  }
}
const vols: Record<Channel, number> = { voices: read('voices'), music: read('music'), ambience: read('ambience') };
const buses: Partial<Record<Channel, GainNode>> = {};

export const volumeOf = (ch: Channel) => vols[ch];
export const defaultVolume = (ch: Channel) => DEFAULT[ch];

/** The bus of a channel (made on first use, at this viewer's volume). */
export function bus(ch: Channel) {
  const a = audio();
  let b = buses[ch];
  if (!b || b.context !== a) {
    b = buses[ch] = a.createGain();
    b.gain.value = vols[ch];
    b.connect(duckNode(ch)); // big impacts dip it a moment (ctx.ts duck)
  }
  return b;
}

export function setVolume(ch: Channel, v: number) {
  vols[ch] = v;
  try {
    localStorage.setItem(key(ch), String(v));
  } catch {}
  const b = buses[ch];
  if (b) b.gain.setTargetAtTime(v, b.context.currentTime, 0.05);
}

/* ------------------------------------------------------------------ generators */

type Gen = (a: AudioContext, out: AudioNode) => () => void;
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
const rnd = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
/** A small repeatable hash: the same bar and step always pick the same note, so a tune repeats. */
const hash = (a: number, b: number) => ((Math.imul(a + 1, 2654435761) ^ Math.imul(b + 7, 40503)) >>> 0) % 997;

/** Calls fn(step, time) for every step of `step` s, scheduled a little ahead on the audio clock. */
function every(a: AudioContext, step: number, fn: (i: number, at: number) => void) {
  let next = a.currentTime + 0.1, i = 0;
  const tick = () => {
    if (next < a.currentTime - 0.2) next = a.currentTime + 0.05; // the tab slept: no burst of late notes
    while (next < a.currentTime + 1) fn(i++, next), (next += step);
  };
  tick();
  const id = setInterval(tick, 100);
  return () => clearInterval(id);
}

/** A held noise bed through a filter (rain, wind, the low roar of a fire). */
function noiseBed(a: AudioContext, out: AudioNode, type: BiquadFilterType, f: number, gain: number, q = 0.7) {
  const n = noise(a), bq = a.createBiquadFilter(), g = a.createGain();
  n.loop = true;
  bq.type = type;
  bq.frequency.value = f;
  bq.Q.value = q;
  g.gain.value = gain;
  n.connect(bq).connect(g).connect(out);
  n.start();
  return { bq, g, stop: () => n.stop() };
}

/** A slow wobble on a parameter. */
function lfo(a: AudioContext, param: AudioParam, rate: number, depth: number) {
  const o = a.createOscillator(), d = a.createGain();
  o.frequency.value = rate;
  d.gain.value = depth;
  o.connect(d).connect(param);
  o.start();
  return () => o.stop();
}

/** A filtered saw note (bass lines, drones). */
function sawNote(a: AudioContext, out: AudioNode, f: number, at: number, peak: number, len: number, cutoff: number) {
  const bq = a.createBiquadFilter();
  bq.type = 'lowpass';
  bq.frequency.setValueAtTime(cutoff * 2, at);
  bq.frequency.exponentialRampToValueAtTime(cutoff, at + len);
  bq.connect(out);
  tone(a, bq, 'sawtooth', f, at, peak, 0.01, len);
}

const GENS: Record<Proc, Gen> = {
  // a folk tune in D: bass on the beat, a plucked arpeggio, a melody from the pentatonic scale, a shaker
  tavern(a, out) {
    const chords: [number, boolean][] = [[50, false], [45, false], [47, true], [43, false], [50, false], [43, false], [45, false], [50, false]];
    const scale = [62, 64, 66, 69, 71, 74, 76, 78];
    return every(a, 60 / 104 / 2, (i, at) => {
      const bar = Math.floor(i / 8) % 8, s = i % 8, [root, minor] = chords[bar];
      const triad = [0, minor ? 3 : 4, 7];
      if (s === 0 || s === 4) tone(a, out, 'triangle', hz(root - 12 + (s === 4 ? 7 : 0)), at, 0.28, 0.01, 0.5);
      tone(a, out, 'square', hz(root + 12 + triad[[0, 1, 2, 1][s % 4]]), at, 0.025, 0.004, 0.22);
      const h = hash(bar, s);
      if (s % 2 === 0 || h % 3 === 0) {
        const near = scale.filter(n => triad.some(x => (n - root - x) % 12 === 0)); // chord tones on the strong steps
        const pool = s % 2 === 0 ? near : scale;
        tone(a, out, 'triangle', hz(pool[h % pool.length]), at, 0.12, 0.006, s === 6 ? 0.5 : 0.26);
      }
      if (s % 2 === 1) noiseHit(a, out, at, 0.03, 0.05, 'highpass', 6500);
    });
  },
  // a low drone that breathes, and water dripping in an echoing room
  dungeon(a, out) {
    const bq = a.createBiquadFilter(), g = a.createGain();
    bq.type = 'lowpass';
    bq.frequency.value = 170;
    g.gain.value = 0.35;
    bq.connect(g).connect(out);
    const os = [36.7, 37.1, 55].map(f => {
      const o = a.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.connect(bq);
      o.start();
      return o;
    });
    const stopLfo = lfo(a, bq.frequency, 0.06, 70);
    const echo = a.createDelay(1), fb = a.createGain();
    echo.delayTime.value = 0.33;
    fb.gain.value = 0.38;
    echo.connect(fb).connect(echo);
    echo.connect(out);
    const stopDrips = every(a, 0.25, (_, at) => {
      if (Math.random() < 0.07) {
        const f = rnd(1300, 2400);
        tone(a, echo, 'sine', f, at, 0.18, 0.002, 0.09, f * 0.45);
        tone(a, out, 'sine', f, at, 0.12, 0.002, 0.09, f * 0.45);
      }
      if (Math.random() < 0.004) noiseHit(a, out, at, 0.12, 2.5, 'lowpass', 120, 50); // something heavy, far away
    });
    return () => (os.forEach(o => o.stop()), stopLfo(), stopDrips());
  },
  // wind in the leaves, birds chirping now and then
  forest(a, out) {
    const wind = noiseBed(a, out, 'bandpass', 600, 0.16, 0.6);
    const stopLfo = lfo(a, wind.bq.frequency, 0.09, 280);
    const stopGust = lfo(a, wind.g.gain, 0.05, 0.07);
    const stopBirds = every(a, 0.2, (_, at) => {
      if (Math.random() > 0.06) return;
      const f = rnd(2300, 4200), n = 2 + Math.floor(Math.random() * 4), up = Math.random() < 0.5;
      for (let k = 0; k < n; k++) tone(a, out, 'sine', f * (1 + k * 0.03), at + k * 0.1, 0.06, 0.005, 0.07, f * (up ? 1.35 : 0.75));
    });
    return () => (wind.stop(), stopLfo(), stopGust(), stopBirds());
  },
  // war drums and a driving bass ostinato in D minor
  battle(a, out) {
    const roots = [38, 38, 34, 36], riff = [0, 0, 12, 0, 7, 0, 12, 10];
    return every(a, 60 / 140 / 4, (i, at) => {
      const s = i % 16, root = roots[Math.floor(i / 16) % 4];
      if (s === 0 || s === 6 || s === 8 || s === 11) tone(a, out, 'sine', 140, at, 0.55, 0.003, 0.28, 42);
      if (s === 4 || s === 12) (noiseHit(a, out, at, 0.28, 0.16, 'bandpass', 1800), tone(a, out, 'triangle', 190, at, 0.15, 0.002, 0.1, 120));
      if (s === 14 && Math.floor(i / 16) % 2) [0, 1].forEach(k => tone(a, out, 'sine', 110 - k * 20, at + k * 0.053, 0.3, 0.003, 0.2, 60)); // a tom fill
      if (s % 2 === 0) noiseHit(a, out, at, 0.025, 0.03, 'highpass', 8000);
      if (s % 2 === 0) sawNote(a, out, hz(root + riff[s / 2]), at, 0.13, 0.2, 500);
      if (s === 0 && Math.floor(i / 16) % 4 === 0) sawNote(a, out, hz(root + 24), at, 0.05, 1.6, 1400); // a horn-ish swell
    });
  },
  // a steady rain with drops on the roof
  rain(a, out) {
    const hiss = noiseBed(a, out, 'highpass', 500, 0.13);
    const body = noiseBed(a, out, 'lowpass', 900, 0.1);
    const stopDrops = every(a, 0.04, (_, at) => Math.random() < 0.35 && noiseHit(a, out, at + Math.random() * 0.04, rnd(0.02, 0.07), 0.02, 'bandpass', rnd(2500, 6000)));
    return () => (hiss.stop(), body.stop(), stopDrops());
  },
  // the low roar of a hearth, crackles and the odd pop
  fire(a, out) {
    const roar = noiseBed(a, out, 'lowpass', 260, 0.3);
    const stopFlicker = lfo(a, roar.g.gain, 0.4, 0.08);
    const stopCrackle = every(a, 0.035, (_, at) => {
      if (Math.random() < 0.13) noiseHit(a, out, at, rnd(0.06, 0.25), rnd(0.006, 0.025), 'bandpass', rnd(1500, 5000));
      if (Math.random() < 0.006) noiseHit(a, out, at, 0.45, 0.05, 'bandpass', 900);
    });
    return () => (roar.stop(), stopFlicker(), stopCrackle());
  },
  // two crickets out of step, a faint breeze, an owl now and then
  night(a, out) {
    const breeze = noiseBed(a, out, 'lowpass', 320, 0.05);
    const stop = every(a, 0.1, (i, at) => {
      const chirp = (f: number) => [0, 1, 2].forEach(k => tone(a, out, 'sine', f, at + k * 0.045, 0.045, 0.004, 0.03));
      if (i % 9 === 0) chirp(4400);
      if (i % 13 === 5) chirp(4900);
      if (Math.random() < 0.002) [0, 0.5].forEach(d => tone(a, out, 'triangle', 390, at + d, 0.08, 0.06, 0.4, 340));
    });
    return () => (breeze.stop(), stop());
  },
};

/* ---------------------------------------------------------------- uploaded tracks */

const buffers = new Map<string, Promise<AudioBuffer>>();
// shortcut: a track is decoded whole into memory (fine for a few minutes of music); stream through an
// <audio> element if people upload long files.
function playFile(a: AudioContext, out: AudioNode, src: string, loop: boolean) {
  let node: AudioBufferSourceNode | null = null, stopped = false;
  if (!buffers.has(src)) buffers.set(src, fetch(src).then(r => r.arrayBuffer()).then(b => a.decodeAudioData(b)));
  buffers.get(src)!.then(buf => {
    if (stopped) return;
    node = a.createBufferSource();
    node.buffer = buf;
    node.loop = loop;
    node.connect(out);
    node.start();
  }).catch(e => (buffers.delete(src), console.warn('[audio]', src, e)));
  return () => {
    stopped = true;
    node?.stop();
  };
}

/* ------------------------------------------------------------------ layers */

const FADE = 2; // s, crossfade
interface Layer { src: string; volume: number; gain: GainNode; stop: () => void }

function start(ch: Channel, tr: Track): Layer {
  const a = audio(), g = a.createGain();
  g.gain.value = 0.0001;
  g.gain.setTargetAtTime(tr.volume, a.currentTime, FADE / 4);
  g.connect(bus(ch));
  const proc = tr.src.startsWith('proc:') ? GENS[tr.src.slice(5) as Proc] : null;
  const stopGen = proc ? proc(a, g) : playFile(a, g, tr.src.startsWith('track:') ? trackUrl(tr.src) : tr.src, tr.loop);
  return {
    src: tr.src, volume: tr.volume, gain: g,
    stop() {
      g.gain.cancelScheduledValues(a.currentTime);
      g.gain.setTargetAtTime(0.0001, a.currentTime, FADE / 4);
      setTimeout(() => (stopGen(), g.disconnect()), FADE * 1000 + 300);
    },
  };
}

let music: Layer | null = null;
const ambience = new Map<string, Layer>();

const retune = (l: Layer, v: number) => {
  if (l.volume !== v) (l.volume = v), l.gain.gain.setTargetAtTime(v, l.gain.context.currentTime, 0.2);
};

/** Makes this client play what the table plays (call on every state). */
export function syncAudio(au: AudioState | undefined) {
  try {
    const m = au?.music;
    if (!m) music?.stop(), (music = null);
    else if (!music || music.src !== m.src) music?.stop(), (music = start('music', m));
    else retune(music, m.volume);
    const want = new Map((au?.ambience || []).map(x => [x.src, x]));
    for (const [src, l] of ambience) if (!want.has(src)) l.stop(), ambience.delete(src);
    for (const [src, tr] of want) {
      const l = ambience.get(src);
      if (l) retune(l, tr.volume);
      else ambience.set(src, start('ambience', tr));
    }
  } catch (e) {
    console.warn('[audio]', e);
  }
}
