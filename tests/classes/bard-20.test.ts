// Bard, PHB levels 13-20: Song of Rest d10 / d12, Bardic Inspiration d12, Magical Secrets at 14 and 18 (any class,
// up to 7th / 9th level, on top of the spells known), Superior Inspiration; Lore's Peerless Skill, Valor's Battle
// Magic; and a 1 -> 20 level-up through the table for every college.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DM, P1, fight } from './helper.ts'; // first: it loads the engine in the right order
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { inspirationDie, songDie } from '../../shared/classes/bard.ts';
import { CLASSES } from '../../shared/classes/index.ts';
import { levelOffer } from '../../shared/create.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { ALL_SPELLS } from '../../shared/spells/index.ts';
import { statsOf } from '../../shared/spells.ts';
import type { GameState } from '../../shared/types.ts';
import { createTable, type Ctx } from '../../server/table.ts';
import { rollMods } from '../../server/rules/core.ts';
import { makeState } from '../fixture.ts';

const err = (r: unknown) => (r as { error?: string }).error ?? '';
const entry = (t: { table: { state: GameState } }, id: string) => hotbarOf(t.table.state, 'hero').entries.find(e => e.id === id);
const ctxOf = (state: GameState) => ({ state, actor: DM, rng: () => 1, emit: () => {}, log: () => ({}) }) as unknown as Ctx;

test('bard 13-20: data (levels, texts, dice, spells known without the secrets, secrets up to the slot level)', () => {
  const b = CLASSES.bard;
  const all = [...b.features, ...b.subclasses.flatMap(s => s.features)];
  const lv = Object.fromEntries(all.map(f => [f.id, f.level]));
  assert.deepEqual([lv['magical-secrets-14'], lv['magical-secrets-18'], lv['superior-inspiration'], lv['peerless-skill'], lv['battle-magic']], [14, 18, 20, 14, 14]);
  for (const f of all) for (const k of [`hb.${f.id}`, `hb.${f.id}.text`]) assert.ok(b.en[k] && b.de[k], k);
  assert.deepEqual(Object.keys(b.en).sort(), Object.keys(b.de).sort());
  assert.deepEqual([12, 13, 15, 17].map(songDie), [8, 10, 10, 12]);
  assert.deepEqual([14, 15, 20].map(inspirationDie), [10, 12, 12]);
  // PHB 16 / 18 / 19 / 20 / 22 known, minus 2 secrets each at 10, 14 and 18
  assert.deepEqual([13, 14, 15, 16, 17, 18, 19, 20].map(L => b.spellcasting!.known!(L)), [14, 14, 15, 15, 16, 16, 16, 16]);
  const opts = (id: string) => b.features.find(f => f.id === id)!.choices!;
  assert.equal(opts('magical-secrets-14').key, 'sp');
  assert.ok(opts('magical-secrets-14').options.every(k => ALL_SPELLS[k].lvl <= 7));
  assert.ok(opts('magical-secrets-18').options.every(k => ALL_SPELLS[k].lvl <= 9));
  assert.ok(opts('magical-secrets-14').options.includes('heal') && opts('magical-secrets-14').options.includes('chain lightning'), '6th-level spells of other classes');
  for (const L of [7, 8, 9]) {
    const top = Object.keys(ALL_SPELLS).filter(k => ALL_SPELLS[k].lvl === L);
    if (top.length) assert.ok(opts('magical-secrets-18').options.includes(top[0]), `level ${L} spells offered at 18`);
    if (top.length && L > 7) assert.ok(!opts('magical-secrets-14').options.includes(top[0]), `no level ${L} at 14`);
  }
  const t = fight('bard', 15, { subclass: 'lore', noFight: true });
  assert.match(entry(t, 'feat:bardic-inspiration')!.text!, /d12/);
  assert.deepEqual(statsOf(t.hero()).slotsMax, [4, 3, 3, 3, 2, 1, 1, 1]);
});

test('bard 20: Superior Inspiration gives one Bardic Inspiration back when initiative is rolled with none left', () => {
  const t = fight('bard', 20, { subclass: 'lore', noFight: true });
  const max = entry(t, 'feat:bardic-inspiration')!.uses!.max;
  (t.hero().resources ??= {})['bardic-inspiration'] = max;
  t.q.push(20, 1, 5);
  t.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', t.foe.token] });
  assert.equal(entry(t, 'feat:bardic-inspiration')!.uses!.left, 1);
  // with one left, nothing comes back
  const u = fight('bard', 20, { subclass: 'lore', noFight: true });
  u.hero().resources = { 'bardic-inspiration': max - 1 };
  u.q.push(20, 1, 5);
  u.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', u.foe.token] });
  assert.equal(entry(u, 'feat:bardic-inspiration')!.uses!.left, 1);
  // level 19: no
  const v = fight('bard', 19, { subclass: 'lore', noFight: true });
  v.hero().resources = { 'bardic-inspiration': max };
  v.q.push(20, 1, 5);
  v.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', v.foe.token] });
  assert.equal(entry(v, 'feat:bardic-inspiration')!.uses!.left, 0);
});

