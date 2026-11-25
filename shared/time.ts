// The time of day banner (state.time): a preset (morning, evening...) or the DM's own words, and a day number.
// Set by the DM side only (server/time.ts `setTime`, MCP `set_time`); everyone sees it (player, DM, stream page).
import type { Params } from './i18n/index.ts';

export const TIME_OF = ['dawn', 'morning', 'noon', 'afternoon', 'evening', 'night', 'midnight'] as const;
export type TimeOf = (typeof TIME_OF)[number];
export const TIME_TEXT_MAX = 40;
export const TIME_DAY_MAX = 9999;

/** Unset = no banner. `n` counts the changes (clients announce a new one once); a calendar change doesn't count. */
export interface TimeOfDay {
  of?: TimeOf;
  text?: string; // the DM's own words; shown instead of the preset's name
  day?: number; // 1+
  n?: number;
  cal?: Calendar; // the campaign's calendar (setCalendar); unset = a plain "Day N"
}

/** A simple calendar: day 1 is the first weekday, the first day of the first month, in `year`. */
export interface Calendar {
  weekdays?: string[]; // repeat forever
  months?: { name: string; days: number }[]; // the year: with months the year counts up
  year?: number; // the year of day 1
  era?: string; // a label after the year ("DR", "AE")
}

/** state.clock: the calendar clock widget (client/src/clock.tsx, placeClock), shared by every screen: x / y = fractions of the free room
 *  (0 = left / top edge, 1 = right / bottom edge), so it lands in the same spot on any screen and never leaves it. */
export interface ClockSpot {
  x: number;
  y: number;
  size: ClockSize;
  hidden?: boolean;
}
export const CLOCK_SIZES = ['s', 'm', 'l'] as const;
export type ClockSize = (typeof CLOCK_SIZES)[number];
/** On by default: the top-left corner (clear of the turn order, the top-right buttons and the action bar). */
export const CLOCK_DEFAULT: ClockSpot = { x: 0, y: 0, size: 'm' };
export const clockSpot = (c?: ClockSpot | null): ClockSpot => c || CLOCK_DEFAULT;
/** Is the widget on screen (so the plaque stands down)? */
export const clockShown = (s: { time?: TimeOfDay; clock?: ClockSpot }) => hasTime(s.time) && !clockSpot(s.clock).hidden;

export const CAL_NAME_MAX = 24;
export const CAL_WEEKDAYS_MAX = 14;
export const CAL_MONTHS_MAX = 24;
export const CAL_MONTH_DAYS_MAX = 400;
export const CAL_YEAR_MAX = 999_999;

/** A calendar name: one plain short line ('' when empty). */
export const cleanCalName = (v: unknown) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CAL_NAME_MAX).trim();

/** A calendar from untrusted input (the action, a save): the usable parts, or a refusal key. */
export function parseCalendar(v: unknown): { cal?: Calendar; error?: string } {
  if (!v || typeof v !== 'object') return {};
  const o = v as Record<string, unknown>, cal: Calendar = {};
  if (Array.isArray(o.weekdays)) {
    const w = o.weekdays.map(cleanCalName).filter(Boolean);
    if (w.length > CAL_WEEKDAYS_MAX) return { error: 'err.calWeekdays' };
    if (w.length) cal.weekdays = w;
  }
  if (Array.isArray(o.months)) {
    const ms: { name: string; days: number }[] = [];
    for (const m of o.months as { name?: unknown; days?: unknown }[]) {
      const name = cleanCalName(m?.name), days = Number(m?.days);
      if (!name) continue;
      if (!Number.isInteger(days) || days < 1 || days > CAL_MONTH_DAYS_MAX) return { error: 'err.calMonthDays' };
      ms.push({ name, days });
    }
    if (ms.length > CAL_MONTHS_MAX) return { error: 'err.calMonths' };
    if (ms.length) cal.months = ms;
  }
  if (o.year !== undefined && o.year !== null && o.year !== '') {
    const y = Number(o.year);
    if (!Number.isInteger(y) || Math.abs(y) > CAL_YEAR_MAX) return { error: 'err.calYear' };
    cal.year = y;
  }
  const era = cleanCalName(o.era);
  if (era) cal.era = era;
  return Object.keys(cal).length ? { cal } : {};
}

/** Day `day` on the calendar: the weekday, and with months the month, date and year. Without months `date` is
 *  the day counter itself and `year` (when set) never moves. */
export interface CalDate {
  day: number;
  weekday?: string;
  month?: string;
  monthNo?: number; // 1+
  date: number; // the big number: the date in the month, or the day counter
  year?: number;
  era?: string;
}

const mod = (a: number, b: number) => ((a % b) + b) % b;

export function calDate(day: number, cal?: Calendar): CalDate {
  const out: CalDate = { day, date: day };
  const w = cal?.weekdays;
  if (w?.length) out.weekday = w[mod(day - 1, w.length)];
  const ms = cal?.months;
  let yearsIn = 0;
  if (ms?.length) {
    const len = ms.reduce((a, m) => a + m.days, 0);
    yearsIn = Math.floor((day - 1) / len);
    let r = mod(day - 1, len), i = 0;
    while (r >= ms[i].days) r -= ms[i++].days;
    out.month = ms[i].name;
    out.monthNo = i + 1;
    out.date = r + 1;
  }
  if (cal?.year !== undefined) out.year = cal.year + yearsIn;
  if (cal?.era) out.era = cal.era;
  return out;
}

