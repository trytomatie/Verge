import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameEvent } from '../shared/protocol.ts';
import type { GameState } from '../shared/types.ts';
import { createTable, type Ctx } from '../server/table.ts';
import { fixedRng } from '../server/dice.ts';
import { hotbarOf } from '../shared/hotbar.ts';
import { segmentClear } from '../shared/collision.ts';
import { speedOf } from '../shared/spells.ts';
import { makeState, sheet } from './fixture.ts';
import { addCond, applyHit, heal } from '../server/rules/core.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;

/** Wen (rogue, played by p1) at 1,1 and Zib (wizard) at 2,1; tougher kobolds; a kobold slinger. Dice come
 *  from `q` in order (10 / the middle of the die when empty). */
function setup(mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.characters.wen.sheet, { cls: 'Rogue 1' });
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  Object.assign(s.characters.zib.sheet, { cls: 'Wizard 1', abilities: { ...s.characters.zib.sheet.abilities, int: 16 }, spells: ['Fire Bolt', 'Magic Missile', 'Burning Hands', 'Misty Step'] });
  s.library.kob.sheet.hp = { cur: 20, max: 20, temp: 0 };
  s.library.sling = { id: 'sling', side: 'enemy', sheet: sheet('Slinger', { ac: 12, hp: { cur: 20, max: 20, temp: 0 }, attacks: [{ name: 'Sling', bonus: 4, damage: '1d4+2 bludgeoning', range: '30/120 ft' }, { name: 'Dagger', bonus: 4, damage: '1d4+2 piercing' }] }), barks: { taunt: ['You die now!'] } };
  mut?.(s);
  const q: number[] = [];
  const events: GameEvent[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)), onEvent: e => events.push(e) });
  const place = (lib: string, x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: lib, x, y }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const fight = (...inits: number[]) => {
    q.push(...inits);
    return table.act(DM, { type: 'startCombat' });
  };
  return { table, q, events, place, ch, fight };
}

test('hotbar: weapons, spells with slots, common actions, features, turn and economy', () => {
  const { table, place, fight } = setup();
  place('kob', 5, 5);
  let hb = hotbarOf(table.state, 'wen');
  assert.deepEqual(hb.entries.filter(e => e.kind === 'weapon').map(e => [e.id, e.name, e.hit, e.damage]), [['w:0', 'Shortsword', 5, '1d6+3 piercing'], ['w:1', 'Unarmed strike', 2, '1 bludgeoning']]);
  assert.equal(hb.entries.find(e => e.id === 'feat:sneak-attack')?.disabled, 'Added by itself');
  assert.ok(hb.entries.some(e => e.id === 'act:dash') && hb.myTurn && !hb.economy);
  const zb = hotbarOf(table.state, 'zib');
  assert.deepEqual(zb.slots, [{ level: 1, max: 2, left: 2 }]);
  const fb = zb.entries.find(e => e.id === 'spell:fire bolt')!;
  assert.deepEqual([fb.hit, fb.damage, fb.rangeFt, fb.target], [5, '1d10 fire', 120, 'token']);
  const bh = zb.entries.find(e => e.id === 'spell:burning hands')!;
  assert.deepEqual([bh.area, bh.save, bh.target], [{ shape: 'cone', sizeFt: 15 }, { ability: 'dex', dc: 13 }, 'area']);
  assert.equal(zb.entries.find(e => e.id === 'spell:misty step')?.disabled, 'No spell slot left');
  assert.equal(zb.entries.find(e => e.id === 'spell:magic missile')?.count, 3);
  fight(5, 15, 1); // Zib first
  hb = hotbarOf(table.state, 'wen');
  assert.equal(hb.myTurn, false);
  assert.equal(hb.entries.find(e => e.id === 'w:0')?.disabled, 'Not your turn');
  assert.equal(hb.economy?.creative, 2);
});

test('weapon attacks: hit, economy refusal, DM override, miss, crit doubles dice, natural 1', () => {
  const { table, q, events, place, ch, fight } = setup();
  const k = place('kob', 0, 2); // next to Wen, no ally next to it: no Sneak Attack
  fight(15, 10, 5);
  q.push(10, 4); // 15 vs AC 12, 4+3
  const r = table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.deepEqual(r.data, { target: 'Kobold', hit: true, crit: false, damage: 7 });
  assert.equal(ch(k.char).sheet.hp.cur, 13);
  assert.deepEqual(events.filter(e => e.type === 'anim' || e.type === 'damage').map(e => e.type), ['anim', 'damage']);
  assert.match(table.state.log.at(-1)!.text, /^Kobold takes 7 piercing damage$/);
  assert.equal(table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).error, 'Action already used');
  q.push(2);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 13);
  assert.deepEqual(events.at(-1), { type: 'damage', token: k.token, amount: 0, miss: true });
  q.push(20, 3, 5); // crit: 2d6+3
  assert.equal((table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).data as { damage: number }).damage, 11);
  assert.equal(ch(k.char).sheet.hp.cur, 2);
  q.push(1);
  assert.equal((table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).data as { hit: boolean }).hit, false);
});

