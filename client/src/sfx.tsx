// The soundboard's sounds, synthesized with WebAudio (no sound files): short retro effects the DM or the AI
// plays for everyone (server action `sfx` -> event). Volume and mute per browser (localStorage).
import { useEffect, useState } from 'react';
import { t } from '../../shared/i18n/index.ts';
import type { SfxName } from '../../shared/sfx.ts';
import { onEvent } from './net.ts';

const VOL = 'verge.sfxVol';
const read = (k: string, d: number) => {
  try {
    const v = localStorage.getItem(k);
    return v === null ? d : Number(v);
  } catch {
    return d;
  }
};
const write = (k: string, v: number) => {
  try {
    localStorage.setItem(k, String(v));
  } catch {}
};
let volume = read(VOL, 0.6); // 0 = muted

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

/** An envelope: up to `peak` in `att` s, down to silence by `len` s. */
function env(a: AudioContext, out: AudioNode, at: number, peak: number, att: number, len: number) {
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + att);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  g.connect(out);
  return g;
}

export function tone(a: AudioContext, out: AudioNode, type: OscillatorType, f: number, at: number, peak: number, att: number, len: number, f2?: number) {
  const o = a.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f, at);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, at + len);
  o.connect(env(a, out, at, peak, att, len));
  o.start(at);
  o.stop(at + len + 0.05);
  return o;
}

export function noiseHit(a: AudioContext, out: AudioNode, at: number, peak: number, len: number, filter: BiquadFilterType, f: number, f2?: number) {
  const n = noise(a), bq = a.createBiquadFilter();
  bq.type = filter;
  bq.frequency.setValueAtTime(f, at);
  if (f2) bq.frequency.exponentialRampToValueAtTime(f2, at + len);
  n.connect(bq).connect(env(a, out, at, peak, 0.005, len));
  n.start(at);
  n.stop(at + len + 0.05);
}

const SOUNDS: Record<SfxName, (a: AudioContext, out: AudioNode, at: number) => void> = {
  door(a, out, at) {
    // a creaking hinge (a wobbling low saw through a narrow band), then the thud of the door
    const o = a.createOscillator(), bq = a.createBiquadFilter(), lfo = a.createOscillator(), depth = a.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(95, at);
    o.frequency.linearRampToValueAtTime(150, at + 0.8);
    lfo.frequency.value = 23;
    depth.gain.value = 18;
    lfo.connect(depth).connect(o.frequency);
    bq.type = 'bandpass';
    bq.frequency.value = 900;
    bq.Q.value = 6;
    o.connect(bq).connect(env(a, out, at, 0.5, 0.15, 0.9));
    o.start(at), lfo.start(at), o.stop(at + 1), lfo.stop(at + 1);
    noiseHit(a, out, at + 0.95, 0.9, 0.35, 'lowpass', 300, 60);
    tone(a, out, 'sine', 70, at + 0.95, 0.6, 0.005, 0.3, 40);
  },
  thunder(a, out, at) {
    noiseHit(a, out, at, 0.7, 0.25, 'highpass', 2500); // the crack
    noiseHit(a, out, at + 0.05, 1, 2.8, 'lowpass', 500, 50); // the long rumble
    noiseHit(a, out, at + 0.6, 0.6, 1.8, 'lowpass', 220, 40);
  },
  clash(a, out, at) {
    noiseHit(a, out, at, 0.6, 0.12, 'highpass', 3000);
    for (const f of [1870, 2630, 3410, 4720]) tone(a, out, 'square', f, at, 0.07, 0.002, 0.55);
    for (const f of [2210, 3090]) tone(a, out, 'triangle', f, at + 0.09, 0.08, 0.002, 0.4);
  },
  coin(a, out, at) {
    tone(a, out, 'square', 988, at, 0.18, 0.003, 0.09);
    tone(a, out, 'square', 1319, at + 0.08, 0.18, 0.003, 0.45);
  },
  chime(a, out, at) {
    [1047, 1319, 1568, 2093].forEach((f, i) => {
      tone(a, out, 'triangle', f, at + i * 0.09, 0.2, 0.005, 1.2);
      tone(a, out, 'sine', f * 2, at + i * 0.09, 0.05, 0.005, 0.8);
    });
  },
  growl(a, out, at) {
    // a low saw, throbbing (amplitude LFO), through a closing low-pass
    const o = a.createOscillator(), bq = a.createBiquadFilter(), am = a.createGain(), lfo = a.createOscillator(), depth = a.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(68, at);
    o.frequency.linearRampToValueAtTime(52, at + 1.3);
    bq.type = 'lowpass';
    bq.frequency.setValueAtTime(700, at);
    bq.frequency.exponentialRampToValueAtTime(200, at + 1.3);
    am.gain.value = 0.6;
    lfo.frequency.value = 17;
    depth.gain.value = 0.4;
    lfo.connect(depth).connect(am.gain);
    o.connect(bq).connect(am).connect(env(a, out, at, 0.9, 0.12, 1.4));
    o.start(at), lfo.start(at), o.stop(at + 1.5), lfo.stop(at + 1.5);
    noiseHit(a, out, at, 0.25, 1.2, 'bandpass', 400, 150);
  },
  bell(a, out, at) {
    // inharmonic partials of a church bell, long decay
    for (const [k, p] of [[1, 0.3], [2, 0.15], [2.4, 0.12], [3, 0.08], [4.2, 0.05], [5.4, 0.03]] as const) tone(a, out, 'sine', 330 * k, at, p, 0.004, 2.6 / Math.sqrt(k));
  },
};

export function playSfx(name: SfxName) {
  if (!volume || !SOUNDS[name]) return;
  try {
    const a = audio();
    const out = a.createGain();
    out.gain.value = volume * 0.8;
    out.connect(a.destination);
    SOUNDS[name](a, out, a.currentTime + 0.02);
  } catch (e) {
    console.warn('[sfx]', e);
  }
}

/** Plays the sounds the table sends (mount once). */
export function useSfx() {
  useEffect(() => onEvent(e => e.type === 'sfx' && playSfx(e.name)), []);
}

/** Volume slider with mute, for the options menu and the DM settings. */
export function SoundPicker() {
  const [v, setV] = useState(volume);
  const set = (x: number) => {
    volume = x;
    setV(x);
    write(VOL, x);
  };
  return (
    <label className="row" style={{ gap: 6 }}>
      {t('set.sound')}
      <input type="range" min={0} max={1} step={0.05} value={v} onChange={e => set(Number(e.target.value))} aria-label={t('set.sound')} style={{ flex: 1, minWidth: 60 }} />
      <button type="button" className="chip" onClick={() => set(v ? 0 : 0.6)} aria-pressed={!v}>{v ? t('set.mute') : t('set.unmute')}</button>
    </label>
  );
}
