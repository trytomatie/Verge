// Table audio: emotes, character voices, and the music / ambience every client plays (state.audio).
// Uploaded tracks: storeAudio checks and saves them under saves/<campaign>/audio (served at /c/audio/).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EMOTES, MAX_AMBIENCE, normSrc, normVoice, PROCS, TRACK_IDS, TRACKS, type AudioState, type Emote, type Track } from '../shared/audio.ts';
import { controls, isDmSide, refuse, tokenOf, type Handler } from './table.ts';

export const AUDIO_MAX_BYTES = 20 * 1024 * 1024;
const EMOTE_GAP_MS = 1500; // per token
const lastEmote = new Map<string, number>();

/** mp3, ogg or wav from the first bytes (magic bytes, never the file name); null otherwise. */
export function audioType(b: Buffer): 'mp3' | 'ogg' | 'wav' | null {
  if (b.length < 12) return null;
  if (b.toString('latin1', 0, 4) === 'OggS') return 'ogg';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE') return 'wav';
  if (b.toString('latin1', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'mp3';
  return null;
}

/** Checks and stores an uploaded track in `dir`; returns its url and name, or a refusal. */
export function storeAudio(dir: string, bytes: Buffer, name: string): { src: string; name: string } | string {
  if (!bytes.length) return 'Empty file';
  if (bytes.length > AUDIO_MAX_BYTES) return `Audio files are limited to ${AUDIO_MAX_BYTES / 1024 / 1024} MB`;
  const ext = audioType(bytes);
  if (!ext) return 'Not an MP3, OGG or WAV file';
  const base = String(name).replace(/\.[a-z0-9]+$/i, '');
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'track';
  const file = `${slug}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, file), bytes);
  return { src: `/c/audio/${file}`, name: base.slice(0, 60) || slug };
}

/** The uploaded tracks in `dir`, newest first. */
export function listAudio(dir: string): { src: string; name: string }[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => /\.(mp3|ogg|wav)$/.test(f))
    .map(f => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t)
    .map(({ f }) => ({ src: `/c/audio/${f}`, name: f.replace(/-[0-9a-f]{8}\.\w+$/, '') }));
}

const vol = (v: unknown, d: number) => (v === undefined || !Number.isFinite(Number(v)) ? d : Math.round(Math.min(1, Math.max(0, Number(v))) * 100) / 100);
const audioOf = (s: { audio?: AudioState }) => (s.audio ??= { ambience: [] });
const SRC_HELP = `src is proc:<${PROCS.join('|')}>, track:<${TRACK_IDS.join('|')}> or an uploaded /c/audio/<file>`;

/** look_at_table's line: what plays, so the AI notices music that no longer fits the scene. */
export function musicLine(s: { audio?: AudioState; combat?: unknown }): string {
  const au = s.audio, name = (src: string) => src.replace(/^(proc|track):/, '');
  const amb = au?.ambience.length ? `; ambience: ${au.ambience.map(x => name(x.src)).join(', ')}` : '';
  const src = au?.music?.src || '';
  const battleMusic = src === 'proc:battle' || TRACKS.some(x => x.icon === 'battle' && src === `track:${x.id}`);
  const fight = s.combat && !battleMusic ? ' - a fight is on: play a battle track' : '';
  return `Music: ${au?.music ? name(au.music.src) : 'none'}${amb}${fight}`;
}

export const audioHandlers: Record<string, Handler> = {
  /** A token emotes (wave, cheer, ...): players only their own; one per token every 1.5 s. */
  emote(ctx, a: { token: string; emote: string }) {
    const t = tokenOf(ctx.state, a.token);
    if (!t) return refuse('err.noToken');
    if (!isDmSide(ctx.actor) && !(t.charId && controls(ctx, t.charId))) return refuse('err.notYourToken');
    if (!(EMOTES as readonly string[]).includes(a.emote)) return refuse('err.noEmote');
    const now = Date.now();
    if (now - (lastEmote.get(t.id) ?? 0) < EMOTE_GAP_MS) return refuse('err.emoteTooFast');
    lastEmote.set(t.id, now);
    ctx.emit({ type: 'emote', token: t.id, emote: a.emote as Emote });
  },

  /** The background music for everyone: `src` starts (or changes volume), `stop` (or no src) ends it. */
  music(ctx, a: { src?: string; volume?: number; loop?: boolean; stop?: boolean }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const au = audioOf(ctx.state);
    if (a.stop || !a.src) return void delete au.music;
    const src = normSrc(a.src);
    if (!src) return SRC_HELP;
    au.music = { src, volume: vol(a.volume, au.music?.src === src ? au.music.volume : 0.6), loop: a.loop !== false };
  },

  /** Ambience layers under the music: `src` on (default; or a new volume) or off; `stop` clears them all. */
  ambience(ctx, a: { src?: string; on?: boolean; volume?: number; stop?: boolean }) {
    if (!isDmSide(ctx.actor)) return refuse('err.notAllowed');
    const au = audioOf(ctx.state);
    if (a.stop) return void (au.ambience = []);
    const src = normSrc(a.src);
    if (!src) return SRC_HELP;
    const old = au.ambience.find(x => x.src === src);
    if (a.on === false) return void (au.ambience = au.ambience.filter(x => x !== old));
    if (old) return void (old.volume = vol(a.volume, old.volume));
    if (au.ambience.length >= MAX_AMBIENCE) return `At most ${MAX_AMBIENCE} ambience layers; turn one off first`;
    au.ambience.push({ src, volume: vol(a.volume, 0.5), loop: true } satisfies Track);
  },

  /** A character's speech-blip voice: the DM for anyone, players for their own PC; null = back to the default. */
  setVoice(ctx, a: { char: string; voice: unknown }) {
    const c = ctx.state.characters[a.char];
    if (!c) return refuse('err.noChar');
    if (!controls(ctx, c.id)) return refuse('err.notAllowed');
    if (a.voice === null || a.voice === undefined) return void delete c.sheet.voice;
    const v = normVoice(a.voice);
    if (!v) return 'voice is { pitch: Hz, wave: square|triangle|sawtooth|noise, rate: 0.5-2 }';
    c.sheet.voice = v;
  },
};