test('Throw: thrown weapons are melee on the bar; Throw lists weapon, inventory and nearby; long range; used up', () => {
  const { table, q, events, place, ch } = setup(s => {
    s.characters.wen.sheet.attacks.push({ name: 'Spear', bonus: 4, damage: '1d6+2 piercing' });
    s.characters.wen.sheet.inventory = ['Rope', 'Flask of oil (2)', 'Holy water'];
  });
  const hb = hotbarOf(table.state, 'wen');
  const spear = hb.entries.find(e => e.name === 'Spear')!;
  assert.deepEqual([spear.rangeFt, spear.text], [5, 'Melee, reach 5 ft']);
  const th = hb.entries.find(e => e.id === 'act:throw')!;
  assert.deepEqual(th.options!.map(o => [o.id, o.name, o.rangeFt, o.longFt, o.hit, o.dmg]), [
    ['w:1', 'Spear', 20, 60, 4, '1d6+2 piercing'], ['inv:1', 'Flask of oil (2)', 20, 60, 2, '1d4+2 bludgeoning'],
    ['inv:2', 'Holy water', 20, 60, 2, '2d6 radiant'], ['nearby', 'Something nearby', 20, 60, 2, '1d4+2 bludgeoning'],
  ]);
  const k = place('kob', 4, 1); // 15 ft
  q.push(10, 4); // 10+4 = 14 vs AC 12, 4+2
  assert.deepEqual(table.act(P1, { type: 'use', char: 'wen', action: 'act:throw', item: 'spear', targets: [k.token] }).data, { target: 'Kobold', item: 'Spear', hit: true, crit: false, damage: 6 });
  assert.ok(events.some(e => e.type === 'fx' && e.fx === 'spear'));
  assert.ok(!/disadvantage/.test(table.state.log.find(e => e.kind === 'roll' && /Spear/.test(e.text))!.text));
  const far = place('kob', 9, 1); // 40 ft: long range
  q.push(15, 3); // disadvantage keeps the 3: 7 misses
  assert.equal((table.act(P1, { type: 'use', char: 'wen', action: 'act:throw', item: 'w:1', targets: [far.token] }).data as { hit: boolean }).hit, false);
  assert.match(table.state.log.filter(e => e.kind === 'roll').at(-1)!.text, /disadvantage: long range/);
  assert.equal(ch('wen').sheet.attacks.length, 2); // the spear isn't tracked as gone
  table.act(P1, { type: 'use', char: 'wen', action: 'act:throw', item: 'oil', targets: [k.token] });
  assert.deepEqual(ch('wen').sheet.inventory, ['Rope', 'Flask of oil (1)', 'Holy water']);
  table.act(P1, { type: 'use', char: 'wen', action: 'act:throw', item: 'inv:1', targets: [k.token] });
  assert.deepEqual(ch('wen').sheet.inventory, ['Rope', 'Holy water']);
  const hp = ch(k.char).sheet.hp.cur;
  q.push(19); // holy water hits a kobold but only burns fiends and undead
  assert.equal((table.act(P1, { type: 'use', char: 'wen', action: 'act:throw', item: 'holy', targets: [k.token] }).data as { damage: number }).damage, 0);
  assert.equal(ch(k.char).sheet.hp.cur, hp);
  assert.equal(table.act(P1, { type: 'use', char: 'wen', action: 'act:throw', item: 'anvil', targets: [k.token] }).error, 'Nothing to throw called "anvil"');
});

test('refused actions: out of reach, not your turn, nothing emitted or changed', () => {
  const { table, events, place, fight } = setup();
  const k = place('kob', 9, 7); // 40 ft: too far even after walking Wen's 25 ft
  fight(5, 15, 1);
  const before = JSON.stringify(table.state), n = events.length;
  assert.equal(table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).error, 'Not your turn');
  assert.equal(table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).error, "Can't get in range of Kobold (25 ft of movement left)");
  assert.equal(table.act(P1, { type: 'use', char: 'zib', action: 'spell:fire bolt', targets: [k.token] }).error, 'Not your character');
  assert.equal(JSON.stringify(table.state), before);
  assert.equal(events.length, n);
});

test('the DM acts for any character from its bar (PCs, NPC copies); players only for their own', () => {
  const { table, q, place, ch, fight } = setup();
  const k = place('kob', 0, 2); // next to Wen
  fight(5, 15, 10); // Wen 5, Zib 15, kobold 10: Zib's turn (unclaimed PC)
  assert.equal(table.act(P1, { type: 'creative', char: 'zib', text: 'Trip it' }).error, 'Not your character');
  assert.equal(table.act(P1, { type: 'nextTurn' }).error, 'Not your turn');
  assert.ok(table.act(DM, { type: 'creative', char: 'zib', text: 'Trip it' }).ok);
  assert.ok(table.act(DM, { type: 'nextTurn' }).ok); // the kobold's turn: the DM plays it from its bar too
  assert.ok(hotbarOf(table.state, k.char).entries.some(e => e.id === 'w:0' && !e.disabled));
  q.push(15, 3); // 19 vs AC 13, 3+2
  assert.equal((table.act(DM, { type: 'use', char: k.char, action: 'w:0', targets: ['tw'] }).data as { damage: number }).damage, 5);
  assert.equal(ch('wen').sheet.hp.cur, 5);
  assert.equal(table.act(P1, { type: 'use', char: k.char, action: 'w:0', targets: ['tw'] }).error, 'Not your character');
});

test('out of range: you walk into range first (BG3), using your movement', () => {
  const { table, q, place, fight, events } = setup();
  const k = place('kob', 5, 1); // 15 ft away from Wen at (1,1)
  fight(15, 10, 5);
  q.push(15, 4);
  const r = table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.equal(r.ok, true, r.error ?? '');
  const wen = table.state.scenes[table.state.activeScene].tokens.tw;
  assert.deepEqual([wen.x, wen.y], [4, 1]); // next to the kobold
  assert.equal(table.state.combat!.economy.wen.moved, 15);
  assert.ok(events.some(e => e.type === 'walk' && e.token === 'tw'));
});

test('out of range at an odd angle: the walk into range ends on a whole square (playtest: 8.04, 8.68)', () => {
  const { table, q, place, fight } = setup();
  const k = place('kob', 4, 3); // 3 right, 2 down: a straight slide used to stop between squares
  fight(15, 10, 5);
  q.push(15, 4);
  const r = table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.equal(r.ok, true, r.error ?? '');
  const wen = table.state.scenes.s1.tokens.tw;
  assert.ok(Number.isInteger(wen.x) && Number.isInteger(wen.y), `${wen.x},${wen.y}`);
  assert.deepEqual([wen.x, wen.y], [3, 2]); // two diagonal steps: next to the kobold
  assert.equal(table.state.combat!.economy.wen.moved, 10);
});

