// Bard, PHB levels 4-12: Font of Inspiration, Countercharm, Expertise (10), Magical Secrets, inspiration and
// Song of Rest dice, slots up to 6th level; Lore's Additional Magical Secrets, Valor's Extra Attack; and a
// 1 -> 12 level-up through the table for every college.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { secretsUpTo } from '../../shared/classes/bard.ts';
import { CLASSES } from '../../shared/classes/index.ts';
import { levelOffer } from '../../shared/create.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { ALL_SPELLS, classSpells } from '../../shared/spells/index.ts';
import { statsOf } from '../../shared/spells.ts';
import type { Ability, GameState } from '../../shared/types.ts';
import type { GameEvent } from '../../shared/protocol.ts';
import { createTable, type Ctx } from '../../server/table.ts';
import { saveRoll } from '../../server/rules/core.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight } from './helper.ts';

const err = (r: unknown) => (r as { error?: string }).error ?? '';
/** A save rolled straight through the engine (d20 = 10); returns the d20s rolled (two = advantage). */
function save(s: GameState, id: string, ab: Ability, against?: string[]) {
  const ev: GameEvent[] = [];
  saveRoll({ state: s, actor: DM, rng: () => 10, emit: (e: GameEvent) => ev.push(e), log: () => ({}) as never } as unknown as Ctx, s.characters[id], ab, against);
  return (ev.find(e => e.type === 'roll') as { dice: number[] }).dice.length;
}

test('bard 4-12: data (features by level, spells known, slots up to 6th level, texts)', () => {
  const b = CLASSES.bard;
  const lv = Object.fromEntries([...b.features, ...b.subclasses.flatMap(s => s.features)].map(f => [f.id, f.level]));
  assert.deepEqual([lv['font-of-inspiration'], lv.countercharm, lv['expertise-bard-10'], lv['magical-secrets'], lv['additional-magical-secrets'], lv['extra-attack-valor']], [5, 6, 10, 10, 6, 6]);
  // the table leaves out the two Magical Secrets picks of level 10 (they come on top)
  assert.deepEqual([4, 9, 10, 11, 12].map(L => b.spellcasting!.known!(L)), [7, 12, 12, 13, 13]);
  assert.deepEqual([4, 10].map(L => b.spellcasting!.cantrips(L)), [3, 4]);
  const st = (L: number) => statsOf(fight('bard', L, { noFight: true }).hero()).slotsMax;
  assert.deepEqual([st(5), st(9), st(12)], [[4, 3, 2], [4, 3, 3, 3, 1], [4, 3, 3, 3, 2, 1]]);
  // Magical Secrets: spells of every class, up to the level the bard can cast
  const secrets = b.features.find(f => f.id === 'magical-secrets')!.choices!;
  assert.equal(secrets.key, 'sp');
  assert.ok(secrets.options.includes('fireball') && secrets.options.includes('cure wounds'));
  assert.ok(secrets.options.every(k => ALL_SPELLS[k].lvl <= 5));
  assert.ok(secretsUpTo(3).every(k => ALL_SPELLS[k].lvl <= 3));
  for (const f of [...b.features, ...b.subclasses.flatMap(s => s.features)]) for (const k of [`hb.${f.id}`, `hb.${f.id}.text`]) assert.ok(b.en[k] && b.de[k], k);
  // the bar: Countercharm is an action; inspiration dice grow
  const bar = hotbarOf(fight('bard', 10, { subclass: 'lore' }).table.state, 'hero').entries;
  assert.equal(bar.find(e => e.id === 'feat:countercharm')!.cost, 'action');
  assert.match(bar.find(e => e.id === 'feat:bardic-inspiration')!.text!, /d10/);
});

test('bard: Valor Extra Attack at 6 gives a second weapon attack with the Attack action, not a third', () => {
  const t = fight('bard', 6, { subclass: 'valor' });
  t.q.push(15, 4);
  assert.equal(err(t.use('w:0', [t.foe.token])), '');
  const w = () => hotbarOf(t.table.state, 'hero').entries.find(e => e.id === 'w:0')!;
  assert.ok(!w().disabled, 'the weapon stays usable for the second attack');
  assert.ok(hotbarOf(t.table.state, 'hero').entries.find(e => e.id === 'feat:countercharm')!.disabled, 'the action is spent for anything else');
  t.q.push(15, 4);
  assert.equal(err(t.use('w:0', [t.foe.token])), '');
  assert.match(err(t.use('w:0', [t.foe.token])), /action/i);
  // Lore bards attack once
  const lore = fight('bard', 6, { subclass: 'lore' });
  lore.q.push(15, 4);
  lore.use('w:0', [lore.foe.token]);
  assert.match(err(lore.use('w:0', [lore.foe.token])), /action/i);
});