test('bard: Peerless Skill (Lore 14) readies a Bardic Inspiration die for the next ability check', () => {
  const t = fight('bard', 14, { subclass: 'lore' });
  const s = t.table.state, left = () => entry(t, 'feat:bardic-inspiration')!.uses!.left, before = left();
  assert.equal(entry(t, 'feat:peerless-skill')?.cost, 'free');
  assert.deepEqual(t.use('feat:peerless-skill').data, { ready: true, die: 'd10' });
  assert.match(rollMods(ctxOf(s), t.hero(), 'save', 'dex').bonus, /^$/, 'not on a save');
  assert.match(rollMods(ctxOf(s), t.hero(), 'check', 'arcana').bonus, /\+1d10/);
  assert.equal(left(), before - 1);
  assert.doesNotMatch(rollMods(ctxOf(s), t.hero(), 'check', 'arcana').bonus, /1d10/, 'once');
  // stand down: nothing spent
  t.use('feat:peerless-skill');
  assert.deepEqual(t.use('feat:peerless-skill').data, { ready: false });
  assert.equal(left(), before - 1);
  // none left: refused
  t.hero().resources!['bardic-inspiration'] = 99;
  assert.match(err(t.use('feat:peerless-skill')), /No Bardic Inspiration/);
  assert.ok(!entry(fight('bard', 13, { subclass: 'lore' }), 'feat:peerless-skill'));
});

test('bard: Battle Magic (Valor 14): after a spell cast with the action, one weapon attack as a bonus action', () => {
  const t = fight('bard', 14, { subclass: 'valor', spells: ['vicious mockery'] });
  assert.equal(entry(t, 'feat:battle-magic')?.cost, 'bonus');
  assert.match(err(t.use('feat:battle-magic', [t.foe.token])), /Cast a spell/);
  t.q.push(1, 1); // the kobold fails its save, 1 psychic
  assert.equal(err(t.use('spell:vicious mockery', [t.foe.token])), '');
  t.q.push(15, 4);
  const r = t.use('feat:battle-magic', [t.foe.token]);
  assert.equal(err(r), '');
  assert.equal(t.table.state.combat!.economy.hero.bonus, false, 'the bonus action is spent');
  assert.match(err(t.use('feat:battle-magic', [t.foe.token])), /Cast a spell|bonus/i);
  // next turn it's gone
  const u = fight('bard', 14, { subclass: 'valor', spells: ['vicious mockery'] });
  u.q.push(1, 1);
  u.use('spell:vicious mockery', [u.foe.token]);
  for (let i = 0; i < 3; i++) u.table.act(DM, { type: 'nextTurn' });
  assert.match(err(u.use('feat:battle-magic', [u.foe.token])), /Cast a spell/);
  assert.ok(!entry(fight('bard', 13, { subclass: 'valor' }), 'feat:battle-magic'));
});

test('bard: levels 1 -> 20 through the normal level-up for every college, secrets at 14 and 18 arrive', () => {
  for (const sub of CLASSES.bard.subclasses) {
    const table = createTable(makeState(), { rng: () => 5 });
    const id = (table.act(DM, { type: 'createCharacter', input: starterBuild('bard') }).data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 19 }).ok);
    const c = () => table.state.characters[id];
    while (c().sheet.level < 20) {
      const input = autoLevel(c().sheet, c().sheet.level + 1 >= 3 ? { subclass: sub.id } : {});
      assert.ok(levelOffer(c().sheet, input.subclass, input.choices), `${sub.id} offer at ${c().sheet.level + 1}`);
      const r = table.act(P1, { type: 'levelUp', char: id, input });
      assert.ok(r.ok, `${sub.id} -> ${c().sheet.level + 1}: ${r.error}`);
    }
    const sh = c().sheet;
    assert.equal(sh.level, 20);
    assert.equal(sh.subclass, sub.id);
    assert.ok(sh.features.includes('Superior Inspiration'), sub.id);
    assert.ok(sh.features.includes(sub.id === 'lore' ? 'Peerless Skill' : 'Battle Magic'), sub.id);
    assert.deepEqual(statsOf(c()).slotsMax, [4, 3, 3, 3, 3, 2, 2, 1, 1]);
    const secrets = ['magical-secrets', 'magical-secrets-14', 'magical-secrets-18'].flatMap(k => (sh.choices?.[k] as string[]) || []);
    assert.equal(secrets.length, 6, `${sub.id}: three times two secrets`);
    assert.equal(new Set(secrets).size, 6, `${sub.id}: no secret twice`);
    for (const k of [sh.choices?.['magical-secrets-14'] || []].flat()) assert.ok(ALL_SPELLS[k].lvl <= 7, k);
    const keys = sh.spells.map(k => k.toLowerCase());
    for (const k of secrets) assert.ok(keys.includes(k), `${sub.id}: secret ${k} known`);
    // 16 from the table, plus the secrets that aren't cantrips (Lore: Additional Magical Secrets too)
    const extra = [...secrets, ...((sh.choices?.['additional-magical-secrets'] as string[]) || [])];
    assert.equal(keys.filter(k => ALL_SPELLS[k]?.lvl > 0).length, 16 + extra.filter(k => ALL_SPELLS[k].lvl > 0).length, `${sub.id}: spells known`);
    const bar = hotbarOf(table.state, id).entries.map(e => e.id);
    assert.ok(bar.includes(sub.id === 'lore' ? 'feat:peerless-skill' : 'feat:battle-magic'), sub.id);
  }
});