test('out of range from between squares (an old save, WASD): the walk still ends on a square', () => {
  const { table, q, place, fight } = setup(s => Object.assign(s.scenes.s1.tokens.tw, { x: 1.04, y: 1.68 }));
  const k = place('kob', 6, 1);
  fight(15, 10, 5);
  q.push(15, 4);
  assert.equal(table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).ok, true);
  const wen = table.state.scenes.s1.tokens.tw;
  assert.ok(Number.isInteger(wen.x) && Number.isInteger(wen.y), `${wen.x},${wen.y}`);
});

test('out of range behind a wall: you walk around it into range, not through it', () => {
  const { table, q, place, fight, events } = setup(s => (s.scenes.s1.walls = ['3,0', '3,1']));
  const k = place('kob', 4, 1);
  fight(15, 10, 5);
  q.push(15, 4);
  const r = table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.equal(r.ok, true, r.error ?? '');
  const wen = table.state.scenes.s1.tokens.tw;
  assert.deepEqual([wen.x, wen.y], [3, 2]); // round the end of the wall, diagonal to the kobold
  assert.equal(table.state.combat!.economy.wen.moved, 10);
  const walk = events.find(e => e.type === 'walk' && e.token === 'tw') as { path: [number, number][] };
  assert.deepEqual(walk.path, [[1, 1], [2, 2], [3, 2]]);
});

test('monster turn: walks around walls, never through them', () => {
  const walls = [0, 1, 2, 3, 4, 5, 6].map(y => `5,${y}`); // the way round is y=7
  const { table, place, fight, events } = setup(s => {
    s.scenes.s1.walls = walls;
    s.library.kob.sheet.attacks = [{ name: 'Claw', bonus: 4, damage: '1d4+2 slashing' }]; // no throwing over the wall
  });
  const k = place('kob', 8, 1);
  fight(1, 1, 20);
  const r = table.act(DM, { type: 'monsterTurn' }).data as { attack?: unknown; dashed?: boolean };
  assert.equal(r.attack, undefined); // too far round the wall to attack this turn
  const walk = events.find(e => e.type === 'walk' && e.token === k.token) as { path: [number, number][] };
  const sc = table.state.scenes.s1;
  for (let i = 1; i < walk.path.length; i++) {
    const [a, b] = [walk.path[i - 1], walk.path[i]];
    assert.ok(segmentClear(sc, { x: a[0], y: a[1] }, { x: b[0], y: b[1] }), `${a} -> ${b}`);
  }
  assert.equal(r.dashed, true);
  assert.ok(walk.path.some(([x, y]) => x === 5 && y === 7)); // through the gap
  assert.equal(walk.path.length - 1, 12); // a 12-square Dash
  assert.equal(table.state.combat!.economy[k.char].moved, 60);
});

test('Sneak Attack: an ally next to the target, once a turn', () => {
  const { table, q, place, ch, fight } = setup();
  const k = place('kob', 2, 2); // next to Wen and Zib
  fight(15, 10, 5);
  q.push(10, 4, 6);
  assert.equal((table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] }).data as { damage: number }).damage, 13);
  assert.match(table.state.log.find(e => e.kind === 'roll')!.text, /Sneak Attack/);
  q.push(10, 4);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 0);
  assert.ok(ch(k.char).conditions.includes('dead'));
});

