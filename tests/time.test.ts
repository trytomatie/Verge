// The time of day banner: setTime (server/time.ts), its log lines, the save migration, the views, MCP set_time.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHub } from '../server/events.ts';
import { createMcp } from '../server/mcp.ts';
import { migrate } from '../server/store.ts';
import { createTable } from '../server/table.ts';
import { timeLine } from '../server/time.ts';
import { partyView, viewFor } from '../server/view.ts';
import { setLang, t, tr } from '../shared/i18n/index.ts';
import { hasTime, timeIcon, timeMsg } from '../shared/time.ts';
import type { GameState } from '../shared/types.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const AI = { role: 'ai' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

const lastLog = (s: GameState) => s.log.at(-1)!;

test('setTime: DM side only; presets, day and custom text', () => {
  const table = createTable(makeState());
  table.act(P1, { type: 'claim', char: 'wen' });
  assert.equal(table.act(P1, { type: 'setTime', of: 'evening' }).errorKey, 'err.timeDmOnly');
  assert.equal(table.state.time, undefined);

  assert.equal(table.act(DM, { type: 'setTime', of: 'evening', day: 3 }).ok, true);
  assert.deepEqual(table.state.time, { of: 'evening', day: 3, n: 1 });
  assert.equal(lastLog(table.state).text, 'Day 3, evening.');
  assert.equal(lastLog(table.state).key, 'log.timeDayOf');

  // a field left out stays; a custom text replaces the preset
  assert.equal(table.act(AI, { type: 'setTime', text: '  Late   at night ' }).ok, true);
  assert.deepEqual(table.state.time, { text: 'Late at night', day: 3, n: 2 });
  assert.equal(lastLog(table.state).text, 'Day 3, Late at night.');
  // a preset replaces the text; day 0 drops the day
  table.act(DM, { type: 'setTime', of: 'morning', day: 0 });
  assert.deepEqual(table.state.time, { of: 'morning', n: 3 });
  assert.equal(lastLog(table.state).text, 'It is morning.');
  table.act(DM, { type: 'setTime', of: null, text: 'the witching hour' });
  assert.equal(lastLog(table.state).text, 'It is the witching hour.');

  // nothing changed: no log line, no new n
  const n = table.state.logN;
  assert.equal(table.act(DM, { type: 'setTime', text: 'the witching hour' }).ok, true);
  assert.equal(table.state.logN, n);
  assert.equal((table.state as GameState).time?.n, 4);

  // clear: no banner, but n stays so clients don't mistake the next one for an old one
  table.act(DM, { type: 'setTime', clear: true });
  assert.deepEqual(table.state.time, { n: 5 });
  assert.equal(hasTime(table.state.time), false);
  assert.equal(lastLog(table.state).key, 'log.timeClear');
  table.act(DM, { type: 'setTime', day: 4 });
  assert.equal(lastLog(table.state).text, 'Day 4.');
  // undo works like any DM action
  table.act(DM, { type: 'undo' });
  assert.deepEqual(table.state.time, { n: 5 });
});

test('setTime: validation (preset list, text length, day >= 1)', () => {
  const table = createTable(makeState());
  assert.equal(table.act(DM, { type: 'setTime', of: 'teatime' }).errorKey, 'err.timeOf');
  assert.equal(table.act(DM, { type: 'setTime', text: 'x'.repeat(41) }).errorKey, 'err.timeText');
  assert.equal(table.act(DM, { type: 'setTime', text: 'x'.repeat(40) }).ok, true);
  assert.equal(table.act(DM, { type: 'setTime', day: -1 }).errorKey, 'err.timeDay');
  assert.equal(table.act(DM, { type: 'setTime', day: 2.5 }).errorKey, 'err.timeDay');
  assert.equal(table.act(DM, { type: 'setTime', day: 'soon' }).errorKey, 'err.timeDay');
  // control characters become spaces: one plain line
  table.act(DM, { type: 'setTime', text: 'Dusk\n<b>x</b>' });
  assert.equal(table.state.time!.text, 'Dusk <b>x</b>'); // React shows it as text
  // a refused change leaves the state alone
  assert.equal(table.act(DM, { type: 'setTime', of: 'noon', day: 0.5 }).ok, false);
  assert.equal(table.state.time!.of, undefined);
});

test('setTime addDays: relative steps (the DM bar\'s - / +), below 1 drops the day', () => {
  const table = createTable(makeState());
  for (let i = 0; i < 3; i++) table.act(DM, { type: 'setTime', addDays: 1 });
  assert.equal(table.state.time!.day, 3);
  assert.equal(lastLog(table.state).text, 'Day 3.');
  table.act(AI, { type: 'setTime', of: 'dawn', addDays: 1 });
  assert.deepEqual(table.state.time, { of: 'dawn', day: 4, n: 4 });
  table.act(DM, { type: 'setTime', addDays: -10 });
  assert.deepEqual(table.state.time, { of: 'dawn', n: 5 });
  assert.equal(table.act(DM, { type: 'setTime', addDays: 0.5 }).errorKey, 'err.timeDay');
});

