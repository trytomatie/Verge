// Conversations end on their own (server/rules/talk.ts): an NPC's last line (end:true) closes the window after a
// reading delay (talkExpire, armed by server/app.ts) or on Close; a farewell option closes it when picked; a fight,
// a scene change, the NPC leaving or the PC going down close it too. Closing writes no log line and wakes no run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wakeReasons } from '../server/aidm.ts';
import { readMs } from '../server/rules/talk.ts';
import { createTable } from '../server/table.ts';
import type { GameEvent } from '../shared/protocol.ts';
import type { Actor } from '../shared/types.ts';
import { makeState } from './fixture.ts';

const DM: Actor = { role: 'dm' }, P1: Actor = { role: 'player', id: 'p1' };
function setup() {
  const s = makeState();
  s.characters.wen.player = 'p1';
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: () => 10, onEvent: e => events.push(e) });
  const kob = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 4, y: 1 }).data as { token: string };
  const ended = () => events.filter(e => e.type === 'talkEnded');
  return { table, events, ended, kob: kob.token };
}

test('talk end: the last line has no options, closes after the reading time, and takes no answer meanwhile', t => {
  const { table, ended, kob } = setup();
  const t0 = Date.now();
  t.mock.method(Date, 'now', () => t0);
  const line = 'Off with you, then. Mind the rats.';
  const r = table.act(DM, { type: 'talk', npc: 'Grik', token: kob, line, to: 'wen', end: true, options: [{ text: 'ignored' }] });
  assert.equal(r.ok, true);
  assert.equal((r.data as { ended: boolean }).ended, true);
  const tk = table.state.talk!;
  assert.deepEqual([tk.end, tk.options, tk.closeAt], [true, [], t0 + readMs(line)]);
  assert.ok(readMs(line) >= 4000 && readMs('x'.repeat(2000)) === 15000, 'longer lines stay longer, within bounds');
  assert.equal(table.act(P1, { type: 'talkReply', text: 'Wait!' }).ok, false, 'over: no more answers');
  assert.equal(table.act(DM, { type: 'talkExpire' }).ok, false, 'not read yet');
  assert.ok(table.state.talk);
  const logN = table.state.logN;
  t.mock.method(Date, 'now', () => t0 + readMs(line));
  assert.equal(table.act(P1, { type: 'talkExpire' }).ok, false, 'the server closes it, not a player');
  assert.equal(table.act(DM, { type: 'talkExpire' }).ok, true);
  assert.equal(table.state.talk, null);
  assert.deepEqual(ended(), [{ type: 'talkEnded', npc: 'Grik', why: 'read' }]);
  assert.equal(table.state.logN, logN, 'closing is no log line');
});

test('talk end: a farewell option shows the PC\'s line and closes the conversation; others keep it open', () => {
  const { table, ended, kob, events } = setup();
  table.act(DM, { type: 'talk', npc: 'Grik', token: kob, line: 'Anything else?', to: 'wen', options: [{ text: 'Tell me more.' }, { text: 'Goodbye.', end: true }] });
  assert.deepEqual(table.state.talk!.options[1], { text: 'Goodbye.', end: true });
  const r = table.act(P1, { type: 'talkReply', choice: 1 });
  assert.equal(r.ok, true);
  assert.equal((r.data as { ended: boolean }).ended, true);
  assert.equal(table.state.talk, null);
  assert.equal(table.state.log.at(-1)!.text, 'Goodbye.');
  assert.ok(events.some(e => e.type === 'say' && e.text === 'Goodbye.'));
  assert.deepEqual(ended(), [{ type: 'talkEnded', npc: 'Grik', why: 'farewell', who: 'Wen' }]);
  table.act(DM, { type: 'talk', npc: 'Grik', token: kob, line: 'Anything else?', to: 'wen', options: [{ text: 'Tell me more.' }, { text: 'Goodbye.', end: true }] });
  table.act(P1, { type: 'talkReply', choice: 0 });
  assert.ok(table.state.talk, 'an ordinary answer keeps it open');
});

test('talk end: a fight, a scene change, the NPC leaving or the PC going down close it', () => {
  const open = (x: ReturnType<typeof setup>) => x.table.act(DM, { type: 'talk', npc: 'Grik', token: x.kob, line: 'So.', to: 'wen', options: [{ text: 'So.' }] });
  const cases: [string, (x: ReturnType<typeof setup>) => unknown][] = [
    ['fight', x => x.table.act(DM, { type: 'startCombat' })],
    ['scene', x => x.table.act(DM, { type: 'scene', id: 's2', now: true })],
    ['gone', x => x.table.act(DM, { type: 'removeToken', token: x.kob })],
    ['down', x => x.table.act(DM, { type: 'setHp', char: 'wen', hp: 0 })],
  ];
  for (const [why, doIt] of cases) {
    const x = setup();
    open(x);
    doIt(x);
    assert.equal(x.table.state.talk, null, why);
    assert.equal((x.ended()[0] as { why: string } | undefined)?.why, why);
  }
  const calm = setup();
  open(calm);
  calm.table.act(DM, { type: 'move', token: calm.kob, x: 5, y: 1 });
  calm.table.act(DM, { type: 'setHp', char: 'zib', hp: 1 });
  assert.ok(calm.table.state.talk, 'walking about and others getting hurt keep it open');
});

test('talk end: a window closing by itself wakes no AI DM run', () => {
  const s = makeState();
  s.settings.aiRole = 'full';
  assert.deepEqual(wakeReasons(s, [{ n: 1, t: 0, kind: 'event', event: { type: 'talkEnded', npc: 'Grik', why: 'read' } }], []), []);
});
