// Artificer (TCE), levels 4-12: a 1 -> 12 level-up through the table for every subclass, Tool Expertise, Flash of
// Genius, Magic Item Adept, Spell-Storing Item, the 6th- and 10th-level infusions (Resistant Armor, Mind Sharpener,
// Helm of Awareness), Extra Attack, Alchemical Savant, Restorative Reagents, Arcane Firearm, Explosive Cannon and
// Arcane Jolt. Helper: tests/classes/helper.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { artificer, knownInfusions } from '../../shared/classes/artificer.ts';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { equipItem } from '../../shared/equip.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { attuneMax } from '../../shared/magic.ts';
import { innateOf, statsOf } from '../../shared/spells.ts';
import type { GameState } from '../../shared/types.ts';
import { createTable, type Ctx } from '../../server/table.ts';
import { applyHit, saveRoll } from '../../server/rules/core.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight, type HeroOpts } from './helper.ts';

const err = (r: unknown) => (r as { error?: string }).error;
const logText = (s: GameState) => s.log.map(e => e.text).join('\n');
const ctxOf = (s: GameState, d20 = 10) => ({ state: s, actor: DM, rng: (n: number) => (n === 20 ? d20 : Math.ceil(n / 2)), emit: () => {}, log: (_k: string, text: string) => void s.log.push({ text } as never) }) as unknown as Ctx;
const dmgRolls = (events: { type: string }[]) => (events as { type: string; label?: string; expr?: string }[]).filter(e => e.type === 'roll' && / damage$/.test(e.label || ''));
const INF = { infusions: ['enhanced-weapon', 'enhanced-defense', 'mind-sharpener', 'homunculus-servant'], 'infusions-6': ['resistant-armor', 'radiant-weapon'], 'infusions-10': ['helm-of-awareness', 'replicate-cloak-protection'] };
const art = (level: number, o: HeroOpts & { mut?: (s: GameState) => void; noFight?: boolean; inv?: string[] } = {}) =>
  fight('artificer', level, { ...o, choices: { ...INF, ...o.choices }, mut: s => { if (o.inv) s.characters.hero.sheet.inventory = [...o.inv]; o.mut?.(s); } });

test('artificer 4-12 data: features by level, slots up to 3rd level, subclass spells at 5 and 9', () => {
  const lv = Object.fromEntries(artificer.features.map(f => [f.id, f.level]));
  assert.deepEqual([lv['tool-expertise'], lv['flash-of-genius'], lv['magic-item-adept'], lv['spell-storing-item'], lv['infusions-6'], lv['infusions-10']], [6, 7, 10, 11, 6, 10]);
  const sub = (id: string) => artificer.subclasses.find(s => s.id === id)!;
  assert.deepEqual(sub('alchemist').spells![9], ['gaseous form', 'mass healing word']);
  assert.deepEqual(sub('artillerist').spells![5], ['scorching ray', 'shatter']);
  for (const [id, f] of [['armorer', 'extra-attack-armorer'], ['battle-smith', 'extra-attack-battle-smith'], ['artillerist', 'arcane-firearm'], ['alchemist', 'alchemical-savant']]) assert.equal(sub(id).features.find(x => x.id === f)!.level, 5);
  for (const [id, f] of [['battle-smith', 'arcane-jolt'], ['artillerist', 'explosive-cannon'], ['alchemist', 'restorative-reagents'], ['armorer', 'armor-modifications']]) assert.equal(sub(id).features.find(x => x.id === f)!.level, 9);
  const st = (L: number) => statsOf(art(L, { noFight: true }).hero()).slotsMax;
  assert.deepEqual([st(5), st(9), st(12)], [[4, 2], [4, 3, 2], [4, 3, 3]]);
  assert.equal(artificer.spellcasting!.prepared!(12, 4), 10);
  assert.equal(artificer.spellcasting!.cantrips(10), 3);
});

