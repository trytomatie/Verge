// The time of day (state.time, shared/time.ts), DM side only:
// - setTime {of?, text?, day?, addDays?, step?, date?, clear?}: the banner. After a clear state.time keeps only
//   `n` (no banner) and the calendar.
//   A field left out keeps its value; '' / null / 0 clears it (of: '' clears the preset, text: '' the DM's words,
//   day: 0 the day); clear: true drops the whole banner. A custom text replaces the preset (and a preset the text).
//   step: k = move k time-of-day slots on (rolls over to the next day after midnight); date: {month, date, year?}
//   = the day of that date on the campaign's calendar.
// - setCalendar {weekdays?, months?, year?, era?, clear?}: the campaign's calendar (replaced whole; clear = none).
// - placeClock {x?, y?, size?, hidden?}: state.clock, the calendar clock widget's spot, size and visibility on every
//   screen (no undo step; kept through undo like the chat: server/undo.ts CARRY).
// The calendar and the clock don't bump `n` and aren't logged: they're not a new time to announce.
import { CAL_MONTH_DAYS_MAX, CAL_MONTHS_MAX, CAL_WEEKDAYS_MAX, calDate, calDateMsg, CLOCK_SIZES, clockSpot, cleanTimeText, dayOfDate, hasTime, isTimeOf, parseCalendar, stepTime, timeLogMsg, TIME_DAY_MAX, TIME_OF, TIME_TEXT_MAX, type ClockSpot, type TimeOfDay } from '../shared/time.ts';
import { english, msg } from '../shared/i18n/index.ts';
import { isDmSide, refuse, type Handler } from './table.ts';

type Input = {
  of?: string | null;
  text?: string | null;
  day?: number | string | null;
  addDays?: number;
  step?: number;
  date?: { month: number | string; date: number; year?: number } | null;
  clear?: boolean;
};

/** The calendar rides along on state.time (kept through every banner change). */
const extras = (tm?: TimeOfDay) => (tm?.cal ? { cal: tm.cal } : {});

