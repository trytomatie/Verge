// The calendar and the calendar clock (shared/time.ts, server/time.ts): date math, stepping the time of day,
// setCalendar / placeClock / setTime step + date, validation, the save migration, the views and undo.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migrate } from '../server/store.ts';
import { createTable } from '../server/table.ts';
import { calendarLine, timeLine } from '../server/time.ts';
import { partyView, viewFor } from '../server/view.ts';
import { tr } from '../shared/i18n/index.ts';
import { calDate, calDateMsg, CLOCK_DEFAULT, clockShown, dayOfDate, parseCalendar, stepTime, type Calendar } from '../shared/time.ts';
import type { GameState } from '../shared/types.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

const HARPTOS: Calendar = {
  weekdays: ['Moonday', 'Toilday', 'Wealday'],
  months: [{ name: 'Frostfall', days: 30 }, { name: 'Thawmoon', days: 28 }, { name: 'Greenreach', days: 31 }],
  year: 1492,
  era: 'DR',
};
const words = (cd: ReturnType<typeof calDate>, l: 'en' | 'de' = 'en') => {
  const m = calDateMsg(cd);
  return m && tr(l, m.key, m.params);
};

test('calDate: no calendar = the plain day counter', () => {
  assert.deepEqual(calDate(7), { day: 7, date: 7 });
  assert.equal(calDateMsg(calDate(7)), undefined);
});

test('calDate: weekdays cycle, months roll over into the next year', () => {
  assert.equal(calDate(1, HARPTOS).weekday, 'Moonday');
  assert.equal(calDate(3, HARPTOS).weekday, 'Wealday');
  assert.equal(calDate(4, HARPTOS).weekday, 'Moonday');
  assert.deepEqual(calDate(1, HARPTOS), { day: 1, date: 1, weekday: 'Moonday', month: 'Frostfall', monthNo: 1, year: 1492, era: 'DR' });
  assert.equal(calDate(30, HARPTOS).month, 'Frostfall');
  assert.equal(calDate(30, HARPTOS).date, 30);
  const d31 = calDate(31, HARPTOS);
  assert.equal(d31.month, 'Thawmoon');
  assert.equal(d31.date, 1);
  assert.equal(calDate(89, HARPTOS).month, 'Greenreach'); // 30 + 28 + 31 = 89: the year's last day
  assert.equal(calDate(89, HARPTOS).date, 31);
  const ny = calDate(90, HARPTOS);
  assert.deepEqual([ny.month, ny.date, ny.year], ['Frostfall', 1, 1493]);
  assert.equal(calDate(90 + 89 * 10, HARPTOS).year, 1503);
});

test('calDate: weekdays only, months only, year only', () => {
  assert.deepEqual(calDate(9, { weekdays: ['A', 'B'] }), { day: 9, date: 9, weekday: 'A' });
  assert.deepEqual(calDate(12, { months: [{ name: 'Long', days: 10 }] }), { day: 12, date: 2, month: 'Long', monthNo: 1 });
  // a year without months never moves
  assert.deepEqual(calDate(500, { year: 3, era: 'AE' }), { day: 500, date: 500, year: 3, era: 'AE' });
});

test('calDateMsg: the date in words, every combination, English and German', () => {
  assert.equal(words(calDate(31, HARPTOS)), 'Moonday, 1 Thawmoon, 1492 DR');
  assert.equal(words(calDate(31, HARPTOS), 'de'), 'Moonday, 1. Thawmoon 1492 DR');
  assert.equal(words(calDate(5, { weekdays: ['A', 'B'] })), 'A, day 5');
  assert.equal(words(calDate(5, { weekdays: ['A', 'B'], year: 7 })), 'A, day 5, 7');
  assert.equal(words(calDate(5, { year: 7, era: 'AE' })), 'Day 5, 7 AE');
  assert.equal(words(calDate(5, { months: [{ name: 'M', days: 3 }] })), '2 M');
  assert.equal(words(calDate(5, { months: [{ name: 'M', days: 3 }], year: 1 })), '2 M, 2');
  assert.equal(words(calDate(5, { months: [{ name: 'M', days: 3 }], weekdays: ['X'] })), 'X, 2 M');
});

