// The time of day (state.time, shared/time.ts): action setTime {of?, text?, day?, addDays?, clear?}, DM side only.
// After a clear state.time keeps only `n` (no banner).
// A field left out keeps its value; '' / null / 0 clears it (of: '' clears the preset, text: '' the DM's words,
// day: 0 the day); clear: true drops the whole banner. A custom text replaces the preset (and a preset the text).
import { cleanTimeText, hasTime, isTimeOf, timeLogMsg, TIME_DAY_MAX, TIME_TEXT_MAX, type TimeOfDay } from '../shared/time.ts';
import { msg } from '../shared/i18n/index.ts';
import { isDmSide, refuse, type Handler } from './table.ts';

type Input = { of?: string | null; text?: string | null; day?: number | string | null; addDays?: number; clear?: boolean };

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
    }
    const same = old.of === next.of && old.text === next.text && old.day === next.day;
    if (same) return;
    const n = (old.n || 0) + 1;
    // `n` stays when cleared, so a client never mistakes the next time for one it has already announced
    s.time = { ...(next.of ? { of: next.of } : {}), ...(next.text ? { text: next.text } : {}), ...(next.day ? { day: next.day } : {}), n };
    const m = timeLogMsg(next);
    ctx.log('sys', msg(m.key, m.params));
  },
};

/** For the AI (look_at_table, set_time's answer): "Time: day 3, evening" / "Time: not set". */
export function timeLine(tm?: TimeOfDay): string {
  if (!hasTime(tm)) return 'Time: not set (set_time when it matters)';
  const bits = [tm.day ? `day ${tm.day}` : '', tm.text ? `"${tm.text}"` : tm.of || ''].filter(Boolean);
  return `Time: ${bits.join(', ')}`;
}
