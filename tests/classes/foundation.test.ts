// The class foundation: registry data, slot tables, derived stats, migration of old sheets, hook dispatch.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CLASSES, FEATURES, maxHpAt, migrateSheet } from '../../shared/classes/index.ts';
import { SKILL_KEYS, slotsFor } from '../../shared/classes/common.ts';
import { CLASS_IDS } from '../../shared/classes/types.ts';
import { hotbarOf, turnBlock } from '../../shared/hotbar.ts';
import { acOf, speedOf, statsOf } from '../../shared/spells.ts';
import type { GameState } from '../../shared/types.ts';
import { migrate } from '../../server/store.ts';
import { offerReaction } from '../../server/rules/classes.ts';
import { fight, heroSheet } from './helper.ts';

const root = join(import.meta.dirname, '..', '..');

test('classes: thirteen (the PHB twelve and the artificer), unique feature and subclass ids, sane data', () => {
  assert.equal(CLASS_IDS.length, 13);
  const ids = FEATURES.map(f => f.id);
  assert.deepEqual(ids.filter((x, i) => ids.indexOf(x) !== i), [], 'duplicate feature ids');
  const subs = CLASS_IDS.flatMap(id => CLASSES[id].subclasses.map(s => s.id));
  assert.deepEqual(subs.filter((x, i) => subs.indexOf(x) !== i), [], 'duplicate subclass ids');
  for (const id of CLASS_IDS) {
    const d = CLASSES[id];
    assert.equal(d.id, id);
    assert.ok([6, 8, 10, 12].includes(d.hitDie), id);
    assert.equal(d.saves.length, 2, id);
    assert.ok(d.skills.from.every(k => SKILL_KEYS.includes(k)), id);
    assert.ok(d.subclasses.length >= 2 && [1, 2, 3].includes(d.subclassLevel), id);
    for (const f of [...d.features, ...d.subclasses.flatMap(s => s.features)]) assert.ok(f.level >= 1 && f.level <= 20, f.id);
  }
});

test('classes: each class keeps its texts to itself (no key twice, none also in en.ts)', () => {
  const base = readFileSync(join(root, 'shared/i18n/en.ts'), 'utf8');
  const seen = new Map<string, string>();
  for (const id of CLASS_IDS) {
    for (const k of Object.keys(CLASSES[id].en)) {
      assert.ok(!seen.has(k), `${k} in ${id} and ${seen.get(k)}`);
      assert.ok(!base.includes(`'${k}':`), `${k} in ${id} and en.ts`);
      seen.set(k, id);
    }
    assert.deepEqual(Object.keys(CLASSES[id].de).sort(), Object.keys(CLASSES[id].en).sort(), `${id}: en and de keys differ`);
  }
});

test('classes: spell slots by caster kind (PHB tables)', () => {
  assert.deepEqual([1, 2, 3, 5].map(l => slotsFor('full', l)), [[2], [3], [4, 2], [4, 3, 2]]);
  assert.deepEqual([1, 2, 3, 5].map(l => slotsFor('half', l)), [[], [2], [3], [4, 2]]);
  assert.deepEqual([2, 3, 4, 7].map(l => slotsFor('third', l)), [[], [2], [3], [4, 2]]);
  assert.deepEqual([1, 2, 3, 11, 17].map(l => slotsFor('pact', l)), [[1], [2], [0, 2], [0, 0, 0, 0, 3], [0, 0, 0, 0, 4]]);
  // the artificer (TCE): a half caster rounded up, slots from level 1
  assert.deepEqual([1, 2, 3, 5, 9, 12].map(l => slotsFor('artificer', l)), [[2], [2], [3], [4, 2], [4, 3, 2], [4, 3, 3]]);
  const st = (cls: Parameters<typeof heroSheet>[0], level: number, subclass?: string) => statsOf({ id: 'x', kind: 'pc', side: 'party', conditions: [], sheet: heroSheet(cls, level, { subclass }) });
  assert.deepEqual(st('wizard', 3).slotsMax, [4, 2]);
  assert.deepEqual(st('paladin', 1).slotsMax, []);
  assert.deepEqual(st('ranger', 2).slotsMax, [2]);
  assert.deepEqual(st('fighter', 3).slotsMax, []);
  assert.deepEqual(st('fighter', 3, 'eldritch-knight').slotsMax, [2]);
  assert.equal(st('fighter', 3, 'eldritch-knight').castAb, 'int');
  assert.equal(st('monk', 3).castAb, 'wis'); // Ki save DC
  assert.equal(st('cleric', 1, 'life').life, true);
  assert.equal(st('rogue', 5).prof, 3);
});

test('classes: max HP from the hit die and CON', () => {
  assert.equal(maxHpAt('barbarian', 1, 2), 14);
  assert.equal(maxHpAt('barbarian', 3, 2), 32);
  assert.equal(maxHpAt('wizard', 2, -1), 5 + 3);
});