test('dayOfDate: a date back to its day number (by month number or name)', () => {
  assert.equal(dayOfDate(HARPTOS, { month: 1, date: 1 }), 1);
  assert.equal(dayOfDate(HARPTOS, { month: 'thawmoon', date: 1 }), 31);
  assert.equal(dayOfDate(HARPTOS, { month: '2', date: 1 }), 31);
  assert.equal(dayOfDate(HARPTOS, { month: 3, date: 31, year: 1492 }), 89);
  assert.equal(dayOfDate(HARPTOS, { month: 1, date: 1, year: 1493 }), 90);
  for (const d of [1, 31, 89, 90, 1000]) {
    const cd = calDate(d, HARPTOS);
    assert.equal(dayOfDate(HARPTOS, { month: cd.monthNo!, date: cd.date, year: cd.year }), d);
  }
  assert.equal(dayOfDate(HARPTOS, { month: 2, date: 29 }), undefined); // Thawmoon has 28
  assert.equal(dayOfDate(HARPTOS, { month: 4, date: 1 }), undefined);
  assert.equal(dayOfDate(HARPTOS, { month: 'Nope', date: 1 }), undefined);
  assert.equal(dayOfDate(HARPTOS, { month: 1, date: 1, year: 1491 }), undefined); // before day 1
  assert.equal(dayOfDate({ weekdays: ['A'] }, { month: 1, date: 1 }), undefined); // no months
});

test('stepTime: through the slots, rolling over past midnight', () => {
  assert.deepEqual(stepTime('dawn', 3, 1), { of: 'morning', day: 3 });
  assert.deepEqual(stepTime('night', 3, 1), { of: 'midnight', day: 3 });
  assert.deepEqual(stepTime('midnight', 3, 1), { of: 'dawn', day: 4 });
  assert.deepEqual(stepTime('evening', 3, 7), { of: 'evening', day: 4 });
  assert.deepEqual(stepTime('evening', 3, 15), { of: 'night', day: 5 });
  assert.deepEqual(stepTime('dawn', 3, -1), { of: 'midnight', day: 2 });
  assert.deepEqual(stepTime('dawn', 1, -1), { of: 'midnight', day: undefined }); // below day 1: no day
  // from nothing (or own words): the first step is dawn; a rollover with no day counts from day 1
  assert.deepEqual(stepTime(undefined, undefined, 1), { of: 'dawn', day: undefined });
  assert.deepEqual(stepTime(undefined, 5, -1), { of: 'midnight', day: 5 });
  assert.deepEqual(stepTime('midnight', undefined, 1), { of: 'dawn', day: 2 });
});

test('parseCalendar: cleans names, drops empties, refuses what does not fit', () => {
  assert.deepEqual(parseCalendar({ weekdays: [' Moon\nday ', '', 'Sun'], months: [{ name: 'A', days: 3 }, { name: '', days: 9 }], year: '12', era: ' DR ' }).cal,
    { weekdays: ['Moon day', 'Sun'], months: [{ name: 'A', days: 3 }], year: 12, era: 'DR' });
  assert.deepEqual(parseCalendar({ weekdays: [], months: [] }), {});
  assert.equal(parseCalendar({ weekdays: Array(15).fill('x') }).error, 'err.calWeekdays');
  assert.equal(parseCalendar({ months: Array(25).fill({ name: 'x', days: 1 }) }).error, 'err.calMonths');
  assert.equal(parseCalendar({ months: [{ name: 'x', days: 0 }] }).error, 'err.calMonthDays');
  assert.equal(parseCalendar({ months: [{ name: 'x', days: 2.5 }] }).error, 'err.calMonthDays');
  assert.equal(parseCalendar({ year: 'soon' }).error, 'err.calYear');
  assert.equal(parseCalendar({ weekdays: ['x'.repeat(40)] }).cal!.weekdays![0].length, 24);
});

