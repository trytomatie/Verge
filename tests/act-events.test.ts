// Events go out only once an action went through (server/table.ts act): a refused or crashed action animates
// nothing on any client, whatever handler it is (not only the rules' buffered ones).
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { GameEvent } from '../shared/protocol.ts';
import { core, createTable, type Handler } from '../server/table.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const extra: Record<string, Handler> = {
  testRefuse: ctx => (ctx.emit({ type: 'ping', x: 1, y: 1, who: 'DM' }), 'No'),
  testCrash: ctx => {
    ctx.emit({ type: 'ping', x: 2, y: 2, who: 'DM' });
    throw new Error('boom');
  },
  testTwo: ctx => {
    ctx.emit({ type: 'ping', x: 3, y: 3, who: 'DM' });
    ctx.state.notes = 'changed';
    ctx.emit({ type: 'ping', x: 4, y: 4, who: 'DM' });
  },
};
Object.assign(core, extra); // createTable copies the handlers when it is made
after(() => {
  for (const k of Object.keys(extra)) delete core[k];
});

function setup() {
  const evs: GameEvent[] = [];
  const seen: string[] = []; // the notes as they were when each event was emitted
  const sent: GameEvent[] = [];
  const t = createTable(makeState(), {
    onEvent: e => void evs.push(e),
    seeEvent: e => {
      seen.push(t.state.notes || '');
      return () => void sent.push(e);
    },
  });
  return { t, evs, seen, sent };
}

test('a refused action emits nothing', () => {
  const { t, evs, sent } = setup();
  const r = t.act(DM, { type: 'testRefuse' });
  assert.equal(r.ok, false);
  assert.deepEqual(evs, []);
  assert.deepEqual(sent, []);
});

test('a crashed action emits nothing and changes nothing', () => {
  const { t, evs, sent } = setup();
  const err = console.error;
  console.error = () => {};
  try {
    assert.equal(t.act(DM, { type: 'testCrash' }).ok, false);
  } finally {
    console.error = err;
  }
  assert.deepEqual(evs, []);
  assert.deepEqual(sent, []);
});

test('a kept action sends its events in order before act returns; seeEvent sees the state mid-action', () => {
  const { t, evs, seen, sent } = setup();
  assert.ok(t.act(DM, { type: 'testTwo' }).ok);
  assert.deepEqual(evs.map(e => (e as { x: number }).x), [3, 4]);
  assert.deepEqual(sent.map(e => (e as { x: number }).x), [3, 4]);
  assert.deepEqual(seen, ['', 'changed']);
  // and a refusal after it doesn't resend or leak anything
  t.act(DM, { type: 'testRefuse' });
  assert.equal(evs.length, 2);
});

test('a core handler refused partway (say with nothing to say) and a good one', () => {
  const { t, evs } = setup();
  assert.equal(t.act(DM, { type: 'say', text: '  ' }).ok, false);
  assert.equal(evs.length, 0);
  assert.ok(t.act(DM, { type: 'say', text: 'Hi', as: 'Barkeep' }).ok);
  assert.equal(evs[0]?.type, 'say');
});
