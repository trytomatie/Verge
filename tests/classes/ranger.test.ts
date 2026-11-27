// Ranger, PHB levels 1-3: Favored Enemy, Natural Explorer, Fighting Style, spellcasting, Primeval Awareness,
// Hunter (Colossus Slayer, Giant Killer, Horde Breaker), Beast Master (Ranger's Companion and its commands).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLASSES, classTexts } from '../../shared/classes/index.ts';
import { COMPANIONS, companionSheet } from '../../shared/classes/ranger.ts';
import { hotbarOf } from '../../shared/hotbar.ts';
import { acOf, statsOf } from '../../shared/spells.ts';
import type { Attack, GameState } from '../../shared/types.ts';
import type { Ctx } from '../../server/table.ts';
import { isOfType, roll } from '../../server/rules/classes/ranger.ts';
import type { RollInfo } from '../../server/rules/classes.ts';
import { sheet } from '../fixture.ts';
import { DM, P1, fight } from './helper.ts';

type Ev = { type: string; label?: string; expr?: string };
const rolls = (events: Ev[], re: RegExp) => events.filter(e => e.type === 'roll' && re.test(e.label || ''));
const dmgExpr = (events: Ev[]) => rolls(events, / damage$/).at(-1)!.expr!;
const BOW: Attack = { name: 'Longbow', bonus: 5, damage: '1d8+3 piercing', range: '150/600 ft' };
const SWORD: Attack = { name: 'Shortsword', bonus: 5, damage: '1d6+3 piercing' };
const zibAway = (s: GameState) => Object.assign(s.scenes.s1.tokens.tz, { x: 8, y: 7 });

test('ranger: data, spellcasting table, choices for the level-up screen, texts', () => {
  const r = CLASSES.ranger;
  assert.equal(r.hitDie, 10);
  assert.deepEqual(r.saves, ['str', 'dex']);
  assert.equal(r.skills.count, 3);
  const st = (level: number) => statsOf({ id: 'x', kind: 'pc', side: 'party', conditions: [], sheet: { ...sheet('R'), classId: 'ranger', level, abilities: { str: 10, dex: 16, con: 14, int: 10, wis: 14, cha: 10 } } });
  assert.deepEqual([1, 2, 3, 5].map(l => st(l).slotsMax), [[], [2], [3], [4, 2]]);
  assert.deepEqual([1, 2, 3, 5].map(r.spellcasting!.known!), [0, 2, 3, 4]);
  assert.equal(st(2).castAb, 'wis');
  assert.equal(st(2).spellDc, 8 + 2 + 2);
  const all = [...r.features, ...r.subclasses.flatMap(s => s.features)];
  const choices = Object.fromEntries(all.filter(f => f.choices).map(f => [f.id, f.choices!.options.length]));
  assert.deepEqual(choices, {
    'favored-enemy': 15, 'natural-explorer': 8, 'fighting-style-ranger': 4, 'favored-enemy-2': 14, 'natural-explorer-2': 8, 'natural-explorer-3': 8, 'favored-enemy-3': 14,
    'hunters-prey': 3, 'defensive-tactics': 3, 'hunter-multiattack': 2, 'superior-hunters-defense': 3, 'rangers-companion': COMPANIONS.length,
  });
  assert.deepEqual(r.features.find(f => f.id === 'fighting-style-ranger')!.choices!.options, ['archery', 'defense', 'dueling', 'two-weapon']);
  for (const f of all) {
    assert.ok(r.en[`hb.${f.id}`] && r.de[`hb.${f.id}`], f.id);
    assert.ok(r.en[`hb.${f.id}.text`] && r.de[`hb.${f.id}.text`], `${f.id} text`);
    for (const o of f.choices?.options || []) assert.ok(classTexts.en[`${f.choices!.key}.${o}`] && classTexts.de[`${f.choices!.key}.${o}`], o);
  }
});