test('setCalendar: DM side only; kept through time changes and clear; no new n, no log line', () => {
  const table = createTable(makeState());
  table.act(P1, { type: 'claim', char: 'wen' });
  assert.equal(table.act(P1, { type: 'setCalendar', weekdays: ['A'] }).errorKey, 'err.timeDmOnly');
  assert.equal(table.state.time, undefined);
  const logN = table.state.logN;
  assert.equal(table.act(DM, { type: 'setCalendar', ...HARPTOS }).ok, true);
  assert.deepEqual(table.state.time, { cal: HARPTOS });
  assert.equal(table.state.logN, logN);
  table.act(DM, { type: 'setTime', of: 'noon', day: 31 });
  assert.deepEqual(table.state.time, { of: 'noon', day: 31, n: 1, cal: HARPTOS });
  table.act(AI, { type: 'setTime', clear: true });
  assert.deepEqual(table.state.time, { n: 2, cal: HARPTOS });
  // replaced whole; clear drops it
  table.act(DM, { type: 'setCalendar', weekdays: ['X', 'Y'] });
  assert.deepEqual((table.state as GameState).time!.cal, { weekdays: ['X', 'Y'] });
  table.act(DM, { type: 'setCalendar', clear: true });
  assert.deepEqual(table.state.time, { n: 2 });
  // validation (the zod schema drops unknown fields; the handler checks the rest)
  assert.equal(table.act(DM, { type: 'setCalendar', months: [{ name: 'M', days: 0 }] }).errorKey, 'err.calMonthDays');
  assert.equal(table.act(DM, { type: 'setCalendar', weekdays: Array(15).fill('w') }).errorKey, 'err.calWeekdays');
  assert.equal(table.act(DM, { type: 'setCalendar', year: 'soon' }).errorKey, 'err.calYear');
  assert.equal(table.act(DM, { type: 'setCalendar', weekdays: 'Moonday' } as never).ok, false); // not a list
  assert.equal(table.act(DM, { type: 'setCalendar', weekdays: ['A'], secret: 1 } as never).ok, true);
  assert.deepEqual((table.state as GameState).time!.cal, { weekdays: ['A'] });
});

test('setTime step: the next time of day, rolling over to the next day; own words step to dawn', () => {
  const table = createTable(makeState());
  table.act(DM, { type: 'setTime', of: 'night', day: 2 });
  table.act(DM, { type: 'setTime', step: 1 });
  assert.deepEqual(table.state.time, { of: 'midnight', day: 2, n: 2 });
  table.act(AI, { type: 'setTime', step: 1 });
  assert.deepEqual(table.state.time, { of: 'dawn', day: 3, n: 3 });
  assert.equal(table.state.log.at(-1)!.text, 'Day 3, dawn.');
  table.act(DM, { type: 'setTime', text: 'Teatime' });
  table.act(DM, { type: 'setTime', step: 1 });
  assert.deepEqual(table.state.time, { of: 'dawn', day: 3, n: 5 });
  table.act(DM, { type: 'setTime', step: -2 });
  assert.deepEqual(table.state.time, { of: 'night', day: 2, n: 6 });
  assert.equal(table.act(DM, { type: 'setTime', step: 1.5 }).errorKey, 'err.timeStep');
  assert.equal(table.act(DM, { type: 'setTime', step: 10_000 }).errorKey, 'err.timeStep');
  assert.equal(table.act(P1, { type: 'setTime', step: 1 }).errorKey, 'err.timeDmOnly');
  // step 0 changes nothing
  const n = table.state.logN;
  table.act(DM, { type: 'setTime', step: 0 });
  assert.equal(table.state.logN, n);
});

test('setTime date: a day by its date on the calendar', () => {
  const table = createTable(makeState());
  assert.equal(table.act(DM, { type: 'setTime', date: { month: 1, date: 1 } }).errorKey, 'err.calNoMonths');
  table.act(DM, { type: 'setCalendar', ...HARPTOS });
  assert.equal(table.act(DM, { type: 'setTime', date: { month: 'Thawmoon', date: 3, year: 1493 } }).ok, true);
  assert.equal(table.state.time!.day, 89 + 30 + 3);
  assert.equal(table.act(DM, { type: 'setTime', date: { month: 2, date: 29 } }).errorKey, 'err.calDate');
  assert.equal(table.act(DM, { type: 'setTime', date: { month: 1, date: 1, year: 1400 } }).errorKey, 'err.calDate');
  assert.equal(table.state.time!.day, 122);
});

