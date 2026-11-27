// Paladin, PHB levels 13-20: Cleansing Touch, auras at 30 ft from 18, oath spells at 13 and 17; Devotion (Purity of
// Spirit, Holy Nimbus), Ancients (Undying Sentinel, Elder Champion), Vengeance (Soul of Vengeance, Avenging Angel);
// the Channel Divinity pool shared with cleric levels; and a 1 -> 20 level-up for every oath.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoLevel, starterBuild } from '../../shared/builds.ts';
import { CLASSES, alwaysPrepared, setClasses } from '../../shared/classes/index.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import type { HotbarEntry } from '../../shared/rules-api.ts';
import { speedOf, statsOf } from '../../shared/spells.ts';
import type { Ability, GameState } from '../../shared/types.ts';
import { createTable, type Ctx } from '../../server/table.ts';
import { applyHit, saveRoll } from '../../server/rules/core.ts';
import { entry } from '../../server/rules/classes/paladin.ts';
import { makeState } from '../fixture.ts';
import { DM, P1, fight, type HeroOpts } from './helper.ts';

type Ev = { type: string; label?: string; expr?: string; dice?: number[]; total?: number };
const err = (r: unknown) => (r as { error?: string }).error;
const ok = (r: unknown) => assert.equal(err(r), undefined, String(err(r)));
const CHA = { abilities: { cha: 16 } }; // +3
const pal = (level: number, o: HeroOpts & { mut?: (s: GameState) => void; noFight?: boolean } = {}) => fight('paladin', level, { ...CHA, ...o });
const logText = (s: GameState) => s.log.map(e => e.text).join('\n');
const attackRolls = (t: ReturnType<typeof fight>, who: RegExp) => (t.events as Ev[]).filter(e => e.type === 'roll' && who.test(e.label || '') && / -> /.test(e.label || ''));
const ctxOf = (s: GameState) => ({ state: s, actor: DM, rng: () => 10, emit: () => {}, log: (_k: string, text: string) => void s.log.push({ text } as never) }) as unknown as Ctx;
const save = (s: GameState, id: string, ab: Ability) => saveRoll(ctxOf(s), s.characters[id], ab);
const kobAttacks = (t: ReturnType<typeof fight>) => t.table.act(DM, { type: 'use', char: t.foe.char, action: 'w:0', targets: ['th'] });
const tough = (s: GameState) => void (s.library.kob.sheet.hp = { cur: 300, max: 300, temp: 0 });
const NEW = ['cleansing-touch', 'aura-improvements', 'purity-of-spirit', 'holy-nimbus', 'undying-sentinel', 'elder-champion', 'soul-of-vengeance', 'avenging-angel'];

test('paladin 13-20: features by level, texts, oath spells at 13 and 17, aura texts at 30 ft from 18', () => {
  const p = CLASSES.paladin;
  const all = [...p.features, ...p.subclasses.flatMap(s => s.features)];
  assert.deepEqual(NEW.map(id => all.find(f => f.id === id)?.level), [14, 18, 15, 20, 15, 20, 15, 20]);
  for (const id of NEW) assert.ok(p.en[`hb.${id}`] && p.de[`hb.${id}`] && p.en[`hb.${id}.text`] && p.de[`hb.${id}.text`], id);
  assert.deepEqual(Object.keys(p.en).sort(), Object.keys(p.de).sort());
  for (const s of p.subclasses) assert.equal(s.spells![13].length + s.spells![17].length, 4, s.id);
  const aura = (L: number) => hotbarOf(pal(L, { noFight: true }).table.state, 'hero').entries.find(e => e.id === 'feat:aura-of-protection')!.text!;
  assert.match(aura(17), /within 10 ft/);
  assert.match(aura(18), /within 30 ft/);
});

