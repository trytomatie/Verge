// Druid levels 1-3: Druidic, spellcasting (prepared WIS + level, rituals), Wild Shape (forms, limits,
// beast stats, revert at 0 HP with overflow, uses per short rest), Circle of the Land (Bonus Cantrip,
// Natural Recovery, Circle Spells), Circle of the Moon (Combat Wild Shape, mending, Circle Forms).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BEASTS, CIRCLE_SPELLS, druid, formRefusal, wildShapeCr } from '../../shared/classes/druid.ts';
import { alwaysPrepared } from '../../shared/classes/index.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { acOf, saveBonus, speedOf } from '../../shared/spells.ts';
import type { Character } from '../../shared/types.ts';
import * as dru from '../../server/rules/classes/druid.ts';
import { viewFor } from '../../server/view.ts';
import { DM, P1, fight, heroSheet } from './helper.ts';

const logText = (f: ReturnType<typeof fight>) => f.table.state.log.map(e => e.text).join('\n');
const feats = (f: ReturnType<typeof fight>) => hotbarOf(f.table.state, 'hero').entries.filter(e => e.id.startsWith('feat:'));
const entry = (f: ReturnType<typeof fight>, id: string) => hotbarOf(f.table.state, 'hero').entries.find(e => e.id === id);
const land = (L: number, o = {}) => fight('druid', L, { subclass: 'land', ...o });
const moon = (L: number, o = {}) => fight('druid', L, { subclass: 'moon', ...o });

test('druid data: features, costs, uses, choices, spellcasting and texts in both languages', () => {
  const all = [...druid.features, ...druid.subclasses.flatMap(s => s.features)];
  for (const f of all) {
    for (const d of [druid.en, druid.de]) {
      assert.ok(d[`hb.${f.id}`], `name of ${f.id}`);
      assert.ok(d[`hb.${f.id}.text`], `text of ${f.id}`);
    }
    if (f.choices) for (const o of f.choices.options) if (f.choices.key === 'beast') assert.ok(druid.en[`${f.choices.key}.${o}`] && druid.de[`${f.choices.key}.${o}`], o);
  }
  assert.deepEqual(Object.keys(druid.en).sort(), Object.keys(druid.de).sort());
  const byId = Object.fromEntries(all.map(f => [f.id, f]));
  assert.equal(byId.druidic.level, 1);
  assert.equal(byId.druidic.cost, undefined); // narrated, sheet only
  assert.deepEqual(['wild-shape', 'revert-form', 'beast-multiattack', 'combat-wild-shape', 'moon-mending', 'natural-recovery'].map(id => byId[id].cost), ['action', 'bonus', 'action', 'bonus', 'bonus', 'free']);
  assert.equal(byId['wild-shape'].max!(2, {} as Character), 2);
  assert.equal(byId['wild-shape'].rest, 'short');
  assert.equal(byId['natural-recovery'].rest, 'long');
  assert.deepEqual(byId['wild-shape'].choices!.options, BEASTS.map(b => b.id));
  assert.equal(byId['land-cantrip'].choices!.options.length, 8);
  assert.equal(byId['circle-spells'].choices!.options.length, 8);
  assert.equal(druid.subclassLevel, 2);
  // spellcasting: WIS, full slots, 2 cantrips, prepared = WIS mod + level, rituals
  const sc = druid.spellcasting!;
  assert.equal(sc.ability, 'wis');
  assert.deepEqual([1, 3, 4].map(sc.cantrips), [2, 2, 3]);
  assert.deepEqual([1, 2, 3].map(L => sc.prepared!(L, 3)), [4, 5, 6]);
  assert.equal(sc.ritual, true);
  // CR limits: 1/4 at 2-3, Moon CR 1; no swimmers before 4, no fliers before 8
  assert.deepEqual([wildShapeCr(2, false), wildShapeCr(4, false), wildShapeCr(8, false), wildShapeCr(2, true), wildShapeCr(9, true)], [0.25, 0.5, 1, 1, 3]);
  const b = (id: string) => BEASTS.find(x => x.id === id)!;
  assert.equal(formRefusal(b('crocodile'), 3, true), 'swim');
  assert.equal(formRefusal(b('crocodile'), 4, false), '');
  assert.equal(formRefusal(b('giant-eagle'), 3, true), 'fly');
  assert.equal(formRefusal(b('brown-bear'), 3, false), 'cr');
  // the bar: level 1 nothing, level 2 Wild Shape, the circles add theirs
  assert.deepEqual(feats(fight('druid', 1, { noFight: true })).map(e => e.id), []);
  assert.deepEqual(feats(land(2, { noFight: true })).map(e => e.id), ['feat:wild-shape', 'feat:natural-recovery']);
  assert.deepEqual(feats(moon(2, { noFight: true })).map(e => e.id), ['feat:wild-shape', 'feat:combat-wild-shape']);
});

