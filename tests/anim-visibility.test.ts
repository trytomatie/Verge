// Players and attack animations at the edge of what they see (fog, darkness, hidden tokens): a creature they
// see swinging at one they don't still swings on their screen, aimed at nothing; an unseen attacker stays unseen.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameEvent } from '../shared/protocol.ts';
import { createTable } from '../server/table.ts';
import { eventFor } from '../server/view.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

function setup() {
  const table = createTable(makeState());
  table.act(P1, { type: 'claim', char: 'wen' });
  const k = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 6, y: 6 }).data as { token: string };
  table.state.scenes.s1.tokens[k.token].hidden = true; // out of the players' sight
  return { table, kob: k.token };
}

test('a seen PC swinging at an unseen monster: the swing reaches players without its target', () => {
  const { table, kob } = setup();
  const e: GameEvent = { type: 'anim', token: 'tw', anim: 'attack', target: kob, at: [6, 6] };
  assert.deepEqual(eventFor(table.state, e, P1), { type: 'anim', token: 'tw', anim: 'attack' });
});

test('an unseen monster swinging at a PC stays unseen; a fully seen swing is unchanged', () => {
  const { table, kob } = setup();
  assert.equal(eventFor(table.state, { type: 'anim', token: kob, anim: 'attack', target: 'tw' }, P1), null);
  const seen = { type: 'anim', token: 'tw', anim: 'attack', target: 'tz' } as const;
  assert.deepEqual(eventFor(table.state, seen, P1), seen);
});
