// The "Voice" row of a character card: pitch, waveform and speed of its speech blips, a test button and a
// reset to the default. The DM edits anyone's, players their own PC's (action setVoice).
import { useEffect, useState } from 'react';
import { VOICE_LIMITS, voiceOf, WAVES, type Voice } from '../../../shared/audio.ts';
import { t } from '../../../shared/i18n/index.ts';
import type { Character, GameState } from '../../../shared/types.ts';
import { act } from '../net.ts';
import { blipText } from './voice.ts';

const [PLO, PHI] = VOICE_LIMITS.pitch;
// the pitch slider is logarithmic: 0..100 -> 60..1400 Hz
const toPos = (hz: number) => Math.round((100 * Math.log(hz / PLO)) / Math.log(PHI / PLO));
const toHz = (pos: number) => Math.round(PLO * (PHI / PLO) ** (pos / 100));

export function VoiceRow({ state, c }: { state: GameState; c: Character }) {
  const cur = voiceOf(state, c);
  const [v, setV] = useState<Voice>(cur);
  const sig = JSON.stringify(cur);
  useEffect(() => setV(cur), [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  // send a moment after the last change (sliders fire on every step)
  useEffect(() => {
    if (JSON.stringify(v) === sig) return;
    const id = setTimeout(() => void act({ type: 'setVoice', char: c.id, voice: v }), 350);
    return () => clearTimeout(id);
  }, [v]); // eslint-disable-line react-hooks/exhaustive-deps
  const test = (x = v) => blipText(x, t('voice.sample', { name: c.sheet.name }));
  return (
    <div className="col sh-voice" aria-label={t('voice.title')}>
      <div className="row" style={{ gap: 6 }}>
        <span className="ttl grow">{t('voice.title')}</span>
        <button type="button" className="chip" onClick={() => test()}>{t('voice.test')}</button>
        <button type="button" className="chip" disabled={!c.sheet.voice} title={t('voice.resetTip')} onClick={() => void act({ type: 'setVoice', char: c.id, voice: null })}>{t('voice.reset')}</button>
      </div>
      <div className="row" style={{ gap: 6 }}>
        <label className="row grow" style={{ gap: 4 }} title={`${v.pitch} Hz`}>
          {t('voice.pitch')}
          <input type="range" min={0} max={100} value={toPos(v.pitch)} onChange={e => setV({ ...v, pitch: toHz(Number(e.target.value)) })} onPointerUp={() => test()} style={{ flex: 1, minWidth: 50 }} aria-label={t('voice.pitch')} />
        </label>
        <label className="row grow" style={{ gap: 4 }} title={`×${v.rate}`}>
          {t('voice.rate')}
          <input type="range" min={VOICE_LIMITS.rate[0]} max={VOICE_LIMITS.rate[1]} step={0.1} value={v.rate} onChange={e => setV({ ...v, rate: Number(e.target.value) })} onPointerUp={() => test()} style={{ flex: 1, minWidth: 50 }} aria-label={t('voice.rate')} />
        </label>
        <select className="field" value={v.wave} aria-label={t('voice.wave')} onChange={e => (n => (setV(n), test(n)))({ ...v, wave: e.target.value as Voice['wave'] })}>
          {WAVES.map(w => <option key={w} value={w}>{t(`voice.wave.${w}`)}</option>)}
        </select>
      </div>
    </div>
  );
}
