// Line of sight, cover, light and vision (shared/vision.ts) and what the engine and the view filter do with them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameState, Scene } from '../shared/types.ts';
import { boxesSee, coverOf, darkvisionOf, lightLevels, lineOfSight, sees, visionFor } from '../shared/vision.ts';
import { createTable } from '../server/table.ts';
import { eventFor, viewFor } from '../server/view.ts';
import { makeState } from './fixture.ts';

const DM = { role: 'dm' } as const;
const P1 = { role: 'player', id: 'p1' } as const;
const sc = (walls: string[] = []): Scene => ({ id: 'x', name: 'x', grid: { size: 100, offsetX: 0, offsetY: 0, feet: 5, cols: 10, rows: 8 }, tokens: {}, walls });

test('line of sight: walls block, end squares never do, one corner can be looked past but not a diagonal wall', () => {
  const s = sc(['3,0', '3,1', '3,2']);
  assert.equal(lineOfSight(s, 1, 1, 5, 1), false);
  assert.equal(lineOfSight(s, 1, 4, 5, 4), true);
  assert.equal(lineOfSight(s, 1, 1, 3, 1), true); // the wall's own face
  assert.equal(lineOfSight(s, 2, 2, 4, 4), true); // past the corner of 3,2
  const diag = sc(['1,1', '2,2']);
  assert.equal(lineOfSight(diag, 1, 2, 2, 1), false); // squeezing between two diagonal walls
  assert.equal(lineOfSight(sc(['1,1']), 1, 2, 2, 1), true); // one corner alone
  assert.equal(boxesSee(s, { x: 1, y: 1, size: 1 }, { x: 5, y: 1, size: 1 }), false);
});

test('cover: half behind part of a wall or a creature, three-quarters behind most of a wall', () => {
  assert.equal(coverOf(sc(), { x: 0, y: 0, size: 1 }, { x: 5, y: 0, size: 1 }), 0);
  assert.equal(coverOf(sc(['4,1']), { x: 0, y: 0, size: 1 }, { x: 6, y: 1, size: 1 }) > 0, true);
  assert.equal(coverOf(sc(['5,0', '5,1']), { x: 0, y: 0, size: 1 }, { x: 6, y: 0, size: 1 }), 5);
  assert.equal(coverOf(sc(), { x: 0, y: 0, size: 1 }, { x: 4, y: 0, size: 1 }, [{ x: 2, y: 0, size: 1 }]), 2);
});

function dark(mut?: (s: GameState) => void) {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.scenes.s1.light = 'dark';
  mut?.(s);
  return s;
}

test('light and vision: dark scenes, torches, placed lights, darkvision in grey, walls hide what is behind', () => {
  let s = dark();
  assert.equal(visionFor(s, ['wen'])!.reduce((n, v) => n + v, 0), 0); // a human in the dark sees nothing
  s = dark(x => x.characters.wen.sheet.inventory.push('Torch'));
  const L = lightLevels(s, s.scenes.s1), cols = 10;
  assert.equal(L[1 * cols + 1], 2); // bright at the torch
  assert.equal(L[1 * cols + 6], 1); // 25 ft: dim
  assert.equal(L[7 * cols + 9], 0); // 50 ft: dark
  let v = visionFor(s, ['wen'])!;
  assert.deepEqual([v[1 * cols + 1], v[1 * cols + 6], v[7 * cols + 9]], [3, 2, 0]);
  s = dark(x => (x.characters.wen.sheet.race = 'Elf'));
  assert.equal(darkvisionOf(s, s.characters.wen), 60);
  v = visionFor(s, ['wen'])!;
  assert.deepEqual([v[1 * cols + 5], v[7 * cols + 9]], [1, 1]); // grey: everything on this small map is within 60 ft
  s = dark(x => {
    x.scenes.s1.lights = [{ id: 'l', x: 8, y: 6, bright: 10, dim: 10 }];
    x.scenes.s1.walls = ['5,0', '5,1', '5,2', '5,3', '5,4', '5,5', '5,6', '5,7'];
  });
  v = visionFor(s, ['wen'])!;
  assert.equal(v[6 * cols + 8], 0); // lit, but behind the wall
  s.scenes.s1.walls = [];
  assert.equal(visionFor(s, ['wen'])![6 * cols + 8], 3);
});

