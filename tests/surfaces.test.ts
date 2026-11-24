// Surfaces like BG3 (optional rule Settings.surfaces; shared/surfaces.ts reactions, server/rules/surfaces.ts engine).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameState, Sheet } from '../shared/types.ts';
import { applySurface, connected, surfaceSummary, tickSurfaces, type SurfaceMap } from '../shared/surfaces.ts';
import { createTable } from '../server/table.ts';
import { hotbarOf } from '../shared/hotbar.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;

/* ------------------------------------------------------------------ the reaction table (pure) */

const fill = (kind: 'water' | 'grease' | 'oil' | 'ice' | 'fire', ...cells: string[]): SurfaceMap => Object.fromEntries(cells.map(k => [k, { k: kind, r: 5 }]));

test('reactions: fire lights the whole connected grease and oil patch, not a separate one', () => {
  const m = { ...fill('grease', '0,0', '1,0', '2,0'), ...fill('oil', '3,0'), ...fill('grease', '9,9') };
  const r = applySurface(m, ['0,0'], { element: 'fire' });
  assert.deepEqual(r.ignited.sort(), ['0,0', '1,0', '2,0', '3,0']);
  assert.equal(m['3,0'].k, 'fire');
  assert.equal(m['9,9'].k, 'grease');
});

test('reactions: fire on water or ice makes steam; water poured on fire puts it out with steam', () => {
  const m = { ...fill('water', '0,0'), ...fill('ice', '1,0'), ...fill('fire', '5,5') };
  const r = applySurface(m, ['0,0', '1,0', '2,0'], { element: 'fire' });
  assert.deepEqual(r.steamed, ['0,0', '1,0']);
  assert.equal(m['0,0'].k, 'steam');
  assert.equal(m['2,0'], undefined, 'fire damage alone leaves nothing on bare ground');
  const w = applySurface(m, ['5,5', '6,5'], { leave: 'water' });
  assert.deepEqual(w.doused, ['5,5']);
  assert.equal(m['5,5'].k, 'steam');
  assert.equal(m['6,5'].k, 'water');
});

test('reactions: cold freezes the whole pool and puts fire out; lightning runs through the whole pool', () => {
  const m = { ...fill('water', '0,0', '1,0', '1,1'), ...fill('fire', '4,4'), ...fill('water', '8,8') };
  const z = applySurface(m, ['1,1'], { element: 'lightning' });
  assert.deepEqual(z.shocked.sort(), ['0,0', '1,0', '1,1']);
  assert.equal(m['0,0'].k, 'water', 'lightning leaves the water as it was');
  const c = applySurface(m, ['0,0', '4,4'], { element: 'cold' });
  assert.deepEqual(c.frozen.sort(), ['0,0', '1,0', '1,1']);
  assert.deepEqual(c.doused, ['4,4']);
  assert.equal(m['4,4'], undefined);
  assert.equal(m['8,8'].k, 'water');
});

test('reactions: grease poured into fire burns; acid does not put fire out; rounds count down and fade', () => {
  const m = fill('fire', '0,0');
  applySurface(m, ['0,0', '1,0'], { leave: 'grease', dc: 13 });
  assert.equal(m['0,0'].k, 'fire');
  assert.equal(m['1,0'].k, 'grease');
  assert.equal(m['1,0'].dc, 13);
  applySurface(m, ['0,0'], { leave: 'acid' });
  assert.equal(m['0,0'].k, 'fire');
  m['1,0'].r = 1;
  assert.deepEqual(tickSurfaces(m), ['1,0']);
  assert.deepEqual(connected(m, ['0,0'], ['fire']), ['0,0']);
  assert.deepEqual(surfaceSummary(m).map(x => x.kind), ['fire']);
});

/* ------------------------------------------------------------------ the engine */