export const timeHandlers: Record<string, Handler> = {
  setTime(ctx, a: Input) {
    if (!isDmSide(ctx.actor)) return refuse('err.timeDmOnly');
    const s = ctx.state, old = s.time || {};
    const next: TimeOfDay = a.clear ? {} : { of: old.of, text: old.text, day: old.day };
    if (!a.clear) {
      if (a.of !== undefined) {
        if (a.of === null || a.of === '') next.of = undefined;
        else if (!isTimeOf(a.of)) return refuse('err.timeOf');
        else {
          next.of = a.of;
          if (a.text === undefined) next.text = undefined;
        }
      }
      if (a.text !== undefined) {
        if (String(a.text ?? '').replace(/\s+/g, ' ').trim().length > TIME_TEXT_MAX) return refuse('err.timeText', { max: TIME_TEXT_MAX });
        const text = cleanTimeText(a.text);
        next.text = text || undefined;
        if (text && a.of === undefined) next.of = undefined;
      }
      if (a.date) {
        if (!old.cal?.months?.length) return refuse('err.calNoMonths');
        const d = dayOfDate(old.cal, { month: a.date.month, date: Number(a.date.date), year: a.date.year === undefined ? undefined : Number(a.date.year) });
        if (!d || d > TIME_DAY_MAX) return refuse('err.calDate');
        next.day = d;
      }
      if (a.day !== undefined) {
        if (a.day === null || a.day === '' || Number(a.day) === 0) next.day = undefined;
        else {
          const d = Number(a.day);
          if (!Number.isInteger(d) || d < 1 || d > TIME_DAY_MAX) return refuse('err.timeDay');
          next.day = d;
        }
      }
      if (a.addDays !== undefined) {
        // relative, so quick clicks on the DM's +/- never send a stale day; below 1 = no day
        const k = Number(a.addDays), d = (next.day || 0) + k;
        if (!Number.isInteger(k) || d > TIME_DAY_MAX) return refuse('err.timeDay');
        next.day = d >= 1 ? d : undefined;
      }
      if (a.step !== undefined) {
        // relative too: the DM's "later" button and the AI's "a few hours pass"
        const k = Number(a.step);
        if (!Number.isInteger(k) || Math.abs(k) > TIME_OF.length * 31) return refuse('err.timeStep');
        if (k) {
          const st = stepTime(next.text ? undefined : next.of, next.day, k);
          if ((st.day || 0) > TIME_DAY_MAX) return refuse('err.timeDay');
          next.of = st.of;
          next.text = undefined;
          next.day = st.day;
        }
      }
    }
    const same = old.of === next.of && old.text === next.text && old.day === next.day;
    if (same) return;
    const n = (old.n || 0) + 1;
    // `n` stays when cleared, so a client never mistakes the next time for one it has already announced
    s.time = { ...(next.of ? { of: next.of } : {}), ...(next.text ? { text: next.text } : {}), ...(next.day ? { day: next.day } : {}), n, ...extras(old) };
    const m = timeLogMsg(next);
    ctx.log('sys', msg(m.key, m.params));
  },

  setCalendar(ctx, a: { weekdays?: string[]; months?: { name: string; days: number }[]; year?: number | string | null; era?: string; clear?: boolean }) {
    if (!isDmSide(ctx.actor)) return refuse('err.timeDmOnly');
    const p = a.clear ? {} : parseCalendar(a);
    if (p.error) return refuse(p.error, { weekdays: CAL_WEEKDAYS_MAX, months: CAL_MONTHS_MAX, days: CAL_MONTH_DAYS_MAX });
    const s = ctx.state, { cal: old, ...rest } = s.time || {};
    if (JSON.stringify(old) === JSON.stringify(p.cal)) return;
    s.time = { ...rest, ...(p.cal ? { cal: p.cal } : {}) };
  },

  placeClock(ctx, a: { x?: number; y?: number; size?: string; hidden?: boolean }) {
    if (!isDmSide(ctx.actor)) return refuse('err.clockDmOnly');
    const s = ctx.state, old = clockSpot(s.clock);
    const fr = (v: number | undefined, was: number) => (v === undefined ? was : Number.isFinite(v) ? Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000 : NaN);
    const x = fr(a.x, old.x), y = fr(a.y, old.y);
    if (Number.isNaN(x) || Number.isNaN(y)) return refuse('err.clockSpot');
    if (a.size !== undefined && !(CLOCK_SIZES as readonly string[]).includes(a.size)) return refuse('err.clockSize');
    const next: ClockSpot = { x, y, size: (a.size as ClockSpot['size']) || old.size, ...((a.hidden ?? old.hidden) ? { hidden: true } : {}) };
    if (JSON.stringify(next) === JSON.stringify(old)) return;
    s.clock = next;
  },
};

/** For the AI (look_at_table, set_time's answer): "Time: day 3, evening" / "Time: not set"; with a calendar the
 *  date in words too ("Time: day 3 (Moonday, 3 Frostfall, 1492 DR), evening"). */
export function timeLine(tm?: TimeOfDay): string {
  if (!hasTime(tm)) return 'Time: not set (set_time when it matters)';
  const cm = tm.day ? calDateMsg(calDate(tm.day, tm.cal)) : undefined;
  const day = tm.day ? `day ${tm.day}${cm ? ` (${english(msg(cm.key, cm.params))})` : ''}` : '';
  const bits = [day, tm.text ? `"${tm.text}"` : tm.of || ''].filter(Boolean);
  return `Time: ${bits.join(', ')}`;
}

/** The calendar for the AI (look_at_table): one line, or '' when the campaign has none. */
export function calendarLine(tm?: TimeOfDay): string {
  const c = tm?.cal;
  if (!c) return '';
  const bits = [
    c.weekdays ? `weekdays ${c.weekdays.join(', ')}` : '',
    c.months ? `months ${c.months.map(m => `${m.name} (${m.days})`).join(', ')}` : '',
    c.year !== undefined ? `day 1 is in year ${c.year}${c.era ? ` ${c.era}` : ''}` : '',
  ].filter(Boolean);
  return `Calendar: ${bits.join('; ')} (set_time date = a day by its date)`;
}
