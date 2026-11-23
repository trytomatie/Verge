import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bonusParts, featKey } from '../client/src/sheetTips.ts';
import { en } from '../shared/i18n/en.ts';
import { SKILLS } from '../shared/spells.ts';
import { ABILITIES } from '../shared/types.ts';

test('sheet tips: a bonus splits into ability, proficiency, expertise and the rest', () => {
  assert.deepEqual(bonusParts(3, 3, 2), { prof: 0, exp: 0, other: 0 });
  assert.deepEqual(bonusParts(3, 5, 2), { prof: 2, exp: 0, other: 0 });
  assert.deepEqual(bonusParts(3, 7, 2), { prof: 2, exp: 2, other: 0 });
  assert.deepEqual(bonusParts(1, 4, 2), { prof: 2, exp: 0, other: 1 });
  assert.deepEqual(bonusParts(1, 2, 2), { prof: 0, exp: 0, other: 1 });
});

test('sheet tips: feature names map to their description keys', () => {
  assert.deepEqual(featKey('Sneak Attack 1d6'), { key: 'sneak_attack', name: 'Sneak Attack' });
  assert.equal(featKey('Darkvision 60 ft').key, 'darkvision');
  assert.equal(featKey('Expertise: Sleight of Hand, Deception').key, 'expertise');
  assert.equal(featKey("Thieves' Cant").key, 'thieves_cant');
  assert.equal(featKey('Relentless Endurance (drop to 1 HP instead of 0, once per rest)').name, 'Relentless Endurance');
});

test('sheet tips: every ability, skill, stat and condition has a description', () => {
  for (const a of ABILITIES) assert.ok(en[`sh.ab.${a}`], a);
  for (const k of Object.keys(SKILLS)) assert.ok(en[`sh.skill.${k}`], k);
  for (const k of ['hp', 'ac', 'speed', 'init', 'prof']) assert.ok(en[`sh.${k}`] && en[`sh.${k}.t`], k);
  for (const k of Object.keys(en).filter(k => k.startsWith('cond.'))) assert.ok(en[`sh.${k}`], k);
});