test('ranger: hotbar per level and archetype, with the right costs', () => {
  const bar = (lvl: number, subclass?: string) => {
    const { table } = fight('ranger', lvl, { subclass, noFight: true });
    return Object.fromEntries(hotbarOf(table.state, 'hero').entries.filter(e => e.kind === 'feature').map(e => [e.id, `${e.cost}/${e.target}`]));
  };
  assert.deepEqual(bar(1), {}); // Favored Enemy, Natural Explorer: sheet only
  assert.deepEqual(bar(2), {}); // + Fighting Style
  assert.deepEqual(bar(3), { 'feat:primeval-awareness': 'action/self' });
  assert.deepEqual(bar(3, 'hunter'), { 'feat:primeval-awareness': 'action/self', 'feat:horde-breaker': 'free/area' });
  assert.deepEqual(bar(3, 'beast-master'), {
    'feat:primeval-awareness': 'action/self', 'feat:rangers-companion': 'action/self', 'feat:command-attack': 'action/area', 'feat:command-dash': 'action/area',
    'feat:command-disengage': 'action/area', 'feat:command-dodge': 'action/self', 'feat:command-help': 'action/area', 'feat:companion-move': 'free/area',
  });
});

test('ranger: Favored Enemy gives advantage on Survival and INT checks while one is on the scene', () => {
  const { table } = fight('ranger', 1, { choices: { 'favored-enemy': 'humanoids' }, noFight: true });
  const s = table.state;
  const check = (key: string, ability: RollInfo['ability'], who = s.characters.hero) => {
    let n = 0;
    roll({ ctx: { state: s } as Ctx, c: who, kind: 'check', key, ability, adv: d => void (n += d), bonus: '' });
    return n;
  };
  const kob = Object.values(s.characters).find(c => c.libraryId === 'kob')!;
  assert.ok(isOfType(s, kob, 'humanoids')); // "Kobold" by name
  assert.ok(!isOfType(s, kob, 'undead'));
  assert.equal(check('survival', 'wis'), 1);
  assert.equal(check('history', 'int'), 1);
  assert.equal(check('perception', 'wis'), 0);
  s.characters.hero.sheet.choices = { 'favored-enemy': 'undead' };
  assert.equal(check('survival', 'wis'), 0);
  // a stat-block type wins over the name
  s.library.kob.type = 'undead';
  assert.equal(check('survival', 'wis'), 1);
  assert.equal(check('survival', 'wis', s.characters.zib), 0); // not a ranger
});

test('ranger: Natural Explorer is a sheet pick, narrated', () => {
  const f = CLASSES.ranger.features.find(x => x.id === 'natural-explorer')!;
  assert.equal(f.level, 1);
  assert.equal(f.cost, undefined);
  assert.ok(f.choices!.options.includes('forest'));
});

test('ranger: Fighting Style Archery adds +2 to hit with ranged weapons only', () => {
  const { use, q, events, table, foe } = fight('ranger', 2, { choices: { 'fighting-style-ranger': 'archery' }, attacks: [BOW, SWORD] });
  table.act(DM, { type: 'move', token: foe.token, x: 6, y: 1 });
  q.push(10);
  assert.ok(!('error' in (use('w:0', [foe.token]) as object)));
  assert.equal(rolls(events, /Longbow -> /).at(-1)!.expr, '1d20+5+2');
  table.act(DM, { type: 'move', token: foe.token, x: 2, y: 1 });
  table.act(DM, { type: 'restoreEconomy', char: 'hero' });
  q.push(10);
  use('w:1', [foe.token]);
  assert.equal(rolls(events, /Shortsword -> /).at(-1)!.expr, '1d20+5');
});

