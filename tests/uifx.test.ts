// Interface juice, the pure part (client/src/uifx/logic.ts): the HP bar's lagging chunk, gains between two
// states (gold, items, a level), which refusals shake the action bar, the coin count; plus the d20 sting a
// natural 20 / 1 plays as the dice land.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coinCount, gainsOf, heldOf, hpChange, hpPct, hpSettle, hpStart, isDenial } from '../client/src/uifx/logic.ts';
import { shownRoll } from '../client/src/dice/roll.ts';
import { rollCues } from '../client/src/audio/cues.ts';

test('hpPct: clamped percent, 0 without a max', () => {
  assert.equal(hpPct(5, 10), 50);
  assert.equal(hpPct(-3, 10), 0);
  assert.equal(hpPct(14, 10), 100);
  assert.equal(hpPct(3, 0), 0);
});

test('HP bar: a hit leaves the lost chunk, which settles to the fill; healing fills with no chunk', () => {
  const s0 = hpStart(80);
  assert.deepEqual(s0, { pct: 80, lag: 80, phase: 'idle' });
  const hit = hpChange(s0, 50);
  assert.deepEqual(hit, { pct: 50, lag: 80, phase: 'hit' }, 'the chunk 50..80 flashes');
  assert.deepEqual(hpSettle(hit), { pct: 50, lag: 50, phase: 'idle' }, 'then shrinks to the fill');
  const heal = hpChange(hpSettle(hit), 70);
  assert.deepEqual(heal, { pct: 70, lag: 70, phase: 'heal' }, 'healing: no chunk');
  assert.equal(hpChange(heal, 70), heal, 'no change, same view');
});

test('HP bar: a second hit while the chunk is lit keeps its old right edge', () => {
  const a = hpChange(hpStart(100), 70);
  const b = hpChange(a, 40);
  assert.deepEqual(b, { pct: 40, lag: 100, phase: 'hit' });
  // healing in the middle of a drain drops the chunk
  assert.deepEqual(hpChange(b, 60), { pct: 60, lag: 60, phase: 'heal' });
});

const pc = (o: { id?: string; gold?: number; inv?: string[]; level?: number; levelUps?: number } = {}) =>
  heldOf({ id: o.id || 'a', levelUps: o.levelUps, sheet: { level: o.level ?? 3, gold: o.gold ?? 10, inventory: o.inv || ['Dagger'] } });

test('gainsOf: gold gained, never lost; new items and grown stacks', () => {
  assert.deepEqual(gainsOf(pc(), pc({ gold: 22.5 })), { gold: 12.5, items: [], level: false });
  assert.equal(gainsOf(pc({ gold: 30 }), pc({ gold: 5 })).gold, 0, 'spending is no gain');
  assert.deepEqual(gainsOf(pc(), pc({ inv: ['Dagger', 'Rope'] })).items, ['Rope']);
  assert.deepEqual(gainsOf(pc({ inv: ['Arrows (10)'] }), pc({ inv: ['Arrows (20)'] })).items, ['Arrows'], 'a stack that grew');
  assert.deepEqual(gainsOf(pc({ inv: ['Arrows (20)'] }), pc({ inv: ['Arrows (12)'] })).items, [], 'shooting is no gain');
  assert.deepEqual(gainsOf(pc({ inv: ['Rope', 'Dagger'] }), pc({ inv: ['Dagger', 'Rope'] })).items, [], 'reordering is no gain');
  // a shop buy: gold down, an item up
  assert.deepEqual(gainsOf(pc({ gold: 50 }), pc({ gold: 25, inv: ['Dagger', 'Shield'] })), { gold: 0, items: ['Shield'], level: false });
});

test('gainsOf: a level arrives when the DM grants one or levels the PC directly, not when a granted one is taken', () => {
  assert.equal(gainsOf(pc(), pc({ levelUps: 1 })).level, true, 'granted');
  assert.equal(gainsOf(pc({ levelUps: 1 }), pc({ level: 4, levelUps: 0 })).level, false, 'taking the granted level: already celebrated');
  assert.equal(gainsOf(pc(), pc({ level: 4 })).level, true, 'the DM levelled the PC directly');
});

test('gainsOf: nothing on the first look or for another character', () => {
  assert.deepEqual(gainsOf(undefined, pc({ gold: 999 })), { gold: 0, items: [], level: false });
  assert.deepEqual(gainsOf(pc({ id: 'a' }), pc({ id: 'b', gold: 999, inv: ['Crown'], levelUps: 2 })), { gold: 0, items: [], level: false });
});

test('coinCount: a few coins for pocket change, at most 10 for a hoard', () => {
  assert.equal(coinCount(0), 0);
  assert.equal(coinCount(-5), 0);
  assert.equal(coinCount(0.05), 3);
  assert.equal(coinCount(1), 3);
  assert.ok(coinCount(100) > coinCount(5));
  assert.equal(coinCount(1e9), 10);
});

test('isDenial: bar and map refusals shake, other refusals only toast', () => {
  for (const a of ['use', 'move', 'creative', 'deathSave', 'nextTurn', 'react']) assert.ok(isDenial(a), a);
  for (const a of ['settings', 'placeToken', 'say', 'giveGold']) assert.ok(!isDenial(a), a);
});

test('the dice landing: a natural 20 plays the bright chime, a natural 1 the dull thud, else nothing', () => {
  const sting = (expr: string, dice: number[], total: number) => rollCues(shownRoll(expr, dice, total).dice, shownRoll(expr, dice, total).nat).sting;
  assert.equal(sting('1d20+4', [20], 24), 'dice.nat20');
  assert.equal(sting('1d20+4', [1], 5), 'dice.nat1');
  assert.equal(sting('1d20+4', [12], 16), null);
  assert.equal(sting('1d20', [1, 20], 20), 'dice.nat20', 'advantage: the kept die counts');
  assert.equal(sting('2d6', [1, 1], 2), null, 'no d20: no sting');
});