test('druid: Wild Shape takes the beast body, keeps the mind, no spells, an action', () => {
  const f = land(2, { spells: ['produce flame'], choices: {} });
  const before = structuredClone(f.hero().sheet);
  assert.ok(entry(f, 'spell:produce flame'));
  assert.equal(f.use('feat:wild-shape', [], { item: 'Wolf' }).error, undefined);
  const h = f.hero(), sh = h.sheet;
  assert.equal(h.form?.id, 'wolf');
  assert.deepEqual(sh.hp, { cur: 11, max: 11, temp: 0 });
  assert.deepEqual(sh.abilities, { ...before.abilities, str: 12, dex: 15, con: 12 }); // INT/WIS/CHA kept
  assert.equal(acOf(h), 13);
  assert.equal(speedOf(h), 40);
  assert.equal(sh.initBonus, before.initBonus + 2);
  assert.equal(saveBonus(h, 'dex'), 2);
  assert.equal(saveBonus(h, 'wis'), before.saves.wis ?? 3 + 2); // proficient WIS save stays
  assert.equal(sh.skills.stealth, 4);
  assert.deepEqual(sh.attacks.map(a => a.name), ['Bite']);
  assert.equal(h.resources?.['wild-shape'], 1);
  assert.equal(f.table.state.combat!.economy.hero.action, false);
  assert.match(logText(f), /takes the shape of: Wolf/);
  // the bar: no spells, the bite, Revert instead of Wild Shape
  assert.equal(entry(f, 'spell:produce flame'), undefined);
  assert.ok(entry(f, 'w:0')?.name === 'Bite');
  assert.deepEqual(feats(f).map(e => e.id), ['feat:revert-form', 'feat:natural-recovery']);
  // Revert Form: a bonus action, everything back
  assert.equal(f.use('feat:revert-form').error, undefined);
  assert.equal(f.table.state.combat!.economy.hero.bonus, false);
  assert.equal(f.hero().form, undefined);
  assert.deepEqual(f.hero().sheet, before);
  assert.ok(entry(f, 'spell:produce flame'));
});

test('druid: Wild Shape picks the favourite or the strongest allowed form; CR and movement limits', () => {
  const a = land(2, { noFight: true });
  a.use('feat:wild-shape');
  assert.equal(a.hero().form?.id, 'panther'); // CR 1/4, most HP (first of the ties)
  const b = land(2, { noFight: true, choices: { 'wild-shape': 'wolf' } });
  b.use('feat:wild-shape');
  assert.equal(b.hero().form?.id, 'wolf');
  const c = land(3, { noFight: true });
  assert.equal(c.use('feat:wild-shape', [], { item: 'black-bear' }).errorKey, 'err.druid.cr');
  assert.equal(c.use('feat:wild-shape', [], { item: 'unicorn' }).errorKey, 'err.druid.noBeast');
  const m = moon(2, { noFight: true });
  assert.equal(m.use('feat:wild-shape', [], { item: 'crocodile' }).errorKey, 'err.druid.swim');
  assert.equal(m.use('feat:wild-shape', [], { item: 'giant eagle' }).errorKey, 'err.druid.fly');
  assert.equal(m.use('feat:wild-shape').error, undefined);
  assert.equal(m.hero().form?.id, 'dire-wolf'); // Moon at 2: CR 1, most HP
  assert.equal(m.table.state.scenes.s1.tokens.th.size, 2); // Large
  m.use('feat:revert-form');
  assert.equal(m.table.state.scenes.s1.tokens.th.size, 1);
});

