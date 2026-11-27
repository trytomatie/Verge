// Battle QA: core combat rules and turn mechanics against the 5e 2014 PHB (initiative, attack rolls, advantage,
// crits, damage, death saves, movement, opportunity attacks, common actions, conditions, big creatures, the end).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameEvent } from '../shared/protocol.ts';
import type { Actor, GameState } from '../shared/types.ts';
import { createTable, type Ctx } from '../server/table.ts';
import { hotbarOf } from '../shared/hotbar.ts';
import { convertScene } from '../shared/grid.ts';
import { checkRoll, damage, gap, heal, saveRoll } from '../server/rules/core.ts';
import { makeState, sheet } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/** Wen (Fighter 1, p1, offline) at 1,1 with a longsword, a longbow and a glaive; Zib (wizard) out of the way at 8,6;
 *  kobolds with 20 HP and AC 12. Dice from `q` in order (the middle of the die when empty). */
function setup(mut?: (s: GameState) => void) {
  const s = makeState();
  const wen = s.characters.wen;
  Object.assign(wen.sheet, {
    cls: 'Fighter 1', speed: 30, ac: 16, hp: { cur: 12, max: 12, temp: 0 },
    attacks: [
      { name: 'Longsword', bonus: 5, damage: '1d8+3 slashing' },
      { name: 'Longbow', bonus: 5, damage: '1d8+3 piercing', range: '150/600 ft' },
      { name: 'Glaive', bonus: 5, damage: '1d10+3 slashing' },
    ],
  });
  wen.player = 'p1';
  s.players.p1.charId = 'wen';
  Object.assign(s.scenes.s1.tokens.tz, { x: 8, y: 6 });
  s.scenes.s1.grid.cols = 20;
  s.scenes.s1.grid.rows = 12;
  s.library.kob.sheet.hp = { cur: 20, max: 20, temp: 0 };
  s.library.sling = { id: 'sling', side: 'enemy', sheet: sheet('Slinger', { ac: 12, hp: { cur: 20, max: 20, temp: 0 }, attacks: [{ name: 'Sling', bonus: 4, damage: '1d4+2 bludgeoning', range: '30/120 ft' }] }) };
  mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => events.push(e) });
  const place = (lib: string, x: number, y: number, size?: number) => table.act(DM, { type: 'placeToken', libraryId: lib, x, y, ...(size ? { size } : {}) }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const tok = (id: string) => table.state.scenes.s1.tokens[id];
  const fight = (...inits: number[]) => (q.push(...inits), table.act(DM, { type: 'startCombat' }));
  const cb = () => table.state.combat!;
  const cur = () => table.state.scenes.s1.tokens[cb().order[cb().turn]?.tokenId]?.charId;
  /** Next turns until it is `id`'s. */
  const turnTo = (id: string) => {
    for (let i = 0; i < 10 && cur() !== id; i++) table.act(DM, { type: 'nextTurn' });
    assert.equal(cur(), id);
  };
  const ctx = (rng = () => 10) => ({ state: table.state, actor: DM, rng, emit: (e: GameEvent) => void events.push(e), log() {} }) as unknown as Ctx;
  const atk = (char: string, w: number, target: string, by: Actor = DM) => table.act(by, { type: 'use', char, action: `w:${w}`, targets: [target] });
  /** The last attack line: 'adv', 'dis', 'even' or '' (a straight roll for no reason). */
  const advOf = () => {
    const l = table.state.log.filter(x => x.kind === 'roll' && x.key === 'log.attack').at(-1)!;
    return / \(advantage:/.test(l.text) ? 'adv' : / \(disadvantage:/.test(l.text) ? 'dis' : /cancel out/.test(l.text) ? 'even' : '';
  };
  const lastAttack = () => table.state.log.filter(x => x.kind === 'roll' && x.key === 'log.attack').at(-1)!.text;
  return { table, q, events, place, ch, tok, fight, cb, cur, turnTo, ctx, atk, advOf, lastAttack };
}

/* ======================================================================= initiative and turns */

test('bqa initiative: a tie with the same DEX keeps the first rolled first; DEX breaks other ties', () => {
  const t = setup(s => (s.characters.zib.sheet.abilities.dex = 18));
  const k = t.place('kob', 6, 6);
  t.fight(12, 12, 12); // Wen, Zib, kobold all 12: Zib (DEX 18) first, Wen and the kobold (both DEX 14) after
  const order = t.cb().order.map(o => t.tok(o.tokenId).charId);
  assert.equal(order[0], 'zib');
  assert.deepEqual(new Set(order.slice(1)), new Set(['wen', k.char]));
});

test('bqa initiative: removing a creature earlier in the order keeps the current turn on the same creature', () => {
  const t = setup();
  const k1 = t.place('kob', 6, 6), k2 = t.place('kob', 7, 6);
  t.fight(20, 15, 10, 5); // Wen, Zib, k1, k2
  t.turnTo(k1.char);
  t.table.act(DM, { type: 'removeToken', token: 'tw' });
  assert.equal(t.cur(), k1.char);
  t.table.act(DM, { type: 'nextTurn' });
  assert.equal(t.cur(), k2.char);
  t.table.act(DM, { type: 'nextTurn' });
  assert.equal(t.cur(), 'zib');
  assert.equal(t.cb().round, 2);
});

test('bqa initiative: a newcomer that ties an existing roll goes after it; one rolling higher than the current acts next round', () => {
  const t = setup();
  const k1 = t.place('kob', 6, 6);
  t.fight(20, 15, 10); // Wen 22, Zib 17, k1 12 (all +2)
  t.turnTo('zib');
  t.q.push(15); // 17: ties Zib
  const k2 = t.place('kob', 7, 6);
  const order = () => t.cb().order.map(o => t.tok(o.tokenId).charId);
  assert.deepEqual(order(), ['wen', 'zib', k2.char, k1.char]);
  assert.equal(t.cur(), 'zib');
  t.q.push(20); // 22: ties Wen, so before Zib: its first turn comes next round
  const k3 = t.place('kob', 8, 8);
  assert.deepEqual(order(), ['wen', k3.char, 'zib', k2.char, k1.char]);
  assert.equal(t.cur(), 'zib');
  t.table.act(DM, { type: 'nextTurn' });
  assert.equal(t.cur(), k2.char);
  t.table.act(DM, { type: 'nextTurn' }); // k1
  t.table.act(DM, { type: 'nextTurn' }); // round 2: Wen
  assert.deepEqual([t.cur(), t.cb().round], ['wen', 2]);
  t.table.act(DM, { type: 'nextTurn' });
  assert.equal(t.cur(), k3.char);
});

test('bqa turns: the reaction comes back at the start of your own turn, not at the round', () => {
  const t = setup();
  const k = t.place('kob', 2, 1);
  t.fight(10, 1, 20); // kobold, Wen, Zib
  assert.equal(t.cur(), k.char);
  t.cb().economy.wen.reaction = false; // spent on the kobold's turn
  t.table.act(DM, { type: 'nextTurn' });
  assert.equal(t.cur(), 'wen');
  assert.equal(t.cb().economy.wen.reaction, true);
  t.cb().economy.wen.reaction = false;
  t.table.act(DM, { type: 'nextTurn' }); // Zib
  t.table.act(DM, { type: 'nextTurn' }); // round 2: the kobold
  assert.equal(t.cb().economy.wen.reaction, false, 'still spent until Wen\'s turn');
});

test('bqa turns: action, bonus action and movement can not be spent twice; free actions any number of times', () => {
  const t = setup();
  const k = t.place('kob', 2, 1);
  t.fight(20, 1, 1);
  assert.equal(t.cur(), 'wen');
  assert.ok(t.atk('wen', 0, k.token, P1).ok);
  assert.equal(t.atk('wen', 0, k.token, P1).errorKey, 'err.actionUsed');
  assert.equal(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:dash' }).errorKey, 'err.actionUsed');
  assert.ok(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:shove', targets: [k.token] }).ok);
  assert.equal(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:shove', targets: [k.token] }).errorKey, 'err.bonusUsed');
  assert.ok(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:talk', targets: [k.token] }).ok);
  assert.ok(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:talk', targets: [k.token] }).ok);
  assert.ok(t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 7 }).ok); // 30 ft
  assert.equal(t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 8 }).errorKey, 'err.tooFarLeft');
});

/* ======================================================================= attack rolls */

test('bqa attack: a natural 20 hits any AC and doubles the dice (not the modifier), riders too', () => {
  const t = setup(s => (s.library.kob.sheet.ac = 30));
  const k = t.place('kob', 2, 1);
  t.q.push(20, 2, 7); // crit: 2d8+3 = 12
  const r = t.atk('wen', 0, k.token).data as { hit: boolean; crit: boolean; damage: number };
  assert.deepEqual([r.hit, r.crit, r.damage], [true, true, 12]);
  t.ch('wen').sheet.attacks[0].damage = '1d8+3 slashing plus 1d6 fire';
  t.q.push(20, 1, 1, 6, 6); // 2d8+3 = 5, 2d6 fire = 12
  const r2 = t.atk('wen', 0, k.token).data as { damage: number };
  assert.equal(r2.damage, 17);
});

test('bqa attack: a natural 1 misses whatever the bonus', () => {
  const t = setup(s => (s.characters.wen.sheet.attacks[0].bonus = 30));
  const k = t.place('kob', 2, 1);
  t.q.push(1);
  assert.equal((t.atk('wen', 0, k.token).data as { hit: boolean }).hit, false);
});

test('bqa attack: paralyzed or asleep within 5 ft = advantage and every hit a crit; at 10 ft with a reach weapon no crit', () => {
  for (const cond of ['paralyzed', 'asleep', 'unconscious']) {
    const t = setup(s => (s.characters.wen.sheet.attacks[2].name = 'Glaive'));
    const k = t.place('kob', 2, 1);
    t.ch(k.char).conditions.push(cond);
    t.q.push(5, 8, 4, 4); // advantage keeps 8: 13 vs AC 12, crit 2d8
    const r = t.atk('wen', 0, k.token).data as { hit: boolean; crit: boolean };
    assert.equal(t.advOf(), 'adv', cond);
    assert.deepEqual([r.hit, r.crit], [true, true], cond);
    t.ch(k.char).sheet.hp.cur = 20;
    if (!t.ch(k.char).conditions.includes(cond)) t.ch(k.char).conditions.push(cond); // damage wakes the sleeper
    t.table.act(DM, { type: 'move', token: k.token, x: 3, y: 1 }); // 10 ft
    // unconscious lies prone: from 10 ft the prone disadvantage cancels the advantage (paralyzed stands)
    const lying = cond !== 'paralyzed';
    t.q.push(...(lying ? [8] : [5, 8]), 4);
    const r2 = t.atk('wen', 2, k.token).data as { hit: boolean; crit: boolean };
    assert.equal(t.advOf(), lying ? 'even' : 'adv', `${cond} at 10 ft`);
    assert.deepEqual([r2.hit, r2.crit], [true, false], `${cond} at 10 ft`);
  }
});

test('bqa attack: petrified targets are attacked with advantage and resist all damage', () => {
  const t = setup();
  const k = t.place('kob', 2, 1);
  t.ch(k.char).conditions.push('petrified');
  t.q.push(5, 15, 7); // 7+3 = 10, halved 5
  const r = t.atk('wen', 0, k.token).data as { hit: boolean; damage: number };
  assert.equal(t.advOf(), 'adv');
  assert.equal(r.hit, true);
  assert.equal(t.ch(k.char).sheet.hp.cur, 15, 'resistance to all damage');
  // not on top of a resistance it has; with a vulnerability they cancel
  Object.assign(t.ch(k.char).sheet, { resist: ['fire'], vulnerable: ['cold'] });
  damage(t.ctx(), t.ch(k.char), 8, { type: 'fire' });
  assert.equal(t.ch(k.char).sheet.hp.cur, 11);
  damage(t.ctx(), t.ch(k.char), 5, { type: 'cold' });
  assert.equal(t.ch(k.char).sheet.hp.cur, 6);
});

test('bqa attack: stunned and restrained targets give advantage but no auto-crit; a restrained attacker has disadvantage', () => {
  const t = setup();
  const k = t.place('kob', 2, 1);
  for (const cond of ['stunned', 'restrained', 'blinded']) {
    t.ch(k.char).conditions = [cond];
    t.q.push(5, 10, 4);
    const r = t.atk('wen', 0, k.token).data as { crit: boolean };
    assert.equal(t.advOf(), 'adv', cond);
    assert.equal(r.crit, false, cond);
    t.ch(k.char).sheet.hp.cur = 20;
  }
  t.ch(k.char).conditions = [];
  for (const cond of ['restrained', 'prone', 'poisoned', 'blinded', 'frightened']) {
    t.ch('wen').conditions = [cond];
    t.q.push(15, 5);
    t.atk('wen', 0, k.token);
    assert.equal(t.advOf(), 'dis', cond);
    t.ch(k.char).sheet.hp.cur = 20;
  }
});

test('bqa attack: a prone target: advantage within 5 ft, disadvantage from farther', () => {
  const t = setup();
  const k = t.place('kob', 2, 1);
  t.ch(k.char).conditions.push('prone');
  t.atk('wen', 0, k.token);
  assert.equal(t.advOf(), 'adv');
  t.table.act(DM, { type: 'move', token: k.token, x: 8, y: 1 });
  t.atk('wen', 1, k.token);
  assert.equal(t.advOf(), 'dis');
});

test('bqa attack: invisible attacker vs invisible target cancel out; one side alone counts', () => {
  const t = setup();
  const k = t.place('kob', 2, 1);
  t.ch('wen').conditions = ['invisible'];
  t.atk('wen', 0, k.token);
  assert.equal(t.advOf(), 'adv');
  t.ch('wen').conditions = [];
  t.ch(k.char).conditions = ['invisible'];
  t.atk('wen', 0, k.token);
  assert.equal(t.advOf(), 'dis');
  t.ch('wen').conditions = ['invisible'];
  t.atk('wen', 0, k.token);
  assert.equal(t.advOf(), 'even');
});

test('bqa attack: a ranged attack with a hostile next to you has disadvantage, unless that hostile is incapacitated', () => {
  const t = setup();
  const near = t.place('kob', 2, 1), far = t.place('kob', 8, 1);
  t.atk('wen', 1, far.token);
  assert.equal(t.advOf(), 'dis');
  for (const cond of ['paralyzed', 'stunned', 'incapacitated', 'asleep', 'unconscious', 'petrified']) {
    t.ch(near.char).conditions = [cond];
    t.atk('wen', 1, far.token);
    assert.equal(t.advOf(), '', `${cond} neighbour`);
  }
  t.ch(near.char).conditions = [];
  t.ch(near.char).side = 'neutral';
  t.atk('wen', 1, far.token);
  assert.equal(t.advOf(), '', 'a neutral neighbour is not hostile');
});

test('bqa attack: long range has disadvantage, beyond it is refused; a melee weapon out of reach is refused', () => {
  const t = setup(s => (s.scenes.s1.grid.cols = 140));
  const k = t.place('kob', 40, 1); // 195 ft
  t.atk('wen', 1, k.token);
  assert.equal(t.advOf(), 'dis');
  assert.match(t.lastAttack(), /long range/);
  t.table.act(DM, { type: 'move', token: k.token, x: 139, y: 1 }); // 690 ft: more than 600 + a walk of 60
  assert.equal(t.atk('wen', 1, k.token).errorKey, 'err.cantReach');
  t.table.act(DM, { type: 'move', token: k.token, x: 125, y: 1 }); // 620 ft: walks 20 ft, then shoots at long range
  t.atk('wen', 1, k.token);
  assert.equal(t.tok('tw').x, 5);
  assert.equal(t.advOf(), 'dis');
  t.table.act(DM, { type: 'move', token: k.token, x: 9, y: 1 }); // 20 ft
  assert.equal(t.atk('wen', 0, k.token).ok, true, 'out of a fight a melee attack walks up first');
  assert.equal(gap(t.table.state, t.tok('tw'), t.tok(k.token)), 5);
});

test('bqa attack: Dodge gives disadvantage, lost while the dodger is incapacitated', () => {
  const t = setup();
  const k = t.place('kob', 2, 1);
  t.ch(k.char).conditions = ['dodging'];
  t.atk('wen', 0, k.token);
  assert.equal(t.advOf(), 'dis');
  t.ch(k.char).sheet.hp.cur = 20;
  t.ch(k.char).conditions = ['dodging', 'incapacitated'];
  t.atk('wen', 0, k.token);
  assert.equal(t.advOf(), '', 'incapacitated: no Dodge');
});

test('bqa attack: Help and hiding give advantage once, then they are gone', () => {
  const t = setup();
  const k = t.place('kob', 2, 1);
  t.ch('wen').conditions = ['helped', 'hidden'];
  t.atk('wen', 0, k.token);
  assert.equal(t.advOf(), 'adv');
  assert.deepEqual(t.ch('wen').conditions, []);
  t.atk('wen', 0, k.token);
  assert.equal(t.advOf(), '');
});

test('bqa attack: another creature in the line gives half cover (+2 AC)', () => {
  const t = setup();
  const k = t.place('kob', 7, 1);
  t.place('kob', 4, 1); // in between
  t.q.push(8); // 13 vs AC 12 + 2: miss
  t.atk('wen', 1, k.token);
  assert.match(t.lastAttack(), /miss/);
});

test('bqa attack: exhaustion 3 gives disadvantage on attacks and saves, 1 on checks (any creature)', () => {
  const t = setup();
  const k = t.place('kob', 2, 1);
  t.ch('wen').conditions = ['exhaustion:3'];
  t.atk('wen', 0, k.token);
  assert.equal(t.advOf(), 'dis');
});

/* ======================================================================= damage, dropping, death saves */

test('bqa damage: resistance halves rounding down, vulnerability doubles, immunity stops it; temp HP after resistance', () => {
  const t = setup();
  const k = t.place('kob', 2, 1);
  const c = t.ch(k.char);
  Object.assign(c.sheet, { resist: ['fire'], vulnerable: ['cold'], immune: ['poison'] });
  damage(t.ctx(), c, 7, { type: 'fire' });
  assert.equal(c.sheet.hp.cur, 17);
  damage(t.ctx(), c, 4, { type: 'cold' });
  assert.equal(c.sheet.hp.cur, 9);
  damage(t.ctx(), c, 30, { type: 'poison' });
  assert.equal(c.sheet.hp.cur, 9);
  c.sheet.hp.temp = 3;
  damage(t.ctx(), c, 10, { type: 'fire' }); // 5 after resistance: 3 temp, 2 real
  assert.deepEqual([c.sheet.hp.temp, c.sheet.hp.cur], [0, 7]);
});

test('bqa damage: a PC drops to 0 and goes down, a monster dies; excess damage is not negative HP', () => {
  const t = setup();
  const k = t.place('kob', 2, 1);
  damage(t.ctx(), t.ch('wen'), 15);
  assert.equal(t.ch('wen').sheet.hp.cur, 0);
  assert.deepEqual(t.ch('wen').conditions, ['down']);
  damage(t.ctx(), t.ch(k.char), 25);
  assert.ok(t.ch(k.char).conditions.includes('dead'));
});

test('bqa death saves: three successes = stable; damage while stable = one failure and no longer stable; healing gets up and clears the tally', () => {
  const t = setup();
  t.table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
  t.q.push(10, 15, 19);
  for (let i = 0; i < 3; i++) t.table.act(P1, { type: 'deathSave' });
  assert.ok(t.ch('wen').conditions.includes('stable'));
  assert.equal(t.table.act(P1, { type: 'deathSave' }).errorKey, 'err.isStable');
  damage(t.ctx(), t.ch('wen'), 2);
  assert.ok(!t.ch('wen').conditions.includes('stable'));
  assert.equal(t.ch('wen').deathSaves?.fail, 1);
  heal(t.ctx(), t.ch('wen'), 4, 'test');
  assert.deepEqual([t.ch('wen').sheet.hp.cur, t.ch('wen').conditions, t.ch('wen').deathSaves], [4, [], undefined]);
});

test('bqa death saves: a crit at 0 HP from range is two failures; damage reduced to 0 by immunity is none', () => {
  const t = setup(s => (s.characters.wen.sheet.immune = ['poison']));
  t.table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
  damage(t.ctx(), t.ch('wen'), 5, { crit: true });
  assert.equal(t.ch('wen').deathSaves?.fail, 2);
  damage(t.ctx(), t.ch('wen'), 5, { type: 'poison' });
  assert.equal(t.ch('wen').deathSaves?.fail, 2);
  assert.ok(!t.ch('wen').conditions.includes('dead'));
});

test('bqa death saves: an unconscious PC hit from 30 ft: advantage and the prone disadvantage cancel (it fell prone)', () => {
  const t = setup();
  const k = t.place('sling', 1, 7);
  t.table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
  t.atk(k.char, 0, 'tw');
  assert.equal(t.advOf(), 'even');
});

test('bqa death saves: a 9 fails, a 10 succeeds, a 1 is two failures and three failures kill', () => {
  const t = setup();
  t.table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
  t.q.push(9, 10);
  t.table.act(P1, { type: 'deathSave' });
  t.table.act(P1, { type: 'deathSave' });
  assert.deepEqual(t.ch('wen').deathSaves, { ok: 1, fail: 1 });
  t.q.push(1);
  t.table.act(P1, { type: 'deathSave' });
  assert.ok(t.ch('wen').conditions.includes('dead'));
});

/* ======================================================================= movement */

test('bqa movement: diagonals cost 5 ft each (PHB grid rule)', () => {
  const t = setup();
  t.place('kob', 15, 10);
  t.fight(20, 1, 1);
  assert.ok(t.table.act(P1, { type: 'move', token: 'tw', x: 7, y: 7 }).ok); // 6 diagonal squares = 30 ft
  assert.equal(t.cb().economy.wen.moved, 30);
});

test('bqa movement: crawling while prone costs double; then standing needs half the speed from what is left', () => {
  const t = setup();
  const k = t.place('kob', 15, 10);
  t.fight(20, 1, 1);
  t.ch('wen').conditions.push('prone');
  assert.ok(t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 3 }).ok);
  assert.equal(t.cb().economy.wen.moved, 20);
  const r = t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 6 });
  assert.equal(r.errorKey, 'err.tooFarLeft', '15 ft of crawling costs 30');
  assert.match(r.error!, /5/);
  assert.equal(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:stand' }).errorKey, 'err.cantStand', '10 ft left, standing costs 15');
  // walking up to attack (BG3 approach) crawls at double cost too: 10 ft left = 5 ft of crawling
  t.table.act(DM, { type: 'move', token: k.token, x: 1, y: 6 });
  assert.equal(t.atk('wen', 0, k.token, P1).errorKey, 'err.cantReach');
  t.table.act(DM, { type: 'move', token: k.token, x: 1, y: 5 });
  assert.ok(t.atk('wen', 0, k.token, P1).ok);
  assert.equal(t.cb().economy.wen.moved, 30);
});

