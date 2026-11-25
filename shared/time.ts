// The time of day banner (state.time): a preset (morning, evening...) or the DM's own words, and a day number.
// Set by the DM side only (server/time.ts `setTime`, MCP `set_time`); everyone sees it (player, DM, stream page).
import type { Params } from './i18n/index.ts';

export const TIME_OF = ['dawn', 'morning', 'noon', 'afternoon', 'evening', 'night', 'midnight'] as const;
export type TimeOf = (typeof TIME_OF)[number];
export const TIME_TEXT_MAX = 40;
export const TIME_DAY_MAX = 9999;

/** Unset = no banner. `n` counts the changes (clients announce a new one once). */
export interface TimeOfDay {
  of?: TimeOf;
  text?: string; // the DM's own words; shown instead of the preset's name
  day?: number; // 1+
  n?: number;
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
