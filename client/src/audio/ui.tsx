// Audio and emote UI: the hook that plays the table's music, voices and emote jingles; the volume rows for
// the options menus; the emote wheel; the DM's music tools (ToolsBar slots) and mixer panel.
import { useEffect, useRef, useState } from 'react';
import { EMOTES, TRACKS, type Emote } from '../../../shared/audio.ts';
import { spokenText } from '../../../shared/speech.ts';
import { t } from '../../../shared/i18n/index.ts';
import type { ClientAction as Action } from '../../../shared/actions/index.ts';
import type { GameState, Id } from '../../../shared/types.ts';
import { onEvent } from '../net.ts';
import { bloomLevel, BLOOM_MAX, setBloom } from '../map/bloom.ts';
import { fxOn } from '../map/post.ts';
import { setJuiceLevel, useJuice } from '../juice.ts';
import { audio } from './ctx.ts';
import { cue } from './bank.ts';
import { Toggle } from '../toggle.tsx';
import type { MenuItem } from '../tokenmenu.tsx';
import { emoteIconUrl, emoteSound } from './emotes.ts';
import { defaultVolume, setVolume, syncAudio, volumeOf, type Channel } from './mixer.ts';
import { blipText, narrate, narratorOn, setNarratorOn, tokenVoice } from './voice.ts';

type Send = (a: Action) => unknown;

/** Plays the table's music and ambience, emote jingles, the narrator and the talk panel's lines (mount once). */
export function useAudio(state: GameState | null) {
  const ref = useRef(state);
  ref.current = state;
  useEffect(() => syncAudio(state?.audio), [state?.audio]);
  useEffect(() => {
    const wake = () => void audio(); // browsers start audio only after a click or key
    addEventListener('pointerdown', wake);
    addEventListener('keydown', wake);
    const off = onEvent(e => {
      const s = ref.current;
      if (!s) return;
      if (e.type === 'emote') emoteSound(e.emote, tokenVoice(s, e.token));
      if (e.type === 'narrate' && e.banner) narrate(e.text);
    });
    return () => (removeEventListener('pointerdown', wake), removeEventListener('keydown', wake), off());
  }, []);
  // a new line in the talk panel: blips in the speaker's voice (not for the line already up when we join)
  const line = state?.talk ? `${state.talk.id}:${state.talk.line}` : '';
  const prev = useRef<string | null>(null);
  useEffect(() => {
    const tk = ref.current?.talk;
    if (prev.current !== null && line && line !== prev.current && tk) blipText(tokenVoice(ref.current!, tk.tokenId, tk.npc), spokenText(tk.line), 38, 4000);
    prev.current = line;
  }, [line]);
}

/** A soft sound when one of these panels opens or closes (not on the first render). */
export function usePanelSound(...open: boolean[]) {
  const prev = useRef<boolean[] | null>(null);
  const sig = open.join();
  useEffect(() => {
    const was = prev.current;
    prev.current = open;
    if (!was) return;
    if (open.some((o, i) => o && !was[i])) cue('ui.open');
    else if (open.some((o, i) => !o && was[i])) cue('ui.close');
  }, [sig]);
}

/** A channel's volume slider with mute (this browser only). */
function VolumeRow({ ch }: { ch: Channel }) {
  const [v, setV] = useState(volumeOf(ch));
  const set = (x: number) => (setVolume(ch, x), setV(x));
  const label = t(`set.vol.${ch}`);
  return (
    <label className="row" style={{ gap: 6 }}>
      <span style={{ minWidth: 64 }}>{label}</span>
      <input type="range" min={0} max={1} step={0.05} value={v} onChange={e => set(Number(e.target.value))} aria-label={label} style={{ flex: 1, minWidth: 60 }} />
      {/* a bare switch: the row's name says what it turns on (no "Sound on" repeated on every row) */}
      <Toggle on={!!v} onChange={on => set(on ? defaultVolume(ch) : 0)} label="" ariaLabel={t('setup.snd.on', { name: label })} title={t('setup.snd.on', { name: label })} />
    </label>
  );
}

/** The map's bloom (glow around torches, fire and spells), this browser only: 0 = none, 1 = normal, 2 = double.
 *  Disabled while every map effect is off (localStorage verge.fx = 'off'). */