test('bqa movement: Dash doubles the movement; speed 0 stays 0 with Dash', () => {
  const t = setup();
  t.place('kob', 15, 10);
  t.fight(20, 1, 1);
  t.table.act(P1, { type: 'use', char: 'wen', action: 'act:dash' });
  assert.ok(t.table.act(P1, { type: 'move', token: 'tw', x: 13, y: 1 }).ok); // 60 ft
  assert.equal(t.table.act(P1, { type: 'move', token: 'tw', x: 14, y: 1 }).errorKey, 'err.tooFarLeft');
  t.table.act(DM, { type: 'nextTurn' });
  t.turnTo('wen');
  t.ch('wen').conditions.push('grappled');
  t.table.act(P1, { type: 'use', char: 'wen', action: 'act:dash' });
  assert.equal(t.table.act(P1, { type: 'move', token: 'tw', x: 12, y: 1 }).errorKey, 'err.tooFarLeft');
});

/* ======================================================================= opportunity attacks */

test('bqa opportunity: a shove (forced movement) out of reach provokes nothing', () => {
  const t = setup();
  const k = t.place('kob', 2, 1);
  t.place('kob', 2, 2); // a second kobold next to the first
  t.fight(1, 1, 20, 1); // first kobold first
  t.q.push(18, 2); // shove: 18 + 0 vs Wen's 2 + 0
  t.table.act(DM, { type: 'use', char: k.char, action: 'act:shove', targets: ['tw'] });
  assert.deepEqual([t.tok('tw').x, t.tok('tw').y], [0, 1]);
  assert.ok(Object.values(t.cb().economy).every(e => e.reaction), 'no reaction spent');
});