test('spells: attack spell, magic missile spends a slot, refusals refund it, no slot left', () => {
  const { table, q, events, place, ch, fight } = setup();
  const k = place('kob', 6, 1);
  const k2 = place('kob', 7, 1);
  fight(5, 15, 1, 1);
  q.push(12, 7);
  table.act(DM, { type: 'use', char: 'zib', action: 'spell:fire bolt', targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 13);
  assert.ok(events.some(e => e.type === 'fx' && e.fx === 'fire bolt'));
  assert.equal(ch('zib').resources?.slot1, undefined); // cantrip
  q.push(3); // each dart 1d4+1 = 4
  table.act(DM, { type: 'use', char: 'zib', action: 'spell:magic missile', targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 1);
  assert.equal(ch('zib').resources?.slot1, 1);
  table.act(DM, { type: 'setHp', char: k2.char, hp: 0 });
  assert.equal(table.act(DM, { type: 'use', char: 'zib', action: 'spell:magic missile', targets: [k2.token] }).error, 'Pick living creatures');
  assert.equal(ch('zib').resources?.slot1, 1);
  table.act(DM, { type: 'use', char: 'zib', action: 'spell:magic missile', targets: [k.token] });
  assert.equal(ch('zib').resources?.slot1, 2);
  assert.equal(table.act(DM, { type: 'use', char: 'zib', action: 'spell:magic missile', targets: [k.token] }).error, 'No spell slot left');
  assert.deepEqual(hotbarOf(table.state, 'zib').slots, [{ level: 1, max: 2, left: 0 }]);
});

test('area spells: everyone inside the cone saves, half on a save, nobody outside is touched', () => {
  const { table, q, place, ch, events } = setup();
  const a = place('kob', 3, 1), b = place('kob', 4, 2), c = place('kob', 2, 4);
  q.push(3, 3, 3, 5, 15); // 9 fire; A saves 7 (fails), B 17 (saves) vs DC 13
  const r = table.act(DM, { type: 'use', char: 'zib', action: 'spell:burning hands', at: [5, 1] });
  assert.deepEqual(r.data, { saves: { Kobold: 'failed', 'Kobold 2': 'saved' }, damage: 9 });
  // the map tags each save (Saved / Failed) on the token that rolled it
  assert.deepEqual(events.filter(e => e.type === 'save'), [{ type: 'save', token: a.token, ok: false }, { type: 'save', token: b.token, ok: true }]);
  assert.deepEqual([a, b, c].map(x => ch(x.char).sheet.hp.cur), [11, 16, 20]);
  assert.equal(ch('wen').sheet.hp.cur, 10); // behind Zib
  assert.equal(ch('zib').resources?.slot1, 1);
  assert.equal(table.act(DM, { type: 'use', char: 'zib', action: 'spell:burning hands' }).error, 'Aim the spell (at a square)');
  assert.equal(ch('zib').resources?.slot1, 1);
});

test('DM-based calcs: the roll becomes a ruling, applied only when the DM allows it', () => {
  const { table, q, place, ch } = setup(s => (s.settings.dmCalcs = true));
  const k = place('kob', 0, 2);
  q.push(15, 4);
  table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 20);
  const item = table.state.queue.at(-1)!;
  assert.equal(item.kind, 'ruling');
  assert.match(item.text, /Kobold: 7 piercing/);
  table.act(DM, { type: 'rule', queue: item.id, allow: true });
  assert.equal(ch(k.char).sheet.hp.cur, 13);
  assert.equal(table.state.queue.length, 0);
  q.push(15, 4);
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  table.act(DM, { type: 'rule', queue: table.state.queue[0].id, allow: false });
  assert.equal(ch(k.char).sheet.hp.cur, 13);
});

test('initiative: order with DEX ties, skipping the dead, rounds, economy and Dash/Dodge timing', () => {
  const { table, events, place, ch, fight } = setup(s => (s.characters.zib.sheet.abilities.dex = 16));
  const k1 = place('kob', 6, 6), k2 = place('kob', 7, 6);
  const r = fight(10, 10, 18, 3);
  assert.deepEqual((r.data as { order: { name: string }[] }).order.map(o => o.name), ['Kobold', 'Zib', 'Wen', 'Kobold 2']);
  assert.deepEqual(events.at(-1), { type: 'turn', token: k1.token, name: 'Kobold' });
  assert.equal(table.act(P1, { type: 'nextTurn' }).error, 'Not your turn');
  table.act(DM, { type: 'setHp', char: k2.char, hp: 0 });
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' }); // Wen
  table.act(P1, { type: 'use', char: 'wen', action: 'act:dash' });
  assert.ok(ch('wen').conditions.includes('dashing'));
  assert.equal(table.act(P1, { type: 'move', token: 'tw', x: 9, y: 1 }).ok, true); // 40 ft: only with Dash (speed 25)
  assert.equal(hotbarOf(table.state, 'wen').entries.find(e => e.id === 'act:dodge')?.disabled, 'Action already used');
  const n = table.act(P1, { type: 'nextTurn' }).data as { name: string; round: number };
  assert.deepEqual([n.name, n.round], ['Kobold', 2]); // Kobold 2 is dead: skipped
  assert.ok(!ch('wen').conditions.includes('dashing'));
  assert.ok(table.state.log.some(e => e.text === 'Round 2'));
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' }); // Wen again: fresh economy
  assert.deepEqual(table.state.combat!.economy.wen, { action: true, bonus: true, reaction: true, moved: 0, creative: 2 });
  table.act(P1, { type: 'use', char: 'wen', action: 'act:dodge' });
  table.act(DM, { type: 'nextTurn' });
  assert.ok(ch('wen').conditions.includes('dodging')); // lasts through the others' turns
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' });
  assert.ok(!ch('wen').conditions.includes('dodging')); // ends when Wen's turn starts
  table.act(DM, { type: 'endCombat' });
  assert.equal(table.state.combat, null);
});

test('death saves: down at 0 HP, success/failure, natural 1 and 20, once a turn, hits while down', () => {
  const { table, q, ch, fight, place } = setup();
  table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
  assert.ok(ch('wen').conditions.includes('down'));
  assert.deepEqual(hotbarOf(table.state, 'wen').down, { ok: 0, fail: 0 });
  assert.equal(table.act(P1, { type: 'use', char: 'wen', action: 'act:dash' }).error, 'Wen is down: roll a death save');
  q.push(12, 5);
  table.act(P1, { type: 'deathSave' });
  table.act(P1, { type: 'deathSave' });
  assert.deepEqual(ch('wen').deathSaves, { ok: 1, fail: 1 });
  q.push(1);
  table.act(P1, { type: 'deathSave' });
  assert.ok(ch('wen').conditions.includes('dead') && !ch('wen').conditions.includes('down'));
  assert.equal(table.act(P1, { type: 'deathSave' }).error, 'Wen is dead');
  // Zib: a natural 20 gets back up
  table.act(DM, { type: 'setHp', char: 'zib', hp: 0 });
  q.push(20);
  table.act(DM, { type: 'deathSave', char: 'zib' });
  assert.deepEqual([ch('zib').sheet.hp.cur, ch('zib').conditions], [1, []]);
  // in a fight: once a turn; a monster's hit from 5 ft on a downed PC is a crit (two failures)
  const k = place('kob', 3, 1);
  fight(15, 1); // Wen is dead: Zib and the kobold
  table.act(DM, { type: 'setHp', char: 'zib', hp: 0 });
  q.push(15);
  table.act(DM, { type: 'deathSave', char: 'zib' });
  const turnOf = () => table.state.combat!.order[table.state.combat!.turn].tokenId;
  const zibTok = Object.values(table.state.scenes.s1.tokens).find(t => t.charId === 'zib')!.id;
  if (turnOf() === zibTok) assert.equal(table.act(DM, { type: 'deathSave', char: 'zib' }).error, 'Already rolled this turn'); // rolled off-turn by the DM: once a turn still holds
  else assert.notEqual(turnOf(), zibTok);
  table.act(DM, { type: 'tactics', text: 'finish the downed' });
  if (table.state.combat!.order[table.state.combat!.turn].tokenId !== k.token) table.act(DM, { type: 'nextTurn' }); // the kobold's turn
  q.push(10, 10, 2, 2); // advantage (two d20s), 14 vs AC 13, crit 2d4+2
  const r = table.act(DM, { type: 'monsterTurn', token: k.token }).data as { attack: { crit: boolean } };
  assert.equal(r.attack.crit, true);
  assert.deepEqual(ch('zib').deathSaves, { ok: 1, fail: 2 });
});

test('the dead stay dead when healed (only the DM setting HP revives); stable goes when HP comes back', () => {
  const { table, q, ch } = setup();
  table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
  q.push(1, 1); // two natural 1s: four failures, dead
  table.act(P1, { type: 'deathSave' });
  table.act(P1, { type: 'deathSave' });
  assert.ok(ch('wen').conditions.includes('dead'));
  const ctx = { state: table.state, emit() {}, log() {} } as unknown as Parameters<typeof heal>[0];
  heal(ctx, ch('wen'), 5, 'test');
  assert.deepEqual([ch('wen').sheet.hp.cur, ch('wen').conditions.includes('dead')], [0, true]);
  table.act(DM, { type: 'setHp', char: 'wen', hp: 1 }); // the DM's fiat
  assert.deepEqual(ch('wen').conditions, []);
  // stable at 0 HP, then healed: no longer "stable"
  table.act(DM, { type: 'setHp', char: 'zib', hp: 0 });
  ch('zib').conditions.push('stable');
  table.act(DM, { type: 'setHp', char: 'zib', hp: 3 });
  assert.deepEqual(ch('zib').conditions, []);
});

test('monster turn: approaches the nearest enemy within speed and attacks; events for the client', () => {
  const { table, q, events, place, ch, fight } = setup();
  const k = place('kob', 8, 1);
  fight(1, 1, 20);
  q.push(10, 3); // 14 vs Zib's AC 13, 1d4+2 = 5
  const r = table.act(DM, { type: 'monsterTurn' }).data as { at: number[]; attack: { target: string; damage: number } };
  assert.deepEqual(r.at, [3, 1]);
  assert.deepEqual([r.attack.target, r.attack.damage], ['Zib', 5]);
  assert.equal(ch('zib').sheet.hp.cur, 2);
  assert.deepEqual(events.slice(-5).map(e => e.type), ['walk', 'anim', 'roll', 'roll', 'damage']);
  assert.equal(table.state.combat!.economy[k.char].moved, 25);
  assert.equal(table.act(P1, { type: 'monsterTurn' }).error, 'Only the DM runs monster turns');
  table.state.players.p1.online = true; // an online player's PC (offline, the engine may play it)
  assert.equal(table.act(DM, { type: 'monsterTurn', token: 'tw' }).error, 'Wen is played by a player');
});

test('monster turn: ranged monsters keep distance and shoot; taunt bark; next turn', () => {
  const { table, q, events, place, fight } = setup();
  const sl = place('sling', 7, 1);
  fight(1, 1, 20);
  q.push(10, 3);
  const r = table.act(DM, { type: 'monsterTurn', next: true }).data as { at?: number[]; attack: { name: string; target: string }; next: { name: string } };
  assert.equal(r.at, undefined);
  assert.deepEqual([r.attack.name, r.attack.target, r.next.name], ['Sling', 'Zib', 'Wen']);
  assert.ok(events.some(e => e.type === 'say' && e.text === 'You die now!'));
  // the sling shot sends its projectile once (fx 'shot:sling'), from the slinger to its target
  const shots = events.filter(e => e.type === 'fx' && (e as { fx: string }).fx.startsWith('shot:'));
  assert.deepEqual(shots.map(e => (e as { fx: string; from?: string }).fx), ['shot:sling']);
  // next to an enemy: steps away first
  table.act(DM, { type: 'move', token: sl.token, x: 3, y: 1 });
  table.act(DM, { type: 'nextTurn' }); // Zib
  table.act(DM, { type: 'nextTurn' }); // the slinger again (round 2)
  const r2 = table.act(DM, { type: 'monsterTurn', token: sl.token }).data as { at: number[]; attack: { name: string } };
  assert.ok(r2.at && r2.at[0] >= 4);
  assert.equal(r2.attack.name, 'Sling');
});

test('monster turn tactics: weakest first, flee at half', () => {
  const { table, place, fight } = setup(s => (s.characters.wen.sheet.hp.cur = 3));
  const k = place('kob', 4, 1);
  fight(1, 1, 20);
  table.act(DM, { type: 'tactics', text: 'Go for the weakest, flee at half HP' });
  const r = table.act(DM, { type: 'monsterTurn' }).data as { attack: { target: string } };
  assert.equal(r.attack.target, 'Wen');
  table.act(DM, { type: 'setHp', char: k.char, hp: 8 });
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' });
  table.act(DM, { type: 'nextTurn' });
  const before = { ...table.state.scenes.s1.tokens[k.token] };
  const f = table.act(DM, { type: 'monsterTurn' }).data as { fled: boolean };
  assert.equal(f.fled, true);
  assert.ok(table.state.scenes.s1.tokens[k.token].x > before.x);
});

test('creative actions: charges per fight, the DM allows with a check and damage or refuses (refund)', () => {
  const { table, q, place, ch, fight } = setup();
  const k = place('kob', 5, 5);
  fight(15, 10, 5);
  const c1 = table.act(P1, { type: 'creative', text: 'Swing on the chandelier into the kobold' }).data as { queue: string; left: number };
  assert.equal(c1.left, 1);
  const item = table.state.queue.find(x => x.id === c1.queue)!;
  assert.deepEqual([item.kind, item.from], ['creative', 'p1']);
  q.push(14, 4, 4); // Acrobatics 14+2 = 16 vs DC 12; 2d6 = 8
  const r = table.act(DM, { type: 'rule', queue: c1.queue, allow: true, check: { skill: 'Acrobatics', dc: 12 }, damage: '2d6 bludgeoning', targets: [k.token], text: 'Wen crashes into the kobold!' });
  assert.deepEqual(r.data, { allowed: true, success: true, total: 16, damage: { Kobold: 8 }, cost: 'action', conditions: {} });
  assert.equal(table.state.combat!.economy.wen.action, false, 'the attempt used the action');
  assert.equal(ch(k.char).sheet.hp.cur, 12);
  const c2 = table.act(P1, { type: 'creative', text: 'Throw flour in its eyes' }).data as { queue: string };
  assert.equal(table.act(P1, { type: 'creative', text: 'One more' }).error, 'No gambits left this fight');
  table.act(DM, { type: 'rule', queue: c2.queue, allow: false });
  assert.equal(table.state.combat!.economy.wen.creative, 1);
  assert.equal(table.act(P1, { type: 'rule', queue: 'x', allow: true }).error, 'Only the DM rules');
});

test('a gambit ruling: a success puts conditions on the targets and on the one who tried; the cost is the action unless the DM says otherwise', () => {
  const { table, q, place, ch, fight } = setup();
  const k = place('kob', 2, 1);
  fight(15, 10, 5);
  const tackle = (table.act(P1, { type: 'creative', text: 'Tackle the kobold' }).data as { queue: string }).queue;
  assert.match(table.act(DM, { type: 'rule', queue: tackle, allow: true, conds: ['proned'], targets: [k.token] }).error!, /Unknown condition/);
  q.push(15); // Athletics 15 + 0 vs DC 15: success
  const r = table.act(DM, { type: 'rule', queue: tackle, allow: true, check: { skill: 'Athletics', dc: 15 }, conds: ['prone', 'grappled'], selfConds: ['prone'], targets: [k.token], text: 'You both go down.' });
  assert.deepEqual((r.data as { conditions: object }).conditions, { Kobold: ['prone', 'grappled'], Wen: ['prone'] });
  assert.ok(ch(k.char).conditions.includes('prone') && ch(k.char).conditions.includes('grappled'));
  assert.ok(ch('wen').conditions.includes('prone'));
  const eco = table.state.combat!.economy.wen;
  assert.deepEqual([eco.action, eco.bonus], [false, true]);
  // a second one costs the bonus action as ruled; a failed check still pays, but puts nothing on anyone
  const trip = (table.act(P1, { type: 'creative', text: 'Hook its ankle' }).data as { queue: string }).queue;
  q.push(1);
  const r2 = table.act(DM, { type: 'rule', queue: trip, allow: true, check: { skill: 'Athletics', dc: 15 }, conds: ['restrained'], targets: [k.token], cost: 'bonus' });
  assert.equal((r2.data as { success: boolean }).success, false);
  assert.equal(eco.bonus, false);
  assert.ok(!ch(k.char).conditions.includes('restrained'));
});

test('the lines of a gambit ruling are marked for the player screen: refused, allowed bare, allowed with a check', () => {
  const { table, q } = setup();
  const send = () => (table.act(P1, { type: 'creative', text: 'Pick the lock' }).data as { queue: string }).queue;
  const lines = (id: string) => table.state.log.filter(e => e.ruling?.queue === id);
  const no = send();
  table.act(DM, { type: 'rule', queue: no, allow: false, text: 'The lock is magical' });
  assert.deepEqual(lines(no).map(e => [e.text, e.ruling]), [['The lock is magical', { queue: no, char: 'wen', allowed: false }]]);
  const bare = send();
  table.act(DM, { type: 'rule', queue: bare, allow: true });
  assert.deepEqual(lines(bare).map(e => [e.key, e.ruling!.allowed]), [['log.ideaWorks', true]]);
  const checked = send();
  q.push(14);
  table.act(DM, { type: 'rule', queue: checked, allow: true, check: { skill: 'Sleight of Hand', dc: 12 }, text: 'Click.' });
  assert.deepEqual(lines(checked).map(e => e.key || e.text), ['log.checkDc', 'Click.']);
  assert.equal(table.state.queue.length, 0);
});

test('creative actions out of a fight, or by a PC not in the running one, are free and need no turn', () => {
  const { table, place, fight } = setup();
  const free = () => table.act(P1, { type: 'creative', text: 'Pick the lock' }).data as { queue: string; left?: number };
  for (let i = 0; i < 3; i++) assert.equal(free().left, undefined); // more than the 2 per fight
  const k = place('kob', 5, 5);
  fight(15, 10, 5);
  table.act(DM, { type: 'setInitiative', order: [{ token: 'tz', init: 10 }, { token: k.token, init: 5 }] }); // Wen sits it out
  const r = free();
  assert.ok(r.queue);
  assert.equal(r.left, undefined);
  assert.deepEqual(table.state.queue.find(x => x.id === r.queue)!.data, { char: 'wen', spent: false });
});

test('features and rests: Second Wind, Rage halves weapon damage, short and long rests restore', () => {
  const { table, q, place, ch } = setup(s => {
    Object.assign(s.characters.zib.sheet, { cls: 'Fighter 1', features: [] });
    s.characters.wen.sheet.features = ['Rage'];
  });
  table.act(DM, { type: 'setHp', char: 'zib', hp: 2 });
  q.push(6);
  table.act(DM, { type: 'use', char: 'zib', action: 'feat:second-wind' });
  assert.equal(ch('zib').sheet.hp.cur, 7);
  assert.equal(table.act(DM, { type: 'use', char: 'zib', action: 'feat:second-wind' }).error, 'None left (rest to get it back)');
  table.act(DM, { type: 'use', char: 'wen', action: 'feat:rage' });
  const k = place('kob', 0, 2);
  q.push(15, 4); // 6 piercing -> 3
  table.act(DM, { type: 'monsterTurn', token: k.token });
  assert.equal(ch('wen').sheet.hp.cur, 7);
  table.act(DM, { type: 'use', char: 'wen', action: 'act:dodge' });
  table.act(DM, { type: 'rest', kind: 'short' });
  assert.equal(ch('zib').resources?.['second-wind'], undefined);
  assert.equal(ch('wen').resources?.rage, 1); // Rage comes back on a long rest
  assert.deepEqual(ch('wen').conditions, []);
  table.act(DM, { type: 'rest', kind: 'long' });
  assert.deepEqual([ch('wen').sheet.hp.cur, ch('wen').resources], [10, {}]);
  assert.equal(table.act(P1, { type: 'rest', kind: 'long' }).error, 'Only the DM calls a rest');
});

test('shove is a bonus action (house rule, BG3 style): the action stays for an attack', () => {
  const { table, place, fight } = setup();
  const k = place('kob', 2, 2); // next to Wen
  fight();
  for (let i = 0; i < 5 && table.state.combat!.order[table.state.combat!.turn]?.tokenId !== 'tw'; i++) table.act(DM, { type: 'nextTurn' });
  const eco = () => table.state.combat!.economy.wen;
  assert.equal(hotbarOf(table.state, 'wen').entries.find(e => e.id === 'act:shove')?.cost, 'bonus');
  const r = table.act(P1, { type: 'use', char: 'wen', action: 'act:shove', targets: [k.token] });
  assert.equal(r.error, undefined);
  assert.deepEqual([eco().action, eco().bonus], [true, false]);
  assert.ok(table.act(P1, { type: 'use', char: 'wen', action: 'act:shove', targets: [k.token] }).error);
});

test('common actions: Help gives advantage, Dodge gives disadvantage, Shove pushes', () => {
  const { table, q, events, place, ch } = setup();
  const k = place('kob', 2, 2); // next to both
  table.act(DM, { type: 'use', char: 'zib', action: 'act:help', targets: ['tw'] });
  assert.ok(ch('wen').conditions.includes('helped'));
  q.push(3, 15, 4, 4); // advantage: 3 and 15, keeps 15
  table.act(P1, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.ok(!ch('wen').conditions.includes('helped'));
  assert.match(table.state.log.find(e => e.kind === 'roll')!.text, /advantage: helped/);
  table.act(DM, { type: 'use', char: 'wen', action: 'act:dodge' }); // the DM may override the spent action
  q.push(18, 5); // disadvantage: 5 + 4 = 9 misses
  const r = table.act(DM, { type: 'monsterTurn', token: k.token }).data as { attack: { target: string; hit: boolean } };
  assert.deepEqual(r.attack, { name: 'Dagger', target: 'Wen', hit: false, crit: false, damage: 0 });
  q.push(15, 2);
  table.act(DM, { type: 'use', char: 'zib', action: 'act:shove', targets: [k.token] });
  assert.deepEqual([table.state.scenes.s1.tokens[k.token].x, table.state.scenes.s1.tokens[k.token].y], [2, 3]);
  assert.ok(events.some(e => e.type === 'walk' && e.token === k.token));
});

test('dialogue: options with a locked DC, only the one asked picks, own words from anyone', () => {
  const { table, q, events, place } = setup(s => (s.characters.wen.sheet.skills = { persuasion: 4 }));
  const b = place('kob', 4, 1);
  const r = table.act(DM, { type: 'talk', npc: 'Grik', token: b.token, line: 'Who goes there?', options: [{ text: 'A friend.', skill: 'Persuasion', dc: 12 }, { text: 'Leave.' }] });
  assert.equal((r.data as { answers: string }).answers, 'Wen'); // the player-run PC
  assert.deepEqual(table.state.talk?.options[0], { text: 'A friend.', skill: 'persuasion', dc: 12 });
  assert.ok(events.some(e => e.type === 'say' && e.who === 'Grik'));
  assert.match(table.act(DM, { type: 'talk', npc: 'Grik', line: 'Hm', options: [{ text: 'x', skill: 'Juggling' }] }).error!, /unknown skill/);
  assert.equal(table.act(DM, { type: 'talkReply', char: 'zib', choice: 0 }).error, 'It is Wen\'s turn to answer');
  assert.equal((table.act(DM, { type: 'talkReply', char: 'zib', text: 'Just travellers!' }).data as { own: boolean }).own, true);
  assert.equal(table.state.talk?.options.length, 2);
  q.push(9); // 9 + 4 = 13 vs DC 12
  const a = table.act(P1, { type: 'talkReply', choice: 0 }).data;
  assert.deepEqual(a, { npc: 'Grik', who: 'Wen', text: 'A friend.', choice: 0, skill: 'Persuasion', total: 13, success: true });
  assert.equal(table.state.talk?.options.length, 0);
  assert.equal(table.act(P1, { type: 'talkReply', choice: 1 }).error, 'No such answer');
  table.act(DM, { type: 'talkEnd' });
  assert.equal(table.state.talk, null);
});

test('fixedRng works as the table rng too (initiative with crypto-free dice)', () => {
  const s = makeState();
  const table = createTable(s, { rng: fixedRng([7, 12]) });
  const r = table.act(DM, { type: 'startCombat' }).data as { order: { name: string; init: number }[] };
  assert.deepEqual(r.order.map(o => [o.name, o.init]), [['Zib', 14], ['Wen', 9]]);
});

test('initiative rolls name their token, so the map spins each die over that head', () => {
  const { table, events } = setup();
  table.act(DM, { type: 'startCombat' });
  const inits = events.filter(e => e.type === 'roll' && e.label === 'Initiative') as Extract<GameEvent, { type: 'roll' }>[];
  assert.ok(inits.length >= 2);
  assert.ok(inits.every(e => e.token && table.state.scenes[table.state.activeScene].tokens[e.token]));
});

test('a token placed or revealed mid-fight rolls initiative and joins; the turn stays put; leaving works', () => {
  const { table, q, place, fight } = setup();
  fight(15, 5); // Zib / Wen
  const turnOf = () => table.state.combat!.order[table.state.combat!.turn].tokenId;
  const before = turnOf();
  q.push(18); // the kobold rolls high: first in the order
  const k = place('kob', 3, 3);
  const cb = table.state.combat!;
  assert.equal(cb.order[0].tokenId, k.token);
  assert.equal(turnOf(), before); // still the same creature's turn
  const hid = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 4, y: 4, hidden: true }).data as { token: string };
  assert.equal(cb.order.some(o => o.tokenId === hid.token), false); // hidden: stays out
  q.push(1);
  table.act(DM, { type: 'updateToken', token: hid.token, hidden: false });
  assert.equal(table.state.combat!.order.at(-1)!.tokenId, hid.token);
  assert.ok(table.act(DM, { type: 'joinFight', token: hid.token }).error); // already in
  // kicked out by the DM (the token menu sends the order without it)
  const order = table.state.combat!.order.filter(o => o.tokenId !== k.token).map(o => ({ token: o.tokenId, init: o.init }));
  table.act(DM, { type: 'setInitiative', order });
  assert.equal(table.state.combat!.order.some(o => o.tokenId === k.token), false);
});

