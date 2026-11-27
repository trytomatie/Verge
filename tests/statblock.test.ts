// The Creature Creator's stat block import (shared/statblock.ts): our own sample blocks in the
// 2014 Monster Manual layout, the 2024 layout and a mangled PDF copy, plus JSON and validation.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { avgHp, cleanTemplate, parseCreature, profByCr, resisted, sizeSquares, splitFeat, toHit } from '../shared/statblock.ts';
import type { NpcTemplate } from '../shared/types.ts';

const MM = `Bog Lurker
Medium monstrosity, unaligned
Armor Class 13 (natural armor)
Hit Points 27 (5d8 + 5)
Speed 30 ft., swim 30 ft.
STR DEX CON INT WIS CHA
14 (+2) 12 (+1) 13 (+1) 4 (−3) 11 (+0) 6 (−2)
Saving Throws Con +3
Skills Stealth +5, Perception +2
Damage Resistances cold; bludgeoning, piercing, and slashing from nonmagical attacks
Condition Immunities frightened
Senses darkvision 60 ft., passive Perception 12
Languages —
Challenge 1 (200 XP)
Murk Hide. The lurker has advantage on Dexterity (Stealth) checks made in swamps
and muddy water.
Hold Breath. The lurker can hold its breath for 1 hour.
Actions
Multiattack. The lurker makes two attacks: one with its bite and one with its tail.
Bite. Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 6 (1d8 + 2) piercing damage.
Tail Lash. Melee Weapon Attack: +4 to hit, reach 10 ft., one target. Hit: 5 (1d6 + 2) bludgeoning
damage, and the target must succeed on a DC 12 Strength saving throw or be knocked prone.
Spit Mud. Ranged Weapon Attack: +3 to hit, range 20/60 ft., one target. Hit: 4 (1d6 + 1) bludgeoning damage.
Reactions
Slither Away. When hit, the lurker moves 10 feet without provoking opportunity attacks.`;

const NEW = `Ash Warden
Large Elemental, Neutral
AC 16 Initiative +1 (11)
HP 76 (8d10 + 32)
Speed 40 ft.
MOD SAVE MOD SAVE MOD SAVE
Str 19 +4 +4 Dex 12 +1 +1 Con 18 +4 +7
Int 6 −2 −2 Wis 10 +0 +3 Cha 7 −2 −2
Skills Athletics +7
Immunities Fire, Poison; Exhaustion, Poisoned
Senses Darkvision 60 ft.; Passive Perception 10
Languages Ignan
CR 5 (XP 1,800; PB +3)
Traits
Ember Body. A creature that touches the warden takes 3 (1d6) Fire damage.
Actions
Multiattack. The warden makes two Slam attacks.
Slam. Melee Attack Roll: +7, reach 10 ft. Hit: 13 (2d8 + 4) Bludgeoning damage plus 3 (1d6) Fire damage.
Cinder Javelin. Melee or Ranged Attack Roll: +7, reach 5 ft. or range 30/120 ft. Hit: 11 (2d6 + 4) Piercing damage.`;

// a PDF copy: fields run together on one line, odd spacing
const PDF = `GUTTER RAT KING Small beast, unaligned
Armor Class 12 Hit Points 10 (3d6) Speed 30 ft.
STR DEX CON INT WIS CHA 6 (-2) 15 (+2) 11 (+0) 2 (-4) 10 (+0) 4 (-3)
Senses darkvision 30 ft., passive Perception 10 Languages — Challenge 1/2 (100 XP)
Swarm Sense. The king knows where every rat within 30 feet is.
ACTIONS
Gnaw. Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 7 (2d4 + 2) piercing damage.`;

const ok = (x: NpcTemplate | string) => {
  if (typeof x === 'string') assert.fail(x);
  return x;
};

test('statblock: the 2014 Monster Manual layout', () => {
  const t = ok(parseCreature(MM));
  const s = t.sheet;
  assert.equal(s.name, 'Bog Lurker');
  assert.equal(t.size, 'medium');
  assert.equal(t.type, 'monstrosity');
  assert.equal(s.ac, 13);
  assert.equal(s.hp.max, 27);
  assert.equal(t.hpDice, '5d8+5');
  assert.equal(s.speed, 30);
  assert.deepEqual(s.abilities, { str: 14, dex: 12, con: 13, int: 4, wis: 11, cha: 6 });
  assert.deepEqual(s.saves, { con: 3 });
  assert.deepEqual(s.saveProf, ['con']);
  assert.deepEqual(s.skills, { stealth: 5, perception: 2 });
  assert.deepEqual(s.resist, ['cold', 'nonmagical bludgeoning', 'nonmagical piercing', 'nonmagical slashing']); // "from nonmagical attacks" kept
  assert.deepEqual(t.condImmune, ['frightened']);
  assert.equal(t.senses, 'darkvision 60 ft., passive Perception 12');
  assert.equal(t.cr, '1');
  assert.equal(s.initBonus, 1);
  assert.deepEqual(s.attacks, [
    { name: 'Bite', bonus: 4, damage: '1d8+2 piercing' },
    { name: 'Tail Lash', bonus: 4, damage: '1d6+2 bludgeoning', range: 'reach 10 ft' },
    { name: 'Spit Mud', bonus: 3, damage: '1d6+1 bludgeoning', range: '20/60 ft' },
  ]);
  assert.equal(s.features.length, 4);
  assert.equal(s.features[0], 'Murk Hide. The lurker has advantage on Dexterity (Stealth) checks made in swamps and muddy water.');
  assert.match(s.features[2], /^Multiattack\. The lurker makes two attacks/);
  assert.match(s.features[3], /^Slither Away \(reactions\)\. When hit/);
});