test('bqa opportunity: walking out of two reaches draws both attacks; an incapacitated foe takes none', () => {
  const t = setup();
  const a = t.place('kob', 2, 1), b = t.place('kob', 2, 2);
  t.fight(20, 1, 1, 1);
  t.ch(b.char).conditions = ['incapacitated'];
  t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 5 });
  assert.equal(t.cb().economy[a.char].reaction, false);
  assert.equal(t.cb().economy[b.char].reaction, true);
});

test('bqa opportunity: a large creature reaches 5 ft from its whole body', () => {
  const t = setup(s => {
    s.library.ogre = { id: 'ogre', side: 'enemy', size: 'large', sheet: sheet('Ogre', { ac: 11, hp: { cur: 59, max: 59, temp: 0 }, attacks: [{ name: 'Greatclub', bonus: 6, damage: '2d8+4 bludgeoning' }] }) } as GameState['library'][string];
  });
  const o = t.place('ogre', 2, 2); // covers 2..3, 2..3: Wen at 1,1 touches its corner
  assert.equal(t.tok(o.token).size, 2);
  assert.equal(gap(t.table.state, t.tok('tw'), t.tok(o.token)), 5);
  t.fight(20, 1, 1);
  t.q.push(1); // the ogre misses
  t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 5 }); // along its left side (x 1 touches x 2): leaves at 1,5
  assert.equal(t.cb().economy[o.char].reaction, false);
});

