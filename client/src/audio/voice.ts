// Undertale-style speech blips: one short synthesized beep per letter while a line types itself in, in the
// speaker's voice (shared/audio.ts: pitch, waveform, speed). Played on the "voices" bus.
import { defaultVoice, NARRATOR, voiceOf, type Voice } from '../../../shared/audio.ts';
import type { GameState, Id } from '../../../shared/types.ts';
import { audio, noiseHit, tone } from '../sfx.tsx';
import { bus, volumeOf } from './mixer.ts';

const LETTER = /[\p{L}\p{N}]/u;
const NARR_KEY = 'verge.narratorVoice';

/** The voice of whoever stands on this token (a plain marker: from its name). */
export function tokenVoice(s: GameState, tokenId: Id | undefined, name = ''): Voice {
  const tk = tokenId ? s.scenes[s.activeScene]?.tokens[tokenId] : undefined;
  const c = tk?.charId ? s.characters[tk.charId] : undefined;
  return c ? voiceOf(s, c) : defaultVoice(tk?.name || name);
}

/** One blip at audio time `at` (default: now). */
export function blip(v: Voice, at?: number, pitchMul = 1) {
  if (!volumeOf('voices')) return;
  try {
    const a = audio(), out = bus('voices'), t = at ?? a.currentTime + 0.01;
    const f = v.pitch * pitchMul * (1 + (Math.random() - 0.5) * 0.05);
    if (v.wave === 'noise') noiseHit(a, out, t, 0.5, 0.05, 'bandpass', Math.min(9000, f * 4));
    else tone(a, out, v.wave, f, t, v.wave === 'triangle' ? 0.3 : 0.13, 0.004, 0.055);
  } catch (e) {
    console.warn('[voice]', e);
  }
}

const gapMs = (v: Voice) => 75 / v.rate;
const last = new Map<string, number>();

/** A letter of `key`'s line appeared: blip, skipping spaces and punctuation, at most one per gap. */
export function blipLetter(key: string, v: Voice, ch: string) {
  if (!LETTER.test(ch)) return;
  const now = performance.now();
  if (now - (last.get(key) ?? -1e9) < gapMs(v)) return;
  last.set(key, now);
  blip(v);
}

/** Blips for a line shown at once (talk panel, narration), as if typed at `msPerChar`, for at most `maxMs`. */
export function blipText(v: Voice, text: string, msPerChar = 38, maxMs = 5000) {
  if (!volumeOf('voices')) return;
  const t0 = audio().currentTime + 0.05;
  let lastAt = -1e9;
  [...text].forEach((ch, i) => {
    const ms = i * msPerChar;
    if (ms > maxMs || !LETTER.test(ch) || ms - lastAt < gapMs(v)) return;
    lastAt = ms;
    blip(v, t0 + ms / 1000);
  });
}

export const narratorOn = () => {
  try {
    return localStorage.getItem(NARR_KEY) !== '0';
  } catch {
    return true;
  }
};
export const setNarratorOn = (on: boolean) => {
  try {
    localStorage.setItem(NARR_KEY, on ? '1' : '0');
  } catch {}
};
export const narrate = (text: string) => narratorOn() && blipText(NARRATOR, text, 45, 6000);
