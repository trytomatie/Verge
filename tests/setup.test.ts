// shared/setup.ts: the Getting started steps, scene names from file names, walking speeds, story data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyState } from '../server/campaigns.ts';
import { hasStory, sceneNameFromFile, setupSteps, showSetup, walkSpeedOf, WALK_SPEEDS } from '../shared/setup.ts';

test('setup: a new campaign shows Getting started until hidden or every step is done', () => {
  const s = emptyState('x', 'X');
  assert.deepEqual(setupSteps(s), { map: false, creatures: false, players: false });
  assert.equal(showSetup(s), true);
  s.scenes.s1.map = { url: '/c/maps/a.png', w: 100, h: 100 } as never;
  s.library.gob = { id: 'gob' } as never;
  assert.deepEqual(setupSteps(s), { map: true, creatures: true, players: false });
  s.players.ai = { id: 'ai', name: 'Seat', seat: true };
  assert.equal(setupSteps(s).players, false, 'an AI seat is no invited player');
  s.players.p1 = { id: 'p1', name: 'Anna' };
  assert.equal(showSetup(s), false, 'all done: the card goes by itself');
  const t = emptyState('y', 'Y');
  t.settings.setupHidden = true;
  assert.equal(showSetup(t), false, 'hidden by the DM');
});

test('setup: a scene name from a picture file drops numbers, hashes, sizes and versions', () => {
  assert.equal(sceneNameFromFile('2 Guild Hall 0d2dbcdf.png'), 'Guild Hall');
  assert.equal(sceneNameFromFile('3-hobbs_rat-cellar.webp'), 'hobbs rat cellar');
  assert.equal(sceneNameFromFile('Forest Clearing v2 1920x1080 (1).jpg'), 'Forest Clearing');
  assert.equal(sceneNameFromFile('tavern_final.jpeg'), 'tavern');
  assert.equal(sceneNameFromFile('Café Nord.png'), 'Café Nord');
  assert.equal(sceneNameFromFile('Bad Bed.png'), 'Bad Bed', 'hex-looking words without a digit stay');
  assert.equal(sceneNameFromFile('12345.png'), '12345', 'nothing left: the plain name');
  assert.equal(sceneNameFromFile('a'.repeat(80) + '.png').length, 60);
});

test('setup: walking speeds map to animMs and back', () => {
  assert.equal(walkSpeedOf(WALK_SPEEDS.normal), 'normal');
  assert.equal(walkSpeedOf(0), 'off');
  assert.equal(walkSpeedOf(150), null, 'a value set some other way');
  assert.equal(emptyState('x', 'X').settings.animMs, WALK_SPEEDS.normal, 'new campaigns start at Normal');
});

test('setup: story data is a summary, facts, feelings or traits', () => {
  assert.equal(hasStory(undefined), false);
  const m = { name: 'Gob', facts: [], feelings: {}, n: 0, changed: 0 };
  assert.equal(hasStory(m), false);
  assert.equal(hasStory({ ...m, traits: {} }), false, 'empty traits are no story');
  assert.equal(hasStory({ ...m, traits: { likes: 'shiny things' } }), true);
  assert.equal(hasStory({ ...m, summary: 'Owes Wen a favour' }), true);
  assert.equal(hasStory({ ...m, facts: [{ id: 'f1', t: 0, text: 'Saw the fire' }] }), true);
  assert.equal(hasStory({ ...m, feelings: { wen: { score: 10, label: 'likes' } } as never }), true);
});
