// The map in words for the AI (server/mapwords.ts): per creature its area, who is next to it, its nearest foes
// with distance, whether they see it, its cover from them and the light, all from the engine's own functions
// (so the line and the rules agree); shorter out of a fight; fine scenes in feet too.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTable } from '../server/table.ts';
import { sceneWords, whereLines } from '../server/mapwords.ts';
import { coverAc } from '../server/rules/core.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const line = (lines: string[], name: string) => lines.find(l => l.startsWith(`- ${name}:`) || l.startsWith(`- ${name} (`)) || '';

/** Wen 1,1 and Zib 2,1 in "the bar" (0..2 x 0..1); a kobold next to Zib at 3,1, a second one at 8,1. */
function room() {
  const table = createTable(makeState(), { rng: n => Math.ceil(n / 2) });
  table.act(DM, { type: 'area', name: 'the bar', cells: ['0,0', '1,0', '2,0', '0,1', '1,1', '2,1'] });
  table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 3, y: 1 });
  table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 8, y: 1 });
  return table;
}

test('map words: out of a fight, the area, who is next to whom, the nearest foe and whether it sees them', () => {
  const lines = whereLines(room().state);
  assert.match(lines[0], /^Where \(engine view/);
  assert.equal(line(lines, 'Wen'), '- Wen (in the bar): next to Zib; Kobold 10 ft, sees it');
  assert.equal(line(lines, 'Zib'), '- Zib (in the bar): next to Wen, Kobold; Kobold 5 ft, sees it');
  assert.equal(line(lines, 'Kobold 2'), '- Kobold 2: Zib 30 ft, sees it');
});

test('map words: in a fight, up to three foes each with cover (the same as the attack roll) and the light', () => {
  const table = room();
  table.act(DM, { type: 'walls', add: ['6,1'], low: true }); // a table between Kobold 2 and the party
  table.state.scenes.s1.light = 'dim';
  assert.ok(table.act(DM, { type: 'startCombat' }).ok);
  const lines = whereLines(table.state);
  assert.match(lines[0], /cover from that foe/);
  const zib = line(lines, 'Zib');
  assert.equal(zib, '- Zib (in the bar): next to Wen, Kobold; Kobold 5 ft, sees it; Kobold 2 30 ft, sees it, half cover; dim light');
  // the half cover is exactly what the engine gives Kobold 2's attack on Zib
  const s = table.state, sc = s.scenes.s1, tok = (id: string) => Object.values(sc.tokens).find(t => t.charId === id)!;
  const k2 = Object.values(s.characters).find(c => c.sheet.name === 'Kobold 2')!;
  assert.equal(coverAc(s, k2, tok(k2.id), s.characters.zib, tok('zib')), 2);
});

test('map words: darkness and walls: "can\'t see it", full cover, darkness; dead creatures are left out', () => {
  const table = room();
  const sc = table.state.scenes.s1;
  sc.light = 'dark';
  table.act(DM, { type: 'walls', add: ['7,0', '7,1', '7,2'] }); // a wall in front of Kobold 2
  assert.ok(table.act(DM, { type: 'startCombat' }).ok);
  const lines = whereLines(table.state);
  assert.match(line(lines, 'Wen'), /Kobold 10 ft, can't see it/);
  assert.match(line(lines, 'Wen'), /Kobold 2 35 ft, full cover/);
  assert.match(line(lines, 'Wen'), /; darkness$/);
  const k = Object.values(table.state.characters).find(c => c.sheet.name === 'Kobold')!;
  table.act(DM, { type: 'setHp', char: k.id, hp: 0 });
  assert.equal(line(whereLines(table.state), 'Kobold'), '', 'a dead kobold has no line');
  assert.ok(!line(whereLines(table.state), 'Zib').includes('next to Wen, Kobold'));
});

test('map words: far from the action a creature gets only its area and light', () => {
  const table = createTable(makeState(), { rng: n => Math.ceil(n / 2) });
  const sc = table.state.scenes.s1;
  sc.grid.cols = 40; // a long hall
  table.act(DM, { type: 'area', name: 'the far end', cells: ['39,7'] });
  table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 3, y: 1 });
  table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 39, y: 7 });
  assert.ok(table.act(DM, { type: 'startCombat' }).ok);
  assert.equal(line(whereLines(table.state), 'Kobold 2'), '- Kobold 2 (in the far end)');
});

test('map words: a fine scene speaks in feet the same way', () => {
  const table = room();
  assert.ok(table.act(DM, { type: 'sceneUpdate', id: 's1', fine: true }).ok);
  const lines = whereLines(table.state);
  assert.equal(line(lines, 'Wen'), '- Wen (in the bar): next to Zib; Kobold 10 ft, sees it');
  assert.equal(line(lines, 'Kobold 2'), '- Kobold 2: Zib 30 ft, sees it');
  // a step of 2 ft closer: straight-line feet, the 5 ft squares rule (touching = 5)
  const k = Object.values(table.state.scenes.s1.tokens).find(t => table.state.characters[t.charId!]?.sheet.name === 'Kobold')!;
  table.act(DM, { type: 'move', token: k.id, x: k.x - 3, y: k.y });
  assert.match(line(whereLines(table.state), 'Wen'), /Kobold 7 ft/);
});

test('map words: look_at_table gets the areas, the lines and the prepared fights in one block', () => {
  const table = room();
  table.act(DM, { type: 'encounterPrep', name: 'Ambush', groups: [{ libraryId: 'kob', count: 2, area: 'the bar' }], trigger: { area: 'the bar' } });
  const words = sceneWords(table.state);
  assert.match(words[0], /^Areas \(DM-only; set_area \/ remove_area\): the bar \(0,0-2,1, 6 squares\)$/);
  assert.ok(words.some(l => l.startsWith('- Wen (in the bar)')));
  assert.ok(words.some(l => /Ambush: Kobold x2 in the bar; seen; starts when a PC enters the bar/.test(l)));
  assert.equal(table.state.scenes.s1.encounters![0].done, undefined, 'preparing it with PCs inside does not start it');
});

test('map words: a map with no walls or doors says so (the picture blocks nothing); one with walls does not', () => {
  const table = room();
  table.state.scenes.s1.walls = [];
  table.state.scenes.s1.doors = [];
  assert.ok(sceneWords(table.state).includes('Collision: none drawn on this map. Buildings and objects in the picture block nothing; any free square is fine to stand on.'));
  table.state.scenes.s1.walls = ['9,9'];
  assert.ok(!sceneWords(table.state).some(l => l.startsWith('Collision:')));
});
