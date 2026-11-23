// Spell zones (server/rules/zones.ts): areas that stay on the map and act on entering, turn starts and ends.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameState, Sheet } from '../shared/types.ts';
import { createTable } from '../server/table.ts';
import { inArea } from '../server/rules/core.ts';
import { areaSquares, key } from '../client/src/map/geometry.ts';
import { speedOf } from '../shared/spells.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;

function setup(zib: Partial<Sheet> = {}, mut?: (s: GameState) => void) {
  const s = makeState();
  Object.assign(s.scenes.s1.grid, { cols: 30, rows: 20 });
  Object.assign(s.characters.zib.sheet, { cls: 'Wizard 9', level: 9, abilities: { ...s.characters.zib.sheet.abilities, int: 16, wis: 16 }, hp: { cur: 40, max: 40, temp: 0 }, ...zib });
  s.library.kob.sheet.hp = { cur: 40, max: 40, temp: 0 };
  mut?.(s);
  const q: number[] = [];
  const table = createTable(s, { rng: sides => (q.length ? q.shift()! : Math.ceil(sides / 2)) });
  const place = (x: number, y: number) => table.act(DM, { type: 'placeToken', libraryId: 'kob', x, y }).data as { token: string; char: string };
  const ch = (id: string) => table.state.characters[id];
  const cast = (spell: string, o: Record<string, unknown> = {}) => table.act(DM, { type: 'use', char: 'zib', action: `spell:${spell}`, ...o });
  const move = (token: string, x: number, y: number) => table.act(DM, { type: 'move', token, x, y });
  return { table, q, place, ch, cast, move };
}

test('a wall template: the client shows the squares the engine hits (across the aim, centred on it)', () => {
  const s = makeState();
  Object.assign(s.scenes.s1.grid, { cols: 30, rows: 30 });
  const caster = { id: 'c', x: 2, y: 15, size: 1 } as never;
  for (const at of [[10, 15], [8, 21], [5, 8]] as [number, number][]) {
    const shown = new Set(areaSquares({ shape: 'wall', sizeFt: 60, feet: 5, at, origin: { x: 2, y: 15, size: 1 }, dir: [1, 0], cols: 30, rows: 30 }).map(([x, y]) => key(x, y)));
    const hit = new Set<string>();
    for (let y = 0; y < 30; y++) for (let x = 0; x < 30; x++) if (inArea(s, 'wall', 60, 'point', caster, at, { id: 't', x, y, size: 1 } as never)) hit.add(key(x, y));
    assert.deepEqual([...shown].sort(), [...hit].sort(), String(at));
    assert.ok(hit.size >= 12 && hit.size <= 26, `${at}: ${hit.size}`);
  }
});

test('Hunger of Hadar: blindness only while inside (it ends on walking out)', () => {
  const { place, cast, ch, move, table, q } = setup({ spells: ['Hunger of Hadar'] });
  const k = place(10, 5);
  cast('hunger of hadar', { at: [10, 5] });
  assert.ok(ch(k.char).conditions.includes('blinded'));
  q.push(1, 20, 20);
  table.act(DM, { type: 'startCombat', tokens: [Object.values(table.state.scenes.s1.tokens).find(t => t.charId === k.char)!.id] });
  move(Object.values(table.state.scenes.s1.tokens).find(t => t.charId === k.char)!.id, 16, 5);
  assert.ok(!ch(k.char).conditions.includes('blinded'));
});

test('Spirit Guardians: half speed for a foe inside, whole again outside; allies and the caster are spared', () => {
  const { place, cast, ch, move, table } = setup({ cls: 'Cleric 9', spells: ['Spirit Guardians'] });
  const k = place(10, 1);
  cast('spirit guardians');
  table.act(DM, { type: 'startCombat', tokens: [k.token] });
  move(k.token, 4, 1);
  assert.equal(speedOf(ch(k.char)), 15);
  assert.ok(!ch('wen').conditions.includes('halfspeed'));
  move(k.token, 12, 1);
  assert.equal(speedOf(ch(k.char)), 30);
});

test('Sleet Storm: a concentrating creature starting its turn inside saves or loses concentration', () => {
  const { place, cast, ch, table, q } = setup({ spells: ['Sleet Storm'] }, s => {
    s.characters.wen.effects = [{ id: 'e1', spell: 'bless', slot: 1, left: 10, targets: [], conc: true }];
    s.characters.wen.conditions.push('concentrating');
  });
  place(20, 10);
  q.push(20);
  cast('sleet storm', { at: [1, 3] }); // Wen at 1,1 is inside
  q.push(20, 1); // Wen first
  table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz'] });
  assert.equal(ch('wen').effects?.length || 0, 0); // the default rolls fail the save
});