test('time: banner text, icon and log lines in English and German', () => {
  assert.equal(tr('en', timeMsg({ of: 'evening', day: 3 }).key, timeMsg({ of: 'evening', day: 3 }).params), 'Day 3 · Evening');
  assert.equal(tr('de', timeMsg({ of: 'evening', day: 3 }).key, timeMsg({ of: 'evening', day: 3 }).params), 'Tag 3 · Abend');
  assert.equal(tr('en', timeMsg({ of: 'noon' }).key, timeMsg({ of: 'noon' }).params), 'Noon');
  assert.equal(tr('en', timeMsg({ text: 'Late, very late', day: 2 }).key, timeMsg({ text: 'Late, very late', day: 2 }).params), 'Day 2 · Late, very late');
  assert.equal(tr('en', timeMsg({ day: 7 }).key, timeMsg({ day: 7 }).params), 'Day 7');
  assert.equal(timeIcon({ of: 'night' }), 'icon_lib_nature_moon');
  assert.equal(timeIcon({ of: 'noon' }), 'icon_lib_nature_sun');
  assert.equal(timeIcon({ of: 'noon', text: 'High noon' }), undefined);

  const table = createTable(makeState());
  table.act(DM, { type: 'setTime', of: 'evening' });
  const e = lastLog(table.state);
  setLang('de');
  try {
    assert.equal(t(e.key!, e.params), 'Es ist Abend.');
  } finally {
    setLang('en');
  }
});

test('time: old saves stay unset; broken fields are dropped', () => {
  const s = makeState();
  delete s.time;
  assert.equal('time' in migrate(s), false);
  const bad = { ...makeState(), time: { of: 'teatime', text: 7, day: -2, n: 'x' } } as unknown as GameState;
  assert.equal('time' in migrate(bad), false);
  const ok = { ...makeState(), time: { of: 'dawn', text: 'x'.repeat(60), day: 2, n: 4 } } as unknown as GameState;
  assert.deepEqual(migrate(ok).time, { of: 'dawn', text: 'x'.repeat(40), day: 2, n: 4 });
});

test('time: players and the stream page see it', () => {
  const table = createTable(makeState());
  table.act(P1, { type: 'claim', char: 'wen' });
  table.act(DM, { type: 'setTime', of: 'dawn', day: 1 });
  assert.deepEqual(viewFor(table.state, P1).time, { of: 'dawn', day: 1, n: 1 });
  assert.deepEqual(partyView(table.state).time, { of: 'dawn', day: 1, n: 1 });
  assert.equal(timeLine(table.state.time), 'Time: day 1, dawn');
  assert.match(timeLine(undefined), /not set/);
});

/* ------------------------------------------------------------------ MCP */

const hub = createHub();
const mtable = createTable(makeState(), { onEvent: e => hub.push('event', { event: e }) });
const mcp = createMcp({ table: mtable, hub, auth: { checkMcp: t => t === 'tok' } });
const server = http.createServer((req, res) => {
  mcp(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(500).end();
  });
});
let client: Client;
async function call(name: string, args: Record<string, unknown> = {}) {
  const r: any = await client.callTool({ name, arguments: args });
  return r.content.map((c: any) => c.text).join('\n') as string;
}

before(async () => {
  mtable.act(DM, { type: 'settings', patch: { aiRole: 'full' } });
  await new Promise<void>(res => server.listen(0, '127.0.0.1', res));
  client = new Client({ name: 'test', version: '1' });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: 'Bearer tok' } } }));
});
after(async () => {
  await client.close();
  server.closeAllConnections();
  await new Promise(res => server.close(res));
});

test('MCP set_time and the look_at_table line', async () => {
  assert.match(await call('look_at_table'), /^Time: not set/m);
  const out = await call('set_time', { of: 'evening', day: 3 });
  assert.match(out, /Day 3, evening\./);
  assert.match(out, /Time: day 3, evening/);
  assert.deepEqual(mtable.state.time, { of: 'evening', day: 3, n: 1 });
  assert.match(await call('look_at_table'), /^Time: day 3, evening$/m);
  assert.match(await call('set_time', { text: 'Late at night' }), /Time: day 3, "Late at night"/);
  assert.match(await call('set_time', { text: 'x'.repeat(41) }), /Refused: The time text can be at most 40/);
  assert.match(await call('set_time', { day: 0 }), /It is Late at night\./);
  // the long rest's answer says what time it is
  assert.match(await call('rest', { kind: 'long' }), /Time: "Late at night" \(set_time/);
});

test('MCP set_calendar, set_time step / date and the look_at_table calendar line', async () => {
  assert.doesNotMatch(await call('look_at_table'), /^Calendar:/m);
  const out = await call('set_calendar', { weekdays: ['Moonday', 'Toilday'], months: [{ name: 'Frostfall', days: 30 }, { name: 'Thawmoon', days: 30 }], year: 1492, era: 'DR' });
  assert.match(out, /^Calendar: weekdays Moonday, Toilday; months Frostfall \(30\), Thawmoon \(30\); day 1 is in year 1492 DR/m);
  assert.match(await call('look_at_table'), /^Calendar: weekdays Moonday/m);
  assert.match(await call('set_time', { date: { month: 'Thawmoon', date: 2 } }), /Time: day 32 \(Toilday, 2 Thawmoon, 1492 DR\)/);
  await call('set_time', { of: 'midnight' });
  assert.match(await call('set_time', { step: 1 }), /Time: day 33 \(Moonday, 3 Thawmoon, 1492 DR\), dawn/);
  assert.match(await call('set_time', { date: { month: 'Nope', date: 1 } }), /Refused: That date is not on the calendar/);
  assert.match(await call('set_calendar', { months: [{ name: 'Bad', days: 0 }] }), /Refused: A month has 1 to 400 days/);
  assert.match(await call('set_calendar', { clear: true }), /Calendar: none/);
});
