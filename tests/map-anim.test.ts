import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actFrame, actLen, along, cellFor, eventTokens, fxFrame, normAnim, releaseAt, spellLook, walkDur, type Anims } from '../client/src/map/anim.ts';

const anims: Anims = {
  idle_down: [[0, 0], [10, 0]], idle_left: [[0, 10], [10, 10]],
  walk_down: [[0, 20], [10, 20], [20, 20]],
  atk_left: [[0, 30], [10, 30], [20, 30]], atk_down: [[0, 40], [10, 40], [20, 40]],
  death: [[0, 50], [10, 50]],
};

test('event names map to kit actions', () => {
  assert.equal(normAnim('attack'), 'atk');
  assert.equal(normAnim('cast_fire'), 'cast');
  assert.equal(normAnim('hurt'), 'hurt');
  assert.equal(normAnim('wave'), 'wave');
});

test('attack timing: wind-up, held strike, recover, then over', () => {
  assert.equal(actFrame('atk', 3, 0), 0);
  assert.equal(actFrame('atk', 3, 100), 1);
  assert.equal(actFrame('atk', 3, 85 + 259), 1);
  assert.equal(actFrame('atk', 3, 85 + 261), 2);
  assert.equal(actFrame('atk', 3, actLen('atk', 3)), null);
  assert.equal(actFrame('death', 2, 99999), 1); // held
});

test('cells: action beats walking beats idle, facing picks the strip', () => {
  assert.deepEqual(cellFor(anims, false, 'left', 900), [10, 10]);
  assert.deepEqual(cellFor(anims, false, 'up', 0), [0, 0]); // no idle_up: idle_down
  assert.deepEqual(cellFor(anims, true, 'down', 125 * 3), [10, 20]); // 1,2,3,2
  assert.deepEqual(cellFor(anims, true, 'down', 0, { a: 'atk', t: 100, d: 'left' }), [10, 30]);
  assert.deepEqual(cellFor(anims, false, 'down', 0, { a: 'atk', t: 5000 }), [0, 0]); // over: idle
});

test('effects: one-shots stop on the last frame, loops wrap', () => {
  assert.equal(fxFrame('fire_explode', 6, 10000), 5);
  assert.equal(fxFrame('fire_ball', 4, 83 * 5), 1);
});

test('walking: capped duration and position along the path', () => {
  assert.equal(walkDur([[0, 0], [4, 0]], 280), 1120);
  assert.equal(walkDur([[0, 0], [20, 0]], 280), 2500); // long paths are capped
  assert.equal(walkDur([[0, 0], [1, 0]], 150), 150);
  assert.equal(walkDur([[0, 0], [1, 0]], 0), 0);
  const p = along([[0, 0], [2, 0], [2, 2]], 0.75, 'down');
  assert.deepEqual(p, { x: 2, y: 1, dir: 'down' });
  assert.equal(along([[0, 0], [2, 0], [2, 2]], 0.25, 'down').dir, 'right');
});

test('spell looks: only fire spells use the fire sheet, the rest get their own colours and shapes', () => {
  for (const n of ['fire bolt', 'burning hands', 'fireball', 'produce flame']) assert.equal(spellLook(n)?.fire, true, n);
  for (const n of ['magic missile', 'sacred flame', 'bless', 'guidance', 'cure wounds', 'healing word', 'shield of faith', 'mage hand', 'sleep', 'thunderwave'])
    assert.equal(spellLook(n)?.fire, false, n);
  assert.equal(spellLook('magic missile')?.style, 'darts');
  assert.equal(spellLook('sacred flame')?.style, 'column');
  assert.equal(spellLook('cure wounds')?.style, 'rise');
  assert.equal(spellLook('Healing Word')?.style, 'rise');
  assert.equal(spellLook('thunderwave')?.style, 'ring');
  assert.equal(spellLook('bless')?.style, 'aura');
  assert.equal(spellLook('sacred flame')?.c, spellLook('bless')?.c); // both holy gold
  assert.equal(spellLook('slash'), null); // not a spell: the weapon/sheet effects decide
});

test('event order: what involves a walking token waits for the walk, then plays in order', () => {
  assert.deepEqual(eventTokens({ type: 'anim', token: 'a', anim: 'attack', target: 'b' }), ['a', 'b']);
  assert.deepEqual(eventTokens({ type: 'fx', fx: 'fire bolt', from: 'a', to: 'b' }), ['a', 'b']);
  assert.deepEqual(eventTokens({ type: 'damage', token: 'b', amount: 3 }), ['b']);
  assert.deepEqual(eventTokens({ type: 'walk', token: 'a', path: [[0, 0], [1, 0]] }), []); // walks are never held
  // a walks until 1500: its swing waits; b's damage then waits behind the swing (b is held till 1500 too)
  const held = new Map<string, number>([['a', 1500]]);
  const busy = (id: string) => held.get(id) ?? 0;
  const swing = releaseAt(['a', 'b'], busy, 1000);
  assert.equal(swing, 1500);
  held.set('b', swing);
  assert.equal(releaseAt(['b'], busy, 1001), 1500);
  assert.equal(releaseAt(['c'], busy, 1001), 1001); // others play at once
  assert.equal(releaseAt(['a'], () => 99999, 1000), 4000); // capped
});