function setup(o: { on?: boolean; zib?: Partial<Sheet>; mut?: (s: GameState) => void } = {}) {
  const s = makeState();
  Object.assign(s.scenes.s1.grid, { cols: 30, rows: 20 });
  if (o.on !== false) s.settings.surfaces = true;
  Object.assign(s.characters.zib.sheet, { cls: 'Wizard 9', level: 9, abilities: { ...s.characters.zib.sheet.abilities, int: 16 }, hp: { cur: 40, max: 40, temp: 0 }, ...o.zib });
  s.library.kob.sheet.hp = { cur: 40, max: 40, temp: 0 };
  o.mut?.(s);
  const q: number[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)) });
  const place = (x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: 'kob', x, y }).data as { token: string; char: string };
  const hp = (id: string) => table.state.characters[id].sheet.hp.cur;
  const cast = (spell: string, a: Record<string, unknown> = {}) => table.act(DM, { type: 'use', char: 'zib', action: `spell:${spell}`, ...a });
  const ground = () => table.state.scenes.s1.surfaces || {};
  return { table, q, place, hp, cast, ground };
}

test('off by default: Grease and Fire Bolt leave nothing, the DM tool is refused', () => {
  const { table, place, cast, ground } = setup({ on: false, zib: { spells: ['Grease', 'Fire Bolt'] } });
  const k = place(12, 5);
  assert.ok(cast('grease', { at: [12, 5] }).ok);
  assert.ok(cast('fire bolt', { targets: [k.token] }).ok);
  assert.deepEqual(ground(), {});
  const r = table.act(DM, { type: 'surface', kind: 'fire', cells: ['1,1'] });
  assert.ok(!r.ok);
  assert.match(r.error || '', /switched off/);
});

test('Grease leaves grease (difficult terrain); Fire Bolt at a kobold in it lights the patch and burns the kobold', () => {
  const { place, cast, ground, hp, table } = setup({ zib: { spells: ['Grease', 'Fire Bolt'] } });
  const k = place(12, 5);
  assert.ok(cast('grease', { at: [12, 5] }).ok);
  const greased = Object.keys(ground());
  assert.ok(greased.length >= 4 && greased.every(c => ground()[c].k === 'grease'), `${greased.length}`);
  assert.ok(greased.every(c => table.state.scenes.s1.difficult?.includes(c)), 'grease is difficult terrain');
  const before = hp(k.char);
  assert.ok(cast('fire bolt', { targets: [k.token] }).ok);
  assert.ok(greased.every(c => ground()[c].k === 'fire'), 'the whole patch burns');
  const fireBolt = 5 + 5; // 2d10 at level 9 (5 each by the test rng), a hit
  assert.equal(before - hp(k.char), fireBolt + 3, 'the bolt plus the burning ground (1d6 = 3)');
  assert.ok(table.state.log.some(l => l.key === 'log.surfIgnite'));
});

test('steam from fire on water blocks sight (fog cells on the scene)', () => {
  const { table, place, cast, ground } = setup({ zib: { spells: ['Fireball'] } });
  place(20, 15);
  assert.ok(table.act(DM, { type: 'surface', kind: 'water', cells: ['12,5', '13,5'] }).ok);
  assert.ok(cast('fireball', { at: [12, 5] }).ok);
  assert.equal(ground()['12,5'].k, 'steam');
  assert.ok(table.state.scenes.s1.obscured?.fog?.includes('12,5'));
});

test('a creature starting its turn in fire or walking into it burns, once a turn; fire burns out after its rounds', () => {
  const { table, place, ground, hp } = setup();
  const k = place(12, 5);
  assert.ok(table.act(DM, { type: 'surface', kind: 'fire', cells: ['12,5', '14,5'] }).ok);
  table.act(DM, { type: 'startCombat', tokens: [k.token] });
  const start = hp(k.char);
  table.act(DM, { type: 'nextTurn' }); // round 2: its turn starts in the fire
  assert.equal(start - hp(k.char), 3);
  table.act(DM, { type: 'move', token: k.token, x: 14, y: 5 }); // out and into more fire: once a turn
  assert.equal(start - hp(k.char), 3);
  table.act(DM, { type: 'move', token: k.token, x: 16, y: 5 });
  table.act(DM, { type: 'nextTurn' }); // round 3, out of the fire
  table.act(DM, { type: 'move', token: k.token, x: 14, y: 5 }); // walks in on a new turn
  assert.equal(start - hp(k.char), 6);
  table.act(DM, { type: 'nextTurn' }); // round 4: fire (3 rounds) burnt out
  assert.equal(ground()['14,5'], undefined);
});