test('view filter: players only get NPC tokens their PCs can see, and the vision digits; events follow', () => {
  const s = dark(x => x.characters.wen.sheet.inventory.push('Torch'));
  const table = createTable(s);
  const near = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 3, y: 1 }).data as { token: string };
  const far = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 9, y: 7 }).data as { token: string };
  const v = viewFor(table.state, P1);
  assert.ok(v.scenes.s1.tokens[near.token]);
  assert.equal(v.scenes.s1.tokens[far.token], undefined);
  assert.ok(v.scenes.s1.tokens.tz); // PCs always
  assert.equal(v.scenes.s1.vis?.length, 80);
  assert.equal(viewFor(table.state, DM).scenes.s1.tokens[far.token]?.id, far.token);
  assert.equal(eventFor(table.state, { type: 'walk', token: far.token, path: [[9, 7], [8, 7]] }, P1), null);
  assert.ok(eventFor(table.state, { type: 'walk', token: near.token, path: [[3, 1], [4, 1]] }, P1));
  // the DM's light tool
  assert.ok(table.act(DM, { type: 'light', toggle: ['9,6'] }).ok);
  assert.ok(viewFor(table.state, P1).scenes.s1.tokens[far.token]);
  assert.ok(table.act(DM, { type: 'light', level: 'bright', toggle: ['9,6'] }).ok);
  assert.equal(table.state.scenes.s1.lights, undefined);
  assert.equal(viewFor(table.state, P1).scenes.s1.vis, undefined); // bright, no walls: no limit
  assert.equal(table.act(P1, { type: 'light', level: 'dark' }).ok, false);
});

test('engine: no attacks or spells through walls, darkness gives (dis)advantage, monsters pick whom they see', () => {
  const s = makeState();
  s.characters.wen.player = 'p1';
  s.players.p1.charId = 'wen';
  s.characters.wen.sheet.attacks.push({ name: 'Shortbow', bonus: 5, damage: '1d6+3 piercing', range: '80/320 ft' });
  s.scenes.s1.walls = ['4,0', '4,1', '4,2'];
  s.library.kob.sheet.hp = { cur: 30, max: 30, temp: 0 };
  s.library.kob.senses = 'darkvision 60 ft.'; // it sees Wen in the dark, she doesn't see it
  const q: number[] = [];
  const table = createTable(s, { rng: n => (q.length ? q.shift()! : Math.ceil(n / 2)) });
  const kob = table.act(DM, { type: 'placeToken', libraryId: 'kob', x: 6, y: 1 }).data as { token: string; char: string };
  q.push(20, 1, 5);
  table.act(DM, { type: 'startCombat', tokens: ['tw', 'tz', kob.token] });
  const r = table.act(P1, { type: 'use', char: 'wen', action: 'w:1', targets: [kob.token] });
  assert.equal(r.errorKey, 'err.noSight');
  // in the dark: attacking a creature you can't see = disadvantage (two d20s, the lower kept)
  table.act(DM, { type: 'walls', set: [] });
  table.act(DM, { type: 'light', level: 'dark' });
  assert.equal(sees(table.state, table.state.characters.wen, table.state.scenes.s1.tokens.tw, table.state.scenes.s1.tokens[kob.token]), false);
  q.push(18, 3);
  table.act(P1, { type: 'use', char: 'wen', action: 'w:1', targets: [kob.token] });
  const line = table.state.log.filter(e => e.key === 'log.attack').at(-1)!;
  assert.equal(line.params?._adv, 'frag.dis');
});