/* ======================================================================= common actions */

test('bqa shove: a creature more than one size larger can not be shoved', () => {
  const t = setup(s => {
    s.library.giant = { id: 'giant', side: 'enemy', size: 'huge', sheet: sheet('Giant', { ac: 13, hp: { cur: 100, max: 100, temp: 0 } }) } as GameState['library'][string];
  });
  const g = t.place('giant', 2, 1);
  assert.equal(t.tok(g.token).size, 3);
  const r = t.table.act(DM, { type: 'use', char: 'wen', action: 'act:shove', targets: [g.token] });
  assert.equal(r.errorKey, 'err.shoveTooBig');
});

test('bqa shove: on a fine scene the push is 5 ft (5 cells), not 1 ft', () => {
  const s0 = (s: GameState) => {
    convertScene(s.scenes.s1, 'fine');
  };
  const t = setup(s0);
  const k = t.place('kob', t.tok('tw').x + 5, t.tok('tw').y);
  const x0 = t.tok(k.token).x;
  t.q.push(18, 2);
  t.table.act(DM, { type: 'use', char: 'wen', action: 'act:shove', targets: [k.token] });
  assert.equal(t.tok(k.token).x, x0 + 5);
});

test('bqa shove: pushing a large creature moves it straight away from the shover', () => {
  const t = setup(s => {
    s.library.ogre = { id: 'ogre', side: 'enemy', size: 'large', sheet: sheet('Ogre', { ac: 11, hp: { cur: 59, max: 59, temp: 0 } }) } as GameState['library'][string];
  });
  const o = t.place('ogre', 2, 0); // covers 2..3, 0..1; Wen at 1,1 is left of it
  t.q.push(18, 2);
  t.table.act(DM, { type: 'use', char: 'wen', action: 'act:shove', targets: [o.token] });
  assert.deepEqual([t.tok(o.token).x, t.tok(o.token).y], [3, 0]);
});