export function BloomRow() {
  const [v, setV] = useState(bloomLevel);
  const on = fxOn();
  const label = t('set.bloom');
  return (
    <label className="row" style={{ gap: 6 }} title={on ? t('set.bloomTip') : t('set.bloomFxOff')}>
      <span style={{ minWidth: 64 }}>{label}</span>
      <input type="range" min={0} max={BLOOM_MAX} step={0.1} value={v} disabled={!on} onChange={e => (setBloom(Number(e.target.value)), setV(Number(e.target.value)))} aria-label={label} style={{ flex: 1, minWidth: 60 }} />
      <span className="dim" style={{ minWidth: 44, textAlign: 'right' }}>{on ? `${Math.round(v * 100)}%` : t('set.bloomOff')}</span>
    </label>
  );
}

/** Reduce effects (this browser only, juice.ts): no screen shake, hit-stop or camera moves on the map. */
export function JuiceRow() {
  const lvl = useJuice();
  return <Toggle on={lvl === 'reduced'} onChange={on => setJuiceLevel(on ? 'reduced' : 'full')} label={t('set.reduceFx')} title={t('set.reduceFxTip')} className="juice-toggle" />;
}

/** Music, ambience and voice volumes, bloom, reduce effects and the narrator toggle, for the player menu and the DM settings. */
export function AudioSettings() {
  const [narr, setNarr] = useState(narratorOn);
  return (
    <>
      <VolumeRow ch="music" />
      <VolumeRow ch="ambience" />
      <VolumeRow ch="voices" />
      <label className="row"><input type="checkbox" checked={narr} onChange={e => (setNarratorOn(e.target.checked), setNarr(e.target.checked))} /> {t('set.narrator')}</label>
      <span className="ttl">{t('setup.snd.looks')}</span>
      <BloomRow />
      <JuiceRow />
    </>
  );
}

/* ------------------------------------------------------------------- emotes */