test('paladin 1 -> 20 through the normal level-up for every oath', () => {
  for (const sub of CLASSES.paladin.subclasses) {
    const table = createTable(makeState(), { rng: () => 5 });
    const id = (table.act(DM, { type: 'createCharacter', input: starterBuild('paladin') }).data as { char: string }).char;
    table.act(DM, { type: 'assign', player: 'p1', char: id });
    ok(table.act(DM, { type: 'grantLevel', char: id, n: 19 }));
    const c = () => table.state.characters[id];
    while (c().sheet.level < 20) {
      const input = autoLevel(c().sheet, c().sheet.level + 1 === 3 ? { subclass: sub.id } : {});
      const r = table.act(P1, { type: 'levelUp', char: id, input });
      assert.equal(err(r), undefined, `${sub.id} -> ${c().sheet.level + 1}: ${err(r)}`);
    }
    const sh = c().sheet;
    assert.equal(sh.level, 20);
    for (const n of ['Cleansing Touch', 'Aura Improvements', ...sub.features.filter(f => f.level >= 15).map(f => f.name)]) assert.ok(sh.features.includes(n), `${sub.id}: ${n}`);
    assert.deepEqual(statsOf(c()).slotsMax, [4, 3, 3, 3, 2]);
    assert.equal(alwaysPrepared(sh).length, 10);
    const bar = hotbarOf(table.state, id).entries.map(e => e.id);
    for (const k of sub.spells![17]) assert.ok(bar.includes(`spell:${k}`), `${sub.id}: ${k}`);
    assert.ok(bar.includes('feat:cleansing-touch'));
  }
});

test('Aura Improvements (18): Aura of Protection reaches allies 30 ft away', () => {
  const far = (L: number) => {
    const t = pal(L, { noFight: true, mut: s => void Object.assign(s.scenes.s1.tokens.tz, { x: 1, y: 6 }) }); // 25 ft
    return save(t.table.state, 'zib', 'wis');
  };
  assert.equal(far(18) - far(17), 3);
});

test('Cleansing Touch (14): ends a spell on a willing creature; a foe can\'t be touched', () => {
  const t = pal(14);
  const k = t.ch(t.foe.char);
  (k.effects ??= []).push({ id: 'e1', spell: 'bane', slot: 1, left: 10, targets: ['zib'], conc: true, conds: ['baned'] });
  t.ch('zib').conditions.push('baned');
  const bar = () => hotbarOf(t.table.state, 'hero').entries.find(e => e.id === 'feat:cleansing-touch')!;
  assert.deepEqual(bar().uses, { left: 3, max: 3 });
  ok(t.use('feat:cleansing-touch', ['tz']));
  assert.ok(!t.ch('zib').conditions.includes('baned'));
  assert.equal(k.effects!.length, 0);
  assert.deepEqual(bar().uses, { left: 2, max: 3 });
  t.table.act(DM, { type: 'restoreEconomy', char: 'hero', what: 'action' });
  assert.match(String(err(t.use('feat:cleansing-touch', ['tz']))), /No spell/);
  assert.ok(err(t.use('feat:cleansing-touch', [t.foe.token])));
});

test('Purity of Spirit (Devotion 15): undead and fiends attack the paladin at disadvantage', () => {
  const dice = (L: number) => {
    const t = pal(L, { subclass: 'devotion', mut: s => void (s.library.kob.type = 'undead') });
    t.q.push(15, 15, 3);
    kobAttacks(t);
    return attackRolls(t, /^Dagger/).at(-1)!.dice!.length;
  };
  assert.equal(dice(14), 1);
  assert.equal(dice(15), 2);
});

test('Holy Nimbus (Devotion 20): a foe starting its turn within 30 ft takes 10 radiant', () => {
  const t = pal(20, { subclass: 'devotion', mut: tough });
  ok(t.use('feat:holy-nimbus'));
  assert.ok(t.hero().conditions.includes('holy-nimbus'));
  t.table.act(DM, { type: 'nextTurn' }); // Zib
  t.table.act(DM, { type: 'nextTurn' }); // the kobold
  assert.equal(t.ch(t.foe.char).sheet.hp.cur, 290);
  assert.match(logText(t.table.state), /holy nimbus/);
  assert.ok(err(t.use('feat:holy-nimbus'))); // once per long rest
});