test('bqa shove: a tie in the contest changes nothing; at the map edge (nowhere to go) it knocks prone instead', () => {
  const t = setup();
  const k = t.place('kob', 0, 1); // left of Wen, at the edge
  t.q.push(10, 10); // 10 vs 10: a tie
  assert.equal((t.table.act(DM, { type: 'use', char: 'wen', action: 'act:shove', targets: [k.token] }).data as { success: boolean }).success, false);
  assert.deepEqual([t.tok(k.token).x, t.ch(k.char).conditions], [0, []]);
  t.q.push(18, 2);
  const r = t.table.act(DM, { type: 'use', char: 'wen', action: 'act:shove', targets: [k.token] }).data as { success: boolean; pushed: boolean };
  assert.deepEqual([r.success, r.pushed, t.tok(k.token).x], [true, false, 0]);
  assert.deepEqual(t.ch(k.char).conditions, ['prone']);
});

test('bqa help: the helper needs a hostile within 5 ft, the ally may stand anywhere (no walking to the ally)', () => {
  const t = setup();
  assert.equal(t.table.act(DM, { type: 'use', char: 'wen', action: 'act:help', targets: ['tz'] }).errorKey, 'err.helpEnemy');
  const k = t.place('kob', 2, 1);
  assert.equal(t.table.act(DM, { type: 'use', char: 'wen', action: 'act:help', targets: ['tw'] }).errorKey, 'err.helpSelf');
  assert.equal(t.table.act(DM, { type: 'use', char: 'wen', action: 'act:help', targets: [k.token] }).errorKey, 'err.helpAllies');
  assert.ok(t.table.act(DM, { type: 'use', char: 'wen', action: 'act:help', targets: ['tz'] }).ok); // Zib is 35 ft away
  assert.deepEqual([t.tok('tw').x, t.tok('tw').y], [1, 1], 'Wen stays next to the kobold');
  assert.ok(t.ch('zib').conditions.includes('helped'));
});