test('bard: Countercharm gives friends within 30 ft advantage on saves against charm and fear, until the end of the next turn', () => {
  const t = fight('bard', 6, { subclass: 'lore' });
  const s = t.table.state;
  assert.equal(save(s, 'zib', 'wis', ['charmed']), 1);
  assert.equal(err(t.use('feat:countercharm')), '');
  assert.ok(t.hero().conditions.includes('countercharm'));
  assert.equal(save(s, 'zib', 'wis', ['charmed']), 2);
  assert.equal(save(s, 'hero', 'wis', ['frightened']), 2);
  assert.equal(save(s, 'zib', 'wis'), 1, 'not for other saves');
  assert.equal(save(s, 'zib', 'dex', ['prone']), 1);
  assert.equal(save(s, t.foe.char, 'wis', ['charmed']), 1, 'not for enemies');
  // too far: Zib 7 squares away
  s.scenes.s1.tokens.tz.x = 8;
  assert.equal(save(s, 'zib', 'wis', ['charmed']), 1);
  s.scenes.s1.tokens.tz.x = 1;
  // lasts through the bard's turn and the round, ends at the end of its next turn
  t.table.act(DM, { type: 'nextTurn' });
  assert.ok(t.hero().conditions.includes('countercharm'));
  t.table.act(DM, { type: 'nextTurn' });
  t.table.act(DM, { type: 'nextTurn' });
  assert.ok(t.hero().conditions.includes('countercharm'), 'still on at the start of the next turn');
  t.table.act(DM, { type: 'nextTurn' });
  assert.ok(!t.hero().conditions.includes('countercharm'));
  assert.equal(save(s, 'zib', 'wis', ['charmed']), 1);
});

test('bard: Font of Inspiration brings inspiration back on a short rest from level 5', () => {
  for (const [L, back] of [[4, false], [5, true]] as const) {
    const t = fight('bard', L, { noFight: true });
    t.use('feat:bardic-inspiration', ['tz']);
    assert.equal(t.hero().resources?.['bardic-inspiration'], 1);
    t.table.act(DM, { type: 'rest', kind: 'short' });
    assert.equal(!t.hero().resources?.['bardic-inspiration'], back, `level ${L}`);
  }
});

test('bard: levels 1 -> 12 through the normal level-up for every college, features and secrets arrive', () => {
  for (const sub of CLASSES.bard.subclasses) {
    const table = createTable(makeState(), { rng: () => 5 });
    const id = (table.act(DM, { type: 'createCharacter', input: starterBuild('bard') }).data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 11 }).ok);
    const c = () => table.state.characters[id];
    let secrets: string[] = [];
    while (c().sheet.level < 12) {
      const input = autoLevel(c().sheet, c().sheet.level + 1 >= 3 ? { subclass: sub.id } : {});
      assert.ok(levelOffer(c().sheet, input.subclass, input.choices), `${sub.id} offer at ${c().sheet.level + 1}`);
      if (c().sheet.level + 1 === 10) secrets = input.choices?.['magical-secrets'] as string[];
      const r = table.act(P1, { type: 'levelUp', char: id, input });
      assert.ok(r.ok, `${sub.id} -> ${c().sheet.level + 1}: ${r.error}`);
    }
    const sh = c().sheet;
    assert.equal(sh.level, 12);
    assert.equal(sh.subclass, sub.id);
    for (const n of ['Font of Inspiration', 'Countercharm']) assert.ok(sh.features.includes(n), `${sub.id}: ${n}`);
    assert.ok(sh.features.some(f => f.startsWith('Magical Secrets: ')), `${sub.id}: Magical Secrets`);
    assert.equal(sh.profs!.expertise!.length, 4, `${sub.id}: Expertise at 3 and 10`);
    assert.deepEqual(statsOf(c()).slotsMax, [4, 3, 3, 3, 2, 1]);
    const keys = sh.spells.map(k => k.toLowerCase());
    assert.equal(secrets.length, 2);
    for (const k of secrets) assert.ok(keys.includes(k), `${sub.id}: secret ${k} known`);
    // 13 from the table, plus the secrets that aren't cantrips (Lore: Additional Magical Secrets too)
    const extra = [...secrets, ...((sh.choices?.['additional-magical-secrets'] as string[]) || [])];
    assert.equal(extra.length, sub.id === 'lore' ? 4 : 2);
    assert.equal(keys.filter(k => ALL_SPELLS[k]?.lvl > 0).length, 13 + extra.filter(k => ALL_SPELLS[k].lvl > 0).length, `${sub.id}: spells known`);
    assert.ok(keys.some(k => ALL_SPELLS[k]?.lvl >= 4 && classSpells('bard').includes(k)), `${sub.id}: bard spells above 3rd level learned`);
    if (sub.id === 'valor') assert.ok(sh.features.includes('Extra Attack'));
    else assert.ok(sh.features.some(f => f.startsWith('Additional Magical Secrets: ')));
    const bar = hotbarOf(table.state, id).entries.map(e => e.id);
    for (const k of secrets.filter(k => ALL_SPELLS[k].lvl > 0)) assert.ok(bar.includes(`spell:${k}`), `${sub.id}: ${k} on the bar`);
  }
});
