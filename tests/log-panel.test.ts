// The player's log panel geometry (pinned place and size kept inside the window) and the bloom level's range.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clampGeo, defaultGeo, LOG_MIN_H, LOG_MIN_W, parsePrefs } from '../client/src/player/logGeo.ts';
import { bloomLevel, clampBloom, onBloom, setBloom } from '../client/src/map/bloom.ts';

test('log panel: clamped to the window, whole pixels, never below the minimum size', () => {
  assert.deepEqual(clampGeo({ x: 100, y: 50, w: 300, h: 200 }, 1440, 900), { x: 100, y: 50, w: 300, h: 200 });
  // off the right / bottom edge: pushed back in
  assert.deepEqual(clampGeo({ x: 1400, y: 880, w: 300, h: 200 }, 1440, 900), { x: 1140, y: 700, w: 300, h: 200 });
  // off the left / top edge
  assert.deepEqual(clampGeo({ x: -50, y: -10, w: 300, h: 200 }, 1440, 900), { x: 0, y: 0, w: 300, h: 200 });
  // too small: grown to the minimum; larger than the window: shrunk to it
  assert.deepEqual(clampGeo({ x: 0, y: 0, w: 10, h: 10 }, 1440, 900), { x: 0, y: 0, w: LOG_MIN_W, h: LOG_MIN_H });
  assert.deepEqual(clampGeo({ x: 30, y: 30, w: 2000, h: 1500 }, 800, 600), { x: 0, y: 0, w: 800, h: 600 });
  assert.deepEqual(clampGeo({ x: 10.4, y: 20.6, w: 300.5, h: 200.2 }, 1440, 900), { x: 10, y: 21, w: 301, h: 200 });
  // a window shrinking under a saved panel
  assert.deepEqual(clampGeo({ x: 1100, y: 600, w: 340, h: 300 }, 1024, 700), { x: 684, y: 400, w: 340, h: 300 });
});

test('log panel: the default place is the right edge, a third down', () => {
  assert.deepEqual(defaultGeo(1440, 900), { x: 1100, y: 306, w: 340, h: 300 });
  assert.equal(defaultGeo(400, 700).w, 280); // 70% of a narrow window
});

test('log panel: saved prefs are read defensively', () => {
  assert.deepEqual(parsePrefs(null), { pinned: false, geo: undefined });
  assert.deepEqual(parsePrefs('not json'), { pinned: false });
  assert.deepEqual(parsePrefs('{"pinned":true,"geo":{"x":1,"y":2,"w":300,"h":200}}'), { pinned: true, geo: { x: 1, y: 2, w: 300, h: 200 } });
  assert.deepEqual(parsePrefs('{"pinned":"yes","geo":{"x":"a","y":2,"w":300,"h":200}}'), { pinned: false, geo: undefined });
});

test('bloom level: 0 to 2, 1 by default, listeners hear changes (no localStorage in node: still works)', () => {
  assert.equal(clampBloom(-1), 0);
  assert.equal(clampBloom(5), 2);
  assert.equal(clampBloom(Number.NaN), 1);
  assert.equal(bloomLevel(), 1);
  const heard: number[] = [];
  const off = onBloom(v => heard.push(v));
  setBloom(1.5);
  setBloom(9);
  off();
  setBloom(0);
  assert.deepEqual(heard, [1.5, 2]);
});