test('ranger: Fighting Style Defense adds +1 AC in armor', () => {
  const { hero } = fight('ranger', 2, { choices: { 'fighting-style-ranger': 'defense' }, noFight: true });
  const h = hero();
  h.sheet.ac = 13; // DEX 16 and no armor: 10 + 3
  assert.equal(acOf(h), 13);
  h.sheet.inventory = ['Leather armor'];
  assert.equal(acOf(h), 14);
  h.sheet.level = 1;
  assert.equal(acOf(h), 13); // the style comes at 2
});

test('ranger: Fighting Style Dueling adds +2 damage with a one-handed melee weapon', () => {
  const { use, q, events, foe } = fight('ranger', 2, { choices: { 'fighting-style-ranger': 'dueling' }, attacks: [SWORD] });
  q.push(15, 4);
  use('w:0', [foe.token]);
  assert.equal(dmgExpr(events), '1d6+3+2');
});

test('ranger: Fighting Style Two-Weapon Fighting adds the modifier to off-hand damage', () => {
  const off = { name: 'Dagger', bonus: 5, damage: '1d4 piercing', hand: 'off' } as Attack;
  const { use, q, events, foe, table } = fight('ranger', 2, { choices: { 'fighting-style-ranger': 'two-weapon' }, attacks: [SWORD, off] });
  q.push(15, 4);
  use('w:0', [foe.token]);
  assert.equal(dmgExpr(events), '1d6+3'); // the main hand: unchanged
  table.act(DM, { type: 'restoreEconomy', char: 'hero' });
  q.push(15, 2);
  use('w:1', [foe.token]);
  assert.equal(dmgExpr(events), '1d4+3');
});

test('ranger: Primeval Awareness spends a slot and tells the DM which creature types are near', () => {
  const { use, table, hero } = fight('ranger', 3, {
    mut: s => void (s.library.zom = { id: 'zom', side: 'enemy', type: 'undead', sheet: sheet('Shambler', { hp: { cur: 22, max: 22, temp: 0 } }) }),
  });
  table.act(DM, { type: 'placeToken', libraryId: 'zom', x: 8, y: 6, hidden: true });
  assert.ok(!('error' in (use('feat:primeval-awareness') as object)));
  assert.equal(hero().resources?.slot1, 1);
  const dm = table.state.log.filter(l => l.secret && l.key === 'log.ranger.primevalDm');
  assert.equal(dm.length, 1);
  assert.equal(dm[0].params?._types, 'enemy.undead');
  assert.ok(table.state.log.some(l => !l.secret && l.key === 'log.ranger.primeval'));
  // out of slots: refused
  table.act(DM, { type: 'restoreEconomy', char: 'hero' });
  hero().resources!.slot1 = 3;
  const r = use('feat:primeval-awareness') as { error?: string };
  assert.ok(r.error);
});

test('ranger: Hunter, Colossus Slayer adds 1d8 once a turn to a wounded target', () => {
  const { use, q, events, foe, ch, table } = fight('ranger', 3, { subclass: 'hunter', choices: { 'hunters-prey': 'colossus-slayer' }, attacks: [SWORD] });
  q.push(15, 4);
  use('w:0', [foe.token]);
  assert.equal(dmgExpr(events), '1d6+3'); // full HP before the hit
  assert.ok(ch(foe.char).sheet.hp.cur < ch(foe.char).sheet.hp.max);
  table.act(DM, { type: 'restoreEconomy', char: 'hero' });
  q.push(15, 4, 5);
  use('w:0', [foe.token]);
  assert.equal(dmgExpr(events), '1d6+3+1d8');
  table.act(DM, { type: 'restoreEconomy', char: 'hero' });
  q.push(15, 4);
  use('w:0', [foe.token]);
  assert.equal(dmgExpr(events), '1d6+3'); // once a turn
});

