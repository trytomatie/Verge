import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actFrame, actLen, along, cellFor, eventTokens, fxFrame, fxLen, normAnim, releaseAt, walkDur, type Anims } from '../client/src/map/anim.ts';

const anims: Anims = {
  idle_down: [[0, 0], [10, 0]], idle_left: [[0, 10], [10, 10]],
  walk_down: [[0, 20], [10, 20], [20, 20]],
  atk_left: [[0, 30], [10, 30], [20, 30]], atk_down: [[0, 40], [10, 40], [20, 40]],
  death: [[0, 50], [10, 50]],
};

test('event names map to kit actions', () => {
  assert.equal(normAnim('attack'), 'atk');
  assert.equal(normAnim('shoot'), 'shoot'); // ranged; a sheet without shoot_* plays atk (TokenView.play)
  assert.equal(normAnim('throw'), 'shoot');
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

test('fps sheets: every frame in order at the sheet rate, emotes loop 3 s, walk loops', () => {
  assert.equal(actLen('atk', 8, 12), (8 * 1000) / 12);
  assert.equal(actFrame('atk', 8, 0, 12), 0);
  assert.equal(actFrame('atk', 8, 600, 12), 7);
  assert.equal(actFrame('atk', 8, 700, 12), null);
  assert.equal(actLen('wave', 8, 8), 3000);
  assert.equal(actFrame('wave', 8, 1100, 8), 0); // 8.8 frames in: wrapped
  assert.equal(actFrame('wave', 8, 3000, 8), null);
  const walk8: Anims = { idle_down: [[0, 0]], walk_down: Array.from({ length: 8 }, (_, i) => [i * 10, 20] as [number, number]) };
  assert.deepEqual(cellFor(walk8, true, 'down', 350, null, 125, { walk: 10 }), [30, 20]);
  assert.deepEqual(cellFor(walk8, true, 'down', 850, null, 125, { walk: 10 }), [0, 20]);
  assert.deepEqual(cellFor(walk8, false, 'down', 5000, null, 125, { walk: 10 }), [0, 0]); // one static idle frame
});

test('effects: one-shots stop on the last frame, loops wrap', () => {
  assert.equal(fxFrame('fire_explode', 6, 10000), 5);
  assert.equal(fxFrame('fire_ball', 4, 83 * 5), 1);
  // sheets that carry their own timing (the PixelLab ones): fps per anim, `loops` wrap
  const sheet = { fps: { fx_a: 10, fx_b: 10 }, loops: ['fx_b'] };
  assert.equal(fxFrame('fx_a', 8, 250, sheet), 2);
  assert.equal(fxFrame('fx_a', 8, 5000, sheet), 7);
  assert.equal(fxFrame('fx_b', 8, 1000, sheet), 2);
  assert.equal(fxLen('fx_a', 8, sheet), 800);
  assert.equal(fxLen('fx_b', 8, sheet), Infinity);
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

test('projectiles: bows fire arrows, crossbows bolts, javelins and spears fly as javelins, axes spin, the rest a dagger', async () => {
  const { missileFor } = await import('../client/src/map/anim.ts');
  assert.deepEqual(['Longbow', 'Shortbow', 'Light crossbow', 'Javelin', 'Spear', 'Handaxe', 'Dart', 'Sling', 'Dagger', 'Flask of oil'].map(n => missileFor(n).fx),
    ['fx_arrow', 'fx_arrow', 'fx_bolt', 'fx_javelin', 'fx_javelin', 'fx_axe', 'fx_dart', 'fx_pebble', 'fx_dagger', 'fx_dagger']);
  const idx = JSON.parse((await import('node:fs')).readFileSync(new URL('../assets/sprites/index.json', import.meta.url), 'utf8')) as { kind: string; anims: Record<string, unknown> }[];
  const fx = new Set(idx.filter(s => s.kind === 'fx').flatMap(s => Object.keys(s.anims)));
  for (const n of ['fx_arrow', 'fx_bolt', 'fx_javelin', 'fx_dart', 'fx_axe', 'fx_pebble', 'fx_dagger']) assert.ok(fx.has(n), n);
});
