// Paladin, PHB levels 4-12: Extra Attack, Aura of Protection, Aura of Courage, Improved Divine Smite, the
// oaths' 7th-level features (Aura of Devotion, Aura of Warding, Relentless Avenger), oath spells at 5 and 9,
// slots up to 3rd level, and a 1 -> 12 level-up through the table for every oath.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { CLASSES, alwaysPrepared } from '../../shared/classes/index.ts';
import { levelOffer } from '../../shared/create.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { statsOf } from '../../shared/spells.ts';
import type { Ability, GameState } from '../../shared/types.ts';
import { createTable, type Ctx } from '../../server/table.ts';
import { addCond, applyHit, saveRoll } from '../../server/rules/core.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight, type HeroOpts } from './helper.ts';

const err = (r: unknown) => (r as { error?: string }).error ?? '';
const CHA = { abilities: { cha: 16 } }; // +3
const pal = (level: number, o: HeroOpts & { mut?: (s: GameState) => void; noFight?: boolean } = {}) => fight('paladin', level, { ...CHA, ...o });
const dmgRolls = (events: { type: string }[]) => (events as { type: string; label?: string; expr?: string }[]).filter(e => e.type === 'roll' && / damage$/.test(e.label || ''));
const logText = (s: GameState) => s.log.map(e => e.text).join('\n');
/** A save rolled straight through the engine (d20 = 10), as any spell or feature would roll it. */
const save = (s: GameState, id: string, ab: Ability) => saveRoll({ state: s, actor: DM, rng: () => 10, emit: () => {}, log: () => ({}) as never } as unknown as Ctx, s.characters[id], ab);
/** A ctx straight on the state whose log lines land in the state's log. */
const ctxOf = (s: GameState) => ({ state: s, actor: DM, rng: () => 10, emit: () => {}, log: (_k: string, text: string) => void s.log.push({ text } as never) }) as unknown as Ctx;

test('paladin 4-12: data (features by level, oath spells at 5 and 9, slots up to 3rd level, texts)', () => {
  const p = CLASSES.paladin;
  const base = Object.fromEntries(p.features.map(f => [f.id, f.level]));
  assert.deepEqual([base['extra-attack-paladin'], base['aura-of-protection'], base['aura-of-courage'], base['improved-divine-smite']], [5, 6, 10, 11]);
  const sub = (id: string) => p.subclasses.find(s => s.id === id)!;
  assert.equal(sub('devotion').features.find(f => f.id === 'aura-of-devotion')!.level, 7);
  assert.equal(sub('ancients').features.find(f => f.id === 'aura-of-warding')!.level, 7);
  assert.equal(sub('vengeance').features.find(f => f.id === 'relentless-avenger')!.level, 7);
  assert.deepEqual(sub('devotion').spells![9], ['beacon of hope', 'dispel magic']);
  assert.deepEqual(sub('ancients').spells![5], ['moonbeam', 'misty step']);
  assert.deepEqual(sub('vengeance').spells![9], ['haste', 'protection from energy']);
  const st = (level: number) => statsOf(pal(level, { noFight: true }).hero());
  assert.deepEqual([st(5).slotsMax, st(9).slotsMax, st(12).slotsMax], [[4, 2], [4, 3, 2], [4, 3, 3]]);
  assert.equal(p.spellcasting!.prepared!(12, 3), 9); // CHA + half level
  for (const f of [...p.features, ...p.subclasses.flatMap(s => s.features)]) for (const k of [`hb.${f.id}`, `hb.${f.id}.text`]) assert.ok(p.en[k] && p.de[k], k);
  // the new features show on the bar as information (added by themselves)
  const bar = hotbarOf(pal(12, { subclass: 'ancients', noFight: true }).table.state, 'hero').entries;
  for (const id of ['extra-attack-paladin', 'aura-of-protection', 'aura-of-courage', 'improved-divine-smite', 'aura-of-warding']) {
    const e = bar.find(x => x.id === `feat:${id}`);
    assert.ok(e?.disabled, id);
  }
});

test('paladin: Extra Attack at 5 gives a second weapon attack with the Attack action, not a third', () => {
  const t = pal(5);
  t.q.push(15, 4);
  assert.equal(err(t.use('w:0', [t.foe.token])), '');
  const bar = () => hotbarOf(t.table.state, 'hero').entries.find(e => e.id === 'w:0')!;
  assert.ok(!bar().disabled, 'the weapon stays usable for the second attack');
  t.q.push(15, 4);
  assert.equal(err(t.use('w:0', [t.foe.token])), '');
  assert.match(err(t.use('w:0', [t.foe.token])), /action/i);
  assert.ok(bar().disabled);
  // level 4: one attack
  const four = pal(4);
  four.q.push(15, 4);
  four.use('w:0', [four.foe.token]);
  assert.match(err(four.use('w:0', [four.foe.token])), /action/i);
});