test('classes: the ported PCs are migrated from their cls text and feature lines', () => {
  const s = migrate(JSON.parse(readFileSync(join(root, 'campaigns/guild-of-last-resort/campaign.json'), 'utf8')) as GameState);
  const sh = (id: string) => s.characters[id].sheet;
  assert.deepEqual([sh('wen').classId, sh('ostric').classId, sh('zib').classId, sh('grunda').classId, sh('mop').classId], ['rogue', 'cleric', 'wizard', 'barbarian', 'fighter']);
  assert.equal(sh('ostric').subclass, 'life');
  assert.deepEqual(sh('wen').choices, { expertise: ['deception', 'sleight_of_hand'] });
  assert.deepEqual(sh('wen').profs?.expertise, ['deception', 'sleight_of_hand']);
  assert.ok(sh('wen').profs?.skills.includes('stealth'));
  assert.deepEqual(sh('mop').choices, { 'fighting-style': 'defense' });
  assert.deepEqual(sh('mop').profs?.armor, ['light', 'medium', 'heavy', 'shields']);
  assert.equal(migrateSheet(sh('mop')), false); // once only
  // the bar is what it was: Wen keeps Sneak Attack, Grunda Rage
  assert.ok(hotbarOf(s, 'wen').entries.some(e => e.id === 'feat:sneak-attack'));
  assert.ok(hotbarOf(s, 'grunda').entries.some(e => e.id === 'feat:rage'));
});

test('classes: features route to the class module; sheet-only features stay off the bar', () => {
  const { use, table, hero, q } = fight('fighter', 2);
  const bar = hotbarOf(table.state, 'hero').entries.map(e => e.id);
  assert.ok(bar.includes('feat:second-wind') && bar.includes('feat:action-surge'));
  assert.ok(!bar.includes('feat:fighting-style'));
  hero().sheet.hp.cur = 1; // Second Wind needs something to heal
  q.push(5);
  const r = use('feat:second-wind');
  assert.equal(r.ok, true);
  assert.equal(hero().resources?.['second-wind'], 1);
  assert.equal(use('feat:fighting-style').errorKey, 'err.noEntry');
});

test('classes: hooks carry Rage and Reckless Attack (barbarian 3) and Sneak Attack (rogue 3)', () => {
  const b = fight('barbarian', 3);
  b.use('feat:rage');
  b.use('feat:reckless-attack');
  b.q.push(10, 10, 4); // advantage: 10 and 10, 4 on the d8
  const r = b.use('w:0', [b.foe.token]);
  assert.equal((r.data as { damage: number }).damage, 4 + 3 + 2); // die + STR + rage
  assert.match(b.table.state.log.find(e => e.kind === 'roll')!.text, /reckless.*rage/);
  const rg = fight('rogue', 3);
  rg.q.push(10, 3, 2, 2); // Zib stands next to the kobold: 1d6 + DEX + 2d6
  assert.equal((rg.use('w:0', [rg.foe.token]).data as { damage: number }).damage, 3 + 3 + 4);
});

test('classes: the moved features still work (Action Surge, Cunning Action, Lay on Hands, Pact Magic rest)', () => {
  const f = fight('fighter', 2);
  f.use('w:0', [f.foe.token]);
  assert.equal(f.use('feat:action-surge').ok, true);
  assert.equal(f.table.state.combat!.economy.hero.action, true);
  const r = fight('rogue', 2);
  assert.equal(r.use('feat:cunning-dash').ok, true);
  assert.ok(r.hero().conditions.includes('dashing') && !r.table.state.combat!.economy.hero.bonus);
  const p = fight('paladin', 2, { mut: s => (s.characters.zib.sheet.hp.cur = 1) });
  assert.deepEqual(p.use('feat:lay-on-hands', ['tz']).data, { target: 'Zib', healed: 6 });
  assert.equal(p.hero().resources?.['lay-on-hands'], 6);
  const w = fight('warlock', 2, { noFight: true });
  w.hero().resources = { slot1: 2, 'fey-presence': 1 };
  w.table.act({ role: 'dm' }, { type: 'rest', kind: 'short' });
  assert.deepEqual(w.hero().resources, {});
});

test('classes: a class reaction goes through Character.ask and the react answer', () => {
  const { table, hero, foe, ch } = fight('fighter', 1, { noFight: true });
  const ctx = { state: table.state } as Parameters<typeof offerReaction>[0];
  hero().sheet.hp.cur = 1; // Second Wind needs something to heal
  assert.equal(offerReaction(ctx, hero(), 'second-wind', ch(foe.char)), true);
  assert.equal(offerReaction(ctx, hero(), 'second-wind', ch(foe.char)), false); // one ask at a time
  assert.equal(hero().ask?.feature, 'second-wind');
  assert.equal(table.act({ role: 'player', id: 'p1' }, { type: 'react', char: 'hero', use: true }).ok, true);
  assert.equal(hero().ask, undefined);
  assert.equal(hero().resources?.['second-wind'], 1);
});

test('classes: reactions may be used on others\' turns; AC and speed go through the class', () => {
  const { table, hero } = fight('monk', 3);
  table.act({ role: 'dm' }, { type: 'nextTurn' });
  assert.equal(turnBlock(table.state, hero(), 'reaction'), undefined);
  assert.ok(turnBlock(table.state, hero(), 'bonus'));
  const monk = CLASSES.monk;
  monk.ac = (c, ac) => ac + 1;
  monk.speed = (_c, ft) => ft + 10;
  try {
    assert.equal(acOf(hero()), hero().sheet.ac + 1);
    assert.equal(speedOf(hero()), hero().sheet.speed + 10);
  } finally {
    delete monk.ac;
    delete monk.speed;
  }
});