test('druid: beast HP runs out -> back to the druid, the rest of the damage carries over', () => {
  const f = land(2, { noFight: true });
  f.use('feat:wild-shape', [], { item: 'wolf' });
  const max = f.hero().form!.saved.hp!.max;
  const ctx = { log() {}, emit() {}, state: f.table.state } as never;
  assert.equal(dru.damaged({ ctx, c: f.hero(), amount: 5 }), 5); // still a wolf
  assert.ok(f.hero().form);
  assert.equal(dru.damaged({ ctx, c: f.hero(), amount: 11 }), 0); // exactly 0: back, no damage through
  assert.equal(f.hero().form, undefined);
  assert.equal(f.hero().sheet.hp.cur, max);
  // through the engine: a kobold's dagger on a wolf at 1 HP
  const g = land(2);
  g.use('feat:wild-shape', [], { item: 'wolf' });
  g.table.act(DM, { type: 'setHp', char: 'hero', hp: 1 });
  g.q.push(19, 4); // hit, 4+2 = 6 damage
  g.table.act(DM, { type: 'use', char: g.foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(g.hero().form, undefined);
  assert.equal(g.hero().sheet.hp.cur, max - 5);
  assert.match(logText(g), /knocked out of beast shape \(5 damage carries over\)/);
});

test('druid: two Wild Shapes per short rest; a long rest ends the shape', () => {
  const f = land(2, { noFight: true });
  for (let i = 0; i < 2; i++) {
    assert.equal(f.use('feat:wild-shape', [], { item: 'wolf' }).error, undefined);
    f.use('feat:revert-form');
  }
  assert.ok(entry(f, 'feat:wild-shape')!.disabled);
  assert.equal(f.use('feat:wild-shape').error !== undefined, true);
  f.table.act(DM, { type: 'rest', kind: 'short', chars: ['hero'] });
  assert.equal(entry(f, 'feat:wild-shape')!.uses!.left, 2);
  f.use('feat:wild-shape', [], { item: 'wolf' });
  f.table.act(DM, { type: 'setHp', char: 'hero', hp: 3 });
  f.table.act(DM, { type: 'rest', kind: 'long', chars: ['hero'] });
  assert.equal(f.hero().form, undefined);
  assert.equal(f.hero().sheet.hp.cur, f.hero().sheet.hp.max);
  assert.equal(f.hero().sheet.hp.max, heroSheet('druid', 2).hp.max);
});

test('druid Moon: Combat Wild Shape (bonus, shared uses), Multiattack, mending with a slot', () => {
  const f = moon(2);
  assert.equal(f.use('feat:combat-wild-shape', [], { item: 'brown-bear' }).error, undefined);
  assert.equal(f.table.state.combat!.economy.hero.bonus, false);
  assert.equal(f.table.state.combat!.economy.hero.action, true);
  assert.equal(f.hero().resources?.['wild-shape'], 1);
  f.use('feat:revert-form'); // (bonus already spent: refused on the bar)
  assert.ok(f.hero().form);
  // Multiattack: bite and claws at the kobold
  assert.ok(entry(f, 'feat:beast-multiattack'));
  f.q.push(15, 5, 15, 3, 3); // bite hits for 5+4, claws for 3+3+4
  assert.equal(f.use('feat:beast-multiattack', [f.foe.token]).error, undefined);
  assert.equal(f.ch(f.foe.char).sheet.hp.cur, 30 - 9 - 10);
  // mending: next turn, a bonus action and a 1st-level slot for 1d8
  f.table.act(P1, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  f.table.act(DM, { type: 'nextTurn' });
  f.table.act(DM, { type: 'setHp', char: 'hero', hp: 20 });
  f.q.push(6);
  assert.equal(f.use('feat:moon-mending').error, undefined);
  assert.equal(f.hero().sheet.hp.cur, 26);
  assert.equal(f.hero().resources?.slot1, 1);
  // Combat Wild Shape counts the same uses as Wild Shape
  const g = moon(2, { noFight: true });
  g.use('feat:wild-shape', [], { item: 'wolf' });
  g.use('feat:revert-form');
  assert.equal(entry(g, 'feat:combat-wild-shape')!.uses!.left, 1);
  g.use('feat:combat-wild-shape', [], { item: 'wolf' });
  g.use('feat:revert-form');
  assert.ok(entry(g, 'feat:combat-wild-shape')!.disabled);
  assert.ok(entry(g, 'feat:wild-shape')!.disabled);
});

test('druid beasts: Pack Tactics, the wolf knocks prone, the spider poisons', () => {
  const f = land(2, { noFight: true });
  f.use('feat:wild-shape', [], { item: 'wolf' });
  f.q.push(3, 15, 5, 2, 2); // advantage (Zib next to the kobold), the STR save fails, 2d4+2
  f.use('w:0', [f.foe.token]);
  assert.match(logText(f), /pack tactics/);
  assert.ok(f.ch(f.foe.char).conditions.includes('prone'));
  assert.equal(f.ch(f.foe.char).sheet.hp.cur, 30 - 6);
  const g = moon(2, { noFight: true });
  g.use('feat:wild-shape', [], { item: 'giant spider' });
  g.q.push(15, 2, 4, 4, 5); // hit, CON save fails, 2d8 poison = 8, bite 1d8+3 = 8
  g.use('w:0', [g.foe.token]);
  assert.equal(g.ch(g.foe.char).sheet.hp.cur, 30 - 16);
});

test('druid Land: Natural Recovery out of a fight, once per long rest', () => {
  const f = land(3, { noFight: true });
  f.hero().resources = { slot1: 2, slot2: 1 };
  assert.equal(f.use('feat:natural-recovery').error, undefined);
  assert.deepEqual(f.hero().resources, { slot1: 2, slot2: 0, 'natural-recovery': 1 }); // 2 levels: the 2nd-level slot
  assert.ok(entry(f, 'feat:natural-recovery')!.disabled);
  const g = land(2, { noFight: true });
  assert.equal(g.use('feat:natural-recovery').errorKey, 'err.druid.noneSpent');
  g.hero().resources = { slot1: 2 };
  g.use('feat:natural-recovery');
  assert.equal(g.hero().resources!.slot1, 1);
  const h = land(2);
  h.hero().resources = { slot1: 1 };
  assert.equal(h.use('feat:natural-recovery').errorKey, 'err.druid.inFight');
});

test('druid Land: bonus cantrip and circle spells are always prepared, by the picks', () => {
  const sh = heroSheet('druid', 3, { subclass: 'land', choices: { 'circle-spells': 'forest', 'land-cantrip': 'thorn whip' } });
  assert.deepEqual(alwaysPrepared(sh).sort(), ['barkskin', 'spider climb', 'thorn whip']);
  assert.deepEqual(alwaysPrepared({ ...sh, level: 2 }), ['thorn whip']);
  assert.deepEqual(alwaysPrepared({ ...sh, subclass: 'moon' }), []);
  for (const t of Object.keys(CIRCLE_SPELLS)) assert.equal(CIRCLE_SPELLS[t][3].length, 2);
  const f = land(3, { noFight: true, choices: { 'circle-spells': 'swamp', 'land-cantrip': 'produce flame' } });
  assert.ok(entry(f, "spell:melf's acid arrow") && entry(f, 'spell:darkness') && entry(f, 'spell:produce flame'));
});

test('druid: an NPC druid in beast shape keeps its own body secret from players', () => {
  const f = land(2, { noFight: true });
  f.use('feat:wild-shape', [], { item: 'wolf' });
  const npc = { ...structuredClone(f.hero()), id: 'nd', kind: 'npc', player: undefined } as Character;
  f.table.state.characters.nd = npc;
  f.table.state.scenes.s1.tokens.tn = { id: 'tn', charId: 'nd', x: 5, y: 5, size: 1 };
  const v = viewFor(f.table.state, P1);
  assert.equal(v.characters.nd.form, undefined);
  assert.ok(v.characters.hero.form);
});

test('druid: the Wild Shape entries offer the forms allowed now (CR, swim, fly), the pick goes as item', () => {
  const ids = (f: ReturnType<typeof fight>, id: string) => entry(f, id)!.picks!.map(o => o.id);
  const l2 = ids(land(2, { noFight: true }), 'feat:wild-shape');
  assert.deepEqual(l2, ['cat', 'wolf', 'panther', 'boar', 'giant-badger', 'riding-horse']); // CR 1/4 at most
  const m2 = moon(2, { noFight: true });
  const mIds = ids(m2, 'feat:wild-shape');
  assert.deepEqual(ids(m2, 'feat:combat-wild-shape'), mIds);
  assert.ok(mIds.includes('brown-bear') && mIds.includes('black-bear') && mIds.includes('giant-spider'));
  assert.ok(!mIds.includes('crocodile') && !mIds.includes('giant-eagle')); // no swimmers before 4, no fliers before 8
  const sh4 = heroSheet('druid', 4, { subclass: 'land' });
  assert.deepEqual(druid.features.find(f => f.id === 'wild-shape')!.picks!({ sheet: sh4 } as Character)!.map(o => o.id).filter(id => ['crocodile', 'black-bear', 'giant-eagle'].includes(id)), ['black-bear', 'crocodile']);
  const wolf = entry(m2, 'feat:wild-shape')!.picks!.find(o => o.id === 'wolf')!;
  assert.equal(wolf.name, 'Wolf');
  assert.ok(wolf.nameMsg && wolf.hint);
  // the picked id as item, the way the bar sends it
  assert.equal(m2.use('feat:wild-shape', [], { item: 'giant-spider' }).error, undefined);
  assert.equal(m2.hero().form?.id, 'giant-spider');
  assert.equal(entry(m2, 'feat:wild-shape'), undefined);
});