test('Undying Sentinel (Ancients 15): once per long rest, 1 HP instead of 0', () => {
  const t = pal(15, { subclass: 'ancients', noFight: true });
  const s = t.table.state, h = t.hero();
  applyHit(ctxOf(s), { char: 'hero', damage: h.sheet.hp.cur + 5 });
  assert.equal(h.sheet.hp.cur, 1);
  applyHit(ctxOf(s), { char: 'hero', damage: 5 });
  assert.equal(h.sheet.hp.cur, 0);
  const u = pal(14, { subclass: 'ancients', noFight: true });
  applyHit(ctxOf(u.table.state), { char: 'hero', damage: u.hero().sheet.hp.cur + 5 });
  assert.equal(u.hero().sheet.hp.cur, 0);
});

test('Elder Champion (Ancients 20): 10 HP at each turn start, paladin action spells as a bonus action', () => {
  const t = pal(20, { subclass: 'ancients' });
  ok(t.use('feat:elder-champion'));
  t.hero().sheet.hp.cur -= 30;
  const was = t.hero().sheet.hp.cur;
  for (let i = 0; i < 3; i++) t.table.act(DM, { type: 'nextTurn' });
  assert.equal(t.hero().sheet.hp.cur, was + 10);
  const e = { id: 'spell:bless', kind: 'spell', cost: 'action' } as HotbarEntry;
  entry(t.table as unknown as Ctx, t.hero(), e);
  assert.equal(e.cost, 'bonus');
  const w = { id: 'spell:fireball', kind: 'spell', cost: 'action' } as HotbarEntry;
  entry(t.table as unknown as Ctx, t.hero(), w);
  assert.equal(w.cost, 'action'); // not a paladin spell
});

test('Soul of Vengeance (Vengeance 15): the vowed creature attacks, the paladin strikes back with its reaction', () => {
  const t = pal(15, { subclass: 'vengeance', mut: tough });
  ok(t.use('feat:vow-of-enmity', [t.foe.token]));
  t.q.push(15, 4, 15, 15);
  kobAttacks(t);
  assert.match(logText(t.table.state), /Soul of Vengeance/);
  assert.equal(t.table.state.combat!.economy.hero.reaction, false);
  assert.ok(t.ch(t.foe.char).sheet.hp.cur < 300);
  // a player is asked
  const p = pal(15, { subclass: 'vengeance', mut: s => void ((s.players.p1.online = true), tough(s)) });
  ok(p.use('feat:vow-of-enmity', [p.foe.token]));
  p.q.push(15, 4);
  kobAttacks(p);
  assert.equal(p.hero().ask?.feature, 'soul-of-vengeance');
  p.q.push(15, 15);
  p.table.act(P1, { type: 'react', char: 'hero', use: true });
  assert.ok(p.ch(p.foe.char).sheet.hp.cur < 300);
});

test('Avenging Angel (Vengeance 20): flight, and a foe starting its turn within 30 ft saves or is frightened', () => {
  const t = pal(20, { subclass: 'vengeance', mut: tough });
  ok(t.use('feat:avenging-angel'));
  assert.equal(speedOf(t.hero()), 60);
  t.table.act(DM, { type: 'nextTurn' });
  t.q.push(2); // the kobold's WIS save
  t.table.act(DM, { type: 'nextTurn' });
  const k = t.ch(t.foe.char);
  assert.ok(k.conditions.includes('frightened'));
  t.table.act(DM, { type: 'nextTurn' }); // the paladin again: attacks against the frightened kobold have advantage
  t.q.push(15, 15);
  t.use('w:0', [t.foe.token]);
  assert.equal(attackRolls(t, /^Longsword/).at(-1)!.dice!.length, 2);
});

test('Channel Divinity: a cleric 2 / paladin 3 has one pool, a paladin option spends the cleric\'s too', () => {
  const t = pal(3, { subclass: 'devotion', noFight: true });
  setClasses(t.hero().sheet, [{ id: 'paladin', level: 3, subclass: 'devotion' }, { id: 'cleric', level: 2, subclass: 'life' }]);
  const uses = (id: string) => hotbarOf(t.table.state, 'hero').entries.find(e => e.id === `feat:${id}`)?.uses;
  assert.deepEqual(uses('sacred-weapon'), { left: 1, max: 1 });
  ok(t.use('feat:sacred-weapon'));
  assert.equal(uses('sacred-weapon')!.left, 0);
  assert.equal(t.hero().resources!['turn-undead'], 1); // the cleric's options count it
});
