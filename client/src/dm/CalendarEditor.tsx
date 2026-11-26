// The DM's calendar editor (Time > Calendar… in the top bar): weekday names, months with their days, the year of
// day 1 and an era label (setCalendar, server/time.ts), and "Today is" to jump to a date (setTime date / day).
// Empty = a plain "Day N" on the calendar clock (client/src/clock.tsx).
import { useState } from 'react';
import { t } from '../../../shared/i18n/index.ts';
import { calDate, calDateMsg, CAL_NAME_MAX } from '../../../shared/time.ts';
import type { GameState } from '../../../shared/types.ts';
import { send, toast } from '../ui.tsx';

const lines = (v: string) => v.split(/[\n,]/).map(x => x.trim()).filter(Boolean);

/** "Frostfall 30" lines -> months; null when a line has no day count. */
export function parseMonths(v: string): { name: string; days: number }[] | null {
  const out: { name: string; days: number }[] = [];
  for (const l of v.split('\n').map(x => x.trim()).filter(Boolean)) {
    const m = l.match(/^(.*?)[\s:=]+(\d+)$/);
    if (!m || !m[1].trim()) return null;
    out.push({ name: m[1].trim(), days: Number(m[2]) });
  }
  return out;
}

export function CalendarEditor({ state, onClose }: { state: GameState; onClose: () => void }) {
  const cal = state.time?.cal;
  const [weekdays, setWeekdays] = useState((cal?.weekdays || []).join('\n'));
  const [months, setMonths] = useState((cal?.months || []).map(m => `${m.name} ${m.days}`).join('\n'));
  const [year, setYear] = useState(cal?.year === undefined ? '' : String(cal.year));
  const [era, setEra] = useState(cal?.era || '');
  const today = state.time?.day ? calDate(state.time.day, cal) : undefined;
  const [month, setMonth] = useState(String(today?.monthNo || 1));
  const [date, setDate] = useState(String(today?.date || 1));
  const [atYear, setAtYear] = useState(today?.year === undefined ? '' : String(today.year));
  const [day, setDay] = useState(String(state.time?.day || 1));

  const save = async () => {
    const ms = parseMonths(months);
    if (!ms) return toast(t('cal.badMonths'));
    const r = await send({ type: 'setCalendar', weekdays: lines(weekdays), months: ms, year: year.trim() || null, era: era.trim() || null });
    if (r?.ok === false) return;
    // no day yet: start at day 1, so the clock shows the new calendar's date right away
    if (!state.time?.day) await send({ type: 'setTime', day: 1 });
    toast(t('setup.cal.saved'));
    onClose();
  };
  const go = async () => {
    const r = cal?.months?.length
      ? await send({ type: 'setTime', date: { month: Number(month), date: Number(date), ...(atYear.trim() && cal.year !== undefined ? { year: Number(atYear) } : {}) } })
      : await send({ type: 'setTime', day: Number(day) });
    if (r?.ok !== false) toast(t('setup.cal.dateSet'));
  };
  const words = today && calDateMsg(today);
  return (
    <div className="win col calendar-editor" role="dialog" aria-label={t('cal.title')} onKeyDown={e => e.key === 'Escape' && onClose()}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="ttl">{t('cal.title')}</span>
        <button className="icon-btn" onClick={onClose} aria-label={t('cal.close')}>{t('cal.close')}</button>
      </div>
      <span className="dim" style={{ fontSize: 14 }}>{t('cal.hint')}</span>
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <label className="col grow">
          <span>{t('cal.weekdays')}</span>
          <textarea className="field" rows={7} value={weekdays} placeholder={t('cal.weekdaysPh')} onChange={e => setWeekdays(e.target.value)} />
        </label>
        <label className="col grow">
          <span>{t('cal.months')}</span>
          <textarea className="field" rows={7} value={months} placeholder={t('cal.monthsPh')} onChange={e => setMonths(e.target.value)} />
        </label>
      </div>
      <div className="row">
        <label className="row"><span>{t('cal.year')}</span><input className="field" style={{ width: 90 }} inputMode="numeric" value={year} onChange={e => setYear(e.target.value)} /></label>
        <label className="row"><span>{t('cal.era')}</span><input className="field" style={{ width: 80 }} maxLength={CAL_NAME_MAX} value={era} placeholder={t('cal.eraPh')} onChange={e => setEra(e.target.value)} /></label>
      </div>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        {cal && <button className="btn" onClick={() => (send({ type: 'setCalendar', clear: true }), onClose())}>{t('cal.clear')}</button>}
        <button className="btn gold" onClick={save}>{t('cal.save')}</button>
      </div>
      <div className="row wrap calendar-today" role="group" aria-label={t('cal.today')}>
        <span>{t('cal.today')}</span>
        {cal?.months?.length ? (
          <>
            <input className="field" style={{ width: 56 }} type="number" min={1} value={date} aria-label={t('cal.date')} onChange={e => setDate(e.target.value)} />
            <select className="field" value={month} aria-label={t('cal.month')} onChange={e => setMonth(e.target.value)}>
              {cal.months.map((m, i) => <option key={i} value={i + 1}>{m.name}</option>)}
            </select>
            {cal.year !== undefined && <input className="field" style={{ width: 80 }} type="number" value={atYear} aria-label={t('cal.year')} onChange={e => setAtYear(e.target.value)} />}
          </>
        ) : (
          <input className="field" style={{ width: 80 }} type="number" min={1} value={day} aria-label={t('cal.todayDay')} onChange={e => setDay(e.target.value)} />
        )}
        <button className="chip" onClick={go}>{t('cal.go')}</button>
        {words && <span className="dim">{t(words.key, words.params)}</span>}
      </div>
    </div>
  );
}