test('the DM restores action points; players cannot', () => {
  const { table, ch, fight } = setup();
  fight(15, 5);
  const eco = () => table.state.combat!.economy.zib; // the state object can be replaced on each action
  Object.assign(eco(), { action: false, bonus: false, reaction: false, moved: 30 });
  assert.ok(table.act({ role: 'player', id: 'p1' }, { type: 'restoreEconomy', char: 'zib' }).error);
  table.act(DM, { type: 'restoreEconomy', char: 'zib', what: 'action' });
  assert.deepEqual([eco().action, eco().bonus], [true, false]);
  table.act(DM, { type: 'restoreEconomy', char: 'zib' });
  assert.deepEqual([eco().bonus, eco().reaction, eco().moved], [true, true, 0]);
  const g = eco().creative;
  table.act(DM, { type: 'restoreEconomy', char: ch('zib').id, what: 'gambit' });
  assert.equal(eco().creative, g + 1);
});

test('monster turn: a library creature\'s own tactics count (hold: no moving); its resistances halve damage', () => {
  const { table, q, place, ch, fight } = setup(s => {
    s.library.kob.tactics = 'hold';
    s.library.kob.sheet.resist = ['piercing'];
  });
  const k = place('kob', 8, 1);
  fight(1, 1, 20);
  const r = table.act(DM, { type: 'monsterTurn' }).data as { at?: number[] };
  assert.equal(r.at, undefined); // stays put (and throws its dagger from there)
  assert.deepEqual([table.state.scenes.s1.tokens[k.token].x, table.state.scenes.s1.tokens[k.token].y], [8, 1]);
  table.act(DM, { type: 'move', token: 'tw', x: 7, y: 1, free: true });
  q.push(15, 4); // 4+3 = 7 piercing -> 3
  table.act(DM, { type: 'use', char: 'wen', action: 'w:0', targets: [k.token] });
  assert.equal(ch(k.char).sheet.hp.cur, 17);
});