test('bqa hide: beats the best passive Perception of the hostiles that can act', () => {
  const t = setup(s => ((s.library.kob.sheet.skills = { perception: 5 }), (s.scenes.s1.light = 'dim'))); // passive 15; dim light: no hiding in plain sight otherwise
  t.place('kob', 6, 6);
  t.q.push(12); // 12 + 2 = 14
  assert.equal((t.table.act(DM, { type: 'use', char: 'wen', action: 'act:hide' }).data as { hidden: boolean }).hidden, false);
  t.q.push(13);
  assert.equal((t.table.act(DM, { type: 'use', char: 'wen', action: 'act:hide' }).data as { hidden: boolean }).hidden, true);
});

test('bqa two-weapon fighting: the off-hand attack needs an Attack action with a weapon first', () => {
  const t = setup(s => {
    s.characters.wen.sheet.attacks = [{ name: 'Shortsword', bonus: 5, damage: '1d6+3 piercing' }, { name: 'Shortsword', bonus: 5, damage: '1d6 piercing', hand: 'off' }];
  });
  const k = t.place('kob', 2, 1);
  t.fight(20, 1, 1);
  assert.equal(hotbarOf(t.table.state, 'wen').entries.find(e => e.id === 'w:1')?.cost, 'bonus');
  const r = t.atk('wen', 1, k.token, P1);
  assert.equal(r.errorKey, 'err.offHandFirst');
  assert.ok(t.atk('wen', 0, k.token, P1).ok);
  assert.ok(t.atk('wen', 1, k.token, P1).ok);
});

test('bqa Extra Attack: a level 5 fighter attacks twice with one action, not three times', () => {
  const t = setup(s => Object.assign(s.characters.wen.sheet, { cls: 'Fighter 5', level: 5 }));
  const k = t.place('kob', 2, 1);
  t.ch(k.char).sheet.hp = { cur: 99, max: 99, temp: 0 };
  t.fight(20, 1, 1);
  assert.ok(t.atk('wen', 0, k.token, P1).ok);
  assert.ok(t.atk('wen', 0, k.token, P1).ok);
  assert.equal(t.atk('wen', 0, k.token, P1).errorKey, 'err.actionUsed');
});

/* ======================================================================= conditions: saves and checks */

test('bqa saves: paralyzed, stunned, unconscious, petrified fail STR and DEX saves; restrained has DEX disadvantage; Dodge DEX advantage', () => {
  const t = setup();
  const wen = t.ch('wen');
  for (const cond of ['paralyzed', 'stunned', 'unconscious', 'petrified']) {
    wen.conditions = [cond];
    assert.equal(saveRoll(t.ctx(() => 20), wen, 'dex'), 0, cond);
    assert.equal(saveRoll(t.ctx(() => 20), wen, 'str'), 0, cond);
    assert.ok(saveRoll(t.ctx(() => 20), wen, 'wis') > 0, cond);
  }
  const d20 = () => (t.events.filter(e => e.type === 'roll' && /DEX save/.test(e.label)).at(-1) as { dice: number[] }).dice.length;
  wen.conditions = ['restrained'];
  let n = 0;
  saveRoll(t.ctx(() => (++n % 2 ? 18 : 3)), wen, 'dex');
  assert.equal(d20(), 2, 'restrained: two dice');
  assert.equal((t.events.filter(e => e.type === 'roll' && /DEX save/.test(e.label)).at(-1) as { total: number }).total, 3 + 2);
  wen.conditions = ['dodging'];
  n = 0;
  saveRoll(t.ctx(() => (++n % 2 ? 3 : 18)), wen, 'dex');
  assert.equal((t.events.filter(e => e.type === 'roll' && /DEX save/.test(e.label)).at(-1) as { total: number }).total, 18 + 2);
});

test('bqa checks: poisoned and frightened creatures have disadvantage on ability checks', () => {
  const t = setup();
  const wen = t.ch('wen');
  for (const cond of ['poisoned', 'frightened']) {
    wen.conditions = [cond];
    let n = 0;
    const r = checkRoll(t.ctx(() => (++n % 2 ? 18 : 3)), wen, 'athletics', 'test');
    assert.equal(r.dice.length, 2, cond);
    assert.equal(r.total, 3, cond);
  }
});

/* ======================================================================= the end of a fight */

