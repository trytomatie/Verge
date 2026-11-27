// Race traits on the bar and in the rules: the dragonborn's Breath Weapon (area by ancestry, save, damage by level,
// back on a short rest), the halfling's Lucky on ability checks and initiative, Halfling Nimbleness in movement.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DM, fight } from './classes/helper.ts';
import { ancestryOf, breathDice } from '../shared/races.ts';
import { crowd } from '../shared/collision.ts';
import { breathOf, hotbarOf } from '../shared/hotbar.ts';
import type { GameState } from '../shared/types.ts';
import { checkRoll } from '../server/rules/core.ts';

const dragonborn = (color: string) => (s: GameState) => {
  Object.assign(s.characters.hero.sheet, { raceId: 'dragonborn', race: '', features: [`Draconic Ancestry: ${color[0].toUpperCase()}${color.slice(1)} (x)`] });
  s.scenes.s1.tokens.tz.x = 8; // Zib out of the way
};

test('Breath Weapon: the ancestry decides the area and save, damage grows with the character level', () => {
  assert.equal(ancestryOf({ features: ['Draconic Ancestry: Blue (lightning)'] }), 'blue');
  assert.equal(ancestryOf({ features: [], resist: ['cold'] }), 'silver');
  assert.deepEqual([1, 6, 11, 16].map(breathDice), ['2d6', '3d6', '4d6', '5d6']);
  const red = fight('fighter', 11, { noFight: true, mut: dragonborn('red') });
  assert.deepEqual(breathOf(red.hero()), { shape: 'cone', size: 15, save: 'dex', color: 'red', type: 'fire', dice: '4d6', dc: 8 + 2 + 4 });
  const e = hotbarOf(red.table.state, 'hero').entries.find(x => x.id === 'feat:race-breath')!;
  assert.deepEqual([e.target, e.area, e.damage, e.save], ['area', { shape: 'cone', sizeFt: 15 }, '4d6 fire', { ability: 'dex', dc: 14 }]);
  const green = fight('fighter', 1, { noFight: true, mut: dragonborn('green') });
  assert.deepEqual([breathOf(green.hero())!.shape, breathOf(green.hero())!.save], ['cone', 'con']);
  const black = fight('fighter', 1, { noFight: true, mut: dragonborn('black') });
  assert.deepEqual([breathOf(black.hero())!.shape, breathOf(black.hero())!.size], ['line', 30]);
  const human = fight('fighter', 1, { noFight: true });
  assert.ok(!hotbarOf(human.table.state, 'hero').entries.some(x => x.id === 'feat:race-breath'));
});

test('Breath Weapon: the foe in the cone saves or takes it all; once per short rest', () => {
  const f = fight('fighter', 3, { mut: dragonborn('red') });
  f.q.push(6, 6, 2); // 2d6 = 12 fire, the kobold's DEX save rolls 2
  const r = f.use('feat:race-breath', [], { at: [2, 1] });
  assert.ok(r.ok, String(r.error));
  assert.equal(f.ch(f.foe.char).sheet.hp.cur, 30 - 12);
  assert.ok(f.table.state.log.some(l => /breathes fire: 12 damage/i.test(l.text)));
  f.table.act(DM, { type: 'nextTurn' });
  f.table.act(DM, { type: 'endCombat' });
  const e = hotbarOf(f.table.state, 'hero').entries.find(x => x.id === 'feat:race-breath')!;
  assert.deepEqual(e.uses, { left: 0, max: 1 });
  f.table.act(DM, { type: 'rest', kind: 'short' });
  assert.deepEqual(hotbarOf(f.table.state, 'hero').entries.find(x => x.id === 'feat:race-breath')!.uses, { left: 1, max: 1 });
});

test('Lucky: a halfling rerolls a natural 1 on an ability check (and initiative); others keep it', () => {
  const f = fight('rogue', 3, { noFight: true, mut: s => Object.assign(s.characters.hero.sheet, { raceId: 'halfling', subrace: 'lightfoot', race: '' }) });
  const ctx = { state: f.table.state, rng: (n: number) => (f.q.length ? f.q.shift()! : Math.ceil(n / 2)), log: () => {}, emit: () => {}, actor: DM } as never;
  f.q.push(1, 15);
  const r = checkRoll(ctx, f.hero(), 'athletics', 'Athletics');
  assert.equal(r.dice[0], 15);
  const h = fight('rogue', 3, { noFight: true });
  const hctx = { state: h.table.state, rng: (n: number) => (h.q.length ? h.q.shift()! : Math.ceil(n / 2)), log: () => {}, emit: () => {}, actor: DM } as never;
  h.q.push(1, 15);
  assert.equal(checkRoll(hctx, h.hero(), 'athletics', 'Athletics').dice[0], 1);
});

test('Halfling Nimbleness: a halfling walks through a Medium foe\'s space, a human does not', () => {
  const foe = [{ x: 1, y: 0, size: 1, side: 'enemy' }];
  assert.ok(crowd({ x: 0, y: 0, size: 1, side: 'party' }, foe).occupied?.(1, 0));
  assert.equal(crowd({ x: 0, y: 0, size: 1, side: 'party', nimble: true }, foe).occupied, undefined);
  // still never ends its move there, and a Tiny foe (smaller) still blocks
  assert.ok(crowd({ x: 0, y: 0, size: 1, side: 'party', nimble: true }, foe).taken(1, 0));
  assert.ok(crowd({ x: 0, y: 0, size: 1, side: 'party', nimble: true }, [{ x: 1, y: 0, size: 0.5, side: 'enemy' }]).occupied?.(1, 0));
});