test("conditions: a stat block's condition immunities keep a condition from landing (core addCond)", () => {
  const { table, place, ch } = setup(s => void (s.library.kob.condImmune = ['poisoned']));
  const k = place('kob', 5, 5);
  const lines: string[] = [];
  const ctx = { state: table.state, actor: DM, rng: () => 10, emit() {}, log: (_k: string, text: string) => void lines.push(text) } as unknown as Ctx;
  applyHit(ctx, { char: k.char, damage: 0, cond: 'poisoned,prone' });
  assert.deepEqual(ch(k.char).conditions, ['prone']);
  assert.ok(lines.some(x => x.includes('log.condImmune')));
  assert.equal(addCond(ch('wen'), 'poisoned', ctx), true); // no immunity: lands
});

test('speed: 0 is a real speed (exhaustion 5), grappled and restrained stop a creature, Freedom of Movement ignores them', () => {
  const { ch } = setup();
  const wen = ch('wen');
  wen.sheet.speed = 30;
  assert.equal(speedOf(wen), 30);
  Object.assign(wen.sheet, { classId: 'barbarian', level: 3 });
  wen.conditions.push('exhaustion:5');
  assert.equal(speedOf(wen), 0); // the class hook says 0: not the sheet's 30
  wen.conditions = ['exhaustion:2'];
  assert.equal(speedOf(wen), 15);
  for (const c of ['grappled', 'restrained']) {
    wen.conditions = [c];
    assert.equal(speedOf(wen), 0, c);
    wen.conditions.push('free moving');
    assert.equal(speedOf(wen), 30, c);
  }
});

test('a death save on your turn ends it; a natural 20 gets up and keeps the turn', () => {
  const { table, q, place, fight } = setup();
  place('kob', 6, 1);
  fight(15, 10, 5);
  const turnChar = () => { const cb = table.state.combat!; return Object.values(table.state.scenes.s1.tokens).find(t => t.id === cb.order[cb.turn].tokenId)?.charId; };
  for (let i = 0; i < 5 && turnChar() !== 'wen'; i++) table.act(DM, { type: 'nextTurn' });
  assert.equal(turnChar(), 'wen');
  table.act(DM, { type: 'setHp', char: 'wen', hp: 0 });
  q.push(12);
  const r = table.act(P1, { type: 'deathSave' });
  assert.equal(r.error, undefined);
  assert.notEqual(turnChar(), 'wen');
  for (let i = 0; i < 5 && turnChar() !== 'wen'; i++) table.act(DM, { type: 'nextTurn' });
  q.push(20);
  table.act(P1, { type: 'deathSave' });
  assert.equal(turnChar(), 'wen'); // back at 1 HP, still Wen's turn
});
