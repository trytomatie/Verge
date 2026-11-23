// The bar's Metamagic toggles (client/src/player/meta.ts): which known options a spell takes, the greyed
// ones and why, one option plus Empowered, the slot levels Twinned allows, and the aim a pick changes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { metaEntry, metaFor, metaSlotOk, toggleMeta } from '../client/src/player/meta.ts';
import { METAMAGIC } from '../shared/classes/sorcerer.ts';
import type { HotbarEntry } from '../shared/rules-api.ts';
import type { Character } from '../shared/types.ts';

const sorc = (level: number, picks: string[], spent = 0) =>
  ({ id: 'h', sheet: { classId: 'sorcerer', level, choices: { metamagic: picks } }, resources: { 'font-of-magic': spent } }) as unknown as Character;
const spell = (key: string, o: Partial<HotbarEntry> = {}): HotbarEntry => ({ id: `spell:${key}`, name: key, kind: 'spell', cost: 'action', target: 'token', rangeFt: 120, ...o });
const show = (c: Character, key: string) => metaFor(c, spell(key)).map(o => `${o.id}:${o.cost}${o.why ? ':' + o.why : ''}`);

test('metaFor: known options, greyed when they do not fit the spell or the points are short', () => {
  const c = sorc(3, METAMAGIC);
  assert.deepEqual(show(c, 'fire bolt'), ['careful:1:fit', 'distant:1', 'empowered:1', 'extended:1:fit', 'heightened:3:fit', 'quickened:2', 'subtle:1', 'twinned:1']);
  assert.deepEqual(show(c, 'hold person'), ['careful:1', 'distant:1', 'empowered:1:fit', 'extended:1', 'heightened:3', 'quickened:2', 'subtle:1', 'twinned:2']);
  assert.deepEqual(show(sorc(3, ['quickened', 'twinned'], 2), 'hold person'), ['quickened:2:points', 'twinned:2:points']);
  assert.deepEqual(show(sorc(2, METAMAGIC), 'fire bolt'), []); // no Metamagic before level 3
  assert.deepEqual(metaFor(c, { ...spell('x'), kind: 'weapon', id: 'w:0' }), []);
});

test('toggleMeta: one option, Empowered on top, never more than the points left', () => {
  const opts = metaFor(sorc(3, METAMAGIC), spell('fire bolt'));
  assert.deepEqual(toggleMeta([], 'quickened', opts, 3), ['quickened']);
  assert.deepEqual(toggleMeta(['quickened'], 'subtle', opts, 3), ['subtle']);
  assert.deepEqual(toggleMeta(['quickened'], 'empowered', opts, 3), ['quickened', 'empowered']);
  assert.deepEqual(toggleMeta(['empowered'], 'twinned', opts, 3), ['empowered', 'twinned']);
  assert.deepEqual(toggleMeta(['quickened'], 'empowered', opts, 2), ['empowered']); // 3 points needed, 2 left
  assert.deepEqual(toggleMeta(['quickened', 'empowered'], 'quickened', opts, 3), ['empowered']);
});

test('metaSlotOk and metaEntry: Twinned only while one target, aim changes', () => {
  const c = sorc(3, METAMAGIC), hp = spell('hold person');
  assert.ok(metaSlotOk(c, hp, ['twinned'], 2));
  assert.ok(!metaSlotOk(c, hp, ['twinned'], 3));
  assert.ok(metaSlotOk(c, hp, [], 3));
  const e = metaEntry(spell('fire bolt'), ['twinned', 'empowered']);
  assert.deepEqual([e.count, e.rangeFt, e.cost], [2, 120, 'action']);
  assert.deepEqual((x => [x.rangeFt, x.cost])(metaEntry(spell('shocking grasp', { rangeFt: 5 }), ['distant'])), [30, 'action']);
  assert.equal(metaEntry(spell('fire bolt'), ['quickened']).cost, 'bonus');
});
