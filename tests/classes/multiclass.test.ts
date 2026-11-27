// Multiclassing (PHB p. 163): levels per class, features at each class's own level, the multiclass spell slot table
// (Pact Magic apart), hit dice per class, Unarmored Defense and Extra Attack that don't stack, and old saves that
// only have a multiclass cls text. Data: shared/classes/common.ts (classLevels, multiSlots, MULTI_*).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLASSES, migrateSheet, setClasses } from '../../shared/classes/index.ts';
import { CASTER_KIND, THIRD_CASTERS, classLevel, levelIn, multiSlots, sheetSlots } from '../../shared/classes/common.ts';
import { CLASS_IDS } from '../../shared/classes/types.ts';
import { clsLevel, featuresOf, hasFeature, levelOf } from '../../shared/hotbar.ts';
import { hitDiceOf, hdText } from '../../shared/hitdice.ts';
import { acOf, speedOf, statsOf } from '../../shared/spells.ts';
import type { Character, Sheet } from '../../shared/types.ts';
import { heroSheet } from './helper.ts';

const multi = (base: Sheet, list: NonNullable<Sheet['classes']>) => (setClasses(base, list), base);
const char = (sheet: Sheet): Character => ({ id: 'x', kind: 'pc', side: 'party', conditions: [], sheet });

test('multiclass data: CASTER_KIND matches every class and subclass spellcasting', () => {
  for (const id of CLASS_IDS) {
    assert.equal(CASTER_KIND[id], CLASSES[id].spellcasting?.kind, id);
    for (const s of CLASSES[id].subclasses) assert.equal(THIRD_CASTERS.includes(s.id), s.spellcasting?.kind === 'third', s.id);
  }
});

test('multiclass levels: features come at each class level, proficiency from the character level', () => {
  const sh = multi(heroSheet('fighter', 5), [{ id: 'fighter', level: 5, subclass: 'champion' }, { id: 'rogue', level: 3, subclass: 'thief' }]);
  assert.equal(sh.level, 8);
  assert.equal(sh.cls, 'Fighter 5 (Champion) / Rogue 3 (Thief)');
  const c = char(sh), st = statsOf(c);
  assert.equal(st.prof, 3);
  assert.deepEqual([levelIn(sh, 'fighter'), levelIn(sh, 'rogue'), levelIn(sh, 'wizard'), classLevel(sh, 'wizard')], [5, 3, 0, 8]);
  assert.deepEqual([clsLevel(c, 'rogue'), levelOf(c, 'rogue'), levelOf(c, 'monk')], [3, 3, 0]);
  for (const id of ['extra-attack', 'improved-critical', 'sneak-attack', 'cunning-dash', 'fast-hands']) assert.ok(hasFeature(c, id), id);
  for (const id of ['indomitable', 'uncanny-dodge', 'combat-superiority']) assert.ok(!hasFeature(c, id), id);
  assert.ok(featuresOf(c).every(f => (f.cls === 'fighter' ? 5 : 3) >= f.level));
  // a lone entry is a single class again
  setClasses(sh, [{ id: 'fighter', level: 6 }]);
  assert.equal(sh.classes, undefined);
  assert.equal(sh.level, 6);
});