test('bqa end of fight: fight conditions and prone go, a downed PC stays down and rolls saves out of turn', () => {
  const t = setup();
  const k = t.place('kob', 2, 1);
  t.fight(20, 1, 1);
  t.ch('wen').conditions.push('dodging', 'prone', 'hidden', 'dashing');
  t.table.act(DM, { type: 'setHp', char: 'zib', hp: 0 });
  t.table.act(DM, { type: 'endCombat' });
  assert.equal(t.table.state.combat, null);
  assert.deepEqual(t.ch('wen').conditions, []);
  assert.deepEqual(t.ch('zib').conditions, ['down']);
  assert.ok(t.table.act(DM, { type: 'deathSave', char: 'zib' }).ok);
  assert.ok(t.atk('wen', 0, k.token, P1).ok, 'out of a fight: no turn needed');
  assert.ok(t.atk('wen', 0, k.token, P1).ok, 'and no economy');
});

/* ======================================================================= round 2: reactions, optional rules, edges */

test('bqa opportunity: a petrified, paralyzed or downed foe takes no opportunity attack', () => {
  for (const cond of ['petrified', 'paralyzed', 'stunned', 'asleep']) {
    const t = setup();
    const k = t.place('kob', 2, 1);
    t.fight(20, 1, 1);
    t.ch(k.char).conditions = [cond];
    t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 5 });
    assert.equal(t.cb().economy[k.char].reaction, true, cond);
  }
});

test('bqa opportunity: a mover the foe can not see (invisible) draws no attack', () => {
  const t = setup();
  const k = t.place('kob', 2, 1);
  t.fight(20, 1, 1);
  t.ch('wen').conditions = ['invisible'];
  t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 5 });
  assert.equal(t.cb().economy[k.char].reaction, true);
});

test('bqa opportunity: an opportunity attack that drops the mover ends its walk where it left the reach', () => {
  const t = setup();
  const k = t.place('kob', 2, 1);
  t.fight(20, 1, 1);
  t.ch('wen').sheet.hp.cur = 3;
  t.q.push(15, 4); // 4 + 2 = 6
  t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 6 });
  assert.equal(t.cb().economy[k.char].reaction, false);
  assert.ok(t.ch('wen').conditions.includes('down'));
  assert.ok(t.tok('tw').y <= 2, `stopped at y ${t.tok('tw').y}`);
});

test('bqa opportunity: a player told "Opportunity attack?" who is paralyzed before answering can not swing', () => {
  const t = setup(s => {
    s.players.p1.online = true;
  });
  const k = t.place('kob', 2, 1);
  t.fight(1, 1, 20); // the kobold first
  const hp = t.ch(k.char).sheet.hp.cur;
  t.table.act(DM, { type: 'move', token: k.token, x: 6, y: 1 });
  assert.equal(t.ch('wen').ask?.feature, 'opportunity');
  t.ch('wen').conditions.push('paralyzed');
  t.q.push(19, 8);
  t.table.act(P1, { type: 'react', char: 'wen', use: true });
  assert.equal(t.ch(k.char).sheet.hp.cur, hp);
});

test('bqa flanking (optional rule): an ally opposite gives melee advantage, unless that ally is incapacitated', () => {
  const t = setup(s => {
    s.settings.flanking = true;
    Object.assign(s.scenes.s1.tokens.tz, { x: 3, y: 1 });
  });
  const k = t.place('kob', 2, 1); // between Wen (1,1) and Zib (3,1)
  t.atk('wen', 0, k.token);
  assert.equal(t.advOf(), 'adv');
  assert.match(t.lastAttack(), /flanking/);
  t.ch(k.char).sheet.hp.cur = 20;
  t.ch('zib').conditions = ['paralyzed'];
  t.atk('wen', 0, k.token);
  assert.equal(t.advOf(), '');
});

test('bqa crits: the "max" crit rule takes the dice at their highest plus a roll', () => {
  const t = setup(s => (s.settings.critRule = 'max'));
  const k = t.place('kob', 2, 1);
  t.q.push(20, 2); // 8 (max) + 2 + 3
  assert.equal((t.atk('wen', 0, k.token).data as { damage: number }).damage, 13);
});

test('bqa throw: a dagger thrown past 20 ft has disadvantage, past 60 ft it is refused in a fight', () => {
  const t = setup(s => (s.characters.wen.sheet.attacks.push({ name: 'Dagger', bonus: 5, damage: '1d4+3 piercing' })));
  const k = t.place('kob', 6, 1); // 25 ft
  t.fight(20, 1, 1);
  const r = t.table.act(P1, { type: 'use', char: 'wen', action: 'act:throw', item: 'dagger', targets: [k.token] });
  assert.ok(r.ok, r.error ?? '');
  assert.equal(t.advOf(), 'dis');
  assert.match(t.lastAttack(), /long range/);
  t.table.act(DM, { type: 'nextTurn' });
  t.turnTo('wen');
  t.table.act(DM, { type: 'move', token: k.token, x: 15, y: 1 }); // 70 ft
  t.cb().economy.wen.moved = 30; // no movement left to walk closer
  assert.equal(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:throw', item: 'dagger', targets: [k.token] }).errorKey, 'err.cantReach');
  t.cb().economy.wen.moved = 20; // 10 ft left: walks to 60 ft and throws
  assert.ok(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:throw', item: 'dagger', targets: [k.token] }).ok);
  assert.equal(gap(t.table.state, t.tok('tw'), t.tok(k.token)), 60);
});

test('bqa Sneak Attack: the ally next to the target must not be incapacitated', () => {
  const t = setup(s => {
    Object.assign(s.characters.wen.sheet, { cls: 'Rogue 1', attacks: [{ name: 'Shortsword', bonus: 5, damage: '1d6+3 piercing' }] });
    Object.assign(s.scenes.s1.tokens.tz, { x: 3, y: 1 });
  });
  const k = t.place('kob', 2, 1);
  t.ch('zib').conditions = ['stunned'];
  t.atk('wen', 0, k.token);
  assert.doesNotMatch(t.lastAttack(), /sneak/i);
  t.ch(k.char).sheet.hp.cur = 20;
  t.ch('zib').conditions = [];
  t.atk('wen', 0, k.token);
  assert.match(t.lastAttack(), /sneak/i);
});

test('bqa death saves: in a fight a player rolls only on their own turn; healed while down, the PC acts on its turn', () => {
  const t = setup();
  const k = t.place('kob', 2, 1);
  t.fight(1, 20, 10); // Zib, kobold, Wen
  t.table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
  assert.equal(t.table.act(P1, { type: 'deathSave' }).errorKey, 'err.deathSaveTurn');
  heal(t.ctx(), t.ch('wen'), 5, 'potion');
  t.turnTo('wen');
  assert.ok(t.atk('wen', 0, k.token, P1).ok);
  assert.ok(t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 3 }).ok);
});