/** The emote wheel: twelve emotes around a ring. Esc or a click outside closes it. */
export function EmoteWheel({ onPick, onClose }: { onPick: (e: Emote) => void; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), onClose());
    addEventListener('keydown', key, true); // before the view's Esc (options menu)
    return () => removeEventListener('keydown', key, true);
  }, [onClose]);
  const R = 92;
  return (
    <div className="emotewheel-back" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="emotewheel" role="menu" aria-label={t('emote.title')}>
        <span className="win ttl emotewheel-c">{t('emote.title')}</span>
        {EMOTES.map((e, i) => {
          const a = (i / EMOTES.length) * Math.PI * 2 - Math.PI / 2;
          return (
            <button key={e} role="menuitem" className="islot emoteslot" data-emote={e} title={t(`emote.${e}`)} aria-label={t(`emote.${e}`)}
              style={{ left: `calc(50% + ${Math.round(Math.cos(a) * R)}px)`, top: `calc(50% + ${Math.round(Math.sin(a) * R)}px)` }}
              onClick={() => (onPick(e), onClose())}>
              <img src={emoteIconUrl(e)} alt="" draggable={false} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The emotes as a token-menu submenu. */
export const emoteItems = (token: Id, send: Send): MenuItem[] =>
  EMOTES.map(e => ({ id: `emote:${e}`, label: t(`emote.${e}`), icon: emoteIconUrl(e), on: () => void send({ type: 'emote', token, emote: e }) }));

/* ------------------------------------------------------------- the DM's tools */

/** A music tool for ToolsBar's slots (ids: barLayout.ts MUSIC; same shape as its Def), or undefined when `id` isn't one. */
export function musicTool(id: string, state: GameState, send: Send, openMixer: () => void) {
  const au = state.audio, [kind, m] = id.split(':');
  if (kind !== 'music' && kind !== 'amb') return undefined;
  if (id === 'music:mixer') return { icon: 'icon_dm_music_mixer', label: t('dm.music.mixer'), short: t('dm.music.mixerShort'), tip: t('dm.music.mixerTip'), run: openMixer };
  if (m === 'stop') {
    const off = kind === 'music' ? !au?.music : !au?.ambience.length;
    return { icon: `icon_dm_${kind}_stop`, label: t(`dm.music.stop.${kind}`), short: t('dm.music.stopShort'), tip: t(`dm.music.stop.${kind}Tip`), off, run: () => send(kind === 'music' ? { type: 'music', stop: true } : { type: 'ambience', stop: true }) };
  }
  const track = TRACKS.find(x => x.id === m);
  const src = track ? `track:${m}` : `proc:${m}`, name = nameOf(src, []);
  if (kind === 'music') {
    const on = au?.music?.src === src;
    return { icon: `icon_dm_music_${track ? track.icon : m}`, label: t('dm.music.play', { name }), short: name, tip: t('dm.music.playTip'), on, sound: true, run: () => send(on ? { type: 'music', stop: true } : { type: 'music', src }) };
  }
  const on = !!au?.ambience.some(x => x.src === src);
  return { icon: `icon_dm_music_${m}`, label: t('dm.music.amb', { name }), short: name, tip: t('dm.music.ambTip'), on, sound: true, run: () => send({ type: 'ambience', src, on: !on }) };
}

type Upload = { src: string; name: string };
const nameOf = (src: string, files: Upload[]) =>
  src.startsWith('proc:') ? t(`proc.${src.slice(5)}`) : src.startsWith('track:') ? t(`track.${src.slice(6)}`) : files.find(f => f.src === src)?.name || src.split('/').pop()!;

/** The DM's mixer: what plays (volumes, off), the uploaded tracks (play as music or ambience) and the upload. */
export function MusicPanel({ state, send, onClose }: { state: GameState; send: Send; onClose: () => void }) {
  const [files, setFiles] = useState<Upload[]>([]);
  const [busy, setBusy] = useState('');
  const load = () => fetch('/api/audio').then(r => (r.ok ? r.json() : [])).then(setFiles).catch(() => setFiles([]));
  useEffect(() => void load(), []);
  const upload = async (f: File) => {
    setBusy(t('dm.music.uploading', { name: f.name }));
    const r = await fetch(`/api/audio?name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    setBusy(r?.ok ? '' : String(j.error || t('dm.music.uploadFailed')));
    if (r?.ok) load();
  };
  const au = state.audio;
  const vol = (v: number, set: (v: number) => void, label: string) => (
    <input key={v} type="range" min={0} max={1} step={0.05} defaultValue={v} aria-label={label} style={{ flex: 1, minWidth: 60 }} onPointerUp={e => set(Number(e.currentTarget.value))} onKeyUp={e => set(Number(e.currentTarget.value))} />
  );
  return (
    <div className="win col tooldrawer musicpanel" aria-label={t('dm.music.mixer')}>
      <div className="row" style={{ justifyContent: 'space-between' }}><span className="ttl">{t('dm.music.mixer')}</span><button className="icon-btn" onClick={onClose} aria-label={t('ui.close')}>✕</button></div>
      <span className="ttl">{t('dm.music.now')}</span>
      {!au?.music && !au?.ambience.length && <span className="dim">{t('dm.music.silent')}</span>}
      {au?.music && (
        <div className="row" style={{ gap: 6 }}>
          <span className="grow">♪ {nameOf(au.music.src, files)}</span>
          {vol(au.music.volume, v => send({ type: 'music', src: au.music!.src, volume: v }), t('dm.music.volume'))}
          <button className="chip" onClick={() => send({ type: 'music', stop: true })}>{t('dm.music.off')}</button>
        </div>
      )}
      {au?.ambience.map(x => (
        <div key={x.src} className="row" style={{ gap: 6 }}>
          <span className="grow">≈ {nameOf(x.src, files)}</span>
          {vol(x.volume, v => send({ type: 'ambience', src: x.src, volume: v }), t('dm.music.volume'))}
          <button className="chip" onClick={() => send({ type: 'ambience', src: x.src, on: false })}>{t('dm.music.off')}</button>
        </div>
      ))}
      <span className="ttl">{t('dm.music.tracks')}</span>
      {!files.length && <span className="dim">{t('dm.music.noTracks')}</span>}
      <div className="col scroll" style={{ maxHeight: 160, gap: 2 }}>
        {files.map(f => (
          <div key={f.src} className="row" style={{ gap: 6 }}>
            <span className="grow" title={f.src}>{f.name}</span>
            <button className="chip" onClick={() => send({ type: 'music', src: f.src })}>{t('dm.music.asMusic')}</button>
            <button className="chip" onClick={() => send({ type: 'ambience', src: f.src, on: !au?.ambience.some(x => x.src === f.src) })}>{t('dm.music.asAmb')}</button>
          </div>
        ))}
      </div>
      <label className="btn" style={{ textAlign: 'center' }}>
        {t('dm.music.upload')}
        <input type="file" accept=".mp3,.ogg,.wav,audio/mpeg,audio/ogg,audio/wav" hidden onChange={e => (f => f && upload(f))(e.target.files?.[0])} />
      </label>
      <span className="dim">{busy || t('dm.music.uploadHint')}</span>
    </div>
  );
}