for (const sub of ['alchemist', 'armorer', 'artillerist', 'battle-smith']) {
  test(`artificer (${sub}): levels 1 to 12 through the normal level-up`, () => {
    const table = createTable(makeState(), { rng: () => 4 });
    const id = (table.act(DM, { type: 'createCharacter', input: starterBuild('artificer') }).data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 11 }).ok);
    const c = () => table.state.characters[id];
    for (let L = 2; L <= 12; L++) {
      const r = table.act(P1, { type: 'levelUp', char: id, input: autoLevel(c().sheet, L === 3 ? { subclass: sub } : {}) });
      assert.equal(r.error, undefined, `level ${L}: ${r.error}`);
      assert.equal(c().sheet.level, L);
    }
    const sh = c().sheet;
    assert.equal(sh.subclass, sub);
    assert.equal(knownInfusions(sh).length, 8);
    assert.equal(new Set(knownInfusions(sh)).size, 8, 'no infusion picked twice');
    for (const n of ['Magical Tinkering', 'Infuse Item', 'The Right Tool for the Job', 'Tool Expertise', 'Flash of Genius', 'Magic Item Adept', 'Spell-Storing Item']) assert.ok(sh.features.some(x => x.startsWith(n)), n);
    assert.deepEqual(statsOf(c()).slotsMax, [4, 3, 3]);
    assert.equal(sh.features.filter(x => x.startsWith('Ability Score Improvement')).length, 3);
    if (sub === 'armorer') assert.ok(sh.profs!.armor.includes('heavy') && sh.choices?.['armor-model']);
    if (sub === 'battle-smith') assert.ok(sh.profs!.weapons.includes('martial'));
    const bar = hotbarOf(table.state, id).entries.map(e => e.id);
    for (const e of ['feat:infuse-item', 'feat:flash-of-genius', 'feat:spell-storing-item']) assert.ok(bar.includes(e), e);
  });
}

test('Flash of Genius: readied on an ally (+INT on its next check or save); a failed save it can turn is taken by itself', () => {
  const f = art(7);
  assert.equal(err(f.use('feat:flash-of-genius', ['tz'])), undefined);
  assert.ok(f.ch('zib').conditions.includes('flash-of-genius'));
  assert.equal(f.hero().resources?.['flash-of-genius'], 1);
  const s = f.table.state;
  const plain = saveRoll(ctxOf(s), f.ch('zib'), 'wis');
  const plainAgain = saveRoll(ctxOf(s), f.ch('zib'), 'wis');
  assert.equal(plain, plainAgain + 3, 'the readied +3 went into the first save only');
  // by itself: Zib fails a DC by 2, the artificer's reaction is free
  const g = art(7);
  const t = saveRoll(ctxOf(g.table.state), g.ch('zib'), 'wis');
  const got = saveRoll(ctxOf(g.table.state), g.ch('zib'), 'wis', undefined, t + 2);
  assert.equal(got, t + 3);
  assert.match(logText(g.table.state), /log\.art\.flash\b/); // ctxOf logs the raw message
  assert.equal(g.table.state.combat!.economy.hero.reaction, false);
  // a gap of more than INT: left alone
  const h = art(7);
  const t2 = saveRoll(ctxOf(h.table.state), h.ch('zib'), 'wis');
  assert.ok(saveRoll(ctxOf(h.table.state), h.ch('zib'), 'wis', undefined, t2 + 5) < t2 + 5);
});

test('Magic Item Adept: four attuned items at 10; Spell-Storing Item casts without a slot at 11', () => {
  assert.equal(attuneMax(art(9, { noFight: true }).hero().sheet), 3);
  assert.equal(attuneMax(art(10, { noFight: true }).hero().sheet), 4);
  const f = art(11, { noFight: true });
  const menu = hotbarOf(f.table.state, 'hero').entries.find(e => e.id === 'feat:spell-storing-item')!.picks!.map(p => p.id);
  assert.ok(menu.includes('cure wounds') && !menu.includes('fire bolt'));
  assert.equal(err(f.use('feat:spell-storing-item', [], { item: 'cure wounds' })), undefined);
  assert.equal(innateOf(f.hero().sheet, 'cure wounds'), 3);
  const e = hotbarOf(f.table.state, 'hero').entries.find(x => x.id === 'spell:cure wounds')!;
  assert.ok(e.innate && e.uses?.max === 3);
  f.ch('zib').sheet.hp.cur = 1;
  assert.equal(err(f.use('spell:cure wounds', ['tz'])), undefined);
  assert.ok(!f.hero().resources?.slot1, 'no slot spent');
  assert.ok(err(art(11).use('feat:spell-storing-item', [], { item: 'cure wounds' })), 'not in a fight');
});