test('multiclass slots: the PHB table (full + half/2 + third/3), one caster class keeps its own table, pact slots on top', () => {
  assert.deepEqual(multiSlots([{ kind: 'full', level: 3 }, { kind: 'half', level: 4 }]), [4, 3, 2]); // caster level 5
  assert.deepEqual(multiSlots([{ kind: 'half', level: 3 }, { level: 5 }]), [3]); // paladin 3 alone: its own table
  assert.deepEqual(multiSlots([{ kind: 'half', level: 3 }, { kind: 'half', level: 3 }]), [3]); // 1 + 1 = caster level 2
  assert.deepEqual(multiSlots([{ kind: 'third', level: 3 }, { kind: 'full', level: 1 }]), [3]); // 1 + 1
  assert.deepEqual(multiSlots([{ kind: 'artificer', level: 3 }, { kind: 'full', level: 2 }]), [4, 3]); // 2 + 2
  assert.deepEqual(multiSlots([{ kind: 'full', level: 3 }, { kind: 'pact', level: 3 }]), [4, 4]); // wizard 4/2 + two 2nd-level pact slots
  assert.deepEqual(multiSlots([{ kind: 'full', level: 17 }, { kind: 'full', level: 3 }]), [4, 3, 3, 3, 3, 2, 2, 1, 1]);
  const sh = multi(heroSheet('wizard', 3), [{ id: 'wizard', level: 3, subclass: 'evocation' }, { id: 'paladin', level: 4, subclass: 'devotion' }]);
  assert.deepEqual(statsOf(char(sh)).slotsMax, [4, 3, 2]);
  assert.deepEqual(sheetSlots(sh), [4, 3, 2]);
});

test('multiclass casting ability: the spell names the class; the bar and the DC use its ability', () => {
  const sh = multi(heroSheet('wizard', 3, { abilities: { int: 16, cha: 12 } }), [{ id: 'wizard', level: 3 }, { id: 'paladin', level: 2 }]);
  const c = char(sh);
  assert.equal(statsOf(c).castAb, 'int'); // the best by default
  assert.equal(statsOf(c, 'cure wounds').castAb, 'cha'); // paladin list, not wizard
  assert.equal(statsOf(c, 'magic missile').castAb, 'int');
  assert.equal(statsOf(c, 'cure wounds').spellDc, 8 + 3 + 1);
});

test('multiclass hit dice: a pool per die size, the biggest spent first', () => {
  const sh = multi(heroSheet('barbarian', 2), [{ id: 'barbarian', level: 2 }, { id: 'wizard', level: 3 }, { id: 'sorcerer', level: 1 }]);
  let p = hitDiceOf(sh)!;
  assert.deepEqual([p.total, p.left, p.die], [6, 6, 12]);
  assert.equal(hdText(p), '2/2 d12 + 4/4 d6');
  sh.hitDiceUsed = 3;
  p = hitDiceOf(sh)!;
  assert.deepEqual([p.left, p.die], [3, 6]);
  assert.equal(hdText(p), '0/2 d12 + 3/4 d6');
});

test('multiclass: Unarmored Defense of barbarian and monk does not stack; Fast and Unarmored Movement add up', () => {
  const sh = multi(heroSheet('barbarian', 5, { abilities: { dex: 14, con: 16, wis: 16 } }), [{ id: 'barbarian', level: 5 }, { id: 'monk', level: 2 }]);
  sh.inventory = [];
  sh.ac = 12;
  const c = char(sh);
  assert.equal(acOf(c), 10 + 2 + 3); // both give 15: the better one, not both
  assert.equal(speedOf(c), sh.speed + 10 + 10);
});

test('multiclass migration: an old "Fighter 5 / Wizard 3" text gets its classes; Sheet.classes stays in step', () => {
  const sh = heroSheet('fighter', 8);
  delete sh.classId;
  sh.cls = 'Fighter 5 (Champion) / Wizard 3 (Evocation)';
  sh.level = 8;
  assert.equal(migrateSheet(sh), true);
  assert.equal(sh.classId, 'fighter');
  assert.equal(sh.subclass, 'champion');
  assert.deepEqual(sh.classes, [{ id: 'fighter', level: 5, subclass: 'champion' }, { id: 'wizard', level: 3, subclass: 'evocation' }]);
  assert.ok(sh.profs!.armor.includes('heavy'));
  // a classes list out of step (level, primary) is put right on load
  sh.level = 3;
  assert.equal(migrateSheet(sh), true);
  assert.equal(sh.level, 8);
  assert.equal(migrateSheet(sh), false);
  // a single-class save is left alone
  const one = heroSheet('wizard', 17);
  assert.equal(migrateSheet(one), false);
  assert.equal(one.classes, undefined);
});