/** The day number of a date (month 1+ or its name, date 1+, year; no year = the calendar's first year).
 *  Undefined when the calendar has no months, or the date doesn't exist on it or comes before day 1. */
export function dayOfDate(cal: Calendar | undefined, d: { month: number | string; date: number; year?: number }): number | undefined {
  const ms = cal?.months;
  if (!ms?.length) return undefined;
  const byName = typeof d.month === 'string' && !/^\s*\d+\s*$/.test(d.month);
  const mi = byName ? ms.findIndex(m => m.name.toLowerCase() === String(d.month).trim().toLowerCase()) : Number(d.month) - 1;
  if (!Number.isInteger(mi) || mi < 0 || mi >= ms.length) return undefined;
  if (!Number.isInteger(d.date) || d.date < 1 || d.date > ms[mi].days) return undefined;
  const len = ms.reduce((a, m) => a + m.days, 0);
  const years = d.year === undefined || cal?.year === undefined ? 0 : d.year - cal.year;
  if (!Number.isInteger(years)) return undefined;
  const day = years * len + ms.slice(0, mi).reduce((a, m) => a + m.days, 0) + d.date;
  return day >= 1 ? day : undefined;
}

/** Moves the time of day `k` slots through TIME_OF (negative = back), rolling over to the next (or last) day past
 *  midnight. From no preset (none, or own words) the first step forward is dawn. A rollover with no day set
 *  counts from day 1; going below day 1 drops the day. */
export function stepTime(of: TimeOf | undefined, day: number | undefined, k: number): { of: TimeOf; day?: number } {
  const n = TIME_OF.length;
  const at = of ? TIME_OF.indexOf(of) : k > 0 ? -1 : n;
  const to = at + k, shift = Math.floor(to / n);
  const d = shift ? (day || 1) + shift : day;
  return { of: TIME_OF[mod(to, n)], day: d && d >= 1 ? d : undefined };
}

/** The date in words as a key + params ("Moonday, 14 Frostfall, 1492 DR"); undefined without a calendar. */
export function calDateMsg(cd: CalDate): { key: string; params: Params } | undefined {
  if (!cd.weekday && !cd.month && cd.year === undefined) return undefined;
  const year = cd.year === undefined ? '' : cd.era ? `${cd.year} ${cd.era}` : String(cd.year);
  const params: Params = { day: cd.day, date: cd.date, month: cd.month || '', weekday: cd.weekday || '', year };
  return { key: `time.cal.${cd.weekday ? 'w' : ''}${cd.month ? 'm' : 'd'}${year ? 'y' : ''}`, params };
}

export const isTimeOf = (v: unknown): v is TimeOf => typeof v === 'string' && (TIME_OF as readonly string[]).includes(v);

/** One plain line of at most TIME_TEXT_MAX characters (no control characters); '' when empty. */
export const cleanTimeText = (v: unknown) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, TIME_TEXT_MAX).trim();

/** Night presets get the moon, the rest the sun; custom words get no icon. */
export const timeIcon = (tm?: TimeOfDay) => (!tm || tm.text || !tm.of ? undefined : ['evening', 'night', 'midnight'].includes(tm.of) ? 'icon_lib_nature_moon' : 'icon_lib_nature_sun');

/** Anything left to show? */
export const hasTime = (tm?: TimeOfDay | null): tm is TimeOfDay => !!tm && !!(tm.of || tm.text || tm.day);

/** The banner's text as a key + params ("Day 3 · Evening", "Evening", "Day 3", "<text>"). */
export function timeMsg(tm: TimeOfDay): { key: string; params: Params } {
  const what = tm.text || (tm.of ? `time.of.${tm.of}` : '');
  const params: Params = tm.text ? { what: tm.text } : { _what: what };
  if (tm.day && what) return { key: tm.text ? 'time.dayText' : 'time.dayOf', params: { ...params, day: tm.day } };
  if (tm.day) return { key: 'time.day', params: { day: tm.day } };
  return { key: tm.text ? 'time.text' : 'time.of', params };
}

/** The log line's key + params ("It is evening." / "Day 3, morning." / "It is <text>."). */
export function timeLogMsg(tm: TimeOfDay): { key: string; params: Params } {
  if (!hasTime(tm)) return { key: 'log.timeClear', params: {} };
  const lower = tm.of ? `time.low.${tm.of}` : '';
  if (tm.text) return tm.day ? { key: 'log.timeDayText', params: { day: tm.day, what: tm.text } } : { key: 'log.timeText', params: { what: tm.text } };
  if (tm.of) return tm.day ? { key: 'log.timeDayOf', params: { day: tm.day, _what: lower } } : { key: 'log.timeOf', params: { _what: lower } };
  return { key: 'log.timeDay', params: { day: tm.day! } };
}