test('lightning into water shocks everyone standing in the connected water; cold freezes it and holds them', () => {
  const { table, place, cast, hp, ground } = setup({ zib: { spells: ['Ray of Frost', 'Shocking Grasp'] } });
  const a = place(12, 5), b = place(16, 5);
  const pool = Array.from({ length: 6 }, (_, i) => `${11 + i},5`);
  assert.ok(table.act(DM, { type: 'surface', kind: 'water', cells: pool }).ok);
  const r = table.act(DM, { type: 'surface', element: 'lightning', cells: ['12,5'], dc: 15 });
  assert.equal((r.data as { shocked: number }).shocked, 6);
  assert.equal(40 - hp(b.char), 6, 'the far kobold in the same pool takes 2d6 (failed CON save)');
  assert.ok(table.state.characters[b.char].conditions.includes('shocked'));
  assert.ok(cast('ray of frost', { targets: [a.token] }).ok);
  assert.ok(pool.every(c => ground()[c].k === 'ice'));
  assert.ok(table.state.characters[b.char].conditions.includes('restrained'), 'frozen in place (failed DEX save)');
});

test('ice and grease from the DM trip creatures walking in (a DEX save)', () => {
  const { table, place, q } = setup();
  const k = place(10, 5);
  table.act(DM, { type: 'surface', kind: 'ice', cells: ['12,5'] });
  table.act(DM, { type: 'startCombat', tokens: [k.token] });
  q.push(1); // the DEX save
  table.act(DM, { type: 'move', token: k.token, x: 12, y: 5 });
  assert.ok(table.state.characters[k.char].conditions.includes('prone'));
  assert.ok(table.state.log.some(l => l.key === 'log.surfSlip'));
});

test('a thrown flask of oil spills oil under the target; the end of the fight puts fire out, a rest clears the ground', () => {
  const { table, place, ground } = setup({ mut: s => s.characters.zib.sheet.inventory.push('Flask of oil (2)') });
  const k = place(5, 1);
  table.act(DM, { type: 'startCombat', tokens: [k.token, 'tz'] });
  const r = table.act(DM, { type: 'use', char: 'zib', action: 'act:throw', item: 'oil', targets: [k.token] });
  assert.ok(r.ok, String(r.error));
  assert.equal(ground()['5,1']?.k, 'oil');
  table.act(DM, { type: 'surface', kind: 'fire', cells: ['20,10'] });
  table.act(DM, { type: 'endCombat' });
  assert.equal(ground()['20,10'], undefined);
  assert.equal(ground()['5,1']?.k, 'oil');
  table.act(DM, { type: 'rest', kind: 'short' });
  assert.deepEqual(ground(), {});
});

test('the DM removes and clears surfaces; Create or Destroy Water is aimed only while the rule is on', () => {
  const { table, ground } = setup({ zib: { spells: ['Create or Destroy Water'] } });
  table.act(DM, { type: 'surface', kind: 'grease', cells: ['1,5', '2,5', '3,5'] });
  table.act(DM, { type: 'surface', remove: ['2,5'] });
  assert.deepEqual(Object.keys(ground()).sort(), ['1,5', '3,5']);
  table.act(DM, { type: 'surface', clear: true });
  assert.deepEqual(ground(), {});
  const entry = () => hotbarOf(table.state, 'zib')!.entries.find(e => e.id === 'spell:create or destroy water')!;
  assert.equal(entry().target, 'area');
  const r = table.act(DM, { type: 'use', char: 'zib', action: 'spell:create or destroy water', at: [4, 2] });
  assert.ok(r.ok, String(r.error));
  assert.equal(ground()['4,2']?.k, 'water');
  table.state.settings.surfaces = false;
  assert.equal(entry().target, 'none');
});
