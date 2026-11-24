// The DM's hand: a DM move where no path leads picks the token up and sets it down (walk event `lift`), a path
// around walls is still walked, players and WASD never go through. The carry's curve: client/src/map/anim.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import { liftDur, liftPose } from '../client/src/map/anim.ts';
import type { GameEvent } from '../shared/protocol.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

function setup(walls: string[]) {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.scenes.s1.walls = walls;
  s.scenes.s1.tokens.tz.x = 0; // Zib out of the way
  s.scenes.s1.tokens.tz.y = 7;
  const ev: GameEvent[] = [];
  return { t: createTable(s, { onEvent: e => void ev.push(e) }), ev };
}
const col = (x: number, rows = 8) => Array.from({ length: rows }, (_, j) => `${x},${j}`);
const walk = (ev: GameEvent[]) => ev.filter(e => e.type === 'walk').at(-1) as Extract<GameEvent, { type: 'walk' }>;

test('a DM move with no way there is a lift: set down at once, marked for the carry animation', () => {
  const { t, ev } = setup(col(4)); // a wall from top to bottom: no way across
  assert.ok(t.act(DM, { type: 'move', token: 'tw', x: 7, y: 1 }).ok);
  assert.deepEqual([t.state.scenes.s1.tokens.tw.x, t.state.scenes.s1.tokens.tw.y], [7, 1]);
  assert.equal(walk(ev).lift, true);
  // players are still blocked, and WASD never goes through, not even for the DM
  assert.equal(t.act(P1, { type: 'move', token: 'tw', x: 1, y: 1 }).ok, false);
  assert.equal(t.act(DM, { type: 'move', token: 'tw', x: 2.5, y: 1, free: true }).ok, false);
});

test('a DM move with a way around walls walks it (no lift)', () => {
  const { t, ev } = setup(col(4, 6)); // a gap at the bottom
  assert.ok(t.act(DM, { type: 'move', token: 'tw', x: 7, y: 1 }).ok);
  const w = walk(ev);
  assert.equal(w.lift, undefined);
  assert.ok(w.path.length > 2, 'around the wall');
});

test('the carry: starts and ends on the ground, rises, travels the whole way, a short squash at the end', () => {
  assert.deepEqual(liftPose(0), { t: 0, h: 0, sway: 0, squash: 1 });
  const mid = liftPose(0.5);
  assert.ok(mid.h > 0.3 && mid.h < 0.5 && mid.t > 0.3 && mid.t < 0.7, 'just off the ground');
  assert.equal(liftPose(1).h, 0);
  assert.equal(liftPose(1).t, 1);
  assert.ok(liftPose(0.97).squash < 1);
  assert.ok(liftDur(1) < liftDur(10) && liftDur(100) === 1300);
});