test('paladin: Improved Divine Smite at 11 adds 1d8 to every melee weapon hit, on top of a smite', () => {
  const t = pal(11);
  t.q.push(15);
  t.use('w:0', [t.foe.token]);
  assert.equal(dmgRolls(t.events).at(-1)!.expr, '1d8+3+1d8');
  assert.match(logText(t.table.state), /Improved Divine Smite/);
  const s = pal(11);
  s.use('feat:divine-smite');
  s.q.push(15);
  s.use('w:0', [s.foe.token]);
  assert.equal(dmgRolls(s.events).at(-1)!.expr, '1d8+3+2d8+1d8');
  const ten = pal(10);
  ten.q.push(15);
  ten.use('w:0', [ten.foe.token]);
  assert.equal(dmgRolls(ten.events).at(-1)!.expr, '1d8+3');
});

test('paladin: Aura of Protection adds CHA to saves of the paladin and allies within 10 ft while conscious', () => {
  const t = pal(6);
  const s = t.table.state;
  const hero = (level: number, o: HeroOpts = {}) => save(pal(level, o).table.state, 'hero', 'dex');
  assert.equal(hero(6), hero(5) + 3); // the paladin itself
  assert.equal(hero(6, { abilities: { cha: 8 } }), hero(5) + 1); // at least +1
  // Zib at 1,2 is next to the paladin
  const zibSave = save(s, 'zib', 'wis');
  s.scenes.s1.tokens.tz.x = 8;
  assert.equal(save(s, 'zib', 'wis'), zibSave - 3); // out of the aura
  s.scenes.s1.tokens.tz.x = 3; // 10 ft away: inside again
  assert.equal(save(s, 'zib', 'wis'), zibSave);
  // a foe next to the paladin gets nothing, unless it is on the paladin's side
  const kob = s.characters[t.foe.char];
  const kobSave = save(s, kob.id, 'wis');
  kob.side = s.characters.hero.side;
  assert.equal(save(s, kob.id, 'wis'), kobSave + 3);
  // an unconscious paladin gives nothing
  s.characters.hero.sheet.hp.cur = 0;
  assert.equal(save(s, 'zib', 'wis'), zibSave - 3);
});

test("paladin: Aura of Courage (10) and Aura of Devotion (7): allies nearby can't be frightened / charmed", () => {
  const t = pal(10);
  const s = t.table.state;
  // core addCond asks the class `immune` hook: the condition never lands
  applyHit(ctxOf(s), { char: 'zib', damage: 0, cond: 'frightened' });
  assert.ok(!s.characters.zib.conditions.includes('frightened'));
  assert.match(logText(s), /condImmune.*frightened/);
  assert.equal(addCond(s.characters.hero, 'frightened'), false); // the paladin's own aura, even without a ctx
  assert.equal(addCond(s.characters.hero, 'charmed', ctxOf(s)), true); // no Devotion
  // walked into the aura already frightened: gone at the next turn start
  s.characters.zib.conditions.push('frightened');
  t.table.act(P1, { type: 'nextTurn' });
  assert.ok(!t.table.state.characters.zib.conditions.includes('frightened'));
  assert.ok(t.table.state.characters.hero.conditions.includes('charmed'));
  assert.match(logText(t.table.state), /Aura of Courage/);
  // Devotion at 7: charmed; frightened only from 10
  const d = pal(7, { subclass: 'devotion' });
  const ds = d.table.state;
  assert.equal(addCond(ds.characters.zib, 'charmed', ctxOf(ds)), false);
  assert.equal(addCond(ds.characters.zib, 'frightened', ctxOf(ds)), true);
  // far away or knocked out: no help
  const far = pal(10);
  far.table.state.scenes.s1.tokens.tz.x = 8;
  assert.equal(addCond(far.table.state.characters.zib, 'frightened', ctxOf(far.table.state)), true);
  far.table.act(P1, { type: 'nextTurn' });
  assert.ok(far.table.state.characters.zib.conditions.includes('frightened'));
  const out = pal(10);
  out.hero().sheet.hp.cur = 0;
  assert.equal(addCond(out.table.state.characters.zib, 'frightened', ctxOf(out.table.state)), true);
});

