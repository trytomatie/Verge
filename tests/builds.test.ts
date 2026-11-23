// Suggested builds (shared/builds.ts): a valid starter character for every class (with any race and
// background kept), and level-ups picked by themselves that pass the same checks the server runs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoLevel, starterBuild, STARTERS } from '../shared/builds.ts';
import { applyLevel, buildSheet, givenSkills, levelOffer, validateCreate, validateLevel } from '../shared/create.ts';
import { CLASS_IDS } from '../shared/classes/types.ts';
import { BACKGROUNDS } from '../shared/backgrounds.ts';
import { english } from '../shared/i18n/index.ts';
import { RACES } from '../shared/races.ts';
import type { Sheet } from '../shared/types.ts';

const err = (m: string | null) => (m ? english(m) : null);

test('starter builds: every class gets a valid creation with its suggested race, background and picks', () => {
  for (const cls of CLASS_IDS) {
    const inp = starterBuild(cls);
    assert.equal(err(validateCreate(inp)), null, cls);
    assert.equal(inp.name, STARTERS[cls].name);
    assert.equal(inp.race, STARTERS[cls].race);
    const sh = buildSheet(inp);
    assert.ok(sh.attacks.length > 0 || sh.spells.length > 0, `${cls} can do something in a fight`);
  }
  // the class's main ability gets the 15
  assert.equal(starterBuild('wizard').base.int, 15);
  assert.equal(starterBuild('fighter').base.str, 15);
});

test('starter builds: any race x background kept from the player still validates', () => {
  for (const cls of CLASS_IDS)
    for (const r of RACES)
      for (const sub of r.subraces.length ? r.subraces : [undefined])
        for (const bg of BACKGROUNDS) {
          const fixed = givenSkills({ race: r.id, subrace: sub?.id, background: bg.id });
          if (new Set(fixed).size < fixed.length) continue; // race and background give the same skill: the rules refuse that anyway
          const inp = starterBuild(cls, { race: r.id, subrace: sub?.id, background: bg.id, name: 'X' });
          assert.equal(err(validateCreate(inp)), null, `${cls} ${sub?.id || r.id} ${bg.id}`);
          assert.equal(inp.background, bg.id);
        }
});

test('starter builds: given scores and skills are kept when valid', () => {
  const base = { str: 8, dex: 15, con: 14, int: 10, wis: 12, cha: 13 };
  const skills = ['athletics', 'insight', 'persuasion', 'intimidation']; // the Criminal background brings deception + stealth
  const inp = starterBuild('rogue', { method: 'pointbuy', base, skills });
  assert.deepEqual(inp.base, base);
  assert.equal(inp.method, 'pointbuy');
  assert.deepEqual(inp.skills, skills);
  assert.equal(err(validateCreate(inp)), null);
});

test('autoLevel: every class levels 1 -> 20 with picks that pass validateLevel', () => {
  for (const cls of CLASS_IDS) {
    const sh: Sheet = buildSheet(starterBuild(cls));
    while (sh.level < 20) {
      const inp = autoLevel(sh);
      assert.equal(err(validateLevel(sh, inp)), null, `${cls} -> ${sh.level + 1}: ${JSON.stringify(inp)}`);
      applyLevel(sh, inp, levelOffer(sh, inp.subclass, inp.choices)!.avgHp);
    }
    assert.equal(sh.subclass, STARTERS[cls].subclass, cls);
  }
});

test('autoLevel: ASI to the main ability, explicit choices win', () => {
  const sh = buildSheet(starterBuild('fighter'));
  for (let l = 1; l < 3; l++) applyLevel(sh, autoLevel(sh), 6);
  assert.equal(sh.subclass, 'champion');
  const str = sh.abilities.str;
  assert.deepEqual(autoLevel(sh).asi, { str: 2 });
  assert.deepEqual(autoLevel(sh, { asi: { con: 2 } }).asi, { con: 2 });
  const w = buildSheet(starterBuild('wizard'));
  const lv = autoLevel(w, { subclass: 'divination' });
  assert.equal(lv.subclass, 'divination');
  assert.equal(err(validateLevel(w, lv)), null);
  assert.ok(str >= 16);
});
