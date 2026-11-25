// The DM's flow around the table: a new campaign's first scene, inviting over the internet link (join approval),
// the "Saved" signal, the DM link page, and the desktop app's DM-screen bridge.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyState } from '../server/campaigns.ts';
import { blankScene, onlyBlankScene } from '../shared/scenes.ts';
import { makeState } from './fixture.ts';

test('a new campaign: only the blank Start scene, so the first scene made opens by default', () => {
  const s = emptyState('', 'New');
  assert.equal(onlyBlankScene(s), true);
  assert.equal(blankScene(Object.values(s.scenes)[0]), true);
  const start = Object.values(s.scenes)[0];
  // a map picture or a tile kit: not blank any more
  assert.equal(onlyBlankScene({ scenes: { a: { ...start, map: { url: '/c/maps/a.png', w: 10, h: 10 } } } }), false);
  assert.equal(onlyBlankScene({ scenes: { a: { ...start, kit: { id: 'k', tiles: [] } } } }), false);
  // two scenes: the DM picks
  assert.equal(onlyBlankScene(makeState()), false);
  assert.equal(blankScene(undefined), false);
});