test('ranger: Hunter, Giant Killer strikes back at a Large attacker (AI at once, a player is asked)', () => {
  for (const online of [false, true]) {
    const { q, events, foe, table, hero } = fight('ranger', 3, { subclass: 'hunter', choices: { 'hunters-prey': 'giant-killer' }, attacks: [SWORD], mut: s => void (s.players.p1.online = online) });
    table.act(DM, { type: 'updateToken', token: foe.token, size: 2 });
    table.act(DM, { type: 'nextTurn' });
    table.act(DM, { type: 'nextTurn' }); // the kobold's turn
    q.push(15, 4, 15, 2);
    table.act(DM, { type: 'use', char: foe.char, action: 'w:0', targets: ['th'] });
    if (online) {
      assert.equal(hero().ask?.feature, 'hunters-prey');
      assert.equal(rolls(events, /^Shortsword -> /).length, 0);
      q.push(15, 4);
      table.act(P1, { type: 'react', char: 'hero', use: true });
    }
    assert.equal(rolls(events, /^Shortsword -> Kobold/).length, 1, `online ${online}`);
    assert.equal(table.state.combat!.economy.hero.reaction, false);
  }
  // a Medium attacker: nothing
  const { q, events, foe, table } = fight('ranger', 3, { subclass: 'hunter', choices: { 'hunters-prey': 'giant-killer' }, attacks: [SWORD] });
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' });
  q.push(15, 2);
  table.act(DM, { type: 'use', char: foe.char, action: 'w:0', targets: ['th'] });
  assert.equal(rolls(events, /^Shortsword -> /).length, 0);
});

test('ranger: Hunter, Horde Breaker attacks a second creature next to the first target, once a turn', () => {
  const { use, q, events, foe, table } = fight('ranger', 3, { subclass: 'hunter', choices: { 'hunters-prey': 'horde-breaker' }, attacks: [SWORD] });
  const k2 = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 2, y: 0 }).data as { token: string };
  assert.ok((use('feat:horde-breaker', [k2.token]) as { error?: string }).error); // no attack yet
  q.push(15, 4);
  use('w:0', [foe.token]);
  assert.ok((use('feat:horde-breaker', [foe.token]) as { error?: string }).error); // the same creature
  q.push(15, 4);
  const r = use('feat:horde-breaker', [], { at: [2, 0] }) as { data?: { target: string } };
  assert.equal(r.data?.target, 'Kobold 2');
  assert.equal(rolls(events, /^Shortsword -> Kobold 2/).length, 1);
  assert.ok((use('feat:horde-breaker', [k2.token]) as { error?: string }).error); // once a turn
  // another pick: refused
  const other = fight('ranger', 3, { subclass: 'hunter', choices: { 'hunters-prey': 'colossus-slayer' }, attacks: [SWORD] });
  other.q.push(15, 4);
  other.use('w:0', [other.foe.token]);
  assert.ok((other.use('feat:horde-breaker', [other.foe.token]) as { error?: string }).error);
});

test('ranger: Beast Master companion stats (HP 4 x level, proficiency on AC, attacks, damage)', () => {
  const wolf = companionSheet('wolf', 3);
  assert.deepEqual([wolf.hp.max, wolf.ac, wolf.attacks[0].bonus, wolf.attacks[0].damage], [12, 15, 6, '2d4+4 piercing']);
  assert.equal(wolf.skills.stealth, 6);
  const hawk = companionSheet('hawk', 3);
  assert.deepEqual([hawk.hp.max, hawk.attacks[0].damage], [12, '3 slashing']);
  assert.equal(companionSheet('panther', 5).hp.max, 20);
  assert.equal(companionSheet('giant-badger', 3).hp.max, 13); // its own maximum is higher
});

