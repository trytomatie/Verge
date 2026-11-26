// The DM's time of day picker in the top bar (state.time, server/time.ts `setTime`): a preset or your own words,
// » Later (the next time of day; after midnight the next day), the day number (− / +), and a ⋯ menu with the
// calendar (CalendarEditor), the calendar clock on / off (placeClock) and Clear the time. Everyone sees the
// result on the calendar clock (client/src/clock.tsx), or the plaque while the clock is hidden (client/src/time.tsx).
import { useEffect, useState } from 'react';
import './setup.css';
import { t } from '../../../shared/i18n/index.ts';
import { clockSpot, hasTime, TIME_OF, TIME_TEXT_MAX } from '../../../shared/time.ts';
import type { GameState } from '../../../shared/types.ts';
import { send } from '../ui.tsx';
import { CalendarEditor } from './CalendarEditor.tsx';

export function TimePicker({ state }: { state: GameState }) {
  const tm = state.time;
  const [custom, setCustom] = useState<string | null>(null); // the open custom field's text
  const [calOpen, setCalOpen] = useState(false);
  const day = tm?.day || 0;
  const hidden = !!clockSpot(state.clock).hidden;
  const value = custom !== null ? '__custom' : tm?.text ? '__text' : tm?.of || '';
  const [menu, setMenu] = useState(false); // the ⋯ menu: calendar, clock on / off, clear
  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => !(e.target as HTMLElement).closest('.timepick-menu, .timepick-more') && setMenu(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    addEventListener('pointerdown', away);
    addEventListener('keydown', key);
    return () => (removeEventListener('pointerdown', away), removeEventListener('keydown', key));
  }, [menu]);
  const pick = (v: string) => {
    if (v === '__custom') return setCustom(tm?.text || '');
    if (v === '__text') return;
    setCustom(null);
    send(v ? { type: 'setTime', of: v } : { type: 'setTime', of: null, text: '' });
  };
  const item = (label: string, run: () => void, disabled = false) => (
    <button role="menuitem" className="tab" disabled={disabled} onClick={() => (setMenu(false), run())}>{label}</button>
  );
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
      </select>
      <button className="chip timepick-later" onClick={() => send({ type: 'setTime', step: 1 })} title={t('time.laterTip')} aria-label={t('time.later')}>»</button>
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
      {/* the calendar and clock actions: their own small menu, not hidden among the times of day */}
      <span className="timepick-wrap">
        <button className="chip timepick-more" aria-haspopup="menu" aria-expanded={menu} title={t('setup.time.menu')} aria-label={t('setup.time.menu')} onClick={() => setMenu(!menu)}>⋯</button>
        {menu && (
          <span className="win col timepick-menu" role="menu" aria-label={t('setup.time.menu')}>
            {item(t('time.calendar'), () => setCalOpen(true))}
            {item(hidden ? t('time.clockShow') : t('time.clockHide'), () => void send({ type: 'placeClock', hidden: !hidden }))}
            {item(t('time.clear'), () => (setCustom(null), void send({ type: 'setTime', clear: true })), !hasTime(tm))}
          </span>
        )}
      </span>
      {calOpen && <CalendarEditor state={state} onClose={() => setCalOpen(false)} />}
    </span>
  );
}