test('paladin: Aura of Warding (Ancients 7) halves spell damage for the paladin and allies nearby, not weapon damage', () => {
  const t = pal(7, { subclass: 'ancients', mut: s => void (s.library.kob.sheet.spells = ['fire bolt']) });
  t.table.act(P1, { type: 'nextTurn' }); // the kobold (initiative: hero, kobold, Zib)
  const hp = t.hero().sheet.hp.cur;
  t.q.push(20, 20, 10, 10); // a crit (with disadvantage: an enemy next to it): 2d10 doubled = 20
  const r = t.table.act(DM, { type: 'use', char: t.foe.char, action: 'spell:fire bolt', targets: ['th'] });
  assert.ok(r.ok, r.error ?? '');
  assert.equal(t.hero().sheet.hp.cur, hp - 10);
  const halved = () => (logText(t.table.state).match(/Aura of Warding halves/g) || []).length;
  assert.equal(halved(), 1);
  // a weapon in the same kind of turn: full damage
  t.table.act(DM, { type: 'nextTurn' });
  t.table.act(DM, { type: 'nextTurn' });
  t.table.act(DM, { type: 'nextTurn' }); // the kobold again
  t.q.push(19, 3);
  const hit = t.table.act(DM, { type: 'use', char: t.foe.char, action: 'w:0', targets: ['th'] });
  assert.ok(hit.ok, hit.error ?? '');
  assert.equal((hit.data as { hit: boolean }).hit, true);
  assert.equal(halved(), 1);
  // out of the aura (Zib far away) a spell hurts in full
  const far = pal(7, { subclass: 'ancients', mut: s => void ((s.library.kob.sheet.spells = ['fire bolt']), (s.scenes.s1.tokens.tz.x = 8)) });
  far.table.act(P1, { type: 'nextTurn' });
  far.q.push(20, 20, 10, 10);
  const zib = far.table.state.characters.zib.sheet.hp;
  zib.cur = zib.max = 40;
  far.table.act(DM, { type: 'use', char: far.foe.char, action: 'spell:fire bolt', targets: ['tz'] });
  assert.equal(far.table.state.characters.zib.sheet.hp.cur, 20);
});

test('paladin: Aura of Warding also halves lasting spell effects at a turn start and hits held for a reaction (Hit.spell)', () => {
  const t = pal(7, { subclass: 'ancients' });
  const s = t.table.state;
  const zib = s.characters.zib.sheet.hp;
  zib.cur = zib.max = 40;
  // the kobold keeps Spirit Guardians up (DC 30: Zib fails); it bites at Zib's turn start (3d8 = 12 -> 6)
  s.characters[t.foe.char].effects = [{ id: 'e1', spell: 'spirit guardians', slot: 3, left: 10, targets: [], dc: 30 }];
  t.table.act(P1, { type: 'nextTurn' }); // the kobold
  t.table.act(DM, { type: 'nextTurn' }); // Zib
  assert.equal(t.table.state.characters.zib.sheet.hp.cur, 34);
  assert.match(logText(t.table.state), /Aura of Warding halves/);
  // a spell hit applied later (after a Shield prompt) keeps its flag; a weapon hit stays whole
  const s2 = t.table.state;
  applyHit(ctxOf(s2), { char: 'zib', damage: 10, type: 'fire', spell: true });
  assert.equal(s2.characters.zib.sheet.hp.cur, 29);
  applyHit(ctxOf(s2), { char: 'zib', damage: 10, type: 'slashing' });
  assert.equal(s2.characters.zib.sheet.hp.cur, 19);
});

test('paladin: Relentless Avenger (Vengeance 7) tells the DM the paladin may move half its speed after an opportunity hit', () => {
  const t = pal(7, { subclass: 'vengeance' });
  t.table.act(P1, { type: 'nextTurn' }); // the kobold walks off: the AI-run paladin takes the opportunity attack at once
  t.q.push(15, 15, 4); // Zib's unarmed strike first, then the paladin's longsword
  t.table.act(DM, { type: 'move', token: t.foe.token, x: 6, y: 1 });
  assert.equal(t.table.state.combat!.economy.hero.reaction, false);
  assert.match(logText(t.table.state), /may move up to 15 ft now/);
});

test('paladin: levels 1 -> 12 through the normal level-up for every oath, features and oath spells arrive', () => {
  for (const sub of CLASSES.paladin.subclasses) {
    const table = createTable(makeState(), { rng: () => 5 });
    const id = (table.act(DM, { type: 'createCharacter', input: starterBuild('paladin') }).data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    assert.ok(table.act(DM, { type: 'grantLevel', char: id, n: 11 }).ok);
    const c = () => table.state.characters[id];
    while (c().sheet.level < 12) {
      const input = autoLevel(c().sheet, c().sheet.level + 1 === 3 ? { subclass: sub.id } : {});
      assert.ok(levelOffer(c().sheet, input.subclass, input.choices), `${sub.id} offer at ${c().sheet.level + 1}`);
      const r = table.act(P1, { type: 'levelUp', char: id, input });
      assert.ok(r.ok, `${sub.id} -> ${c().sheet.level + 1}: ${r.error}`);
    }
    const sh = c().sheet;
    assert.equal(sh.level, 12);
    assert.equal(sh.subclass, sub.id);
    for (const n of ['Extra Attack', 'Aura of Protection', 'Aura of Courage', 'Improved Divine Smite', sub.features.find(f => f.level === 7)!.name]) assert.ok(sh.features.includes(n), `${sub.id}: ${n}`);
    assert.deepEqual(statsOf(c()).slotsMax, [4, 3, 3]);
    assert.equal(alwaysPrepared(sh).length, 6); // oath spells of levels 3, 5 and 9
    const bar = hotbarOf(table.state, id).entries.map(e => e.id);
    for (const k of sub.spells![9]) assert.ok(bar.includes(`spell:${k}`), `${sub.id}: ${k} on the bar`);
  }
});