test('placeClock: DM side only, fractions clamped, sizes checked, no undo step, kept through undo', () => {
  const table = createTable(makeState());
  table.act(P1, { type: 'claim', char: 'wen' });
  assert.equal(table.state.clock, undefined);
  assert.equal(table.act(P1, { type: 'placeClock', x: 0.5 }).errorKey, 'err.clockDmOnly');
  assert.equal(table.act(DM, { type: 'placeClock', x: 0.5, y: 1.4 }).ok, true);
  assert.deepEqual(table.state.clock, { x: 0.5, y: 1, size: 'm' });
  assert.equal(table.act(DM, { type: 'placeClock', size: 'xl' }).errorKey, 'err.clockSize');
  table.act(DM, { type: 'placeClock', size: 'l', hidden: true });
  assert.deepEqual(table.state.clock, { x: 0.5, y: 1, size: 'l', hidden: true });
  table.act(DM, { type: 'placeClock', hidden: false, x: 0.12345 });
  assert.deepEqual(table.state.clock, { x: 0.123, y: 1, size: 'l' });
  assert.equal(table.act(DM, { type: 'placeClock', x: 'left' } as never).ok, false);
  // undo takes back the time, not the clock moved since
  table.act(DM, { type: 'setTime', of: 'dawn' });
  table.act(DM, { type: 'placeClock', x: 1, y: 0 });
  table.act(DM, { type: 'undo' });
  assert.equal(table.state.time?.of, undefined);
  assert.deepEqual(table.state.clock, { x: 1, y: 0, size: 'l' });
});

test('clockShown: on by default once there is a time; hidden by the DM', () => {
  assert.equal(clockShown({}), false);
  assert.equal(clockShown({ time: { n: 3 } }), false); // cleared
  assert.equal(clockShown({ time: { of: 'dawn' } }), true);
  assert.equal(clockShown({ time: { day: 2 }, clock: { ...CLOCK_DEFAULT, hidden: true } }), false);
  assert.deepEqual(CLOCK_DEFAULT, { x: 0, y: 0, size: 'm' });
});

test('calendar + clock: the save migration keeps good parts and drops broken ones', () => {
  const ok = { ...makeState(), time: { day: 2, cal: HARPTOS }, clock: { x: 0.5, y: 0, size: 'l', hidden: true } } as unknown as GameState;
  const m = migrate(ok);
  assert.deepEqual(m.time, { day: 2, cal: HARPTOS });
  assert.deepEqual(m.clock, { x: 0.5, y: 0, size: 'l', hidden: true });
  const bad = { ...makeState(), time: { day: 2, cal: { months: [{ name: 'x', days: -1 }] } }, clock: { x: 3, y: 0 } } as unknown as GameState;
  const b = migrate(bad);
  assert.deepEqual(b.time, { day: 2 });
  assert.equal('clock' in b, false);
  const odd = migrate({ ...makeState(), clock: { x: 1, y: 1, size: 'huge' } } as unknown as GameState);
  assert.deepEqual(odd.clock, { x: 1, y: 1, size: 'm' });
});

test('calendar + clock: players and the stream page see both; the AI gets the date in words', () => {
  const table = createTable(makeState());
  table.act(P1, { type: 'claim', char: 'wen' });
  table.act(DM, { type: 'setCalendar', ...HARPTOS });
  table.act(DM, { type: 'setTime', of: 'evening', day: 31 });
  table.act(DM, { type: 'placeClock', x: 1, y: 0, size: 's' });
  assert.deepEqual(viewFor(table.state, P1).time?.cal, HARPTOS);
  assert.deepEqual(viewFor(table.state, P1).clock, { x: 1, y: 0, size: 's' });
  assert.deepEqual(partyView(table.state).clock, { x: 1, y: 0, size: 's' });
  assert.equal(timeLine(table.state.time), 'Time: day 31 (Moonday, 1 Thawmoon, 1492 DR), evening');
  assert.match(calendarLine(table.state.time), /^Calendar: weekdays Moonday, Toilday, Wealday; months Frostfall \(30\), Thawmoon \(28\), Greenreach \(31\); day 1 is in year 1492 DR/);
  assert.equal(calendarLine(undefined), '');
  assert.equal(timeLine({ of: 'noon', day: 4 }), 'Time: day 4, noon'); // no calendar: as before
});