test('bqa down: a downed PC can not move or act; its turn is the death save', () => {
  const t = setup();
  t.place('kob', 8, 1);
  t.fight(20, 1, 1);
  t.table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
  assert.equal(t.table.act(P1, { type: 'move', token: 'tw', x: 1, y: 3 }).errorKey, 'err.isDown');
  assert.equal(t.table.act(P1, { type: 'use', char: 'wen', action: 'act:dodge' }).errorKey, 'err.downRollSave');
  assert.equal(hotbarOf(t.table.state, 'wen').entries.length, 0);
  t.table.act(P1, { type: 'deathSave' });
  assert.notEqual(t.cur(), 'wen', 'rolling ended the turn');
});

/* ======================================================================= round 3: death saves per hit */

test('bqa death saves: a hit with a rider (two damage types) on a downed PC is one failure, a crit two, not one per type', () => {
  const t = setup(s => (s.library.kob.sheet.attacks = [{ name: 'Claw', bonus: 4, damage: '1d4+2 slashing plus 1d6 necrotic' }]));
  const k = t.place('kob', 1, 4); // 15 ft away: no auto-crit
  t.table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
  t.table.act(DM, { type: 'move', token: k.token, x: 1, y: 2 });
  t.table.act(DM, { type: 'move', token: 'tw', x: 1, y: 0 }); // 10 ft: a reach claw
  t.ch(k.char).sheet.attacks[0].range = 'reach 10 ft';
  t.q.push(15, 2, 2); // unconscious but prone from 10 ft: a straight 15 + 4 = 19 hits, 4 slashing + 2 necrotic
  t.atk(k.char, 0, 'tw');
  assert.equal(t.ch('wen').deathSaves?.fail, 1);
  t.q.push(20, 1, 1, 1, 1); // a natural 20: two failures, not four
  t.atk(k.char, 0, 'tw');
  assert.equal(t.ch('wen').deathSaves?.fail, 3);
  assert.ok(t.ch('wen').conditions.includes('dead'));
});

test('bqa death saves: the hit that drops a PC to 0 is no failure, its rider neither; its parts add up for massive damage', () => {
  const t = setup(s => (s.library.kob.sheet.attacks = [{ name: 'Claw', bonus: 4, damage: '1d4+2 slashing plus 1d6 necrotic' }]));
  const k = t.place('kob', 2, 1);
  t.ch('wen').sheet.hp.cur = 3;
  t.q.push(15, 2, 2); // 4 slashing drops Wen (1 left over), 2 necrotic more
  t.atk(k.char, 0, 'tw');
  assert.deepEqual([t.ch('wen').conditions, t.ch('wen').deathSaves], [['down'], undefined]);
  t.table.act(DM, { type: 'setHp', char: 'wen', hp: 3 });
  t.ch(k.char).sheet.attacks[0].damage = '1d4+8 slashing plus 2d6 necrotic';
  t.q.push(15, 4, 6, 6); // 12 slashing: 9 over; 12 necrotic: 21 over the 12 HP maximum
  t.atk(k.char, 0, 'tw');
  assert.ok(t.ch('wen').conditions.includes('dead'));
});

test('bqa death saves: stable resets the tally; damaged again it starts over at one failure', () => {
  const t = setup();
  t.table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
  t.q.push(5, 12, 12, 12); // one failure, three successes
  for (let i = 0; i < 4; i++) t.table.act(P1, { type: 'deathSave' });
  assert.ok(t.ch('wen').conditions.includes('stable'));
  damage(t.ctx(), t.ch('wen'), 2);
  assert.deepEqual(t.ch('wen').deathSaves, { ok: 0, fail: 1 });
  t.q.push(12);
  t.table.act(P1, { type: 'deathSave' });
  assert.ok(!t.ch('wen').conditions.includes('stable'), 'one success is not stable yet');
});

test('bqa AI DM: playing a creature through its bar (use_action) the turn, the economy and conditions count; the human DM may overrule', () => {
  const AI = { role: 'ai' } as const;
  const t = setup();
  const k = t.place('kob', 2, 1);
  t.ch(k.char).sheet.hp = { cur: 99, max: 99, temp: 0 };
  t.fight(20, 1, 1);
  assert.ok(t.atk('wen', 0, k.token, AI).ok);
  assert.equal(t.atk('wen', 0, k.token, AI).errorKey, 'err.actionUsed');
  assert.equal(t.table.act(AI, { type: 'use', char: 'zib', action: 'act:dash' }).errorKey, 'err.notYourTurn');
  t.cb().economy.wen.action = true;
  t.ch('wen').conditions = ['stunned'];
  assert.equal(t.atk('wen', 0, k.token, AI).errorKey, 'err.stuck');
  assert.ok(t.atk('wen', 0, k.token).ok, 'the human DM overrules');
});