test('ranger: Beast Master calls the companion, commands it on the ranger turn, rests heal it', () => {
  const { use, q, events, foe, table, ch } = fight('ranger', 3, { subclass: 'beast-master', choices: { 'rangers-companion': 'wolf' }, attacks: [SWORD], noFight: true, mut: zibAway });
  assert.ok((use('feat:command-attack', [foe.token]) as { error?: string }).error); // no companion yet
  const r = use('feat:rangers-companion') as { data: { companion: string } };
  const wolfId = r.data.companion;
  let wolf = ch(wolfId);
  assert.equal(wolf.sheet.name, 'Wolf');
  assert.equal(wolf.player, 'p1');
  assert.equal(wolf.side, 'party');
  const wt = Object.values(table.state.scenes.s1.tokens).find(t => t.charId === wolf.id)!;
  assert.ok(wt);
  // the fight: the companion leaves the initiative order, it acts on the ranger's turn
  q.push(20, 1, 5, 3);
  table.act(DM, { type: 'startCombat', tokens: ['th', 'tz', foe.token, wt.id] });
  assert.ok(!table.state.combat!.order.some(o => o.tokenId === wt.id));
  assert.equal((use('feat:rangers-companion') as { error?: string }).error !== undefined, true); // not in a fight
  q.push(15, 3, 3);
  const a = use('feat:command-attack', [], { at: [2, 1] }) as { data?: { target: string } };
  assert.equal(a.data?.target, 'Kobold');
  assert.equal(rolls(events, /^Bite -> Kobold/).length, 1);
  assert.equal(rolls(events, /^Bite -> Kobold/)[0].expr, '1d20+6');
  assert.equal(table.state.combat!.economy.hero.action, false);
  wolf = ch(wolfId);
  assert.ok((use('feat:command-dodge') as { error?: string }).error); // the action is spent
  // free movement within its speed
  assert.ok((use('feat:companion-move', [], { at: [9, 7] }) as { error?: string }).error); // too far
  const before = [wt.x, wt.y];
  assert.ok(!('error' in (use('feat:companion-move', [], { at: [before[0], before[1] + 1] }) as object)));
  // next round: Dodge lasts until the ranger's next turn
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' });
  wolf = ch(wolfId);
  use('feat:command-dodge');
  wolf = ch(wolfId);
  assert.ok(wolf.conditions.includes('dodging'));
  table.act(DM, { type: 'nextTurn' });
  wolf = ch(wolfId);
  assert.ok(wolf.conditions.includes('dodging'));
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' });
  wolf = ch(wolfId);
  assert.ok(!wolf.conditions.includes('dodging'));
  // Dash: double movement, gone after the ranger's turn
  wolf = ch(wolfId);
  use('feat:command-dash');
  wolf = ch(wolfId);
  assert.ok(wolf.conditions.includes('dashing'));
  table.act(DM, { type: 'nextTurn' });
  wolf = ch(wolfId);
  assert.ok(!wolf.conditions.includes('dashing'));
  // a long rest heals it
  table.act(DM, { type: 'endCombat' });
  wolf = ch(wolfId);
  wolf.sheet.hp.cur = 3;
  table.act(DM, { type: 'rest', kind: 'long' });
  assert.equal(wolf.sheet.hp.cur, 12);
  // it died: calling again bonds a new one
  wolf = ch(wolfId);
  wolf.conditions.push('dead');
  use('feat:rangers-companion');
  assert.ok(!ch(wolf.id).conditions.includes('dead'));
  assert.equal(Object.values(table.state.scenes.s1.tokens).filter(t => t.charId === wolf.id).length, 1);
});

test('ranger: Command: Help gives an ally advantage', () => {
  const { use, foe, table, ch } = fight('ranger', 3, { subclass: 'beast-master', choices: { 'rangers-companion': 'panther' }, attacks: [SWORD], noFight: true });
  const id = (use('feat:rangers-companion') as { data: { companion: string } }).data.companion;
  const wt = Object.values(table.state.scenes.s1.tokens).find(t => t.charId === id)!;
  Object.assign(wt, { x: 3, y: 1 }); // next to the kobold
  const r = use('feat:command-help', ['tz']) as { error?: string };
  assert.equal(r.error, undefined);
  assert.ok(ch('zib').conditions.includes('helped'));
  void foe;
});