test('statblock: the 2024 layout (ability rows with saves, combined immunities, attack rolls)', () => {
  const t = ok(parseCreature(NEW));
  const s = t.sheet;
  assert.equal(s.name, 'Ash Warden');
  assert.equal(t.size, 'large');
  assert.equal(s.ac, 16);
  assert.equal(s.initBonus, 1);
  assert.equal(s.hp.max, 76);
  assert.deepEqual(s.abilities, { str: 19, dex: 12, con: 18, int: 6, wis: 10, cha: 7 });
  assert.deepEqual(s.saves, { con: 7, wis: 3 });
  assert.deepEqual(s.immune, ['fire', 'poison']);
  assert.deepEqual(t.condImmune, ['exhaustion', 'poisoned']);
  assert.equal(t.cr, '5');
  assert.deepEqual(s.attacks, [
    { name: 'Slam', bonus: 7, damage: '2d8+4 bludgeoning plus 1d6 fire', range: 'reach 10 ft' }, // the rider stays
    { name: 'Cinder Javelin', bonus: 7, damage: '2d6+4 piercing', range: 'reach 5 ft, thrown 30/120 ft' },
  ]);
  assert.deepEqual(s.features.map(f => splitFeat(f).name), ['Ember Body', 'Multiattack']);
});

test('statblock: a mangled PDF copy still comes through', () => {
  const t = ok(parseCreature(PDF));
  const s = t.sheet;
  assert.equal(s.name, 'GUTTER RAT KING');
  assert.equal(t.size, 'small');
  assert.equal(s.ac, 12);
  assert.equal(s.hp.max, 10);
  assert.equal(s.abilities.dex, 15);
  assert.equal(t.cr, '1/2');
  assert.deepEqual(s.attacks, [{ name: 'Gnaw', bonus: 4, damage: '2d4+2 piercing' }]);
  assert.deepEqual(s.features, ['Swarm Sense. The king knows where every rat within 30 feet is.']);
});

test('statblock: abilities on one line next to "Challenge 1/2" (CHA is not read from Challenge)', () => {
  const s = ok(parseCreature('Ashen Cultist\nMedium humanoid (human), chaotic evil\nArmor Class 13\nHit Points 22 (4d8 + 4)\nSpeed 30 ft.\n' +
    'STR 11 (+0) DEX 14 (+2) CON 12 (+1) INT 10 (+0) WIS 13 (+1) CHA 14 (+2)\nChallenge 1/2 (100 XP)\nActions\nSickle. Melee Weapon Attack: +4 to hit, reach 5 ft., one target. Hit: 4 (1d4 + 2) slashing damage.')).sheet;
  assert.deepEqual(s.abilities, { str: 11, dex: 14, con: 12, int: 10, wis: 13, cha: 14 });
});

test('statblock: JSON in our library format, and validation', () => {
  const t = ok(parseCreature(JSON.stringify({ id: 'x', side: 'ally', sheet: { name: 'Pip', ac: 99, hp: { max: 5 }, abilities: { str: 50 }, attacks: [{ name: 'Poke', bonus: 2, damage: '1d4' }, { bonus: 3 }], sprite: '../evil' }, barks: { taunt: ['Hey!'], 'bad key': ['x'] } })));
  assert.equal(t.side, 'party');
  assert.equal(t.sheet.ac, 40);
  assert.equal(t.sheet.abilities.str, 30);
  assert.equal(t.sheet.abilities.dex, 10);
  assert.equal(t.sheet.attacks.length, 1);
  assert.equal(t.sheet.sprite, undefined);
  assert.deepEqual(t.barks, { taunt: ['Hey!'] });
  assert.equal(parseCreature('{ nope'), 'That JSON does not parse');
  assert.equal(cleanTemplate({ sheet: { name: ' ' } }), 'The creature needs a name');
  assert.equal(typeof parseCreature(''), 'string');
});

test('statblock: proficiency by CR, to-hit, average HP, token size', () => {
  assert.deepEqual(['0', '1/4', '4', '5', '9', '17', '30'].map(profByCr), [2, 2, 2, 3, 4, 6, 9]);
  const t = ok(parseCreature(MM));
  assert.equal(toHit(t, 'str'), 4);
  assert.equal(avgHp('5d8+5'), 27);
  assert.equal(avgHp('2d6'), 7);
  assert.deepEqual(['medium', 'large', 'huge', 'gargantuan', undefined].map(sizeSquares), [1, 2, 3, 4, 1]);
});

test('statblock: immunities, resistances and vulnerabilities change damage by type', () => {
  const sh = { ...ok(parseCreature(MM)).sheet, immune: ['poison'], vulnerable: ['fire'] };
  assert.deepEqual([resisted(sh, 9, 'cold'), resisted(sh, 9, 'poison'), resisted(sh, 9, 'fire'), resisted(sh, 9, 'acid'), resisted(sh, 9)], [4, 0, 18, 9, 9]);
});
