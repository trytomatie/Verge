// The one AudioContext of this page, a shared white-noise buffer, this viewer's sound-effects volume, and the
// duck stages the music / ambience / voices buses run through (big impacts dip them for a moment). No imports
// from the other audio files, so mixer.ts, sfx.tsx and bank.ts can all use it without an import cycle.

let ctx: AudioContext | null = null;
export function audio() {
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume(); // browsers start it suspended until a click
  return ctx;
}

/** White noise, 2 s, made once per context. */
let noiseBuf: AudioBuffer | null = null;
export function noise(a: AudioContext) {
  if (!noiseBuf || noiseBuf.sampleRate !== a.sampleRate) {
    noiseBuf = a.createBuffer(1, a.sampleRate * 2, a.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const s = a.createBufferSource();
  s.buffer = noiseBuf;
  return s;
}

/* ------------------------------------------------------------ sound effects volume */

const VOL = 'verge.sfxVol';
function readVol() {
  try {
    const v = localStorage.getItem(VOL);
    return v === null ? 0.6 : Number(v);
  } catch {
    return 0.6;
  }
}
let volume = readVol(); // 0 = muted
const listeners = new Set<(v: number) => void>();
export const sfxVolume = () => volume;
export function setSfxVolume(v: number) {
  volume = v;
  try {
    localStorage.setItem(VOL, String(v));
  } catch {}
  listeners.forEach(f => f(v));
}
export function onSfxVolume(f: (v: number) => void) {
  listeners.add(f);
  return () => void listeners.delete(f);
}

/* ------------------------------------------------------------------- ducking */

const ducks = new Map<string, GainNode>();
/** The duck stage of a bus (made on first use): the bus connects to this, this to the speakers. */
export function duckNode(ch: string) {
  const a = audio();
  let d = ducks.get(ch);
  if (!d || d.context !== a) {
    d = a.createGain();
    d.connect(a.destination);
    ducks.set(ch, d);
  }
  return d;
}

/** Dips a bus to `1 - depth` quickly, holds `ms`, then lets it come back. Only buses already playing. */
export function duck(ch: string, depth: number, ms: number) {
  const d = ducks.get(ch);
  if (!d) return;
  const t = d.context.currentTime, g = d.gain;
  g.cancelScheduledValues(t);
  g.setValueAtTime(g.value, t);
  g.linearRampToValueAtTime(Math.max(0.05, 1 - depth), t + 0.03);
  g.setTargetAtTime(1, t + 0.03 + ms / 1000, 0.25);
}