test('Resistant Armor halves its damage type; Mind Sharpener keeps concentration; Helm of Awareness: initiative advantage', () => {
  const f = art(10, { noFight: true, inv: ['Scale mail', 'Helmet', 'Leather armor'] });
  equipItem(f.hero(), 'body', 'Scale mail');
  equipItem(f.hero(), 'head', 'Helmet');
  assert.equal(err(f.use('feat:infuse-item', [], { item: 'resistant-armor|Scale mail|fire' })), undefined);
  assert.equal(f.hero().sheet.equip!.body, 'Scale mail (Resistant Armor: fire)');
  const s = f.table.state, hp = f.hero().sheet.hp.cur;
  applyHit(ctxOf(s), { char: 'hero', damage: 10, type: 'fire' });
  assert.equal(f.hero().sheet.hp.cur, hp - 5);
  applyHit(ctxOf(s), { char: 'hero', damage: 4, type: 'cold' });
  assert.equal(f.hero().sheet.hp.cur, hp - 9);
  assert.equal(err(f.use('feat:infuse-item', [], { item: 'helm-of-awareness|Helmet' })), undefined);
  f.q.push(3, 15);
  f.table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', f.foe.token] });
  assert.ok(f.events.some(e => e.type === 'roll' && (e as { label?: string }).label === 'Initiative' && (e as { dice?: number[] }).dice?.length === 2), 'two d20s: advantage');
  // Mind Sharpener on worn armor: a failed concentration save succeeds (4 charges)
  const g = art(10, { noFight: true, inv: ['Leather armor'] });
  equipItem(g.hero(), 'body', 'Leather armor');
  g.use('feat:infuse-item', [], { item: 'mind-sharpener|Leather armor' });
  assert.equal(saveRoll(ctxOf(g.table.state, 1), g.hero(), 'con', ['concentration'], 15), 15);
  assert.match(logText(g.table.state), /log\.art\.mindSharpener/);
  assert.ok(saveRoll(ctxOf(g.table.state, 1), g.hero(), 'con', undefined, 15) < 15, 'other saves: no help');
});

test('Extra Attack at 5 for the Armorer and the Battle Smith, not the Alchemist', () => {
  for (const [sub, two] of [['armorer', true], ['battle-smith', true], ['alchemist', false]] as const) {
    const f = art(5, { subclass: sub });
    f.q.push(15, 4);
    assert.equal(err(f.use('w:0', [f.foe.token])), undefined);
    f.q.push(15, 4);
    assert.equal(!err(f.use('w:0', [f.foe.token])), two, sub);
  }
});

test('Alchemist: Alchemical Savant adds INT to poison spell damage; Restorative Reagents: Lesser Restoration without a slot', () => {
  const f = art(5, { subclass: 'alchemist', spells: ['Ray of Sickness'] });
  f.q.push(15);
  assert.equal(err(f.use('spell:ray of sickness', [f.foe.token])), undefined);
  assert.equal(dmgRolls(f.events).at(-1)!.expr, '2d8+3');
  const g = art(9, { subclass: 'alchemist', noFight: true });
  assert.equal(innateOf(g.hero().sheet, 'lesser restoration'), 3);
  assert.equal(innateOf(art(8, { subclass: 'alchemist', noFight: true }).hero().sheet, 'lesser restoration'), undefined);
});

test('Artillerist: Arcane Firearm adds 1d8 to an attack spell hit; Explosive Cannon: 3d8 and Detonate', () => {
  const f = art(5, { subclass: 'artillerist', spells: ['Fire Bolt'] });
  f.q.push(15);
  f.use('spell:fire bolt', [f.foe.token]);
  assert.equal(dmgRolls(f.events).at(-1)!.expr, '2d10+1d8');
  const g = art(9, { subclass: 'artillerist', noFight: true });
  g.use('feat:eldritch-cannon', [], { item: 'force-ballista' });
  assert.match(hotbarOf(g.table.state, 'hero').entries.find(e => e.id === 'feat:cannon-force-ballista')!.text!, /3d8 force/);
  const ct = Object.values(g.table.state.scenes.s1.tokens).find(t => t.charId === 'hero-cannon')!;
  Object.assign(ct, { x: 3, y: 1 });
  const hp = g.ch(g.foe.char).sheet.hp.cur;
  assert.equal(err(g.use('feat:cannon-detonate')), undefined);
  assert.ok(g.ch(g.foe.char).sheet.hp.cur < hp);
  assert.ok(!g.ch('hero-cannon'), 'the cannon is gone');
});

test('Battle Smith: Arcane Jolt readied, the steel defender\'s hit deals 2d6 force more and spends a use', () => {
  const f = art(9, { subclass: 'battle-smith' });
  f.use('feat:steel-defender');
  f.use('feat:arcane-jolt');
  assert.ok(f.hero().conditions.includes('jolting'));
  const dt = Object.values(f.table.state.scenes.s1.tokens).find(t => t.charId === 'hero-steel-defender')!;
  Object.assign(dt, { x: 2, y: 2 });
  f.table.act(DM, { type: 'nextTurn' }); // the defender's turn (right after the artificer)
  f.q.push(15);
  assert.equal(err(f.table.act(P1, { type: 'use', char: 'hero-steel-defender', action: 'w:0', targets: [f.foe.token] })), undefined);
  assert.match(logText(f.table.state), /Arcane Jolt/);
  assert.equal(f.hero().resources?.['arcane-jolt'], 1);
  assert.ok(!f.hero().conditions.includes('jolting'));
});
