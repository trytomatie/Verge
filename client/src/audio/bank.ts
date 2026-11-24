// The game-event sound engine: plays a named cue (audio/cues.ts) from a recorded sample when one is in
// assets/sfx/<cue>/ (listed by /assets/sfx/index.json, see tools/sfx-manifest.ts), else its synthesized
// fallback (audio/synth.ts). Each play gets a random variant (never the same twice running), a little pitch and
// level spread, a cooldown and a voice cap, a stereo place and a send to the room's reverb.
//
// The graph: voices -> pan -> sfx bus (this viewer's volume) -> compressor -> limiter -> speakers, with a send
// from each voice into a convolver whose impulse response is made here from noise (no files) and follows the
// scene's room (cues.ts spaceOf / reverbOf). UI clicks go to their own quiet bus, dry. Big impacts duck the
// ambience and voices buses (ctx.ts duck).
import { audio, duck, onSfxVolume, sfxVolume } from './ctx.ts';
import { jitter, pickVariant, reverbOf, specOf, Voices, type CueName, type Space } from './cues.ts';
import { synth } from './synth.ts';

interface Graph { a: AudioContext; input: GainNode; ui: GainNode; send: GainNode; conv: ConvolverNode; wet: GainNode }
let graph: Graph | null = null;
let space: Space = 'indoor';

function build(a: AudioContext): Graph {
  const input = a.createGain(), ui = a.createGain(), send = a.createGain(), conv = a.createConvolver(), wet = a.createGain();
  input.gain.value = sfxVolume();
  ui.gain.value = sfxVolume();
  // glue: a gentle compressor, then a fast limiter that catches what still peaks (ten hits at once)
  const comp = a.createDynamicsCompressor();
  comp.threshold.value = -20;
  comp.knee.value = 12;
  comp.ratio.value = 4;
  comp.attack.value = 0.003;
  comp.release.value = 0.2;
  const makeup = a.createGain();
  makeup.gain.value = 1.3;
  const lim = a.createDynamicsCompressor();
  lim.threshold.value = -3;
  lim.knee.value = 0;
  lim.ratio.value = 20;
  lim.attack.value = 0.001;
  lim.release.value = 0.08;
  input.connect(comp);
  send.connect(conv).connect(wet).connect(comp);
  comp.connect(makeup).connect(lim).connect(a.destination);
  ui.connect(a.destination);
  const g = { a, input, ui, send, conv, wet };
  room(g, space);
  return g;
}

function get(): Graph {
  const a = audio();
  if (!graph || graph.a !== a) graph = build(a);
  return graph;
}

onSfxVolume(v => {
  if (!graph) return;
  const t = graph.a.currentTime;
  graph.input.gain.setTargetAtTime(v, t, 0.03);
  graph.ui.gain.setTargetAtTime(v, t, 0.03);
});

/** The sound-effects bus (this viewer's volume, compressed, in the room): for the soundboard too. */
export const sfxInput = () => get().input;

/** A stereo impulse response: decaying noise that gets duller as it dies (a one-pole low-pass closing). */
function impulse(a: AudioContext, seconds: number, decay: number, damp: number) {
  const len = Math.max(1, Math.floor(a.sampleRate * seconds)), buf = a.createBuffer(2, len, a.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const x = i / len, k = 1 - damp * x * 0.95; // the filter closes over the tail
      lp += k * ((Math.random() * 2 - 1) - lp);
      d[i] = lp * (1 - x) ** decay;
    }
  }
  return buf;
}

function room(g: Graph, s: Space) {
  const r = reverbOf(s);
  g.conv.buffer = impulse(g.a, r.seconds, r.decay, r.damp);
  g.wet.gain.setTargetAtTime(r.wet, g.a.currentTime, 0.1);
}

/** The scene's room: the reverb follows it (rebuilt only on a change). */
export function setSpace(s: Space) {
  if (s === space) return;
  space = s;
  if (graph) room(graph, s);
}

/* ------------------------------------------------------------------ samples */

type Manifest = Partial<Record<string, string[]>>;
let manifest: Manifest | null = null, asked = false;
const buffers = new Map<string, (AudioBuffer | null)[]>(); // cue -> decoded variants (null while loading or broken)

function loadManifest() {
  if (asked) return;
  asked = true;
  fetch('/assets/sfx/index.json')
    .then(r => (r.ok ? r.json() : {}))
    .then((m: Manifest) => {
      manifest = m && typeof m === 'object' ? m : {};
      for (const cue of Object.keys(manifest)) decode(cue);
    })
    .catch(() => (manifest = {}));
}

function decode(cue: string) {
  const files = manifest?.[cue];
  if (!files?.length || buffers.has(cue)) return;
  const a = audio(), list: (AudioBuffer | null)[] = files.map(() => null);
  buffers.set(cue, list);
  files.forEach((f, i) =>
    fetch(`/assets/sfx/${cue}/${encodeURIComponent(f)}`)
      .then(r => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then(b => a.decodeAudioData(b))
      .then(buf => void (list[i] = buf))
      .catch(e => console.warn('[sfx] sample', cue, f, e)),
  );
}

/* --------------------------------------------------------------------- play */

const voices = new Voices(24);
const lastVariant = new Map<string, number>();

export interface PlayOpts {
  pan?: number; // -1..1
  gain?: number; // on top of the cue's level (distance, own token louder)
  at?: number; // performance.now() ms to start at (later = scheduled)
  n?: number; // dice in a roll
}

/** Plays a cue now (or at `at`). Muted viewers, cooldowns and full voice caps skip it. */
export function cue(name: CueName, o: PlayOpts = {}) {
  const vol = sfxVolume();
  if (!vol) return;
  try {
    const s = specOf(name), now = performance.now(), start = Math.max(now, o.at ?? now);
    if (!voices.start(name, s, start)) return;
    (globalThis as { __vergeSfx?: string[] }).__vergeSfx?.push(name); // test hook: browser tests set the list to hear what played
    loadManifest();
    const g = get(), a = g.a, at = a.currentTime + 0.005 + (start - now) / 1000;
    const j = jitter(s), out = a.createGain();
    out.gain.value = s.gain * j.gain * (o.gain ?? 1);
    if (s.ui) out.connect(g.ui);
    else {
      const pan = a.createStereoPanner();
      pan.pan.value = o.pan ?? 0;
      out.connect(pan).connect(g.input);
      if (s.send > 0) {
        const send = a.createGain();
        send.gain.value = s.send;
        pan.connect(send).connect(g.send);
      }
    }
    let life = s.len;
    const ready = (buffers.get(name) || []).filter((b): b is AudioBuffer => !!b);
    if (ready.length) {
      const i = pickVariant(ready.length, lastVariant.get(name) ?? -1);
      lastVariant.set(name, i);
      const src = a.createBufferSource();
      src.buffer = ready[i];
      src.playbackRate.value = j.rate;
      src.connect(out);
      src.start(at);
      life = Math.max(life, ready[i].duration / j.rate);
    } else synth(name, { a, out, at, p: j.rate, n: o.n });
    if (s.duck > 0) setTimeout(() => (duck('ambience', s.duck, 350), duck('voices', s.duck * 0.4, 250)), start - now);
    setTimeout(() => out.disconnect(), start - now + (life + 2) * 1000);
  } catch (e) {
    console.warn('[sfx]', name, e);
  }
}
