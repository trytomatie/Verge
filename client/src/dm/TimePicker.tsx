// The DM's time of day picker in the top bar (state.time, server/time.ts `setTime`): a preset or your own words,
// the day number (− / +), and Clear the time (the last entry of the list). Everyone sees the result as a plaque (client/src/time.tsx).
import { useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { hasTime, TIME_OF, TIME_TEXT_MAX } from '../../../shared/time.ts';
import type { GameState } from '../../../shared/types.ts';
import { send } from '../ui.tsx';

export function TimePicker({ state }: { state: GameState }) {
  const tm = state.time;
  const [custom, setCustom] = useState<string | null>(null); // the open custom field's text
  const day = tm?.day || 0;
  const value = custom !== null ? '__custom' : tm?.text ? '__text' : tm?.of || '';
  const pick = (v: string) => {
    if (v === '__custom') return setCustom(tm?.text || '');
    if (v === '__text') return;
    setCustom(null);
    if (v === '__clear') return send({ type: 'setTime', clear: true });
    send(v ? { type: 'setTime', of: v } : { type: 'setTime', of: null, text: '' });
  };
  const setText = () => {
    const text = (custom || '').trim();
    setCustom(null);
    if (text) send({ type: 'setTime', text });
  };
  return (
    <span className="row timepick" title={t('time.pickTip')}>
      <select className="field" value={value} onChange={e => pick(e.target.value)} aria-label={t('time.pick')}>
        <option value="">{t('time.none')}</option>
        {TIME_OF.map(o => <option key={o} value={o}>{t(`time.of.${o}`)}</option>)}
        {tm?.text && <option value="__text">{tm.text}</option>}
        <option value="__custom">{t('time.custom')}</option>
        {hasTime(tm) && <option value="__clear">{t('time.clear')}</option>}
      </select>
      {custom !== null && (
        <form className="row" style={{ gap: 4 }} onSubmit={e => (e.preventDefault(), setText())}>
          <input className="field" autoFocus value={custom} maxLength={TIME_TEXT_MAX} placeholder={t('time.customPh')} aria-label={t('time.custom')} style={{ width: 130 }}
            onChange={e => setCustom(e.target.value)} onKeyDown={e => e.key === 'Escape' && setCustom(null)} />
          <button className="chip" type="submit">{t('time.customSet')}</button>
        </form>
      )}
      <span className="row timepick-day" role="group" aria-label={t('time.dayLabel')}>
        <button className="chip" disabled={!day} onClick={() => send({ type: 'setTime', addDays: -1 })} title={t('time.dayLess')} aria-label={t('time.dayLess')}>−</button>
        <span className="dim" aria-live="polite">{day ? t('time.day', { day }) : t('time.dayLabel')}</span>
        <button className="chip" onClick={() => send({ type: 'setTime', addDays: 1 })} title={t('time.dayMore')} aria-label={t('time.dayMore')}>+</button>
      </span>
    </span>
  );
}
